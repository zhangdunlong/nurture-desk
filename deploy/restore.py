#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据回传：云盘 → 本地库。和 archive.py 是同一根管子的两头。

  archive.py         本地库 → 一个 zip → 外送脚本 → 云盘能看见的目录
  restore.py         ← 云盘下载下来的文件 ← 外送脚本 ← <workbench>/inbox/

联通云盘没有开放 API（截至现在这个版本），所以「从云盘取回来」这一步
不能全自动：得有人在 App 里点一下下载。但**之后**的活都是自动的——
文件落进 /sdcard/Download/ 或 育儿归档/导入/，外送脚本两分钟内把它投进
inbox/，本模块解析、合并、把文件挪到 inbox/done/。人只需要点那一下。

合并口径（这几条比代码本身重要）：

  · **只增不删**。按事件 id 对齐，两边都有就取 updatedAt 较新的那份。
    恢复一份三天前的备份，不该把这三天记的东西抹掉——备份是救命的，
    不是拿来覆盖的。
  · **墓碑一起合并**。备份里带着 trash 的话必须并进本地 trash，否则
    在别的设备上删过的记录，导入后会「复活」。
  · **users.json 一律不导入**。那是账号密码哈希。拿一份旧备份覆盖它，
    等于把全家人现在的密码改回上周的样子，人都登不进来。要改密码走
    「我的」页，不要走备份。
  · **profile 只在本地为空时采用备份值**。预产期是两个人在用的同一份
    口径，被一份旧备份改掉，孕周会整体错位。
"""
import json
import os
import shutil
import tempfile
import threading
import time
import zipfile

DATA_DIR = ""
INBOX_DIR = ""
DONE_DIR = ""

# 认的文件名。只认这两个前缀是有意的：/sdcard/Download 里什么都有，
# 按扩展名扫会把用户下载的其它 json/zip 一起拖进来。
JSON_PREFIXES = ("育儿数据-", "育儿记录-")
ZIP_PREFIXES = ("育儿数据-",)

DONE_KEEP = 20  # done/ 留最近 20 份，够追查「那次到底合了什么」

_LOCK = threading.Lock()
_THREAD = None
_STATE = {
    "at": 0.0,
    "ok": False,
    "file": "",
    "target": "",
    "added": 0,
    "updated": 0,
    "skipped": 0,
    "error": "",
}


def init(data_dir):
    global DATA_DIR, INBOX_DIR, DONE_DIR
    DATA_DIR = data_dir
    INBOX_DIR = (os.environ.get("WORKBENCH_INBOX_DIR") or "").strip() or os.path.join(
        os.path.dirname(data_dir), "inbox"
    )
    DONE_DIR = os.path.join(INBOX_DIR, "done")


# ---------------------------------------------------------------- 读与写

def _read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001 - 坏文件要按坏文件处理，别把整个线程带崩
        return None


def _write_json(path, obj):
    """原子写：先写同目录 .tmp 再 os.replace。

    服务端是 ThreadingHTTPServer，正有人在这条 /api/state 上读的时候
    我们把文件截断了写，会读到一个半截 json，客户端表现为「数据没了」。
    """
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".imp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, path)
    except Exception:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------- 合并

def _by_id(items):
    out = {}
    if isinstance(items, list):
        for it in items:
            if isinstance(it, dict) and it.get("id"):
                out[it["id"]] = it
    return out


def merge_state(local, incoming):
    """把 incoming 并进 local，返回 (新状态, 计数)。不修改入参。"""
    local = local if isinstance(local, dict) else {}
    incoming = incoming if isinstance(incoming, dict) else {}
    base = dict(local)

    added = updated = skipped = 0

    # --- 事件：以 id 对齐，updatedAt 新的那份说了算
    cur = list(local.get("events") or [])
    idx = {}
    for i, e in enumerate(cur):
        if isinstance(e, dict) and e.get("id"):
            idx[e["id"]] = i
    for e in (incoming.get("events") or []):
        if not isinstance(e, dict) or not e.get("id"):
            continue
        i = idx.get(e["id"])
        if i is None:
            idx[e["id"]] = len(cur)
            cur.append(e)
            added += 1
        elif str(e.get("updatedAt") or "") > str(cur[i].get("updatedAt") or ""):
            cur[i] = e
            updated += 1
        else:
            skipped += 1
    base["events"] = cur

    # --- 墓碑：不合并的话，导入后已删除的记录会复活
    lt = _by_id(local.get("trash"))
    for k, v in _by_id(incoming.get("trash")).items():
        old = lt.get(k)
        if old is None:
            lt[k] = v
        elif str(v.get("deletedAt") or "") > str(old.get("deletedAt") or ""):
            lt[k] = v
    if lt:
        base["trash"] = list(lt.values())

    # --- 档案：本地有值就不动
    lp = local.get("profile") if isinstance(local.get("profile"), dict) else {}
    ip = incoming.get("profile") if isinstance(incoming.get("profile"), dict) else {}
    if ip:
        merged_p = dict(ip)
        merged_p.update({k: v for k, v in lp.items() if v not in (None, "", [], {})})
        # babies 单独按 id 合：多宝家庭不能因为导入少一个宝宝
        if isinstance(lp.get("babies"), list) and isinstance(ip.get("babies"), list):
            seen = {b.get("id") for b in lp["babies"] if isinstance(b, dict)}
            merged_p["babies"] = list(lp["babies"]) + [
                b for b in ip["babies"] if isinstance(b, dict) and b.get("id") not in seen
            ]
        base["profile"] = merged_p

    base["schemaVersion"] = max(int(local.get("schemaVersion") or 1), int(incoming.get("schemaVersion") or 1))
    base["format"] = local.get("format") or incoming.get("format") or "nurture-desk-state"
    base["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return base, {"added": added, "updated": updated, "skipped": skipped}


def _target_for(member):
    """zip 里的某个成员 → 本地该写到哪个文件。不认识返回 None。"""
    m = member.replace("\\", "/").lstrip("./")
    if m == "state.json":
        return os.path.join(DATA_DIR, "state.json"), "本家"
    if m.startswith("hh/") and m.endswith("/state.json"):
        hid = m[3:-len("/state.json")]
        if hid and "/" not in hid and hid not in (".", ".."):
            return os.path.join(DATA_DIR, "hh", hid, "state.json"), hid
    # users.json / news.json / stories.json 明确不导入，见文件头注释
    return None, ""


def _merge_into(target_path, incoming_doc):
    local = _read_json(target_path) if os.path.isfile(target_path) else None
    merged, cnt = merge_state(local or {}, incoming_doc)
    # 一份备份把「和本地完全一样」的东西带回来时，不必重写文件。
    # 写一遍会把 state.json 的 updatedAt 顶到现在，客户端看到「远端更新了」
    # 就去拉一次，拉回来还是同一份 —— 白白多一轮同步，日志里也看不出区别。
    if isinstance(local, dict) and not cnt["added"] and not cnt["updated"]:
        same = all(
            json.dumps(local.get(k), sort_keys=True, ensure_ascii=False)
            == json.dumps(merged.get(k), sort_keys=True, ensure_ascii=False)
            for k in ("events", "trash", "profile")
        )
        if same:
            return cnt
    _write_json(target_path, merged)
    return cnt


def import_file(path):
    """导入一个文件（zip 或 json）。返回报告 dict，失败不抛。"""
    name = os.path.basename(path)
    rep = {"ok": False, "file": name, "target": "", "added": 0, "updated": 0, "skipped": 0, "error": ""}

    if not os.path.isfile(path):
        rep["error"] = "文件不见了"
        return rep

    if path.lower().endswith(".zip"):
        try:
            zf = zipfile.ZipFile(path)
        except Exception as e:  # noqa: BLE001
            rep["error"] = "zip 打不开：" + str(e)
            return rep
        targets = []
        with zf:
            for member in zf.namelist():
                t, label = _target_for(member)
                if t:
                    targets.append((member, t, label))
            if not targets:
                rep["error"] = "这个 zip 里没有 state.json（不是本工具的归档？）"
                return rep
            total = {"added": 0, "updated": 0, "skipped": 0}
            labels = []
            for member, t, label in targets:
                try:
                    doc = json.loads(zf.read(member).decode("utf-8"))
                except Exception as e:  # noqa: BLE001
                    rep["error"] = member + " 解析失败：" + str(e)
                    return rep
                c = _merge_into(t, doc)
                for k in total:
                    total[k] += c[k]
                labels.append(label)
            rep.update(total)
    else:
        doc = _read_json(path)
        if not isinstance(doc, dict):
            rep["error"] = "不是合法 JSON"
            return rep
        # 浏览器导出的 format 是 nurture-desk-backup，服务端落盘的是
        # nurture-desk-state —— 两种都认，对外的差别只在文件头。
        fmt = str(doc.get("format") or "")
        if not (isinstance(doc.get("events"), list) or fmt in ("nurture-desk-backup", "nurture-desk-state")):
            rep["error"] = "认不出这个 json（缺 events 和 format）"
            return rep
        t = os.path.join(DATA_DIR, "state.json")
        rep.update(_merge_into(t, doc))
        labels = ["本家"]

    rep["ok"] = True
    rep["target"] = "、".join(labels)
    return rep


# ---------------------------------------------------------------- 目录

def pending():
    """inbox/ 里等着导入的文件。"""
    try:
        names = sorted(n for n in os.listdir(INBOX_DIR) if os.path.isfile(os.path.join(INBOX_DIR, n)))
    except OSError:
        return []
    out = []
    for n in names:
        low = n.lower()
        if low.endswith(".zip") and n.startswith(ZIP_PREFIXES):
            out.append(n)
        elif low.endswith(".json") and n.startswith(JSON_PREFIXES):
            out.append(n)
    return out


def _archive_done(path):
    try:
        os.makedirs(DONE_DIR, exist_ok=True)
        dst = os.path.join(DONE_DIR, os.path.basename(path))
        if os.path.exists(dst):
            base, ext = os.path.splitext(os.path.basename(path))
            dst = os.path.join(DONE_DIR, base + "-" + time.strftime("%H%M%S") + ext)
        shutil.move(path, dst)
    except Exception:  # noqa: BLE001
        try:
            os.remove(path)
        except OSError:
            pass
    # 留最近 DONE_KEEP 份，剩下的删掉
    try:
        names = sorted(
            (os.path.join(DONE_DIR, n) for n in os.listdir(DONE_DIR)),
            key=lambda p: os.path.getmtime(p),
            reverse=True,
        )
        for p in names[DONE_KEEP:]:
            try:
                os.remove(p)
            except OSError:
                pass
    except OSError:
        pass


def run_once():
    """把 inbox 里所有待导入文件过一遍。返回最后一次的报告。"""
    with _LOCK:
        names = pending()
        if not names:
            _STATE.update({"at": time.time(), "ok": False, "file": "", "target": "",
                           "added": 0, "updated": 0, "skipped": 0, "error": "没有待导入的文件"})
            return dict(_STATE)
        last = None
        for n in names:
            rep = import_file(os.path.join(INBOX_DIR, n))
            # 文件坏了不删：留在 inbox 里让人能看见、能自己拖出来查。
            # 导入成功的才挪走，否则下次还会重跑一遍（虽然幂等，但会徒增日志）。
            if rep.get("ok"):
                _archive_done(os.path.join(INBOX_DIR, n))
            # 这一行值得留在 workbench.log 里：出问题时人会问「到底合进去了
            # 没有、合了几条」，光看 inbox 空了什么都不知道。
            print("[restore] %s → %s 新增 %s 更新 %s 跳过 %s%s" % (
                n, rep.get("target") or "-", rep.get("added"), rep.get("updated"), rep.get("skipped"),
                ("  " + rep["error"]) if rep.get("error") else "",
            ), flush=True)
            last = rep
        last = last or {}
        _STATE.update({
            "at": time.time(),
            "ok": bool(last.get("ok")),
            "file": last.get("file", ""),
            "target": last.get("target", ""),
            "added": last.get("added", 0),
            "updated": last.get("updated", 0),
            "skipped": last.get("skipped", 0),
            "error": last.get("error", ""),
        })
        return dict(_STATE)


def status():
    s = dict(_STATE)
    s["dir"] = INBOX_DIR
    s["waiting"] = pending()
    try:
        s["done"] = sorted(os.listdir(DONE_DIR))[-5:]
    except OSError:
        s["done"] = []
    return s


def _loop():
    time.sleep(120)  # 起步让一让，别和首屏抢那个唯一的核心
    while True:
        try:
            if pending():
                run_once()
        except Exception:  # noqa: BLE001 - 定时线程不能死
            pass
        time.sleep(300)


def start():
    global _THREAD
    if _THREAD is not None:
        return
    _THREAD = threading.Thread(target=_loop, name="restore", daemon=True)
    _THREAD.start()

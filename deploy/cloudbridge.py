#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""云盘桥：让服务端自己把归档传上去、把云盘里的备份取下来。

为什么要这一层：
  archive.py + restore.py 把两头都做完了，但中间那一段一直靠人搬文件——
  云盘 App 不支持目录自动备份（只有相册备份），手机上也没有别的官方路径。
  于是走 wocloud（第三方 CLI，Node 18+，零 npm 依赖，扫码登录、token 自续），
  由它代为读写云盘。这一层只负责「什么时候调哪个命令、失败了怎么记」。

为什么是子进程而不是自己实现协议：
  那套协议要签名 + AES-128-CBC 加密 file_info + 按账号分区上传域名，自己写
  一份就是第二个要维护的逆向实现。wocloud 是现成的、能被脚本调用的、失败
  时有明确输出的东西。代价是多一个 Node 运行时（约 100MB），换来不用碰协议。

边界（这几条决定了它挂了也不会伤数据）：
  · 上传只发生在 archive/ 里已有 zip 之后 —— 归档本身从不依赖云盘通不通。
  · 下载只写进 inbox/，由 restore.py 按 id 合并，只增不删。
  · 云盘那一步失败只记日志、置状态，不重试风暴、不删任何本地文件。
  · token 失效（业务码 1001）时 wocloud 会自己刷新；真过期了状态里会写
    「需要重新扫码登录」，界面照实显示，不会假装成功。
"""
import json
import os
import re
import subprocess
import tempfile
import threading
import time

import photostore

NODE = "/usr/local/bin/node"
CLI = "/opt/wocloud/wocloud.mjs"
HOME = "/opt/wocloud-home"

PREFIX = "育儿数据-"
REMOTE_DIR_NAME = "育儿归档"
PHOTO_DIR_NAME = "育儿照片"
CONF_FILE = ""      # <data>/cloud.json
ARCHIVE_DIR = ""
INBOX_DIR = ""
DONE_DIR = ""
FILES_DIR = ""

UPLOAD_TIMEOUT = 300     # 一份 zip 几十 KB，手机上慢也慢不到哪去；给足余量
LIST_TIMEOUT = 120
DOWNLOAD_TIMEOUT = 300
# 照片可能几百张、上百 MB，一次 push 走 16MB 分片 + 秒传，慢是正常的。
# 给到 30 分钟：这不是首屏请求，跑在后台线程里，长一点没关系。
PUSH_TIMEOUT = 1800
# 照片的「列目录 / 建目录」比归档的短：这两步发生在 HTTP 请求线程里
# （用户点开一张冷照片），等两分钟等于请求超时，还白占一个线程。
PHOTO_LIST_TIMEOUT = 25
# 单张下载（冷照片第一次打开）。60 秒不动就放弃，宁可让用户再点一次，
# 也别把请求线程挂在那儿等到浏览器自己超时。
PHOTO_DL_TIMEOUT = 60

_LOCK = threading.Lock()
_THREAD = None
_STATE = {
    "at": 0.0,
    "ok": False,
    "remote": "",       # 云盘目录 id
    "upFile": "",
    "upAt": 0.0,
    "downFile": "",
    "downAt": 0.0,
    "error": "",
    "needLogin": False,
    # 照片那条线单独记账：归档通了不代表照片通了，反过来也一样。
    "photoDir": "",
    "photoAt": 0.0,
    "photoFiles": 0,
    "photoError": "",
}


def init(data_dir):
    global CONF_FILE, ARCHIVE_DIR, INBOX_DIR, DONE_DIR, FILES_DIR
    CONF_FILE = os.path.join(data_dir, "cloud.json")
    ARCHIVE_DIR = os.path.join(os.path.dirname(data_dir), "archive")
    INBOX_DIR = os.path.join(os.path.dirname(data_dir), "inbox")
    DONE_DIR = os.path.join(INBOX_DIR, "done")
    FILES_DIR = photostore.FILES_DIR or os.path.join(os.path.dirname(data_dir), "files")
    s = _load_conf()
    _STATE["remote"] = s.get("dirId", "")
    _STATE["upAt"] = float(s.get("upAt") or 0)
    _STATE["upFile"] = s.get("upFile", "")
    _STATE["downAt"] = float(s.get("downAt") or 0)
    _STATE["downFile"] = s.get("downFile", "")
    _STATE["photoDir"] = s.get("photoDirId", "")
    _STATE["photoAt"] = float(s.get("photoAt") or 0)
    _STATE["photoFiles"] = int(s.get("photoFiles") or 0)


def _load_conf():
    try:
        with open(CONF_FILE, "r", encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def _save_conf(**kw):
    d = _load_conf()
    d.update(kw)
    try:
        tmp = CONF_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
        os.replace(tmp, CONF_FILE)
    except Exception:  # noqa: BLE001
        pass


# ---------------------------------------------------------------- 调用

def _run(args, timeout):
    """跑一次 wocloud，返回 (ok, stdout, stderr)。

    环境必须显式给：服务端是 env -i 起的，没有 HOME、没有 PATH，
    而 wocloud 要往 $HOME/.wocloud 写凭证。少给一个就是「凭证不存在」。
    """
    if not os.path.isfile(NODE) or not os.path.isfile(CLI):
        return False, "", "没装 node 或 wocloud"
    env = {"HOME": HOME, "PATH": "/usr/local/bin:/usr/bin:/bin", "TMPDIR": "/tmp",
           "LANG": "C.UTF-8"}
    try:
        p = subprocess.run([NODE, CLI] + args, capture_output=True, text=True,
                           timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        return False, "", "超时（%ds）：%s" % (timeout, " ".join(args[:2]))
    except Exception as e:  # noqa: BLE001
        return False, "", repr(e)
    out = (p.stdout or "").strip()
    err = (p.stderr or "").strip()
    if p.returncode != 0:
        if "1001" in out or "1001" in err or "登录" in err and "失效" in err:
            _STATE["needLogin"] = True
        return False, out, err or ("退出码 %d" % p.returncode)
    return True, out, err


def _entries(doc):
    """从 ls --json 的任意嵌套结构里捞出「有 id 有 name 的条目」。"""
    out = []

    def walk(x):
        if isinstance(x, dict):
            if x.get("name") is not None and x.get("id") is not None:
                out.append(x)
                return
            for v in x.values():
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)

    walk(doc)
    return out


def logged_in():
    return os.path.isfile(os.path.join(HOME, ".wocloud", "credentials.json"))


def ensure_remote():
    """拿到（必要时创建）云盘上的归档目录 id。"""
    rid = _STATE.get("remote") or ""
    if rid:
        return rid
    ok, out, err = _run(["mkdir", REMOTE_DIR_NAME, "--dir", "0"], LIST_TIMEOUT)
    if not ok:
        _STATE["error"] = "建目录失败：" + (err or out)[:200]
        return ""
    # 输出里可能直接给 id，也可能只给「✓ 已创建」。两种都兜：
    m = re.search(r'"?(?:id|fid|directoryId)"?\s*[:=]\s*"?(\d+)"?', out) or re.search(r"\b(\d{6,})\b", out)
    if m:
        rid = m.group(1)
    else:
        rid = _find_remote_id()
    if rid:
        _STATE["remote"] = rid
        _save_conf(dirId=rid)
    return rid


def _find_remote_id():
    ok, out, err = _run(["ls", "--dir", "0", "--json"], LIST_TIMEOUT)
    if not ok:
        return ""
    try:
        doc = json.loads(out)
    except Exception:  # noqa: BLE001
        return ""
    for e in _entries(doc):
        if str(e.get("name")) == REMOTE_DIR_NAME:
            return str(e.get("id"))
    return ""


# ---------------------------------------------------------------- 上行

def upload_pending(max_n=3):
    """把 archive/ 里还没传过的 zip 传上去。一次最多 max_n 份，别堵住别人。"""
    _STATE["error"] = ""
    if not logged_in():
        _STATE.update({"ok": False, "needLogin": True, "error": "云盘还没登录（要扫一次码）"})
        return dict(_STATE)
    rid = ensure_remote()
    if not rid:
        return dict(_STATE)

    done = set(_load_conf().get("uploaded") or [])
    try:
        names = sorted(n for n in os.listdir(ARCHIVE_DIR)
                       if n.startswith(PREFIX) and n.endswith(".zip") and n not in done)
    except OSError:
        names = []
    if not names:
        _STATE["ok"] = True
        return dict(_STATE)

    sent = 0
    for n in names[:max_n]:
        p = os.path.join(ARCHIVE_DIR, n)
        ok, out, err = _run(["upload", p, "--dir", rid, "--concurrency", "2"], UPLOAD_TIMEOUT)
        if not ok:
            _STATE.update({"ok": False, "error": "上传 %s 失败：%s" % (n, (err or out)[:200]),
                           "at": time.time()})
            break
        done.add(n)
        _STATE.update({"ok": True, "upFile": n, "upAt": time.time(), "needLogin": False})
        _save_conf(uploaded=sorted(done), upFile=n, upAt=time.time())
        sent += 1
    _STATE["at"] = time.time()
    return dict(_STATE)


# ---------------------------------------------------------------- 下行

def _seen(name):
    return (os.path.isfile(os.path.join(INBOX_DIR, name))
            or os.path.isfile(os.path.join(DONE_DIR, name)))


def pull_new(max_n=2):
    """把云盘目录里本地没有的备份取下来。

    只取「本地没见过」的：取下来的东西最后都会被 restore 合进库，
    反复取同一份除了浪费流量没有任何好处（合并是幂等的，但没必要）。
    """
    _STATE["error"] = ""
    if not logged_in():
        _STATE.update({"ok": False, "needLogin": True, "error": "云盘还没登录（要扫一次码）"})
        return dict(_STATE)
    rid = ensure_remote()
    if not rid:
        return dict(_STATE)

    ok, out, err = _run(["ls", "--dir", rid, "--json", "--limit", "200"], LIST_TIMEOUT)
    if not ok:
        _STATE.update({"ok": False, "error": "列目录失败：" + (err or out)[:200], "at": time.time()})
        return dict(_STATE)
    try:
        doc = json.loads(out)
    except Exception:  # noqa: BLE001
        _STATE.update({"ok": False, "error": "列目录结果不是 JSON", "at": time.time()})
        return dict(_STATE)

    want = []
    for e in _entries(doc):
        n = str(e.get("name") or "")
        if not (n.startswith(PREFIX) and n.endswith(".zip")):
            continue
        if _seen(n):
            continue
        # 一定要 fid，不能用 id：download 走的是 /openapi/download?fid=…，
        # 传那个 32 位 uuid（id）进去，服务端只会回「V1 系统异常；V2 系统异常」。
        # 这两个字段长得很像，ls 输出里又都在，所以这里显式按 fid 取。
        f = str(e.get("fid") or "")
        if not f:
            continue
        want.append((f, n))

    if not want:
        _STATE.update({"ok": True, "at": time.time()})
        return dict(_STATE)

    os.makedirs(INBOX_DIR, exist_ok=True)
    got = 0
    for fid, n in want[:max_n]:
        dst = os.path.join(INBOX_DIR, n)
        tmp = os.path.join(INBOX_DIR, "." + n + ".part")
        ok, out, err = _run(["download", fid, "--out", tmp], DOWNLOAD_TIMEOUT)
        if not ok or not os.path.isfile(tmp):
            _STATE.update({"ok": False, "error": "下载 %s 失败：%s" % (n, (err or out)[:200]),
                           "at": time.time()})
            try:
                os.remove(tmp)
            except OSError:
                pass
            break
        os.replace(tmp, dst)   # 先 .part 再改名：restore 的扫描不会撞上半截文件
        _STATE.update({"ok": True, "downFile": n, "downAt": time.time()})
        _save_conf(downFile=n, downAt=time.time())
        got += 1
    _STATE["at"] = time.time()
    return dict(_STATE)


# ---------------------------------------------------------------- 照片

def ensure_photo_dir():
    """拿到（必要时创建）云盘上的照片目录 id。

    和归档分两个目录：归档是「整包快照」，一天一份、按名字排序；
    照片是「一堆小文件」，只增不重传、按名字就是要找的那张。
    混在一起的话，`pull_new` 的「取没见过的 zip」会被几百张 jpg 灌满。
    """
    rid = _STATE.get("photoDir") or ""
    if rid:
        return rid
    ok, out, err = _run(["mkdir", PHOTO_DIR_NAME, "--dir", "0"], PHOTO_LIST_TIMEOUT)
    if not ok:
        _STATE["photoError"] = "建照片目录失败：" + (err or out)[:200]
        return ""
    m = re.search(r'"?(?:id|fid|directoryId)"?\s*[:=]\s*"?(\d+)"?', out) or re.search(r"\b(\d{6,})\b", out)
    rid = m.group(1) if m else _child_dir("0", PHOTO_DIR_NAME)
    if rid:
        _STATE["photoDir"] = rid
        _save_conf(photoDirId=rid)
    return rid


def _child_dir(parent_id, name):
    """在 parent 里找一个叫 name 的子目录，返回它的 id。"""
    ok, out, err = _run(["ls", "--dir", str(parent_id), "--json", "--limit", "200"], PHOTO_LIST_TIMEOUT)
    if not ok:
        return ""
    try:
        doc = json.loads(out)
    except Exception:  # noqa: BLE001
        return ""
    for e in _entries(doc):
        if str(e.get("name")) == name:
            return str(e.get("id") or "")
    return ""


def _photo_sig():
    """「照片目录有没有变过」的指纹：(文件数, 最新修改时间)。

    不用逐文件对比：push 本身是增量的（秒传 + 跳过已存在），
    这里只负责回答「值不值得为它起一次 node 进程」。
    几百张照片时这一个判断省下的是每 6 小时一次的空转。
    """
    n = 0
    newest = 0.0
    try:
        for root, _dirs, names in os.walk(FILES_DIR):
            for f in names:
                if f.endswith(".part"):
                    continue
                n += 1
                try:
                    newest = max(newest, os.path.getmtime(os.path.join(root, f)))
                except OSError:
                    pass
    except OSError:
        pass
    return "%d:%d" % (n, int(newest))


def push_photos():
    """把 files/ 整个推到云盘「育儿照片」，云端保持同样的 <家>/<id>.jpg 结构。

    用 push 而不是自己遍历 + upload：push 会把目录结构在云端建出来，
    几百个文件一次调用搞定；自己遍历就是几百次 node 启动，每次两三秒，
    光启动开销就够呛。代价是它按目录整体推进，中途断了下次重跑一遍
    —— 已经传过的文件会秒传跳过，不会重传字节。
    """
    _STATE["photoError"] = ""
    if not os.path.isdir(FILES_DIR):
        return dict(_STATE)
    sig = _photo_sig()
    if sig.split(":")[0] == "0":
        _STATE["photoAt"] = _STATE["photoAt"] or time.time()
        return dict(_STATE)
    if sig == str(_load_conf().get("photoSig") or "") and _STATE.get("photoAt"):
        return dict(_STATE)   # 没变过，不必起进程

    if not logged_in():
        _STATE.update({"needLogin": True, "photoError": "云盘还没登录（要扫一次码）"})
        return dict(_STATE)
    rid = ensure_photo_dir()
    if not rid:
        return dict(_STATE)

    ok, out, err = _run(["push", FILES_DIR, "--to", rid, "--concurrency", "2"], PUSH_TIMEOUT)
    if not ok:
        _STATE["photoError"] = "推照片失败：" + (err or out)[:200]
        return dict(_STATE)

    # 推成功才记指纹。反过来（先记指纹后推）会让一次失败永久跳过这批照片，
    # 而且从状态里看不出任何异常 —— 这正是最难受的一种坏法。
    _STATE.update({"photoAt": time.time(), "needLogin": False,
                   "photoFiles": int(sig.split(":")[0]), "photoError": ""})
    _save_conf(photoSig=sig, photoAt=_STATE["photoAt"], photoFiles=_STATE["photoFiles"])
    return dict(_STATE)


def fetch_photo(hid, fid, thumb=False):
    """从云盘取一张照片的字节，顺手写进本机缓存。取不到返回 None。

    只有「本机没有」才会走到这里（清过缓存、或者换了台设备）。慢是必然的
    —— 要起 node、列目录、下载 —— 但一张照片只慢一次。
    """
    if not logged_in():
        return None
    root = ensure_photo_dir()
    if not root:
        return None
    sub = _child_dir(root, photostore.dir_name(hid))
    if not sub:
        return None
    want = fid + (".t.jpg" if thumb else ".jpg")
    ok, out, err = _run(["ls", "--dir", sub, "--json", "--limit", "500"], PHOTO_LIST_TIMEOUT)
    if not ok:
        return None
    try:
        doc = json.loads(out)
    except Exception:  # noqa: BLE001
        return None
    f = ""
    for e in _entries(doc):
        if str(e.get("name")) == want:
            # 同 pull_new：download 认 fid，不认那个 32 位 uuid
            f = str(e.get("fid") or "")
            break
    if not f:
        return None

    tmp = os.path.join(tempfile.gettempdir(), "wcf-" + fid + (".t" if thumb else "") + ".jpg")
    try:
        ok, out, err = _run(["download", f, "--out", tmp], PHOTO_DL_TIMEOUT)
        if not ok or not os.path.isfile(tmp):
            return None
        with open(tmp, "rb") as fh:
            data = fh.read()
    except OSError:
        return None
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass
    if data:
        photostore.save_bytes(hid, fid, data, thumb)
    return data or None


# ---------------------------------------------------------------- 状态与节律

def status():
    s = dict(_STATE)
    s["loggedIn"] = logged_in()
    s["dir"] = _STATE.get("remote") or ""
    s["name"] = REMOTE_DIR_NAME
    s["photoName"] = PHOTO_DIR_NAME
    s["hasNode"] = os.path.isfile(NODE) and os.path.isfile(CLI)
    try:
        s["uploaded"] = len(_load_conf().get("uploaded") or [])
    except Exception:  # noqa: BLE001
        s["uploaded"] = 0
    s["photoPending"] = _photo_sig() != str(_load_conf().get("photoSig") or "")
    return s


def boot_line():
    """启动时打一行真相。

    别写成「已登录，归档目录 X」这种固定文案：没登录的时候它也在喊已登录，
    运维看到就会以为链路好了，而实际上一个字节都还没传出去。
    """
    s = status()
    if not s["hasNode"]:
        return "缺 node 或 wocloud，不会传"
    if not s["loggedIn"]:
        return "未登录（扫码一次即可，二维码在 %s/.wocloud/login-qr.png）" % HOME
    return "已登录，归档目录「%s」%s，照片 %d 张%s" % (
        REMOTE_DIR_NAME,
        "" if s["dir"] else "（目录 id 还没取到）",
        s["photoFiles"],
        "（有新的等下一次同步）" if s["photoPending"] else "")


def sync_once():
    with _LOCK:
        upload_pending()
        r = pull_new()
    # 照片放在锁外：一次 push 可能跑几十分钟（几百张、上百 MB），
    # 占着锁就等于把那期间所有「立即同步」全堵死。
    try:
        push_photos()
    except Exception as e:  # noqa: BLE001 - 照片失败不能影响归档
        _STATE["photoError"] = "推照片异常：" + repr(e)
    return r


def _loop():
    # 起步等 3 分钟：刚开机时这台手机在抢 CPU（首屏、归档、资讯都可能凑一起）
    time.sleep(180)
    while True:
        try:
            # 一天一次「传+取」就够：归档本身就是每天一份，多跑只是打云盘接口。
            # 但只跑一次容易错过 —— 第一次如果 cloudflared 还没起来，那天就白过了。
            # 所以每 6 小时来一轮，实际有效工作只发生在「archive/ 里出现了新 zip」时。
            sync_once()
        except Exception:  # noqa: BLE001 - 定时线程不能死
            pass
        time.sleep(6 * 3600)


def start():
    global _THREAD
    if _THREAD is not None:
        return
    _THREAD = threading.Thread(target=_loop, name="cloudbridge", daemon=True)
    _THREAD.start()

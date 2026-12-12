#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据归档：把 data/ 下**所有家庭**的数据打包成一个 zip，定时落盘。

为什么放在服务端而不是浏览器里：
  浏览器只能导出「当前登录那个家」的数据，而且人得记得去点。真正会丢数据
  的场景是——手机摔了、卡拔了、系统升级把 chroot 清了——那时候没人点按钮。
  所以归档必须是在服务端自己按周期做的事，人能做的只是事后把它挪到云盘上。

为什么打包而不是直接同步目录：
  云盘要的是一个完整、可辨认、能直接解压的文件。零散的小文件上传时会遇到
  「传了一半」「文件名冲突」这些事，出事之后根本分不清哪份是完整的。
  一个带时间戳的 zip，落上去就是一份，删也是删一整份。

范围：
  · state.json                 最早那个家
  · hh/<hid>/state.json        其它每个家（互相看不到对方的数据）
  · users.json                 账号（PBKDF2 哈希 + 盐，不是明文密码）
  · news.json / stories.json   资讯与绘本库，重抓要二三十分钟，带上省事
  · **不含** sessions.json（登录令牌，恢复后重新登录即可）
  · **不含** news_token.txt / story_token.txt（推送密钥，泄露没有收益，重配只要几秒）

线程安全：ThreadingHTTPServer 下手动触发与定时任务会同时进来，
所以整段打包过程持锁——宁可让手动那次等一会儿，也不要两个线程同时
写同一个 zip 写出一份半截的文件。
"""
import os
import threading
import time
import zipfile

DATA_DIR = ""
ARCHIVE_DIR = ""
ARCHIVE_KEEP = 14
ARCHIVE_HOURS = 24.0

# 手机上的 chroot 是 `env -i` 起的，没有 TZ，localtime() 出来是 UTC。
# 文件名是给人看的：晚上 21 点刚存过、文件却叫 13 点，会让人以为备份没跑。
# 固定按东八区算，和界面上的时间口径一致。
TZ_OFFSET = 8

# 归档文件名前缀：带中文，为的是在云盘 App 的文件列表里一眼认得出是什么
PREFIX = "育儿数据-"

_LOCK = threading.Lock()
_THREAD = None
_STATE = {
    "at": 0.0,
    "ok": False,
    "file": "",
    "bytes": 0,
    "count": 0,
    "error": "",
}


def init(data_dir):
    """由 server.py 在常量就绪后调用一次。"""
    global DATA_DIR, ARCHIVE_DIR, ARCHIVE_KEEP, ARCHIVE_HOURS
    DATA_DIR = data_dir
    ARCHIVE_DIR = (os.environ.get("WORKBENCH_ARCHIVE_DIR") or "").strip() or os.path.join(
        os.path.dirname(data_dir), "archive"
    )
    try:
        ARCHIVE_KEEP = max(1, int(os.environ.get("WORKBENCH_ARCHIVE_KEEP") or "14"))
    except ValueError:
        ARCHIVE_KEEP = 14
    try:
        ARCHIVE_HOURS = max(0.05, float(os.environ.get("WORKBENCH_ARCHIVE_HOURS") or "24"))
    except ValueError:
        ARCHIVE_HOURS = 24.0


README = """育儿工作台 · 数据归档
================================================================

这个 zip 里是这个服务端上**所有家庭**的数据。直接解压就能看，
每个 json 都是人眼可读的，没有加密。

包含什么
  state.json                最早那个家的档案与全部记录
  hh/<hid>/state.json       其它每个家各一份，互相之间看不到对方的数据
  users.json                账号清单。里面存的是 PBKDF2 哈希和盐，不是明文密码
  news.json / stories.json  资讯与绘本库

不包含什么（故意的）
  sessions.json             登录令牌。恢复后重新登录一次就行
  news_token.txt 等         资讯/绘本的推送密钥。重新配一下，几秒钟的事

怎么恢复
  1. state.json 放回 <workbench>/data/state.json
  2. hh/<hid>/state.json 放回 <workbench>/data/hh/<hid>/state.json
  3. users.json 放回 <workbench>/data/users.json
  4. 重启服务

  账号和密码都还在 users.json 里，不用重新注册。

注意
  这个文件没有加密。里面有孩子的喂养、睡眠、健康记录，请只放在你自己
  的云盘账号里，并且给云盘开二次验证。要发给别人（比如医生）时，
  用应用里的「一周报告」，不要直接发这个文件。
"""


def _collect():
    """要打包的文件：[(磁盘路径, zip 内路径)]。"""
    out = []
    for name in ("state.json", "users.json", "news.json", "stories.json"):
        p = os.path.join(DATA_DIR, name)
        if os.path.isfile(p):
            out.append((p, name))
    hh = os.path.join(DATA_DIR, "hh")
    if os.path.isdir(hh):
        try:
            hids = sorted(os.listdir(hh))
        except OSError:
            hids = []
        for hid in hids:
            p = os.path.join(hh, hid, "state.json")
            if os.path.isfile(p):
                out.append((p, "hh/" + hid + "/state.json"))
    return out


def _cleanup():
    """只留最近 ARCHIVE_KEEP 份。云盘那头的清理靠用户自己，这里只管本机。"""
    try:
        names = [n for n in os.listdir(ARCHIVE_DIR) if n.startswith(PREFIX) and n.endswith(".zip")]
    except OSError:
        return 0
    if len(names) <= ARCHIVE_KEEP:
        return 0
    full = []
    for n in names:
        p = os.path.join(ARCHIVE_DIR, n)
        try:
            full.append((os.path.getmtime(p), p))
        except OSError:
            pass
    full.sort(reverse=True)
    removed = 0
    for _, p in full[ARCHIVE_KEEP:]:
        try:
            os.remove(p)
            removed += 1
        except OSError:
            pass
    return removed


def run_once():
    """打一份归档。返回 _STATE 的快照。失败不抛，错误写进 state。"""
    with _LOCK:
        files = _collect()
        if not files:
            _STATE.update({"at": time.time(), "ok": False, "error": "没有可备份的数据", "file": "", "bytes": 0, "count": 0})
            return dict(_STATE)
        try:
            os.makedirs(ARCHIVE_DIR, exist_ok=True)
            tmp_dir = os.path.join(ARCHIVE_DIR, ".tmp")
            os.makedirs(tmp_dir, exist_ok=True)
        except OSError as e:
            _STATE.update({"at": time.time(), "ok": False, "error": "归档目录不可写：" + str(e)})
            return dict(_STATE)

        # 文件名里的时间是关键词：云盘列表里靠它分辨哪份最新。
        # 用固定的东八区，不依赖宿主有没有配 TZ。
        stamp = time.strftime("%Y-%m-%d-%H%M", time.gmtime(time.time() + TZ_OFFSET * 3600))
        name = PREFIX + stamp + ".zip"
        final = os.path.join(ARCHIVE_DIR, name)
        # 先写 .tmp/ 再 os.replace 挪过去。
        # 直接写正式名字的话，云盘 App 正好在这一刻扫描，会捡到一个半截的 zip
        # ——上传成功、解压失败，而人以为备份好了。
        tmp = os.path.join(tmp_dir, name)
        try:
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("README.txt", README)
                for src, arc in files:
                    z.write(src, arc)
            os.replace(tmp, final)
        except Exception as e:  # noqa: BLE001 - 任何失败都要留痕，不能静默
            try:
                os.remove(tmp)
            except OSError:
                pass
            _STATE.update({"at": time.time(), "ok": False, "error": str(e), "file": "", "bytes": 0, "count": 0})
            return dict(_STATE)

        try:
            size = os.path.getsize(final)
        except OSError:
            size = 0
        _STATE.update(
            {"at": time.time(), "ok": True, "file": name, "bytes": size, "count": len(files), "error": ""}
        )
        _cleanup()
        return dict(_STATE)


def _latest_age():
    """最近一份归档是多久以前打的（秒）。没打过返回 None。"""
    try:
        names = [n for n in os.listdir(ARCHIVE_DIR) if n.startswith(PREFIX) and n.endswith(".zip")]
    except OSError:
        return None
    newest = 0.0
    for n in names:
        try:
            newest = max(newest, os.path.getmtime(os.path.join(ARCHIVE_DIR, n)))
        except OSError:
            pass
    return time.time() - newest if newest else None


def status():
    s = dict(_STATE)
    s["dir"] = ARCHIVE_DIR
    s["keep"] = ARCHIVE_KEEP
    s["hours"] = ARCHIVE_HOURS
    try:
        names = sorted(n for n in os.listdir(ARCHIVE_DIR) if n.startswith(PREFIX) and n.endswith(".zip"))
    except OSError:
        names = []
    s["onDisk"] = len(names)
    s["latest"] = names[-1] if names else ""
    age = _latest_age()
    s["ageHours"] = round(age / 3600.0, 1) if age is not None else -1
    return s


def _loop():
    # 起步先等 1 分钟：服务刚起来时正在处理首屏请求，这台手机只有一个
    # 能用的核心，别在这时候抢 CPU 去压 zip。
    time.sleep(60)
    while True:
        try:
            # 一天重启三次就会多出三份一模一样的归档，云盘那头看着像出了问题。
            # 所以先看库里那份新不新，够新就不打。
            age = _latest_age()
            if age is None or age > ARCHIVE_HOURS * 3600 * 0.9:
                run_once()
        except Exception:  # noqa: BLE001 - 定时线程不能因为一次异常就死掉
            pass
        try:
            time.sleep(ARCHIVE_HOURS * 3600)
        except Exception:
            time.sleep(3600)


def start():
    global _THREAD
    if _THREAD is not None:
        return
    _THREAD = threading.Thread(target=_loop, name="archive", daemon=True)
    _THREAD.start()

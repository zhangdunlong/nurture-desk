#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""产检报告照片：服务端这一份。

照片以前只活在浏览器的 IndexedDB 里（见 src/data/photos.ts 的老注释）。
那条路有三个躲不掉的后果：
  · 清一次浏览器数据就没了，而用户不会觉得自己「删了数据」；
  · 换一台手机登录同一个账号，看到的是空相册；
  · 每台设备各存一份原图，谁都没法清理。

所以原图挪到服务端，本机只留 360 边的缩略图。这条边界划得清：
  本机有缩略图 → 列表立刻能画出来，不联网也能看见「那次产检有几张单子」；
  要看清楚字 → 再按需取原图（本机有就本机给，本机没有就去云盘取）。

目录结构（不放在 data/ 里，那里是业务 JSON，归档脚本会整包打走）：

    <base>/files/<hid>/<id>.jpg      原图，1600 长边
    <base>/files/<hid>/<id>.t.jpg    缩略图，360 长边
    <base>/files/<hid>/<id>.json     元数据（nodeId/at/name/w/h/size）

一家一个目录，别的家连文件名都看不见。id 由前端生成（'ph' + 时间戳 + 随机），
这里严格校验字符集：这个 id 会直接拼进文件路径，不校验就是目录穿越。
"""
import base64
import binascii
import json
import os
import re

# 只允许这几种字符。前端生成的 id 形如 phm1abc2def，永远命中。
# 反过来，任何带 / 或 .. 的东西在这一关就被挡掉，不会走到 os.path.join。
ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,48}$")
HID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")

FILES_DIR = ""
DEFAULT_HID = "default"

# 单张原图（base64 之后）的上限。1600 边的 JPEG 实测 80–400KB，
# base64 涨 1/3，给到 8MB 是把「有人传了一张没压缩的整页 TIFF」也兜住。
MAX_B64 = 8 * 1024 * 1024


class BadRequest(Exception):
    pass


def init(base_dir):
    """base_dir 是 data/ 的上一级（= 服务端的 opt/workbench/）。"""
    global FILES_DIR
    FILES_DIR = os.path.join(base_dir, "files")


def dir_name(hid):
    """家 id → 目录名。最早那个家的 hid 是空串，给它一个固定名。"""
    h = str(hid or "")
    return h if HID_RE.match(h) else DEFAULT_HID


def hh_dir(hid):
    """一家一个目录。

    没调过 init 就直接抛：FILES_DIR 是空串时 os.path.join 会拼出相对路径，
    于是照片被写进「进程当前目录」——在手机上那是 chroot 根目录 /files，
    谁也不会去那里找，而每个调用都返回成功。这种错必须当场炸掉，不能静默。
    """
    if not FILES_DIR:
        raise RuntimeError("photostore 还没 init，不知道照片存哪")
    return os.path.join(FILES_DIR, dir_name(hid))


def _path(hid, fid, kind=""):
    """kind: '' 原图 / 't' 缩略图 / 'meta' 元数据"""
    if not ID_RE.match(str(fid or "")):
        return ""
    if kind == "meta":
        return os.path.join(hh_dir(hid), fid + ".json")
    if kind == "t":
        return os.path.join(hh_dir(hid), fid + ".t.jpg")
    return os.path.join(hh_dir(hid), fid + ".jpg")


def _b64(s, what):
    if not isinstance(s, str) or not s:
        raise BadRequest(what + " 是空的")
    if len(s) > MAX_B64:
        raise BadRequest(what + " 太大")
    try:
        return base64.b64decode(s, validate=False)
    except (binascii.Error, ValueError):
        raise BadRequest(what + " 不是合法的 base64")


def _atomic_write(path, data):
    """先写 .part 再改名：中途断电不会留下半张图，读的一侧永远看到完整文件。"""
    tmp = path + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def put(hid, meta, full_b64, thumb_b64):
    """存一张。返回落盘后的元数据。

    原图和缩略图分开两次写、都不改已有的另一份：只补一张缩略图的时候
    （老版本传过原图、这次补图）不该把原图冲掉。
    """
    fid = str(meta.get("id") or "")
    if not ID_RE.match(fid):
        raise BadRequest("id 不合法")

    os.makedirs(hh_dir(hid), exist_ok=True)
    size = 0
    full = _b64(full_b64, "原图") if full_b64 else b""
    if full:
        _atomic_write(_path(hid, fid), full)
        size = len(full)
    thumb = _b64(thumb_b64, "缩略图") if thumb_b64 else b""
    if thumb:
        _atomic_write(_path(hid, fid, "t"), thumb)

    rec = {
        "id": fid,
        "nodeId": str(meta.get("nodeId") or ""),
        "at": str(meta.get("at") or ""),
        "name": str(meta.get("name") or "报告单")[:120],
        "w": int(meta.get("w") or 0),
        "h": int(meta.get("h") or 0),
        "size": size or int(meta.get("size") or 0),
    }
    _atomic_write(_path(hid, fid, "meta"),
                  json.dumps(rec, ensure_ascii=False).encode("utf-8"))
    return rec


def listing(hid):
    """这家的全部照片元数据，按时间正序。

    不读图片内容，只读每张旁边那个小 json —— 一百多张也就几毫秒。
    """
    d = hh_dir(hid)
    out = []
    try:
        names = os.listdir(d)
    except OSError:
        return out
    for n in names:
        if not n.endswith(".json"):
            continue
        try:
            with open(os.path.join(d, n), "r", encoding="utf-8") as f:
                r = json.load(f)
            if isinstance(r, dict) and ID_RE.match(str(r.get("id") or "")):
                out.append(r)
        except Exception:  # noqa: BLE001 - 单个坏文件不该毁掉整张列表
            continue
    out.sort(key=lambda r: str(r.get("at") or ""))
    return out


def local_path(hid, fid, thumb=False):
    """本机上这张图在哪；没有返回空串。"""
    p = _path(hid, fid, "t" if thumb else "")
    if p and os.path.isfile(p):
        return p
    return ""


def has_meta(hid, fid):
    """这台服务器「有没有这张」。

    答案看的是元数据 sidecar，不是图片文件本身：原图可能被清掉（省空间），
    但「这张照片存在过」这件事必须还在。反过来，没有 sidecar 就是从来没有过
    —— 打错了 id、或者已经删了 —— 这种情况绝不能去云盘找，否则每个错误 id
    都要起两次 node 子进程、占住一个线程好几分钟。
    """
    p = _path(hid, fid, "meta")
    return bool(p) and os.path.isfile(p)


def read(hid, fid, thumb=False):
    p = local_path(hid, fid, thumb)
    if not p:
        return None
    with open(p, "rb") as f:
        return f.read()


def save_bytes(hid, fid, data, thumb=False):
    """把一份字节写进本机缓存。给「从云盘捞回来」那条冷路径用。

    冷照片取一次就该变热：下次同一张直接走本地文件，不再起 node 子进程。
    """
    if not ID_RE.match(str(fid or "")) or not data:
        return False
    os.makedirs(hh_dir(hid), exist_ok=True)
    p = _path(hid, fid, "t" if thumb else "")
    if not p:
        return False
    try:
        _atomic_write(p, data)
        return True
    except OSError:
        return False


def delete(hid, ids):
    """删掉这几张（原图 + 缩略图 + 元数据）。返回真删掉的张数。

    返回「张数」而不是「成功/失败」：删一张本来就不存在的照片不该报错，
    客户端重试时也不算失败。
    """
    n = 0
    for fid in ids:
        if not ID_RE.match(str(fid or "")):
            continue
        for kind in ("", "t", "meta"):
            p = _path(hid, fid, kind)
            if p and os.path.isfile(p):
                try:
                    os.remove(p)
                    if kind == "":
                        n += 1
                except OSError:
                    pass
    return n


def stats(hid):
    """这张相册有多大、几张。给状态接口用，也让人能自己判断该不该清。"""
    d = hh_dir(hid)
    total = 0
    count = 0
    try:
        for n in os.listdir(d):
            if n.endswith(".jpg"):
                try:
                    total += os.path.getsize(os.path.join(d, n))
                    if not n.endswith(".t.jpg"):
                        count += 1
                except OSError:
                    pass
    except OSError:
        pass
    return {"count": count, "bytes": total}

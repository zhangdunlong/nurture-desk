"""在手机本机上过一遍 /api/files 的四个接口，用完把测试数据删干净。

跑法（chroot 内）：python3 /opt/workbench/t-files.py
不连公网、不走隧道，只打 127.0.0.1:8800，排除网络因素。
"""
import base64
import json
import os
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8800"
DATA = "/opt/workbench/data"


def token():
    with open(os.path.join(DATA, "sessions.json"), "r", encoding="utf-8") as f:
        s = json.load(f)
    now = __import__("time").time()
    for k, v in (s.get("sessions") or {}).items():
        if float(v.get("exp") or 0) > now:
            return k, v.get("u")
    return "", ""


def call(path, body=None, raw=False):
    tok, _u = token()
    req = urllib.request.Request(BASE + path, method="POST" if body is not None else "GET")
    req.add_header("Authorization", "Bearer " + tok)
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, data=data, timeout=20) as r:
            b = r.read()
            return r.status, (b if raw else json.loads(b or b"{}"))
    except urllib.error.HTTPError as e:
        b = e.read()
        try:
            return e.code, json.loads(b or b"{}")
        except Exception:
            return e.code, b


tok, user = token()
print("登录态：", user or "（没找到有效会话，后面会全 401）")

# 一张 1x1 的真 JPEG。服务端不校验魔数，但用真图才能验证浏览器那头画得出来。
FULL = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a"
    "HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAA"
    "AAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/a"
    "AAwDAQACEQMRAD8AmAA="
)
b64 = base64.b64encode(FULL).decode()

code, d = call("/api/files/list")
print("1) list:", code, d if isinstance(d, dict) and not d.get("files") else str(d)[:120])
assert code == 200 and d.get("ok") is True, "list 不通"

fid = "phtest" + str(int(__import__("time").time()))[-6:]
code, d = call(
    "/api/files/put",
    {
        "meta": {"id": fid, "nodeId": "n-test", "at": "2026-12-11T10:45", "name": "验收用.jpg",
                 "w": 1, "h": 1, "size": len(FULL)},
        "full": b64,
        "thumb": b64,
    },
)
print("2) put:", code, d)
assert code == 200 and d.get("ok") is True, "put 失败"

code, got = call("/api/files/" + fid, raw=True)
print("3) get 原图:", code, len(got) if isinstance(got, bytes) else got, "字节（应与", len(FULL), "一致）")
assert code == 200 and got == FULL, "取回的字节和存进去的不一样"

code, got2 = call("/api/files/" + fid + "?t=1", raw=True)
print("4) get 缩略图:", code, len(got2) if isinstance(got2, bytes) else got2, "字节")
assert code == 200, "缩略图取不到"

code, d = call("/api/files/list")
n = len(d.get("files") or [])
print("5) list 里现在有", n, "张：", [x.get("id") for x in (d.get("files") or [])])

code, d = call("/api/files/del", {"ids": [fid, "不存在的id"]})
print("6) del:", code, d)
assert code == 200 and d.get("deleted") == 1, "删除计数不对"

code, d = call("/api/files/" + fid, raw=True)
print("7) 删完再取:", code, d if not isinstance(d, bytes) else len(d))
assert code == 404, "删掉了还能取到"

# 穿越与越权
code, d = call("/api/files/..%2f..%2fetc%2fpasswd", raw=True)
print("8) 目录穿越:", code)
assert code == 404, "穿越竟然没被挡"

code, d = call("/api/files/list")
print("9) 收尾 list:", code, "剩", len(d.get("files") or []), "张")
print("OK 全部通过")

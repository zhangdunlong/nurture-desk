"""在真机上验证「照片推到联通云盘 + 本机清掉还能取回来」。

这是「云盘当用户存储」这条链上唯一没被浏览器验收覆盖的一段：
浏览器到服务端通了，但服务端到云盘是 wocloud 子进程，参数写错只有真跑才知道。

全程可回滚：
  · 只建一张测试图（id 带 wbtest 前缀），推上去 → 验云端能看到 →
    删掉本机原图 → 从云端取回来 → 比对字节 → 两头都清干净。
  · 云端用的是新建的「育儿照片」目录，清理时只删这次建出来的子目录。
"""
import base64
import os
import subprocess
import sys

sys.path.insert(0, "/opt/workbench")
import cloudbridge as CB  # noqa: E402
import photostore as PS  # noqa: E402

FID = "wbtest" + str(int(__import__("time").time()))[-6:]
FULL = b"\xff\xd8\xff\xe0" + b"T" * 300 + b"\xff\xd9"
THUMB = b"\xff\xd8\xff\xe0" + b"t" * 40 + b"\xff\xd9"
CLOUD_JSON = []


def run(args, timeout=120):
    ok, out, err = CB._run(args, timeout)
    return ok, out, err


def ls(dir_id):
    ok, out, err = run(["ls", "--dir", str(dir_id), "--json", "--limit", "200"])
    if not ok:
        return None, err or out
    try:
        return __import__("json").loads(out), ""
    except Exception:
        return None, "不是 JSON：" + out[:200]


def main():
    # 两个模块都要 init：photostore 不知道存哪的话会拼出相对路径，
    # 把测试图写进 chroot 根目录 /files —— 上一次就是这么翻的车。
    PS.init("/opt/workbench")
    CB.init("/opt/workbench/data")
    print("照片目录：", PS.FILES_DIR)
    print("云盘已登录：", CB.logged_in())
    if not CB.logged_in():
        print("SKIP 云盘没登录，没法测推送")
        return 1

    # 1. 造一张测试图，落到真实存储里（清理时会删掉）
    rec = PS.put(
        "",
        {"id": FID, "nodeId": "wbtest-node", "at": "2026-12-11T11:00", "name": "链路测试.jpg", "w": 8, "h": 8},
        base64.b64encode(FULL).decode(),
        base64.b64encode(THUMB).decode(),
    )
    print("1) 本机造了一张：", rec["id"], rec["size"], "字节")

    # 2. 推
    print("2) 推云盘（这一步会起 node 子进程，慢一点是正常的）…")
    st = CB.push_photos()
    print("   photoDir=", st.get("photoDir"), " photoFiles=", st.get("photoFiles"),
          " error=", repr(st.get("photoError")))
    if st.get("photoError"):
        return 1

    # 3. 验云端真有
    root = CB.ensure_photo_dir()
    sub = CB._child_dir(root, PS.dir_name(""))
    print("3) 云端目录：育儿照片 id=", root, " 家子目录 id=", sub or "（没找到）")
    doc, err = ls(sub) if sub else (None, "没有子目录")
    names = [str(e.get("name")) for e in CB._entries(doc)] if doc else []
    print("   云端文件：", names, err)
    if FID + ".jpg" not in names:
        print("FAIL 云端没有这张")
        return 1
    print("   OK 云端看得到", FID + ".jpg")

    # 4. 删掉本机原图与缩略图，只留元数据 —— 模拟「手机上省空间」
    for kind in ("", "t"):
        p = PS._path("", FID, kind)
        if os.path.isfile(p):
            os.remove(p)
    print("4) 本机原图已删（只剩元数据），read() 现在返回：", PS.read("", FID))

    # 5. 从云端取回来
    print("5) 从云端取…")
    got = CB.fetch_photo("", FID, False)
    print("   取回", len(got) if got else 0, "字节；本机现在有文件了：", bool(PS.local_path("", FID)))
    okbytes = got == FULL
    print("   OK 字节一致" if okbytes else "   FAIL 字节不一致")
    got2 = CB.fetch_photo("", FID, True)
    print("   缩略图取回", len(got2) if got2 else 0, "字节（应", len(THUMB), "）")

    # 6. 清理：本机 + 云端子目录
    PS.delete("", [FID])
    print("6) 本机清掉，剩下：", PS.listing(""))
    if sub:
        ok, out, err = run(["rm", sub, "--dir", "--recursive", "--yes"], 120)
        print("   云端删子目录：", "OK" if ok else ("FAIL " + (err or out)[:160]))
    print("DONE")
    return 0 if okbytes else 1


sys.exit(main())

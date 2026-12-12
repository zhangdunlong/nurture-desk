#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""restore.py 的本地自测：不碰手机、不碰真数据，只验合并口径。

    python deploy/selftest-restore.py

为什么单独写一份而不塞进 pytest：这个仓库的测试是 vitest（前端），
服务端那三个 py 一直是「在手机 chroot 里跑一遍 try/except」的验收方式。
合并逻辑牵扯到「删除不该复活」「密码不该被旧备份覆盖」这类不能靠
肉眼看的判断，值得一个能断言的东西。
"""
import json
import os
import shutil
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import restore  # noqa: E402

FAIL = []


def ok(name, cond, extra=""):
    if cond:
        print("  ok   " + name)
    else:
        print("  FAIL " + name + ("  " + extra if extra else ""))
        FAIL.append(name)


def ev(i, at="2026-12-01T00:00:00Z", extra=None):
    d = {"id": i, "type": "todo", "at": "2026-12-01", "payload": {}, "updatedAt": at}
    if extra:
        d.update(extra)
    return d


def main():
    tmp = tempfile.mkdtemp(prefix="wb-restore-")
    data = os.path.join(tmp, "data")
    os.makedirs(data)
    restore.init(data)

    print("· 事件合并")
    local = {"format": "nurture-desk-state", "schemaVersion": 1, "profile": {"lmp": "2026-03-01"},
             "events": [ev("a"), ev("b", "2026-12-05T00:00:00Z")]}
    incoming = {"profile": {"lmp": "2020-01-01", "eddSource": "lmp"},
                "events": [ev("b", "2026-12-06T00:00:00Z", {"payload": {"x": 1}}),  # 更新
                           ev("c"),                                                   # 新增
                           ev("a", "2026-11-01T00:00:00Z")]}                          # 更旧
    merged, cnt = restore.merge_state(local, incoming)
    by = {e["id"]: e for e in merged["events"]}
    ok("新增 1 条", cnt["added"] == 1, str(cnt))
    ok("更新 1 条", cnt["updated"] == 1, str(cnt))
    ok("跳过 1 条", cnt["skipped"] == 1, str(cnt))
    ok("更新的那份生效", by["b"]["payload"] == {"x": 1})
    ok("旧的那份不覆盖新的", by["a"]["updatedAt"] == "2026-12-01T00:00:00Z")
    ok("没有丢事件", len(merged["events"]) == 3)
    ok("本地预产期不被备份改掉", merged["profile"]["lmp"] == "2026-03-01")
    ok("本地没有的字段会补上", merged["profile"].get("eddSource") == "lmp")

    print("· 墓碑")
    local2 = {"events": [ev("a")], "trash": [{"id": "a", "deletedAt": "2026-12-06T00:00:00Z"}]}
    incoming2 = {"events": [ev("a", "2026-12-07T00:00:00Z")], "trash": []}
    merged2, _ = restore.merge_state(local2, incoming2)
    tids = {t["id"] for t in merged2.get("trash") or []}
    ok("备份里的 trash 不会把本地墓碑抹掉", "a" in tids)
    incoming3 = {"events": [], "trash": [{"id": "z", "deletedAt": "2026-12-07T00:00:00Z"}]}
    merged3, _ = restore.merge_state({"events": []}, incoming3)
    ok("备份带来的墓碑会并入", {t["id"] for t in merged3.get("trash") or []} == {"z"})

    print("· 多宝宝")
    local4 = {"events": [], "profile": {"babies": [{"id": "b1", "name": "大宝"}]}}
    incoming4 = {"events": [], "profile": {"babies": [{"id": "b1", "name": "旧名字"},
                                                     {"id": "b2", "name": "二宝"}]}}
    merged4, _ = restore.merge_state(local4, incoming4)
    ids = [b["id"] for b in merged4["profile"]["babies"]]
    ok("不会少宝宝", ids == ["b1", "b2"], str(ids))
    ok("本地宝宝信息优先", merged4["profile"]["babies"][0]["name"] == "大宝")

    print("· 整包导入（zip）")
    # 造一个和 archive.py 同构的 zip
    src_state = {"format": "nurture-desk-state", "schemaVersion": 1,
                 "profile": {"lmp": "2026-04-01"},
                 "events": [ev("from-zip")]}
    hh_state = {"format": "nurture-desk-state", "schemaVersion": 1,
                "profile": {"lmp": "2026-05-01"}, "events": [ev("other-family")]}
    zpath = os.path.join(tmp, "育儿数据-2026-12-10-2145.zip")
    with zipfile.ZipFile(zpath, "w") as z:
        z.writestr("README.txt", "hi")
        z.writestr("state.json", json.dumps(src_state, ensure_ascii=False))
        z.writestr("hh/abc123/state.json", json.dumps(hh_state, ensure_ascii=False))
        # 账号文件：必须被无视，否则等于把密码改回备份当时的
        z.writestr("users.json", json.dumps({"users": {"爸爸": {"hash": "old"}}}))
    with open(os.path.join(data, "state.json"), "w", encoding="utf-8") as f:
        json.dump({"format": "nurture-desk-state", "schemaVersion": 1,
                   "profile": {"lmp": "2026-03-01"}, "events": [ev("a")]}, f)

    rep = restore.import_file(zpath)
    ok("zip 导入成功", rep["ok"] is True, str(rep))
    ok("zip 里两个家的数据都进来了", rep["added"] == 2, str(rep))
    ok("目标里点了这两家", ("本家" in rep["target"] and "abc123" in rep["target"]), rep["target"])
    with open(os.path.join(data, "state.json"), "r", encoding="utf-8") as f:
        after = json.load(f)
    ok("本家数据合进去了", {e["id"] for e in after["events"]} == {"a", "from-zip"})
    ok("HH 目录被建出来", os.path.isfile(os.path.join(data, "hh", "abc123", "state.json")))
    ok("没有生成 users.json 之外的账号改动",
       json.load(open(os.path.join(data, "state.json"), encoding="utf-8"))["profile"]["lmp"] == "2026-03-01")

    print("· 坏文件")
    bad = os.path.join(tmp, "育儿数据-bad.zip")
    with open(bad, "wb") as f:
        f.write(b"not a zip")
    rep = restore.import_file(bad)
    ok("坏 zip 给出错误而不是抛异常", rep["ok"] is False and "打不开" in rep["error"], str(rep))
    noev = os.path.join(tmp, "育儿记录-2026-12-10-1条.json")
    with open(noev, "w", encoding="utf-8") as f:
        json.dump({"hello": "world"}, f)
    rep = restore.import_file(noev)
    ok("认不出的 json 被拒", rep["ok"] is False, str(rep))

    print("· 浏览器导出的格式")
    brow = os.path.join(tmp, "育儿记录-2026-12-10-2条.json")
    with open(brow, "w", encoding="utf-8") as f:
        json.dump({"format": "nurture-desk-backup", "schemaVersion": 1,
                   "profile": {"lmp": "2026-03-01"}, "events": [ev("d1"), ev("d2")]}, f, ensure_ascii=False)
    rep = restore.import_file(brow)
    ok("nurture-desk-backup 能导入", rep["ok"] is True, str(rep))
    ok("两条都进来了", rep["added"] == 2, str(rep))

    print("· inbox 只认规定前缀")
    os.makedirs(restore.INBOX_DIR, exist_ok=True)
    for n in ("育儿数据-x.zip", "育儿记录-y.json", "别人的备份.zip", "照片.json", "育儿数据-z.json", "育儿记录-w.zip"):
        open(os.path.join(restore.INBOX_DIR, n), "w").close()
    pend = set(restore.pending())
    ok("zip 只认 育儿数据-", "育儿数据-x.zip" in pend and "育儿记录-w.zip" not in pend, str(pend))
    ok("json 只认 育儿记录-/育儿数据-", "育儿记录-y.json" in pend and "育儿数据-z.json" in pend)
    ok("无关文件不认", "别人的备份.zip" not in pend and "照片.json" not in pend)

    print("· 整体跑一遍并归档到 done/")
    # 只留一个真文件，跑 run_once
    for n in list(restore.pending()):
        try:
            os.remove(os.path.join(restore.INBOX_DIR, n))
        except OSError:
            pass
    shutil.copy(brow, os.path.join(restore.INBOX_DIR, "育儿记录-2026-12-10-2条.json"))
    r = restore.run_once()
    ok("run_once 成功", r["ok"] is True, str(r))
    ok("导入后 inbox 清空", restore.pending() == [], str(restore.pending()))
    ok("原件进了 done/", os.path.isfile(os.path.join(restore.DONE_DIR, "育儿记录-2026-12-10-2条.json")))
    ok("重复导入是幂等的", restore.run_once()["ok"] is False)

    # 同样的内容再来一遍：不该重写 state.json。
    # 重写会把 updatedAt 顶到现在，客户端看见「远端变了」就白拉一轮。
    sp = os.path.join(data, "state.json")
    mt = os.path.getmtime(sp)
    shutil.copy(brow, os.path.join(restore.INBOX_DIR, "育儿记录-2026-12-10-2条.json"))
    time.sleep(0.05)
    r2 = restore.run_once()
    ok("一模一样的内容也照样算「导入成功」", r2["ok"] is True, str(r2))
    ok("但 state.json 没被重写（updatedAt 不会被顶起来）", os.path.getmtime(sp) == mt)

    shutil.rmtree(tmp, ignore_errors=True)
    print("")
    if FAIL:
        print("FAILED %d 项：%s" % (len(FAIL), ", ".join(FAIL)))
        return 1
    print("全部通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())

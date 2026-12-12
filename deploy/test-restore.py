#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在手机 chroot 里验一遍下行通道（跑在 /opt/workbench 里）。

两个动作：
  1. 语义测试 —— 在临时目录里造数据，验「只增不删 / 墓碑不复活 /
     账号文件不导入」。不碰线上数据。
  2. 真实往返 —— 把 archive/ 里最新那份**真归档**当成本地库的一份
     「云盘下载」,丢进 inbox/ 跑一次。

第 2 步的期望结果是「全是跳过」：那份归档正是从这份库打出去的，
id 全对得上、updatedAt 也一样。如果它报了新增，说明合并口径有问题；
如果它把数据改坏了，这个脚本就敢在真数据上跑吗 —— 敢，因为
merge_state() 只增不删，跳过的那些一个字节都没动。

    chroot <R> /usr/bin/python3 /tmp/test-restore.py
"""
import glob
import json
import os
import shutil
import sys
import tempfile
import zipfile

sys.path.insert(0, "/opt/workbench")
import restore  # noqa: E402

DATA = "/opt/workbench/data"
ARCHIVE = "/opt/workbench/archive"
FAIL = []


def ok(name, cond, extra=""):
    print(("  ok   " if cond else "  FAIL ") + name + (("  " + str(extra)) if extra else ""))
    if not cond:
        FAIL.append(name)


def ev(i, at="2026-12-01T00:00:00Z"):
    return {"id": i, "type": "todo", "at": "2026-12-01", "payload": {}, "updatedAt": at}


def part1():
    tmp = tempfile.mkdtemp(prefix="rt-")
    d = os.path.join(tmp, "data")
    os.makedirs(d)
    restore.init(d)
    local = {"format": "nurture-desk-state", "schemaVersion": 1,
             "profile": {"lmp": "2026-03-01"}, "events": [ev("a"), ev("b", "2026-12-05T00:00:00Z")],
             "trash": [{"id": "gone", "deletedAt": "2026-12-06T00:00:00Z"}]}
    incoming = {"profile": {"lmp": "2020-01-01"},
                "events": [ev("b", "2026-12-06T00:00:00Z"), ev("c"), ev("a", "2026-11-01T00:00:00Z")],
                "trash": []}
    m, c = restore.merge_state(local, incoming)
    ok("只增不删：老记录还在", {e["id"] for e in m["events"]} == {"a", "b", "c"})
    ok("更新取新的一份", c["updated"] == 1 and c["skipped"] == 1, c)
    ok("预产期不被旧备份改掉", m["profile"]["lmp"] == "2026-03-01")
    ok("本地墓碑不被抹掉", [t["id"] for t in m.get("trash") or []] == ["gone"])

    # 账号文件必须被无视
    z = os.path.join(tmp, "育儿数据-1999-01-01-0000.zip")
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("state.json", json.dumps(incoming))
        zf.writestr("users.json", json.dumps({"users": {"爸爸": {"hash": "OLD"}}}))
    rep = restore.import_file(z)
    ok("zip 能导入", rep["ok"] is True, rep)
    ok("users.json 没被搬进来", not os.path.isfile(os.path.join(d, "users.json")))
    shutil.rmtree(tmp, ignore_errors=True)


def part2():
    names = sorted(glob.glob(os.path.join(ARCHIVE, "育儿数据-*.zip")))
    if not names:
        ok("archive/ 里有归档可以试", False, "没有 zip，先跑一次归档")
        return
    src = names[-1]
    print("  用真归档：" + os.path.basename(src))
    restore.init(DATA)
    os.makedirs(restore.INBOX_DIR, exist_ok=True)

    with open(os.path.join(DATA, "state.json"), "r", encoding="utf-8") as f:
        before = json.load(f)

    dst = os.path.join(restore.INBOX_DIR, os.path.basename(src))
    shutil.copy(src, dst)
    ok("文件已投进 inbox", os.path.isfile(dst))

    rep = restore.run_once()
    ok("导入跑成功", rep.get("ok") is True, rep)
    ok("认得出是本家那份", "本家" in (rep.get("target") or ""), rep.get("target"))

    with open(os.path.join(DATA, "state.json"), "r", encoding="utf-8") as f:
        after = json.load(f)

    ok("条数没变（自己导入自己 = 幂等）", len(before["events"]) == len(after["events"]),
       "%d -> %d，added=%s updated=%s skipped=%s" % (
           len(before["events"]), len(after["events"]), rep.get("added"), rep.get("updated"), rep.get("skipped")))
    ok("一条记录都没被改", json.dumps(before["events"], sort_keys=True) == json.dumps(after["events"], sort_keys=True))
    ok("预产期还是本地那份", (after.get("profile") or {}).get("lmp") == (before.get("profile") or {}).get("lmp"))
    ok("导入后 inbox 清空", restore.pending() == [], restore.pending())
    ok("原件归到 done/", os.path.isfile(os.path.join(restore.DONE_DIR, os.path.basename(src))))

    # 收尾：done/ 里那份是我们自己造出来的测试件，删掉，别和真下载混在一起
    try:
        os.remove(os.path.join(restore.DONE_DIR, os.path.basename(src)))
    except OSError:
        pass
    print("  st = " + json.dumps(restore.status(), ensure_ascii=False)[:300])


print("== 1. 合并口径")
part1()
print("== 2. 真实往返")
part2()
print("")
if FAIL:
    print("FAILED %d 项：%s" % (len(FAIL), ", ".join(FAIL)))
    sys.exit(1)
print("全部通过")

# -*- coding: utf-8 -*-
"""定时任务入口：采集 → 落盘 → 推送。

Windows 任务计划调用 run.cmd，run.cmd 再调这里。
也可以手动跑：
    python run.py            # 采集并推送
    python run.py --dry      # 只采集，看结果不推送
    python run.py --push-only  # 不采集，把 out/news.json 重推一次
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import collector          # noqa: E402
import push as pusher     # noqa: E402

LOG = os.path.join(HERE, "out", "run.log")


def log(line):
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write("[%s] %s\n" % (stamp, line))
    except Exception:
        pass


def main():
    args = sys.argv[1:]
    dry = "--dry" in args
    push_only = "--push-only" in args

    t0 = time.time()
    if push_only:
        # pusher.main() 成功时返回 0 —— 别直接拿来当布尔用
        ok = pusher.main() == 0
        log("push-only: %s" % ("ok" if ok else "fail"))
        return 0 if ok else 1

    print("== 采集 %s ==" % time.strftime("%Y-%m-%d %H:%M"))
    payload = collector.run()
    st = payload["stats"]
    line = "抓取 %d → 相关 %d → 事件 %d（旧 %d / 无关 %d）" % (
        st["raw"], st["kept"], st["events"], st["droppedOld"], st["droppedIrrelevant"])
    print(line)
    bad = [s["name"] for s in st["sources"] if not s["ok"]]
    if bad:
        print("抓取失败的源：%s" % "、".join(bad))

    if dry:
        log("dry: " + line)
        return 0

    collector.save(payload)
    if not payload["items"]:
        # 一条都没采到时不要覆盖线上数据 —— 宁可让页面显示上次的内容，
        # 也不要因为某个源临时改版就把整个资讯页清空。
        print("本次没有可用条目，跳过推送，线上数据保持不变")
        log("skip push: 0 items")
        return 0

    ok = pusher.main() == 0
    log("%s | push=%s | 失败源=%s | %.1fs" % (line, "ok" if ok else "fail",
                                              ",".join(bad) or "-", time.time() - t0))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

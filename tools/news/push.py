# -*- coding: utf-8 -*-
"""把采集结果推送到服务端。

配置文件 config.json（与本文件同目录，不进版本库）：
    {
      "baseUrl": "https://app.example.com",
      "token": "服务端启动日志里 [news] 推送令牌 后面那串"
    }

令牌从哪来：手机/PC 上第一次启动 server.py 时会打印，同时落在服务端
data/news_token.txt 里。也可以用环境变量 WORKBENCH_NEWS_TOKEN 覆盖服务端的。
"""
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(HERE, "config.json")
PAYLOAD = os.path.join(HERE, "out", "news.json")

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE


def load_config():
    """优先级：环境变量 > config.json。环境变量主要给调试用，不改文件就能换目标。"""
    base = (os.environ.get("NEWS_BASE_URL") or "").strip()
    tok = (os.environ.get("NEWS_TOKEN") or "").strip()
    if base and tok:
        return {"baseUrl": base.rstrip("/"), "token": tok}
    if not os.path.isfile(CONFIG):
        return None
    try:
        with open(CONFIG, "r", encoding="utf-8") as f:
            c = json.load(f)
    except Exception as e:
        print("config.json 读不出来：%r" % (e,))
        return None
    if not c.get("baseUrl") or not c.get("token"):
        print("config.json 缺 baseUrl 或 token")
        return None
    c["baseUrl"] = c["baseUrl"].rstrip("/")
    return c


def push(cfg, payload_path=PAYLOAD, retry=3):
    if not os.path.isfile(payload_path):
        print("找不到采集结果：%s（先跑 run.py 采集）" % payload_path)
        return False
    with open(payload_path, "rb") as f:
        body = f.read()
    url = cfg["baseUrl"] + "/api/news/ingest"

    last = ""
    for i in range(retry):
        try:
            req = urllib.request.Request(url, data=body, method="POST", headers={
                "Content-Type": "application/json; charset=utf-8",
                "X-News-Token": cfg["token"],
                "User-Agent": "nurture-desk-news/1.0",
            })
            with urllib.request.urlopen(req, timeout=45, context=CTX) as r:
                txt = r.read().decode("utf-8", "ignore")
                d = json.loads(txt)
                print("推送成功：%d 条，生成时间 %s" % (d.get("items", 0), d.get("generatedAt", "")))
                return True
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "ignore")[:200]
            if e.code == 403:
                print("令牌不对（403）：%s" % detail)
                print("去服务端日志找 [news] 推送令牌，或看 data/news_token.txt")
                return False
            last = "HTTP %d %s" % (e.code, detail)
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, str(e)[:120])
        time.sleep(2 * (i + 1))
    print("推送失败（已重试 %d 次）：%s" % (retry, last))
    return False


def main():
    cfg = load_config()
    if not cfg:
        print("没有可用的 config.json。请在 %s 建一个：" % CONFIG)
        print(json.dumps({"baseUrl": "https://app.example.com",
                          "token": "<服务端启动日志里的推送令牌>"},
                         ensure_ascii=False, indent=2))
        return 2
    return 0 if push(cfg) else 1


if __name__ == "__main__":
    sys.exit(main())

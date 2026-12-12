#!/usr/bin/env python3
"""给隧道 ingress 加一条 bb-api 入口（页面放 CF Pages 后，API 仍回手机）。

为什么必须有这条：baobao.* 一旦绑到 CF Pages，DNS 上那个 CNAME 就从
cfargotunnel 改成 pages.dev 了，隧道里 baobao 那条 ingress 再也命中不到。
手机 8800 上还有 /api，纯 IPv4 的网络（绝大多数手机蜂窝网）只能靠隧道进来，
所以留 bb-api.* 专门给前端的链路表当 tunnel 兜底。

幂等：已存在就跳过，重复跑不会插两遍。
"""
import io
import os
import sys

CFG = os.environ.get("CFG", "/etc/cloudflared/dvm-config.yml")
# 域名从环境变量来，仓库里不放真实域名：
#   SITE_API_HOST    要新加的这条（API 兜底入口）
#   SITE_PRIMARY_HOST 已有的那条（作为插入锚点）
HOST = os.environ.get("SITE_API_HOST", "api.example.com")
ANCHOR_HOST = os.environ.get("SITE_PRIMARY_HOST", "app.example.com")
ANCHOR = "  - hostname: " + ANCHOR_HOST

BLOCK = """  # 育儿工作台 API 专用入口：
  # 页面由静态主机提供，数据仍在这台机器上（隧道回源）。
  # 前端链路表里必须去掉页面自己的域名（否则会走同源打到静态主机的 /api），
  # 换成 直连入口 + 这条隧道入口（纯 IPv4 的网络只能走隧道）。
  - hostname: %s
    service: http://127.0.0.1:8800
    originRequest:
      keepAliveTimeout: 10s

""" % HOST


def main():
    with io.open(CFG, encoding="utf-8") as f:
        s = f.read()

    if HOST in s:
        print("already present, nothing to do")
        return 0

    if ANCHOR not in s:
        print("anchor not found: %r" % ANCHOR)
        return 1

    s2 = s.replace(ANCHOR, BLOCK + ANCHOR, 1)
    if s2 == s:
        print("replace produced no change")
        return 1

    with io.open(CFG, "w", encoding="utf-8") as f:
        f.write(s2)

    print("patched: inserted %s before baobao rule" % HOST)
    return 0


if __name__ == "__main__":
    sys.exit(main())

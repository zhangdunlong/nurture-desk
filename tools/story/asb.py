#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非洲故事书（African Storybook）取数：给「译文绘本」备料。

为什么要有这个脚本：中文 + 开放授权 + 真人朗读的绘本全网只有 Storybooks Canada
那 40 本（详见 README「库不会变大的时候，界面怎么办」）。想要更多，只能拿
ASb 的英文绘本自己译 —— 他们的条款原文写着可以 "adapt and translate"，条件是
署名原作者、插画师与译者。

跑的时候只做一件事：把指定 id 的每页文字、署名、级别抓下来，落成一个 JSON，
留给人工（也就是我）翻译成简体中文，再写成 tools/story/asb-zh.json。
**运行期不依赖 ASb**：手机上抓取时只读这份译文 JSON，不联网取英文。

用法：
    python tools/story/asb.py --list 1 2      # 列出某几个级别的英文书目
    python tools/story/asb.py --dump 1784 37335 ...   # 抓这几本的英文原文
"""
import argparse
import html
import json
import os
import re
import sys
import time
import urllib.request

BASE = "https://africanstorybook.org"
CATALOG = BASE + "/lists/booklist.website.php"
VIEWER = BASE + "/newviewer/index.php?id=%s&bt=1&dual=false"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
ENGLISH = "1133"  # 书单里英文的语言 id，实测：669 个版本


def get(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _decode(s):
    """书单里的标题是按字节写的 HTML 实体（阿拉伯文会变成 &Oslash;&pound;…）。

    直接 html.unescape 只会得到一串 latin-1 字符，得再按 latin-1 → utf-8 转回来。
    转不动就原样返回：宁可标题难看，也不要整个列表炸掉。
    """
    t = html.unescape(s)
    try:
        return t.encode("latin-1").decode("utf-8")
    except Exception:
        return t


def catalog():
    """整份书单。约 1.5 MB、3300 多个版本，一次拿全。

    每条形如 {id, title, date, summary, author, people, lang, booktype, level}。
    这是网站自己在用的那个列表（lists/booklist.website.php），不是我们猜的接口。
    """
    raw = get(CATALOG, timeout=90).decode("utf-8", "ignore")
    out = []
    for it in re.findall(r"bookItemsWebsite\.push\(\{(.*?)\}\);", raw, re.S):
        def g(k):
            m = re.search(k + r':"(.*?)"', it)
            return m.group(1) if m else ""

        out.append(
            {
                "id": g("id"),
                "title": _decode(g("title")),
                "level": g("level"),
                "lang": g("lang"),
                "author": g("author").strip(),
                "people": g("people").strip(),
                "summary": _decode(g("summary")),
            }
        )
    return out


def book(bid):
    """抓一本的正文。

    走的是 reader 里那个 iframe（newviewer/index.php?id=…）：不用登录、不用 JS，
    正文与页码都在服务端渲染好的 HTML 里，正则就能拆。
    """
    s = get(VIEWER % bid).decode("utf-8", "ignore")

    def one(pat):
        m = re.search(pat, s, re.S)
        return html.unescape(m.group(1)).strip() if m else ""

    title = one(r'class="cover-title[^"]*">(.*?)<')
    author = one(r'class="cover-author">(.*?)<')
    artist = one(r'class="cover-artist">(.*?)<')
    lang = one(r'id="lang"[^>]*>(.*?)<')
    level = one(r'class="levelFont(\d)')[:1] or ""

    pages = []
    # 每页是 <image src="…/illustrations/pages/NNN.png"> … <p class="single-text">正文</p>
    for m in re.finditer(r'<p class="single-text[^"]*">(.*?)</p>', s, re.S):
        text = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
        text = re.sub(r"\s+", " ", text)
        if text:
            pages.append(text)
    imgs = re.findall(r'illustrations/pages/(\d+)\.png', s)

    return {
        "id": str(bid),
        "title": title,
        "lang": lang,
        "level": level,
        "author": author,
        "illustrator": artist,
        "pages": pages,
        "images": imgs[: len(pages)],
        "url": "%s/reader.php?id=%s" % (BASE, bid),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", nargs="*", help="列出这些级别的英文书目")
    ap.add_argument("--dump", nargs="*", help="抓这些 id 的英文原文")
    a = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)

    if a.list:
        rows = [r for r in catalog() if r["lang"] == ENGLISH and r["level"] in a.list]
        for r in sorted(rows, key=lambda x: (x["level"], x["title"])):
            print(r["level"], r["id"], r["title"])
        print("共 %d 本" % len(rows), file=sys.stderr)
        return

    if a.dump:
        out = []
        for i, bid in enumerate(a.dump):
            try:
                b = book(bid)
                out.append(b)
                print("[%d/%d] %s  %d 页" % (i + 1, len(a.dump), b["title"] or bid, len(b["pages"])), flush=True)
            except Exception as e:
                print("[%d/%d] %s 失败：%r" % (i + 1, len(a.dump), bid, e), flush=True)
            time.sleep(0.8)  # 别把人家服务器打疼
        p = os.path.join(OUT, "asb-raw.json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
        print("写入 " + p, flush=True)
        return

    ap.print_help()


if __name__ == "__main__":
    main()

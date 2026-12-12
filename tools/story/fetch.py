# -*- coding: utf-8 -*-
"""睡前故事 · 中文绘本抓取（Storybooks Canada / African Storybook 中文版）。

为什么选这个源（2026-12 实测，别的都死了）：
  · storyweaver.org.in   —— /api/v1/* 全 404，首页是空壳渲染，拿不到东西
  · api.bloomlibrary.org —— /v1/books 要 key，401
  · gutendex.com         —— 手机和 PC 都超时
  · zh.wikisource.org    —— 通，但「安徒生童話」搜出来全是买卖合同纠纷判决书，
                            能用的只有林紓那批文言旧译，念给孩子听不合适
  · 本站 /stories/zh/    —— 通，纯静态 HTML，正则就能拆，还带真人普通话朗读 mp3

授权：CC BY-NC 4.0（故事文本与插画），来源 African Storybook。
  非商业使用 + 署名。所以每条都带 author / illustrator / translator / reader，
  前端必须把署名显示出来，不能只显示标题。

口径：
  · 每篇是一本「绘本」，正文按页拆，一页一句 —— 这是给孩子跟读的节奏，
    不是把整篇拼成一段。拼成一段会丢掉「翻页」这个动作。
  · 只取 class 里带 def 的那一栏（def = 当前语言的正文），
    l1 / l2 是英文和法文，取了会把三种语言混在一起。
  · 级别来自 level1-txt / level2-txt 这类 class，用来对应到年龄段。

只用标准库：PC 和手机 chroot 里的 python3.10 都能直接跑。
"""
import html
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "out")
OUT_FILE = os.path.join(OUT_DIR, "stories.json")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

BASE = "https://storybookscanada.ca"
LANG = "zh"
LANG_NAME = "中文（普通话）"
LICENSE = "CC BY-NC 4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by-nc/4.0/"
CST = timezone(timedelta(hours=8))

TIMEOUT = 25
RETRY = 2
PAUSE = 0.6          # 篇与篇之间歇一下，别把人家静态站按出毛病


def log(msg):
    sys.stdout.write(str(msg) + "\n")
    sys.stdout.flush()


def get(path, timeout=TIMEOUT, retry=RETRY):
    url = path if path.startswith("http") else BASE + path
    last = None
    for i in range(retry + 1):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:            # 网络抖一下就重试，别整批失败
            last = e
            if i < retry:
                time.sleep(1.5 * (i + 1))
    raise RuntimeError("GET %s 失败：%r" % (url, last))


def text_of(frag):
    """去标签 + 解实体 + 收掉缩进换行。原文里每句前后都有制表符。"""
    s = re.sub(r"<br\s*/?>", "\n", frag)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = s.replace("\u00a0", " ").replace("\u3000", " ")
    return re.sub(r"\s+", " ", s).strip()


# ---------------- 列表 ----------------

def list_ids():
    """从 /stories/zh/ 拿全部篇目 id。

    页面里同一篇会出现两次（封面图 + 标题各一个链接），去重。
    level1 / level2 那种筛选页也长得像篇目链接，用四位数字 id 把它们筛掉。
    """
    body = get("/stories/%s/" % LANG)
    ids = []
    for m in re.finditer(r'href="/stories/%s/(\d{4})/?"' % LANG, body):
        if m.group(1) not in ids:
            ids.append(m.group(1))
    return ids


# ---------------- 单篇 ----------------

# 正文块：<div class="columns" id="text01"> … <div id="text02" class="columns"> …
BLOCK_RE = re.compile(r'<div[^>]*id="text(\d+)"[^>]*>')
# 正文：<div class="column … level2-txt def"><h3>\n\t我喜欢看书。\n\t</h3></div>
PAGE_RE = re.compile(
    r'class="[^"]*\blevel(\d)-txt\s+def"[^>]*>\s*<h3[^>]*>(.*?)</h3>', re.S)
AUDIO_RE = re.compile(r'<audio id="audio(\d+)"[^>]*src="([^"]+\.mp3)"')
CREDIT_RE = re.compile(
    r'data-tooltip="([^"]+)"><img[^>]*></span>\s*([^<]+)</h3>', re.S)


def parse_story(sid):
    body = get("/stories/%s/%s/" % (LANG, sid))

    title = ""
    m = re.search(r"<title>(.*?)\s*-\s*Storybooks Canada</title>", body, re.S)
    if m:
        title = text_of(m.group(1))
    if not title:
        m = re.search(r'<span class="def">(.*?)</span>', body, re.S)
        title = text_of(m.group(1)) if m else sid

    # 按 id="textNN" 切块，块内找 levelN-txt def —— 一页一句，保持顺序
    marks = [(m.start(), int(m.group(1))) for m in BLOCK_RE.finditer(body)]
    pages = []
    level = 0
    for i, (pos, num) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(body)
        chunk = body[pos:end]
        pm = PAGE_RE.search(chunk)
        if not pm:
            continue
        txt = text_of(pm.group(2))
        if not txt:
            continue
        lv = int(pm.group(1))
        if not level:
            level = lv
        pages.append({"n": num, "text": txt})

    # 音频按页号对齐；页号不连续的（缺 mp3）就留空，前端不显示喇叭
    audio = {}
    for m in AUDIO_RE.finditer(body):
        audio[int(m.group(1))] = m.group(2)
    for p in pages:
        a = audio.get(p["n"]) or ""
        p["audio"] = a if a.startswith("http") else (BASE + a if a else "")

    credits = {}
    label = {"Written by": "author", "Illustrated by": "illustrator",
             "Translated by": "translator", "Read by": "reader"}
    for m in CREDIT_RE.finditer(body):
        key = label.get(text_of(m.group(1)))
        val = text_of(m.group(2))
        if key and val and key not in credits:
            credits[key] = val

    chars = sum(len(p["text"]) for p in pages)
    return {
        "id": "sc-%s" % sid,
        "sid": sid,
        "title": title,
        "level": level,
        "pages": pages,
        "chars": chars,
        "credits": credits,
        "url": "%s/stories/%s/%s/" % (BASE, LANG, sid),
        # 出自哪一路：sc = Storybooks Canada 原版（有真人朗读），
        # asb = 我们译的 ASb 绘本（没有录音）。界面据此决定显示「听」还是「家长念」
        "src": "sc",
    }


# ---------------- 主流程 ----------------

def translated():
    """读人工译好的 ASb 绘本（asb-zh.json），拼成和抓来的一样的结构。

    为什么放在抓取里、而不是单独推一份文件：服务端每 12 小时重抓一次，
    重抓会整份覆盖 stories.json —— 译文要是独立文件，第二天就被抹掉了。
    所以译文必须在这条管线里合并进去，抓取跑一次，译文就在一次。

    译文文件缺失或单条坏掉**只跳过，不抛**：宁可少几本译文，
    也不能因为一个 JSON 手误让那 40 本原版绘本也抓不下来。
    """
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "asb-zh.json")
    if not os.path.exists(p):
        return [], {"name": "", "url": "", "license": "", "licenseUrl": "", "note": ""}
    try:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
    except Exception as e:
        log("[story] 译文文件读不动，跳过：%r" % (e,))
        return [], {}

    src = d.get("source") or {}
    out = []
    for b in d.get("books") or []:
        bid = str(b.get("id") or "").strip()
        title = (b.get("title") or "").strip()
        pages = [str(x).strip() for x in (b.get("pages") or []) if str(x).strip()]
        if not bid or not title or len(pages) < 2:
            log("[story] 译文条目不完整，跳过：%r" % (bid or title,))
            continue
        # sid 就是 ASb 的数字 id，不加前缀：服务端会把 sid 截到 8 个字符，
        # "asb-21896" 会变成 "asb-2189"，而 37335 与 37336 更会撞成同一个。
        # ASb 的 id 不带前导零，和我们 4 位的 sc sid（0052 这种）不会撞。
        if len(bid) > 8:
            log("[story] 译文 id 太长，跳过：%s" % bid)
            continue
        try:
            level = int(b.get("level") or 1)
        except Exception:
            level = 1
        level = min(5, max(1, level))
        texts = [{"n": i + 1, "text": t, "audio": ""} for i, t in enumerate(pages)]
        out.append(
            {
                "id": "asb-" + bid,
                "sid": bid,
                "title": title,
                "level": level,
                "pages": texts,
                "chars": sum(len(t["text"]) for t in texts),
                "credits": {
                    "author": (b.get("author") or "").strip(),
                    "illustrator": (b.get("illustrator") or "").strip(),
                    # 署名是授权的硬条件：没有译者一项，就等于没按 CC BY 用
                    "translator": (b.get("translator") or "育儿台").strip(),
                    "reader": "",
                },
                "url": (b.get("url") or "").strip(),
                "src": "asb",
            }
        )
    return out, src


def build(only=None):
    ids = list_ids()
    if only:
        ids = [i for i in ids if i in only]
    log("[story] %s 共 %d 篇" % (LANG_NAME, len(ids)))

    stories, bad = [], []
    for n, sid in enumerate(ids, 1):
        try:
            s = parse_story(sid)
            # 少于两页的不是绘本（有的是封面占位），丢掉
            if len(s["pages"]) < 2 or s["chars"] < 20:
                bad.append((sid, "页数 %d 字数 %d" % (len(s["pages"]), s["chars"])))
            else:
                stories.append(s)
                log("  [%2d/%d] %s  %d 页 %d 字  L%d" % (
                    n, len(ids), s["title"][:18], len(s["pages"]), s["chars"], s["level"]))
        except Exception as e:
            bad.append((sid, repr(e)))
            log("  [%2d/%d] %s 失败 %r" % (n, len(ids), sid, e))
        time.sleep(PAUSE)

    # 译文绘本并进来。顺序要紧：先并再排，否则译文永远排在最后
    # （它们是短文，按字数排该排在短的那一列）
    extra, asb_src = translated()
    if extra:
        log("[story] 并入译文绘本 %d 本（%d 字，无录音）" % (
            len(extra), sum(s["chars"] for s in extra)))
        stories.extend(extra)

    # 长一点的排前面：睡前挑故事时，短篇一屏能扫完，长篇才需要往下翻
    stories.sort(key=lambda x: (-x["chars"], x["sid"]))

    doc = {
        "format": "nurture-desk-stories",
        "schemaVersion": 1,
        "generatedAt": datetime.now(CST).strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "source": {
            "name": "Storybooks Canada",
            "url": "%s/stories/%s/" % (BASE, LANG),
            "lang": LANG,
            "langName": LANG_NAME,
            "license": LICENSE,
            "licenseUrl": LICENSE_URL,
            "note": "故事与插画来自 African Storybook，CC BY-NC 4.0，非商业使用并署名",
        },
        "sources": [
            {
                "name": "Storybooks Canada",
                "url": "%s/stories/%s/" % (BASE, LANG),
                "license": LICENSE,
                "note": "40 本原版绘本，每页带真人普通话朗读",
            },
            {
                "name": asb_src.get("name") or "African Storybook（译文）",
                "url": asb_src.get("url") or "https://africanstorybook.org/",
                "license": asb_src.get("license") or "CC BY 4.0",
                "note": asb_src.get("note") or "",
            },
        ] if extra else [
            {
                "name": "Storybooks Canada",
                "url": "%s/stories/%s/" % (BASE, LANG),
                "license": LICENSE,
                "note": "40 本原版绘本，每页带真人普通话朗读",
            }
        ],
        "stories": stories,
        "stats": {
            "total": len(stories),
            "translated": len(extra),
            "failed": len(bad),
            "chars": sum(s["chars"] for s in stories),
            "audio": sum(1 for s in stories for p in s["pages"] if p.get("audio")),
        },
    }
    if bad:
        doc["stats"]["failedDetail"] = [{"sid": a, "why": b} for a, b in bad]
    return doc


def main():
    only = None
    args = sys.argv[1:]
    if "--only" in args:
        only = set(args[args.index("--only") + 1].split(","))
    dry = "--dry" in args

    doc = build(only)
    st = doc["stats"]
    log("[story] 成功 %d 篇 / 失败 %d 篇 / 共 %d 字 / 音频 %d 段" % (
        st["total"], st["failed"], st["chars"], st["audio"]))
    if dry:
        log(json.dumps(doc["stories"][:1], ensure_ascii=False, indent=1)[:1200])
        return
    os.makedirs(OUT_DIR, exist_ok=True)
    tmp = OUT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT_FILE)
    log("[story] 写入 %s（%d 字节）" % (OUT_FILE, os.path.getsize(OUT_FILE)))


if __name__ == "__main__":
    main()

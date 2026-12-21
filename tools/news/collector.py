# -*- coding: utf-8 -*-
"""母婴资讯采集核心：抓取 → 解析 → 过滤 → 聚簇 → 打分 → 滚动库。

只用标准库。两头都能跑：
  · 手机端（主路径，2026-12-21 起）：服务端 server.py 每 8 小时在进程内调一次
    `run(seed_items=当前库)`，抓完直接写 data/news.json，不再依赖 PC 常开；
  · PC 端（备用通道）：`python collector.py` / `run.py`，需要人手推一版时用。

用法（一般通过 run.py 调用）：
    python collector.py            # 采集并写 out/news.json
    python collector.py --dry      # 只打印，不写文件
"""
import hashlib
import json
import os
import re
import ssl
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

import rule as F
import sources as S

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "out")
OUT_FILE = os.path.join(OUT_DIR, "news.json")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

MAX_ITEMS = 400          # 发给前端的条数上限，超出按热度截断
MAX_ALSO = 5             # 同一事件最多保留几个并行来源
TIMEOUT = 25
RETRY = 2

CST = timezone(timedelta(hours=8))


# ---------------- 网络 ----------------

def _ctx():
    # 国内的部委站点证书链经常不全，抓资讯不值得为此整个挂掉。
    # 这里只抓公开页面，不做任何写操作，关闭校验可以接受。
    c = ssl.create_default_context()
    c.check_hostname = False
    c.verify_mode = ssl.CERT_NONE
    return c


CTX = _ctx()


def fetch(url):
    last = None
    for i in range(RETRY):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
                "Referer": "/".join(url.split("/")[:3]) + "/",
            })
            with urllib.request.urlopen(req, timeout=TIMEOUT, context=CTX) as r:
                raw = r.read(1200000)
                ctype = r.headers.get("Content-Type", "")
                enc = ""
                m = re.search(r"charset=([\w-]+)", ctype, re.I)
                if m:
                    enc = m.group(1).lower()
            if raw[:2] == b"\x1f\x8b":
                import gzip
                raw = gzip.decompress(raw)
            for e in ([enc] if enc else []) + ["utf-8", "gb18030"]:
                try:
                    return raw.decode(e)
                except Exception:
                    continue
            return raw.decode("utf-8", "ignore")
        except Exception as e:  # 单次失败不致命，退避后重试
            last = e
            time.sleep(0.8 * (i + 1))
    raise last


# ---------------- 文本清洗 ----------------

def clean(s):
    if not s:
        return ""
    s = re.sub(r"<!\[CDATA\[|\]\]>", "", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = (s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
         .replace("&apos;", "'").replace("&nbsp;", " ").replace("&hellip;", "…")
         .replace("&mdash;", "—").replace("&ldquo;", "“").replace("&rdquo;", "”")
         .replace("&amp;", "&"))
    return re.sub(r"\s+", " ", s).strip()


def norm_title(t):
    """聚类用的标题归一化：只留中文、字母、数字。"""
    return re.sub(r"[^0-9A-Za-z\u4e00-\u9fa5]", "", t or "")


def item_id(url):
    key = re.sub(r"#.*$", "", url)
    key = re.sub(r"\?(utm_[^&]*|from=[^&]*|spm=[^&]*)(&.*)?$", "", key)
    return "n-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]


def canon_url(u, base):
    if not u:
        return ""
    if u.startswith("//"):
        u = "https:" + u
    elif u.startswith("/"):
        u = base.rstrip("/") + u
    elif not u.startswith("http"):
        u = base.rstrip("/") + "/" + u.lstrip("./")
    u = u.replace("http://", "https://", 1) if u.startswith("http://") else u
    return u.split("#")[0]


# ---------------- 日期 ----------------

def _to_date(dt):
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(CST).strftime("%Y-%m-%d")


def date_from_path(href):
    """从链接路径挖日期。两种常见形态：
        /2026/12/06/991727776.html      → 年/月/日
        /industryNews/2026/1126/515806.html → 年/月日（四位）
    """
    m = re.search(r"/(20\d{2})/(\d{2})/(\d{2})/", href)
    if m:
        y, mo, d = m.group(1), m.group(2), m.group(3)
        if 1 <= int(mo) <= 12 and 1 <= int(d) <= 31:
            return "%s-%s-%s" % (y, mo, d)
    m = re.search(r"/(20\d{2})/(\d{2})(\d{2})/", href)
    if m:
        y, mo, d = m.group(1), m.group(2), m.group(3)
        if 1 <= int(mo) <= 12 and 1 <= int(d) <= 31:
            return "%s-%s-%s" % (y, mo, d)
    return ""


def date_from_near(html, pos, span=500):
    seg = html[max(0, pos - span):pos + span]
    m = re.search(r"(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})", seg)
    if m:
        return "%s-%02d-%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    return ""


# ---------------- 解析器 ----------------

def parse_rss(src, text):
    out = []
    blocks = re.findall(r"<item[\s>][\s\S]*?</item>", text)
    is_atom = False
    if not blocks:
        blocks = re.findall(r"<entry[\s>][\s\S]*?</entry>", text)
        is_atom = True
    for b in blocks:
        t = re.search(r"<title[^>]*>([\s\S]*?)</title>", b)
        title = clean(t.group(1)) if t else ""
        if not title:
            continue
        link = ""
        lm = re.search(r"<link[^>]*href=\"([^\"]+)\"[^>]*/?>", b)
        if lm:
            link = lm.group(1)
        else:
            lm = re.search(r"<link>([\s\S]*?)</link>", b)
            if lm:
                link = clean(lm.group(1))
        if not link:
            gm = re.search(r"<guid[^>]*>(https?://[^<\s]+)</guid>", b)
            if gm:
                link = gm.group(1)
        desc = ""
        dm = re.search(r"<description>([\s\S]*?)</description>", b)
        if not dm:
            dm = re.search(r"<summary[^>]*>([\s\S]*?)</summary>", b)
        if dm:
            desc = clean(dm.group(1))
            if len(desc) > 220:
                desc = desc[:220].rstrip() + "…"
        # 日期：pubDate / dc:date / updated / published
        date = ""
        for pat in (r"<pubDate>([\s\S]*?)</pubDate>", r"<dc:date>([\s\S]*?)</dc:date>",
                    r"<published>([\s\S]*?)</published>", r"<updated>([\s\S]*?)</updated>"):
            mm = re.search(pat, b)
            if not mm:
                continue
            raw = clean(mm.group(1))
            try:
                date = _to_date(parsedate_to_datetime(raw))
                break
            except Exception:
                pass
            try:
                date = _to_date(datetime.fromisoformat(raw.replace("Z", "+00:00")))
                break
            except Exception:
                pass
        out.append({"title": title, "url": canon_url(link, src["home"]),
                    "summary": desc, "publishedAt": date})
    return out


def parse_html(src, text):
    out = []
    seen = set()
    for m in re.finditer(src["linkRe"], text):
        href, title = m.group(1), clean(m.group(2))
        if len(title) < 6 or len(title) > 90:
            continue
        url = canon_url(href, src.get("base") or src["home"])
        if url in seen:
            continue
        seen.add(url)
        date = ""
        if src.get("date_from") == "path":
            date = date_from_path(href)
        else:
            date = date_from_near(text, m.start())
        out.append({"title": title, "url": url, "summary": "", "publishedAt": date})
    return out


# ---------------- 聚类 ----------------

def bigrams(t):
    n = norm_title(t)
    if len(n) < 2:
        return set()
    return set(n[i:i + 2] for i in range(len(n) - 1))


def same_event(a, b):
    """同事件判定：字符二元组交集足够大，且标题长度不能差太远。"""
    na, nb = len(norm_title(a)), len(norm_title(b))
    if na == 0 or nb == 0:
        return False
    if abs(na - nb) > max(14, min(na, nb) * 0.8):
        return False
    ba, bb = bigrams(a), bigrams(b)
    if not ba or not bb:
        return False
    inter = len(ba & bb)
    need = max(4, int(min(len(ba), len(bb)) * 0.5))
    return inter >= need


def decay(published, today):
    if not published:
        return 0.15
    try:
        d = datetime.strptime(published, "%Y-%m-%d").replace(tzinfo=CST)
    except Exception:
        return 0.15
    age = (today - d).total_seconds() / 86400.0
    if age < 0:
        age = 0
    if age < 1:
        return 1.0
    if age < 3:
        return 0.7
    if age < 7:
        return 0.45
    if age < 30:
        return 0.25
    return 0.1


# ---------------- 主流程 ----------------

def load_old():
    try:
        with open(OUT_FILE, "r", encoding="utf-8") as f:
            d = json.load(f)
        return d.get("items") or []
    except Exception:
        return []


def run(verbose=True, seed_items=None):
    """抓取并聚簇，返回完整 payload（不写盘；写盘由调用方决定）。

    seed_items：滚动库的旧条目。PC 端不传，从 out/news.json 读；
    手机端由 server.py 把 data/news.json 里现有的条目传进来 ——
    服务端自己的库才是唯一真相，工具目录里那份 out/news.json 手机上并不存在。
    """
    today = datetime.now(CST).replace(hour=0, minute=0, second=0, microsecond=0)
    horizon = (today - timedelta(days=S.WINDOW_DAYS)).strftime("%Y-%m-%d")

    # 1) 并发抓取
    def one(src):
        try:
            text = fetch(src["url"])
            rows = parse_rss(src, text) if src["kind"] == "rss" else parse_html(src, text)
            return src, rows, ""
        except Exception as e:
            return src, [], "%s: %s" % (type(e).__name__, str(e)[:90])

    src_status, raw = [], []
    with ThreadPoolExecutor(max_workers=6) as ex:
        for src, rows, err in ex.map(one, S.SOURCES):
            src_status.append({"id": src["id"], "name": src["name"], "tier": src["tier"],
                               "ok": not err, "count": len(rows), "error": err})
            for r in rows:
                r["sourceId"] = src["id"]
                r["sourceName"] = src["name"]
            raw.extend(rows)

    if verbose:
        for s in src_status:
            print("  %-6s %-14s %s" % ("OK" if s["ok"] else "FAIL", s["name"],
                                       ("%d 条" % s["count"]) if s["ok"] else s["error"]))

    # 2) 过滤 + 去重
    by_url = {}
    dropped_old = dropped_irrelevant = 0
    dropped_sample = []      # 只用于日志：看清噪声长什么样，规则才好收紧
    for r in raw:
        if not r["url"] or not r["publishedAt"]:
            continue
        if r["publishedAt"] < horizon or r["publishedAt"] > (today + timedelta(days=1)).strftime("%Y-%m-%d"):
            dropped_old += 1
            continue
        keep, core, wide = F.is_relevant(r["title"], r.get("summary", ""))
        if not keep:
            dropped_irrelevant += 1
            if len(dropped_sample) < 15:
                dropped_sample.append(r["title"])
            continue
        cat, tags = F.classify(r["title"], r.get("summary", ""))
        iid = item_id(r["url"])
        rec = {
            "id": iid,
            "title": r["title"],
            "url": r["url"],
            "sourceId": r["sourceId"],
            "sourceName": r["sourceName"],
            "sourceTier": next((s["tier"] for s in S.SOURCES if s["id"] == r["sourceId"]), "media"),
            "sourceNote": next((s.get("note", "") for s in S.SOURCES if s["id"] == r["sourceId"]), ""),
            "publishedAt": r["publishedAt"],
            "summary": r.get("summary", ""),
            "category": cat,
            "tags": tags,
        }
        old = by_url.get(iid)
        if old is None:
            by_url[iid] = rec
        elif rec["publishedAt"] > old["publishedAt"]:
            by_url[iid] = rec   # 同一链接被多个源收录时，取信息更全/更新的一条

    # 被丢的标题打出来：规则收紧后最怕的不是漏，是误杀 —— 扫一眼就知道有没有错杀
    if verbose and dropped_sample:
        print("  闸门丢掉 %d 条，其中前 %d 条如下（核对是否误杀）:" % (dropped_irrelevant, len(dropped_sample)))
        for t in dropped_sample:
            print("    - " + t[:52])

    # 3) 标题级去重：同一篇稿子常被多个源转载，URL 不同但标题一字不差。
    #    这里按归一化标题收敛，保留信源等级最高、日期最新的那一条。
    order = {"official": 3, "media": 2, "vertical": 1}
    by_title = {}
    for iid, rec in by_url.items():
        key = norm_title(rec["title"])
        if len(key) < 6:
            by_title[iid] = rec
            continue
        cur = by_title.get(key)
        if cur is None:
            by_title[key] = rec
            continue
        better = (order.get(rec["sourceTier"], 0), rec["publishedAt"]) > \
                 (order.get(cur["sourceTier"], 0), cur["publishedAt"])
        if better:
            by_title[key] = rec
    by_url = {}
    for rec in by_title.values():
        by_url[rec["id"]] = rec

    # 4) 跟历史上的库合并（同 id 保留 firstSeenAt）
    old_items = seed_items if isinstance(seed_items, list) else load_old()
    first_seen = {o.get("id"): o.get("firstSeenAt") or o.get("publishedAt") for o in old_items if isinstance(o, dict)}
    for iid, rec in by_url.items():
        rec["firstSeenAt"] = first_seen.get(iid) or rec["publishedAt"]
    for o in old_items:
        if o.get("id") in by_url:
            continue
        if o.get("publishedAt", "") < horizon:
            continue
        # 旧条目也要重新过一遍闸门。
        # 库是滚动的、服务端又是全量覆盖，但「历史条目」这条分支原来直接放行 ——
        # 规则改紧之后，之前按老规则收进来的脏数据会一直赖在库里（最长 120 天），
        # 用户看到的还是旧结果。改成重判一次，规则收紧当天就生效。
        keep, _, _ = F.is_relevant(o.get("title", ""), o.get("summary", ""))
        if not keep:
            dropped_irrelevant += 1
            continue
        by_url[o["id"]] = o if o.get("firstSeenAt") else dict(o, firstSeenAt=o.get("publishedAt"))

    items = list(by_url.values())

    # 4) 聚簇：同事件合并，heat 按「独立来源数 × 信源权重 × 时间衰减」累加
    items.sort(key=lambda x: (x["publishedAt"], x["sourceTier"]), reverse=True)
    clusters = []            # [[主条目, ...被合并的]]
    for it in items:
        placed = False
        for c in clusters:
            head = c[0]
            if abs(int(it["publishedAt"].replace("-", "")) - int(head["publishedAt"].replace("-", ""))) > 10000:
                continue
            if it["sourceId"] == head["sourceId"]:
                continue
            if same_event(head["title"], it["title"]):
                c.append(it)
                placed = True
                break
        if not placed:
            clusters.append([it])

    for c in clusters:
        order = {"official": 3, "media": 2, "vertical": 1}
        c.sort(key=lambda x: (order.get(x["sourceTier"], 0), x["publishedAt"]), reverse=True)
        head = c[0]
        weights = {}
        for x in c:
            w = S.TIER_WEIGHT.get(x["sourceTier"], 1.0)
            dec = decay(x["publishedAt"], today)
            weights[x["sourceId"]] = w * dec   # 同一来源只算一次
        head["heat"] = round(sum(weights.values()), 2)
        head["sourceCount"] = len(weights)
        head["alsoIn"] = [{
            "sourceName": x["sourceName"], "sourceTier": x["sourceTier"],
            "url": x["url"], "publishedAt": x["publishedAt"],
        } for x in c[1:1 + MAX_ALSO]]
        head["_merged"] = True

    final = [c[0] for c in clusters]
    # 热度相同就按时间新的在前；再按分类顺序稳定排序
    final.sort(key=lambda x: (x["publishedAt"]), reverse=True)
    final.sort(key=lambda x: (-x["heat"], -int(x["publishedAt"].replace("-", ""))))

    for it in final:
        it.pop("_merged", None)

    payload = {
        "format": "nurture-desk-news",
        "schemaVersion": 1,
        "generatedAt": datetime.now(CST).strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "windowDays": S.WINDOW_DAYS,
        "stats": {
            "raw": len(raw),
            "kept": len(by_url),
            "events": len(final),
            "droppedOld": dropped_old,
            "droppedIrrelevant": dropped_irrelevant,
            "sources": src_status,
        },
        "items": final[:MAX_ITEMS],
    }
    return payload


def save(payload):
    os.makedirs(OUT_DIR, exist_ok=True)
    tmp = OUT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT_FILE)
    return OUT_FILE


if __name__ == "__main__":
    dry = "--dry" in sys.argv
    t0 = time.time()
    p = run()
    st = p["stats"]
    print("\n抓取 %d 条 → 相关 %d 条 → 事件 %d 条（丢弃旧 %d / 无关 %d），耗时 %.1fs"
          % (st["raw"], st["kept"], st["events"], st["droppedOld"],
             st["droppedIrrelevant"], time.time() - t0))
    if not dry:
        print("已写入", save(p))
    for it in p["items"][:10]:
        print("  [%s] %s  %s  heat=%s  %s" % (it["category"], it["publishedAt"],
                                              it["sourceName"], it["heat"], it["title"][:44]))

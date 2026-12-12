# -*- coding: utf-8 -*-
"""母婴资讯信源清单。

每加一个源，只需在这里追加一条，collector 不用改。
所有正则都是 Python raw string，直接照抄页面结构即可。

字段说明
  id        内部唯一标识，会写进每一条资讯的 sourceId，一旦发布不要改
  name      界面上显示的名字（短，≤8 字）
  tier      信源等级，决定热度权重：
              official  国家部委/其主管媒体/国际组织  权重 3
              media     主流媒体                       权重 2
              vertical  垂直育儿站                     权重 1
  note      一句话说明是谁办的（界面上作为溯源信息展示）
  home      站点首页，用于溯源跳转
  kind      rss  标准 RSS/Atom
            html 列表页，靠 linkRe 提取
  url       抓取地址
  linkRe    kind=html 时必填，必须有两个捕获组：组1=链接，组2=标题
  base      kind=html 时必填，相对链接的补全基址
  date_from kind=html 时用：path=从链接路径里挖日期，near=从链接附近文本里挖日期

抓不到的源不会让整次采集失败，只会在 sources 状态里记一笔 error，界面上不显示坏源。
"""

# 中新网 RSS 频道。实测 jk/edu/society/life/china 都是实时更新的
CNEWS = "https://www.chinanews.com.cn/rss/%s.xml"

SOURCES = [
    # ---------------- 官方 / 国际组织 ----------------
    {
        "id": "jkb",
        "name": "健康报",
        "tier": "official",
        "note": "国家卫生健康委主管",
        "home": "https://www.jkb.com.cn/",
        "kind": "html",
        "url": "https://www.jkb.com.cn/news/",
        # 文章链接形如 /industryNews/2026/1126/515806.html，日期就在路径里
        "linkRe": r'<a[^>]+href="(/[A-Za-z]+/\d{4}/\d{4}/\d+\.html)"[^>]*>([\s\S]{1,200}?)</a>',
        "base": "https://www.jkb.com.cn",
        "date_from": "path",
    },
    {
        "id": "un-zh",
        "name": "联合国新闻",
        "tier": "official",
        "note": "联合国官方中文新闻",
        "home": "https://news.un.org/zh/",
        "kind": "rss",
        "url": "https://news.un.org/feed/subscribe/zh/news/all/rss.xml",
    },
    {
        "id": "cdc",
        "name": "美国CDC",
        "tier": "official",
        "note": "美国疾病控制与预防中心新闻室",
        "home": "https://www.cdc.gov/",
        "kind": "rss",
        "url": "https://tools.cdc.gov/api/v2/resources/media/316422.rss",
    },
    # ---------------- 主流媒体 ----------------
    # 中新网是实测下来唯一「稳定更新 + 有 pubDate」的中文综合源。
    # 单个频道母婴密度都不高（每 30 条里 0~3 条），靠多频道叠加才有量，
    # 所以这里把教育/社会/生活/法治/财经/国内一起拉，再交给关键词闸门筛。
    {
        "id": "cnews-edu",
        "name": "中新网·教育",
        "tier": "media",
        "note": "中国新闻网教育频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "edu",
    },
    {
        "id": "cnews-society",
        "name": "中新网·社会",
        "tier": "media",
        "note": "中国新闻网社会频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "society",
    },
    {
        "id": "cnews-life",
        "name": "中新网·生活",
        "tier": "media",
        "note": "中国新闻网生活频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "life",
    },
    {
        "id": "cnews-fz",
        "name": "中新网·法治",
        "tier": "media",
        "note": "中国新闻网法治频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "fz",
    },
    {
        "id": "cnews-finance",
        "name": "中新网·财经",
        "tier": "media",
        "note": "中国新闻网财经频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "finance",
    },
    {
        "id": "cnews-china",
        "name": "中新网·国内",
        "tier": "media",
        "note": "中国新闻网国内频道",
        "home": "https://www.chinanews.com.cn/",
        "kind": "rss",
        "url": CNEWS % "china",
    },
    {
        "id": "cnwomen",
        "name": "中国妇女报",
        "tier": "media",
        "note": "全国妇联主管",
        "home": "https://www.cnwomen.com.cn/",
        "kind": "html",
        "url": "https://www.cnwomen.com.cn/",
        # 文章链接形如 https://www.cnwomen.com.cn/2026/12/06/991727776.html
        "linkRe": r'<a[^>]+href="(https?://www\.cnwomen\.com\.cn/\d{4}/\d{2}/\d{2}/\d+\.html)"[^>]*>([\s\S]{1,200}?)</a>',
        "base": "https://www.cnwomen.com.cn",
        "date_from": "path",
    },
    # ---------------- 垂直育儿 ----------------
    {
        "id": "sina-baby",
        "name": "新浪育儿",
        "tier": "vertical",
        "note": "新浪亲子中心",
        "home": "https://baby.sina.com.cn/",
        "kind": "html",
        "url": "https://baby.sina.com.cn/",
        # 只取路径里带日期的，k.sina.com.cn/article_xxx 那种没有日期，一律不收
        "linkRe": r'<a[^>]+href="(https?://baby\.sina\.com\.cn/[a-z0-9/]*?/\d{4}-\d{2}-\d{2}/doc-[a-z0-9]+\.s?html)"[^>]*>([\s\S]{1,200}?)</a>',
        "base": "https://baby.sina.com.cn",
        "date_from": "path",
    },
    {
        "id": "sina-baby-health",
        "name": "新浪育儿·健康",
        "tier": "vertical",
        "note": "新浪亲子中心健康栏目",
        "home": "https://baby.sina.com.cn/health/",
        "kind": "html",
        "url": "https://baby.sina.com.cn/health/",
        "linkRe": r'<a[^>]+href="(https?://baby\.sina\.com\.cn/[a-z0-9/]*?/\d{4}-\d{2}-\d{2}/doc-[a-z0-9]+\.s?html)"[^>]*>([\s\S]{1,200}?)</a>',
        "base": "https://baby.sina.com.cn",
        "date_from": "path",
    },
]

# 只保留最近 N 天内发布的条目（滚动库上限由 collector 的 KEEP_DAYS 控制）
WINDOW_DAYS = 120

# 各等级权重，用于算热度：heat = Σ(来源权重 × 时间衰减)
TIER_WEIGHT = {"official": 3.0, "media": 2.0, "vertical": 1.0}

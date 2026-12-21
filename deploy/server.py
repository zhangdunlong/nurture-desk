#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""育儿工作台：单文件、零第三方依赖。

监听 0.0.0.0:8800。静态资源从同目录 www/ 提供；
业务数据持久化到 data/state.json（手机文件系统），账号与会话在 data/users.json、data/sessions.json。

路由：
  /                       静态站点（www/）
  /healthz                探活
  /api/link/probe         链路探针（不鉴权、不读盘）：前端在直连和隧道之间选一条用
  /api/auth/status        是否已有账号（登录页判断「首次创建」还是「登录」）
  /api/auth/register      创建账号（首个账号免码；后续凭注册邀请码，kind=family 还要家庭码）
  /api/auth/login         登录，返回 token
  /api/auth/logout        注销当前 token
  /api/auth/me            当前用户 + 家庭
  /api/household          家庭成员列表 + 邀请码 + 数据概况
  /api/household/rotate   换家庭邀请码（仅 owner）
  /api/regcodes           注册邀请码清单（仅 owner，只列自己发的）
  /api/regcodes/new       生成一个注册邀请码（body: kind=family|new, maxUses=1..10）
  /api/regcodes/set       改一张码的邀请名额（body: code, maxUses=1..10，仅 owner）
  /api/state (GET/POST)   业务数据，必须登录；POST 写入时自动补 by 字段
  /api/news               母婴资讯（必须登录），手机本机每 8 小时自己抓（PC 推送保留为备用）
  /api/news/ingest        资讯推送入口（备用），凭 X-News-Token 鉴权，不校验登录
  /api/news/refresh       让手机立刻抓一次资讯（必须登录），后台线程跑，立即返回
  /api/stories            有声绘本库（必须登录）
  /api/stories/ingest     绘本推送入口，凭 X-Story-Token 鉴权，不校验登录
  /api/stories/refresh    让本机立刻抓一次（必须登录），后台线程跑，立即返回
  /api/backup/status      全量归档状态（仅服务器主人）
  /api/backup/run         立刻打一份全量归档（仅服务器主人，30 秒内只能一次）
  /api/files/list         这家的报告单照片清单（必须登录）
  /api/files/put          传一张报告单（必须登录，原图 + 缩略图 base64）
  /api/files/del          删几张报告单（必须登录）
  /api/files/<id>[?t=1]   取照片字节；t=1 要缩略图。本机没有就去云盘取

两种邀请码不是一回事：
  · 注册邀请码  8 位、服务端发放、可设名额 —— 控制「这张码还能让几个人开号」
  · 家庭邀请码  6 位、发起人持有、可换   —— 决定「加入哪一个家、和谁共享数据」

注册邀请码的「名额」（regcodes 记录里的 maxUses）：
  主人发码时可以指定这张码能邀请几个人（1–10，默认 1）。
  每成功注册一个人就消耗一格，用满即失效，记录仍然留着（谁用过都查得到）。
  老数据没有 maxUses 字段，一律按 1 次处理 —— 行为和加这个功能之前完全一致。

注册邀请码还分两种用途（regcodes 记录里的 kind）：
  · family → 加入发码人那个家，注册时同时要填 6 位家庭码
  · new    → 开一个全新的家，注册人自己当发起人，不用家庭码；
             这种名额只有服务器主人（最早那个家的发起人）能发

多家庭：
  users["users"][name]["hid"] 为空 = 最早那个家，业务数据仍在 data/state.json；
  其它 hid 各自落在 data/hh/<hid>/state.json，所以不同家之间互相看不到记录。

安全：
  - 密码 PBKDF2-HMAC-SHA256 + 每用户随机盐，绝不存明文
  - token = secrets.token_urlsafe(32)，session 落盘 30 天滑动续期
  - 登录失败按 IP 计数限速（5 次 → 锁 60 秒）
  - 静态文件不做鉴权（否则登录页自身都取不到）
  - 跨域按白名单（WORKBENCH_ALLOW_ORIGIN），不配就是不开跨域
仅使用标准库。
"""
import gzip
import hashlib
import hmac
import importlib.util
import json
import math
import mimetypes
import os
import posixpath
import re
import secrets
import socket
import sys
import tempfile
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 归档模块与 server.py 同目录，正常 import 就行；但有些启动方式
# （-c 载入、被别的脚本 refactor）不会把脚本目录放进 sys.path，
# 补一条省得「本地跑得好好的、手机上 import 就失败」。
_SELF_DIR = os.path.dirname(os.path.abspath(__file__))
if _SELF_DIR not in sys.path:
    sys.path.insert(0, _SELF_DIR)
import archive  # noqa: E402  （必须在 sys.path 补好之后）
import restore  # noqa: E402  （同上；云盘 → 本地库 的那半边）
import cloudbridge  # noqa: E402  （同上；真正跟云盘说话的那一层）
import photostore  # noqa: E402  （同上；产检报告照片的服务端那一份）

PORT = int(os.environ.get("WORKBENCH_PORT", "8800"))
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("WORKBENCH_ROOT") or os.path.join(BASE, "www")
DATA_DIR = os.environ.get("WORKBENCH_DATA") or os.path.join(BASE, "data")
DATA_FILE = os.path.join(DATA_DIR, "state.json")
USERS_FILE = os.path.join(DATA_DIR, "users.json")
SESS_FILE = os.path.join(DATA_DIR, "sessions.json")
NEWS_FILE = os.path.join(DATA_DIR, "news.json")
NEWS_TOKEN_FILE = os.path.join(DATA_DIR, "news_token.txt")
STORIES_FILE = os.path.join(DATA_DIR, "stories.json")
STORY_TOKEN_FILE = os.path.join(DATA_DIR, "story_token.txt")
# 两个抓取脚本都随服务端一起部署到手机，所以它们就在 server.py 旁边。
STORY_SRC = os.path.join(BASE, "tools", "story", "fetch.py")
NEWS_SRC = os.path.join(BASE, "tools", "news", "collector.py")
INDEX = "index.html"

STATE_LOCK = threading.Lock()
AUTH_LOCK = threading.Lock()
EMPTY_UI = {"family": {"overrides": {}, "updatedAt": ""}, "users": {}}
EMPTY_THEME = {"users": {}}
EMPTY_STATE = {"format": "nurture-desk-state", "schemaVersion": 1,
               "profile": None, "events": [], "ui": EMPTY_UI, "theme": EMPTY_THEME,
               "updatedAt": ""}

# 界面入口白名单：必须与前端 src/lib/layout/core.ts 的 LAYOUT_MODULES 同口径。
# 只存「可配置」的入口（工作台主栏目固定 + 红线/依据/来源/协作 受保护，不接受覆盖）。
LAYOUT_IDS = frozenset((
    "log", "knowledge",
    "birth", "birth-log", "birth-checkup", "birth-nanny", "birth-signals",
    "nb", "nb-feed", "nb-sleep", "nb-diaper", "nb-growth", "nb-care",
    "nb-check", "nb-shift", "nb-plan", "nb-know",
    "meal", "meal-plan", "meal-list",
    "growth", "growth-chart", "growth-mile", "growth-food", "growth-vac", "growth-know",
    "pick",
    "story", "story-all", "story-mine", "story-picture",
    "name",
    "tour", "metrics", "news",
))
LAYOUT_ROLES = frozenset(("", "general", "mom", "partner", "grandparent", "nanny"))
# 大分类（分组）顺序白名单：必须与前端 core.ts 的 REORDER_GROUPS 同口径。
# 工作台（主栏目）固定最前，不进白名单；可拖动的 10 组按任意排列保存。
LAYOUT_GROUPS = frozenset((
    "daily", "birth", "nb", "meal", "growth", "pick", "story", "name", "coop", "extra",
))
LAYOUT_MAX_OVERRIDES = 200
LAYOUT_MAX_GROUPS = 10
# 底部导航候选与槽位上下限：必须与前端 core.ts 的 NAV_CATALOG / NAV_MIN / NAV_MAX 同口径。
# 只收这 14 个候选（主栏目 + 阶段工具），至少 2 个、最多 5 个，且必须留「功能」或「我的」。
NAV_IDS = frozenset((
    "home", "timeline", "func", "knowledge", "me",
    "log", "birth", "nb", "meal", "growth", "pick", "story", "name", "coop",
))
NAV_MIN = 2
NAV_MAX = 5

# 主题与背景白名单：必须与前端 src/lib/theme/core.ts 的预设/校验同口径。
# 只收白名单里的预设 id、达标的自定义色和合法 data:image 背景图；其余一律丢弃。
THEME_BG_COLORS = {
    "default": "#fbf7f3", "rose": "#fdf1f4", "mint": "#eef7f1", "sky": "#eef4fa",
    "cream": "#fcf6e3", "lilac": "#f4f0fa", "sand": "#f3efe9",
}
THEME_ACCENT_COLORS = {
    "default": "#b4472b", "rose": "#b23a62", "indigo": "#3d55a5", "forest": "#2f6b4f",
    "plum": "#7a3f96", "teal": "#1f6a73", "cocoa": "#7a4a2a",
}
THEME_TEXT = "#2a1d18"
THEME_WHITE = "#ffffff"
THEME_DEFAULT_BG = "#fbf7f3"
THEME_DEFAULT_ACCENT = "#b4472b"
THEME_MIN_BG_CONTRAST = 7
THEME_MIN_ACCENT_CONTRAST = 4.5
THEME_IMAGE_MAX_CHARS = 900000
THEME_SCRIM_MAX = 80
THEME_BLUR_MAX = 16
THEME_DEFAULT_SCRIM = 30
THEME_MAX_USERS = 100
THEME_HEX_RE = re.compile(r"^#?([0-9a-f]{3}|[0-9a-f]{6})$")
THEME_IMAGE_RE = re.compile(r"data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}")

# 写入配额。前端一次只推增量（几条到几十条），5000 已经覆盖「批量导入整年账单」
# 这种极端用法；再往上就没有正当理由了 —— 一个登录用户拿 8MB 的 JSON
# 可以把这台手机的内存和磁盘一次写满，而它只有一颗能用的核心。
MAX_EVENTS_PER_POST = 5000
MAX_EVENTS_TOTAL = 50000

SESSION_TTL = 30 * 86400
# 新写入用的 PBKDF2 迭代数。老记录没有 rounds 字段，按 LEGACY 验；
# 登录成功时顺带按新值重算一次 —— 用户完全无感，库里的哈希逐步升级。
# 没直接上 OWASP 的 600k：这台手机的 CPU 只有一个能用的核心，
# 600k 会让每次登录多等小半秒，而强度主要来自「邀请码准入 + 失败限速」。
PBKDF2_ROUNDS = 260000
PBKDF2_ROUNDS_LEGACY = 120000
PW_MIN = 6
PW_MAX = 128
NAME_MIN, NAME_MAX = 2, 16

# 口令黑名单：只挡真正会被字典秒破的那一批。
# 刻意没把 PW_MIN 抬到 8 —— 这个应用的使用者是「一家人共用一台手机」，
# 强制长口令的结果往往是贴在冰箱上的便签。真正起作用的是
# 邀请码准入、按来源+账号的失败限速，以及下面的黑名单。
WEAK_PW = frozenset((
    "123456", "1234567", "12345678", "123456789", "1234567890",
    "000000", "111111", "11111111", "666666", "888888", "654321",
    "password", "passwd", "abc123", "abc1234", "abcd1234", "qwerty",
    "qwerty123", "1qaz2wsx", "iloveyou", "woaini", "5201314", "a123456",
))

FAILS = {}      # (来源, 用户名) -> (fail_count, locked_until)
FAILS_G = {}    # 来源 -> (fail_count, locked_until)  全站兜底
FAILS_LOCK = threading.Lock()
# 「读 users → 查名额 → 写 users」这一段不是原子的。不串行的话，
# 二十个并发注册会全部通过剩下 1 个名额的检查 —— 实测能超发 2.4 倍。
REG_LOCK = threading.Lock()

# 手动归档的节流：打包要压几 MB，这手机只有一个能用的核心，
# 连着点两下会把首屏请求也拖住。只记「上次是什么时候」，不排队。
_BACKUP_GATE = threading.Lock()
_LAST_BACKUP = [0.0]

# gzip 结果缓存：键是（路径, mtime, 大小）。这台手机 CPU 弱，
# 每次请求都重压 540KB 会明显拖慢，压一次留着就行。
GZIP_CACHE = {}
GZIP_LOCK = threading.Lock()
GZIP_KEEP = 8

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
# webp 不在老版本 python 的 mime 表里，会退化成 application/octet-stream。
# 桌面浏览器靠嗅探照样能显示，但个别 WebView 会直接放弃渲染 ——
# 表现就是「游客页那几张界面图不显示」，而同样的文件在 CF Pages 上是好的。
mimetypes.add_type("image/webp", ".webp")


# ---------------- 跨域 ----------------
# 网页挪到 Cloudflare 边缘、数据还留在这台手机上之后，前端与 API 不同源。
# 浏览器有两条规矩，缺一条全站就连不上后端：
#   1. 带 Authorization 头的请求会先发 OPTIONS 预检，预检不通过就一个字节都不发；
#   2. 响应里没有 Access-Control-Allow-Origin，读 body 时直接抛错。
# 所以下面这几个头是必需品，不是优化项。

def _allow_origins():
    """允许跨域访问的前端来源。

    格式：逗号分隔，可以写完整 origin，也可以写 `.example.com`
    表示放行该域下的任意子域（含未来新加的子域，不用回来改环境变量）。
    """
    raw = (os.environ.get("WORKBENCH_ALLOW_ORIGIN") or "").strip()
    if not raw:
        # 没配就当没有跨域需求：网页和数据同源的老部署一个字节都不用改
        return []
    out = []
    for seg in raw.split(","):
        s = seg.strip().rstrip("/")
        if s:
            out.append(s)
    return out


ALLOW_ORIGINS = _allow_origins()

# 安全响应头：统一在 _send 里补，静态页和 API 都吃得到。
# 为什么不只放在 Caddy 那层：手机 IPv6 直连不经过任何反代，那一份补不到。
# CF Pages 上的主站由 scripts/ship-cf.mjs 写 _headers，两处口径要一致。
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    # 这个应用不会被任何页面 iframe，直接禁掉，点击劫持就没有落点
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    # 前端有 boot-loader 这种内联脚本，script-src 只能保留 unsafe-inline；
    # 但 object-src / base-uri / frame-ancestors 收紧后，
    # 插件加载、<base> 劫持、被套框这三条路就断了。
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob: https:; "
        "media-src 'self' data: blob: https:; "
        "connect-src 'self' https:; "
        "font-src 'self' data:; "
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    ),
    # 只在 HTTPS 响应里被浏览器采纳，HTTP 直连会自动忽略，所以无条件发是安全的
    "Strict-Transport-Security": "max-age=31536000",
}


_DEV_HOSTS = ("127.0.0.1", "localhost", "[::1]")


def origin_allowed(origin):
    """Origin 是否在白名单里。

    除了主机名，还必须看协议：白名单里的生产域名一律只认 https。
    否则 `http://app.example.com` 也能拿到 ACAO，
    等于给「把前端降级到明文」留了一条现成的通道。
    明文 http 只放行本机开发（vite 跑在 127.0.0.1:5199）。
    """
    if not origin or not ALLOW_ORIGINS:
        return False
    origin = origin.strip().rstrip("/")
    if "://" not in origin:
        return False
    scheme = origin.split("://", 1)[0].lower()
    if scheme not in ("http", "https"):
        return False
    raw_host = origin.split("://", 1)[1].split("/", 1)[0].lower()
    if raw_host.startswith("["):
        host = raw_host.split("]", 1)[0] + "]"
    else:
        host = raw_host.split(":", 1)[0]
    if scheme == "http" and host not in _DEV_HOSTS:
        return False
    for a in ALLOW_ORIGINS:
        if a == "*":
            return True
        if a.startswith("."):
            # `.example.com` → 放行该父域下任意子域，任意端口
            if host.endswith(a) or host == a[1:]:
                return True
        elif a.lower() == origin.lower():
            return True
    return False


def now_ts():
    return int(time.time())



def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


# ---------------- 通用读写 ----------------

def _read_json(path, fallback):
    try:
        if not os.path.isfile(path):
            return dict(fallback)
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        if not isinstance(d, dict):
            return dict(fallback)
        return d
    except Exception:
        # 文件损坏也不让接口 500：降级为初始值
        return dict(fallback)


def _write_json(path, data):
    """原子写入：临时文件 + os.replace，掉电/并发都不会写坏。

    Windows 上 os.replace 偶发 WinError 5（目标文件被杀软/同步盘/索引器短暂占用），
    而这里写的是会话与账号文件，一次失败就等于登录 500。所以带退避重试；
    Linux（手机上的 chroot）不会触发，重试也不会多花时间。
    """
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        last = None
        for i in range(6):
            try:
                os.replace(tmp, path)
                break
            except OSError as e:
                last = e
                time.sleep(0.04 * (i + 1))
        else:
            raise last if last else OSError("replace failed")
        # users.json / sessions.json 里有口令哈希和仍然有效的 token，只给属主读。
        # mkstemp 建出来本来就是 0600，但 replace 之后显式再设一次更稳妥；
        # Windows 上没有 POSIX 权限语义，chmod 为空操作，不影响本地开发。
        try:
            os.chmod(path, 0o600)
        except Exception:
            pass
    except Exception:
        try:
            os.unlink(tmp)
        except Exception:
            pass
        raise


# ---------------- 业务数据 ----------------

def state_path(hid=""):
    """各家的业务数据分开存。

    hid 为空 = 这台服务器最早的那个家（升级前的数据），继续用 data/state.json，
    老数据一行都不用搬、也不用回滚；后来「新用户」开出来的家各自落在
    data/hh/<hid>/state.json，互相看不见。

    hid 会直接拼进路径，所以先过一遍白名单。正常值是服务端生成的
    `h` + 12 位 hex，但 users.json 一旦被改坏（或将来有新来源），
    `../../` 就等于把写入点挪到任意位置 —— 这层校验是白送的。
    """
    if not hid:
        return DATA_FILE
    safe = hid if re.match(r"^[A-Za-z0-9_-]{1,40}$", str(hid)) else "_invalid"
    return os.path.join(DATA_DIR, "hh", safe, "state.json")


def read_state(hid=""):
    d = _read_json(state_path(hid), EMPTY_STATE)
    if not isinstance(d.get("events"), list):
        return dict(EMPTY_STATE)
    if not isinstance(d.get("ui"), dict):
        # 老 state.json 没有 ui：读的时候补一个空的，不改写文件
        d = dict(d)
        d["ui"] = {"family": {"overrides": {}, "updatedAt": ""}, "users": {}}
    if not isinstance(d.get("theme"), dict):
        # 老 state.json 没有 theme：同样读时补空，不改写文件
        d = dict(d)
        d["theme"] = {"users": {}}
    return d


def _clean_layout_overrides(raw):
    """只收已知入口的 visible(bool) / order(数值)，其余键与非法值统统丢弃。"""
    out = {}
    if not isinstance(raw, dict):
        return out
    for k, v in raw.items():
        if len(out) >= LAYOUT_MAX_OVERRIDES:
            break
        if not isinstance(k, str) or k not in LAYOUT_IDS or not isinstance(v, dict):
            continue
        item = {}
        if isinstance(v.get("visible"), bool):
            item["visible"] = v["visible"]
        o = v.get("order")
        if isinstance(o, (int, float)) and not isinstance(o, bool):
            if o == o and abs(o) < 1e9:
                item["order"] = max(0, min(9999, int(round(o))))
        if item:
            out[k] = item
    return out


def _clean_layout_groups(raw):
    """分组顺序：只收白名单里的 10 个大分类，去重、保序、最多 10 个；其它一律丢弃。"""
    if not isinstance(raw, list):
        return []
    out = []
    for k in raw:
        if len(out) >= LAYOUT_MAX_GROUPS:
            break
        if isinstance(k, str) and k in LAYOUT_GROUPS and k not in out:
            out.append(k)
    return out


def _clean_nav(raw):
    """底部导航槽位：只收 14 个候选 id，去重保序、截到 5 个；不足 2 个或没有设置入口返回空。"""
    if not isinstance(raw, list):
        return []
    out = []
    for k in raw:
        if len(out) >= NAV_MAX:
            break
        if isinstance(k, str) and k in NAV_IDS and k not in out:
            out.append(k)
    if len(out) < NAV_MIN:
        return []
    if "func" not in out and "me" not in out:
        return []
    return out


def _clean_layout_scope(raw, with_role=False):
    """规整一个范围的覆盖；不是 dict 返回 None（不覆盖已有值）。"""
    if not isinstance(raw, dict):
        return None
    out = {
        "overrides": _clean_layout_overrides(raw.get("overrides")),
        "updatedAt": str(raw.get("updatedAt") or "")[:64],
    }
    groups = _clean_layout_groups(raw.get("groups"))
    if groups:
        out["groups"] = groups
    nav = _clean_nav(raw.get("nav"))
    if nav:
        out["nav"] = nav
    if with_role:
        r = raw.get("role", "")
        out["role"] = r if isinstance(r, str) and r in LAYOUT_ROLES else ""
    if isinstance(raw.get("by"), str) and raw.get("by"):
        out["by"] = raw["by"][:64]
    return out


def _merge_ui(current_raw, incoming_raw, name, is_owner, stamp):
    """界面布局合并：家庭布局（仅发起人写）与每用户覆盖（只认自己的）各自按 updatedAt 取新。

    为什么分两段而不是整块覆盖：发起人改了家庭布局、成员同时在改自己的显隐，
    两边推送的是同一份 ui 文档；整块覆盖会让后推的人把对方那半边冲掉。
    成员推送里的 family 段一律忽略，其他用户的条目也一律忽略（越权防护）。
    """
    cur = current_raw if isinstance(current_raw, dict) else {}
    cur_family_raw = cur.get("family") if isinstance(cur.get("family"), dict) else {}
    cur_family = _clean_layout_scope(cur_family_raw) or {"overrides": {}, "updatedAt": ""}
    cur_users_raw = cur.get("users") if isinstance(cur.get("users"), dict) else {}
    users = {}
    for uname, uval in cur_users_raw.items():
        if not isinstance(uname, str) or not uname or len(uname) > 64:
            continue
        sc = _clean_layout_scope(uval, with_role=True)
        if sc is not None:
            users[uname] = sc
    inc = incoming_raw if isinstance(incoming_raw, dict) else {}

    family = cur_family
    inc_family = inc.get("family")
    if is_owner and isinstance(inc_family, dict):
        nf = _clean_layout_scope(inc_family)
        if nf is not None:
            if not nf["updatedAt"]:
                nf["updatedAt"] = stamp
            cur_ts = str(cur_family.get("updatedAt") or "")
            inc_has = bool(nf["overrides"] or nf.get("groups") or nf.get("nav"))
            cur_has = bool(cur_family.get("overrides") or cur_family.get("groups") or cur_family.get("nav"))
            if (not cur_family_raw
                    or nf["updatedAt"] > cur_ts
                    or (nf["updatedAt"] == cur_ts and (inc_has or not cur_has))):
                nf["by"] = name
                family = nf

    inc_users = inc.get("users")
    if isinstance(inc_users, dict) and isinstance(inc_users.get(name), dict):
        nm = _clean_layout_scope(inc_users[name], with_role=True)
        if nm is not None:
            if not nm["updatedAt"]:
                nm["updatedAt"] = stamp
            old = users.get(name)
            if old is None or nm["updatedAt"] > str(old.get("updatedAt") or ""):
                nm["by"] = name
                users[name] = nm

    return {"family": family, "users": users}


def _theme_hex(raw):
    """#rgb / #rrggbb（可省 #、大小写随意）规整成小写 #rrggbb；不合法返回空串。"""
    if not isinstance(raw, str):
        return ""
    m = THEME_HEX_RE.match(raw.strip().lower())
    if not m:
        return ""
    h = m.group(1)
    if len(h) == 3:
        h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
    return "#" + h


def _theme_luminance(hex_color):
    h = hex_color[1:] if hex_color.startswith("#") else hex_color
    vals = []
    for i in (0, 2, 4):
        v = int(h[i:i + 2], 16) / 255.0
        vals.append(v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2]


def _theme_contrast(a, b):
    ca = _theme_hex(a)
    cb = _theme_hex(b)
    if not ca or not cb:
        return 0
    l1 = _theme_luminance(ca)
    l2 = _theme_luminance(cb)
    hi = max(l1, l2)
    lo = min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _theme_round(x):
    return int(math.floor(x + 0.5))


def _theme_scrim(raw, fallback):
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
        return fallback
    return max(0, min(THEME_SCRIM_MAX, _theme_round(raw)))


def _theme_blur(raw):
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
        return 0
    return max(0, min(THEME_BLUR_MAX, _theme_round(raw)))


def _clean_theme_image(raw):
    if not isinstance(raw, str) or not raw:
        return ""
    if len(raw) > THEME_IMAGE_MAX_CHARS:
        return ""
    if not THEME_IMAGE_RE.fullmatch(raw):
        return ""
    return raw


def _clean_theme_scope(raw):
    """规整一个账号的主题条目；不是 dict 返回 None（不覆盖已有值）。

    与前端 src/lib/theme/core.ts 的 cleanThemeScope 同口径：预设白名单 + 自定义色
    对比度校验 + 背景图长度/格式限制；「恢复默认」的墓碑（只有 updatedAt）也会保留。
    """
    if not isinstance(raw, dict):
        return None

    bg_id = "default"
    raw_bg = raw.get("bg")
    if isinstance(raw_bg, str) and (raw_bg == "custom" or raw_bg in THEME_BG_COLORS):
        bg_id = raw_bg
    bg_color = ""
    if bg_id == "custom":
        c = _theme_hex(raw.get("bgColor"))
        if c and _theme_contrast(c, THEME_TEXT) >= THEME_MIN_BG_CONTRAST:
            bg_color = c
        else:
            bg_id = "default"

    accent_id = "default"
    raw_accent = raw.get("accent")
    if isinstance(raw_accent, str) and (raw_accent == "custom" or raw_accent in THEME_ACCENT_COLORS):
        accent_id = raw_accent
    accent_color = ""
    if accent_id == "custom":
        c = _theme_hex(raw.get("accentColor"))
        if c and _theme_contrast(c, THEME_WHITE) >= THEME_MIN_ACCENT_CONTRAST:
            accent_color = c
        else:
            accent_id = "default"

    bg = bg_color if bg_id == "custom" else THEME_BG_COLORS.get(bg_id, THEME_DEFAULT_BG)
    accent = accent_color if accent_id == "custom" else THEME_ACCENT_COLORS.get(accent_id, THEME_DEFAULT_ACCENT)
    if _theme_contrast(accent, bg) < THEME_MIN_ACCENT_CONTRAST:
        accent_id = "default"
        accent_color = ""
        accent = THEME_DEFAULT_ACCENT
        if _theme_contrast(accent, bg) < THEME_MIN_ACCENT_CONTRAST:
            bg_id = "default"
            bg_color = ""
            bg = THEME_DEFAULT_BG

    out = {}
    if bg_id != "default":
        out["bg"] = bg_id
        if bg_id == "custom":
            out["bgColor"] = bg_color
    if accent_id != "default":
        out["accent"] = accent_id
        if accent_id == "custom":
            out["accentColor"] = accent_color
    image = _clean_theme_image(raw.get("image"))
    if image:
        out["image"] = image
        out["scrim"] = _theme_scrim(raw.get("scrim"), THEME_DEFAULT_SCRIM)
        out["blur"] = _theme_blur(raw.get("blur"))
    if isinstance(raw.get("updatedAt"), str) and raw.get("updatedAt"):
        out["updatedAt"] = raw["updatedAt"][:64]
    if isinstance(raw.get("by"), str) and raw.get("by"):
        out["by"] = raw["by"][:64]
    return out


def _merge_theme(current_raw, incoming_raw, name, stamp):
    """主题合并：只认调用者自己的条目，按 updatedAt 取新。

    主题是个人的：成员只写自己那一份，别人的条目/越权字段一律忽略。
    “恢复默认”留下一份只有 updatedAt 的空条目（墓碑），时间戳更新时同样覆盖旧主题。
    """
    cur = current_raw if isinstance(current_raw, dict) else {}
    cur_users_raw = cur.get("users") if isinstance(cur.get("users"), dict) else {}
    users = {}
    for uname, uval in cur_users_raw.items():
        if len(users) >= THEME_MAX_USERS:
            break
        if not isinstance(uname, str) or not uname or len(uname) > 64:
            continue
        sc = _clean_theme_scope(uval)
        if sc:
            users[uname] = sc

    inc = incoming_raw if isinstance(incoming_raw, dict) else {}
    inc_users = inc.get("users")
    if isinstance(inc_users, dict) and isinstance(inc_users.get(name), dict):
        nm = _clean_theme_scope(inc_users[name])
        if nm is not None:
            if not nm.get("updatedAt"):
                nm["updatedAt"] = stamp
            old = users.get(name)
            if old is None and len(users) >= THEME_MAX_USERS:
                return {"users": users}
            if old is None or nm["updatedAt"] > str(old.get("updatedAt") or ""):
                nm["by"] = name
                users[name] = nm

    return {"users": users}


def _state_for_client(st, name):
    """只把调用者自己的主题发回去。

    背景图一张就几百 KB，把家里其他账号的也塞进每次 GET /api/state 纯属浪费流量；
    别的账号的主题在他自己登录时自然会拿到。
    """
    if not isinstance(st, dict) or not isinstance(st.get("theme"), dict):
        return st
    users = st["theme"].get("users")
    own = users.get(name) if isinstance(users, dict) else None
    out = dict(st)
    out["theme"] = {"users": {name: own} if isinstance(own, dict) else {}}
    return out


def write_state(d, hid=""):
    if not isinstance(d, dict) or not isinstance(d.get("events"), list):
        raise ValueError("bad state")
    with STATE_LOCK:
        _write_json(state_path(hid), d)


# ---------------- 资讯 ----------------
#
# 2026-12-21 起主体路径改成**手机自己抓**（和绘本同一思路）：
# PC 不会一直开机，之前靠 PC 定时任务推到 /api/news/ingest，
# 电脑一关库就停在原地（实测停在 12-11）。手机实测 12 个源并发抓一遍
# 约 16 秒、原始 ~770 条，完全撑得住，所以搬进手机 chroot 定时跑。
# PC 的采集器与 /api/news/ingest 继续保留：改过滤规则后可手动推一版。
#
# 推送凭据是一个长期令牌，首次启动自动生成到 data/news_token.txt，
# 也可以用环境变量 WORKBENCH_NEWS_TOKEN 覆盖。它只用于推送接口，
# 与用户登录态完全隔离 —— 泄露了也拿不到任何家庭数据。

NEWS_EMPTY = {
    "format": "nurture-desk-news", "schemaVersion": 1,
    "generatedAt": "", "items": [], "stats": {},
}
NEWS_LOCK = threading.Lock()
NEWS_JOB = {"running": False, "startedAt": "", "lastError": "", "lastTotal": 0, "lastAt": ""}
NEWS_HOURS = float(os.environ.get("WORKBENCH_NEWS_HOURS", "8"))


def news_token():
    env = (os.environ.get("WORKBENCH_NEWS_TOKEN") or "").strip()
    if env:
        return env
    try:
        if os.path.isfile(NEWS_TOKEN_FILE):
            with open(NEWS_TOKEN_FILE, "r", encoding="utf-8") as f:
                t = f.read().strip()
            if t:
                return t
    except Exception:
        pass
    t = secrets.token_urlsafe(24)
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(NEWS_TOKEN_FILE, "w", encoding="utf-8") as f:
            f.write(t)
        try:
            os.chmod(NEWS_TOKEN_FILE, 0o600)
        except Exception:
            pass
    except Exception:
        pass
    return t


def read_news():
    d = _read_json(NEWS_FILE, NEWS_EMPTY)
    if not isinstance(d.get("items"), list):
        return dict(NEWS_EMPTY)
    return d


def write_news(d):
    if not isinstance(d, dict) or not isinstance(d.get("items"), list):
        raise ValueError("bad news payload")
    with NEWS_LOCK:
        _write_json(NEWS_FILE, d)


def _clean_news(items):
    """最低限度的形状校验：前端拿到的每条都至少要有标题和链接，
    否则整条丢弃，避免一条坏数据把整页渲染搞崩。PC 推送与手机自抓共用。"""
    clean = []
    for it in items[:800]:
        if not isinstance(it, dict):
            continue
        title = str(it.get("title", "")).strip()
        url = str(it.get("url", "")).strip()
        if not title or not url.startswith("http"):
            continue
        it = dict(it)
        it["title"] = title[:200]
        it["url"] = url[:500]
        clean.append(it)
    return clean


def run_news_fetch():
    """跑一次资讯采集并写 data/news.json。返回条数。失败抛异常，不写坏库。

    与绘本同一条底线：抓回 0 条不覆盖旧库 —— 没网、源站集体改版时把旧内容
    清掉，用户第二天打开就是白页；宁可继续显示上次的快照。
    旧条目从当前库读出来当滚动种子（保留 firstSeenAt），不是从工具目录读。
    """
    if not os.path.isfile(NEWS_SRC):
        raise RuntimeError("找不到抓取脚本 %s" % NEWS_SRC)
    src_dir = os.path.dirname(NEWS_SRC)
    spec = importlib.util.spec_from_file_location("wb_news_collector", NEWS_SRC)
    if spec is None or spec.loader is None:
        raise RuntimeError("抓取脚本无法加载 %s" % NEWS_SRC)
    mod = importlib.util.module_from_spec(spec)
    # collector.py 内部是 `import rule` / `import sources`（与 PC 端同目录）：
    # 把工具目录临时放到 sys.path 最前面，跑完还原，别污染服务端自己的导入。
    # 同时先把 sys.modules 里的 rule / sources 挪开再跑：它们是按模块名缓存的，
    # 不挪的话换上新的规则文件后下一次抓取仍用内存里的旧规则，非要重启才生效。
    old_path = list(sys.path)
    stash = {}
    for m in ("rule", "sources"):
        if m in sys.modules:
            stash[m] = sys.modules.pop(m)
    sys.path.insert(0, src_dir)
    try:
        spec.loader.exec_module(mod)
        seed = read_news().get("items") or []
        doc = mod.run(verbose=False, seed_items=seed)
    finally:
        sys.path[:] = old_path
        for m in ("rule", "sources"):
            sys.modules.pop(m, None)
            if m in stash:
                sys.modules[m] = stash[m]
    items = _clean_news(doc.get("items") or [])
    if not items:
        raise RuntimeError("抓回 0 条，保留旧库")
    doc = dict(doc)
    doc["items"] = items
    doc["format"] = "nurture-desk-news"
    doc["schemaVersion"] = 1
    doc["pushedAt"] = now_iso()
    write_news(doc)
    return len(items)


def _news_job_run():
    try:
        n = run_news_fetch()
        NEWS_JOB["lastTotal"] = n
        NEWS_JOB["lastError"] = ""
        NEWS_JOB["lastAt"] = now_iso()
        print("[news] 手机端抓取完成 %d 条" % n, flush=True)
    except Exception as e:
        NEWS_JOB["lastError"] = repr(e)
        print("[news] 手机端抓取失败：%r" % (e,), flush=True)
    finally:
        NEWS_JOB["running"] = False


def start_news_fetch():
    """起一个后台抓取。已经在跑就不重复起。返回是否真的起来了。"""
    with NEWS_LOCK:
        if NEWS_JOB["running"]:
            return False
        NEWS_JOB["running"] = True
        NEWS_JOB["startedAt"] = now_iso()
    t = threading.Thread(target=_news_job_run, name="news-fetch")
    t.daemon = True
    t.start()
    return True


def news_refresh_loop():
    """开机后隔一会儿抓第一次，之后每 NEWS_HOURS 小时一次。

    先睡 120 秒：手机刚起来那会儿网络栈还没就绪，立刻抓会全源失败，
    然后要白等一整个周期。抓取在别的线程里跑，这里等它结束再睡。
    """
    time.sleep(120)
    while True:
        start_news_fetch()
        for _ in range(300):
            if not NEWS_JOB["running"]:
                break
            time.sleep(1)
        time.sleep(max(600.0, NEWS_HOURS * 3600))


# ---------------- 有声绘本 ----------------
#
# 同样由手机自己抓（2026-12-09 起）：绘本只有一个源、40 篇静态页，
# 串行取就行，一分钟内跑完，省掉「PC 得开着」这个前提。
#
# 抓取脚本 tools/story/fetch.py 随服务端一起部署，这里用 importlib 从文件路径加载：
# 它不是一个包，也不需要进 sys.path（进了反而会和别的同名模块打架）。

STORY_EMPTY = {
    "format": "nurture-desk-stories", "schemaVersion": 1,
    "generatedAt": "", "source": {}, "stories": [], "stats": {},
}
STORY_LOCK = threading.Lock()
# 抓一次要串行取四十来个页面，一分钟上下。同步做的话浏览器那边早超时了，
# 所以走后台线程 + 一个「正在跑」的标记，接口立刻返回。
STORY_JOB = {"running": False, "startedAt": "", "lastError": "", "lastTotal": 0}
STORY_HOURS = float(os.environ.get("WORKBENCH_STORY_HOURS", "12"))


def story_token():
    env = (os.environ.get("WORKBENCH_STORY_TOKEN") or "").strip()
    if env:
        return env
    try:
        if os.path.isfile(STORY_TOKEN_FILE):
            with open(STORY_TOKEN_FILE, "r", encoding="utf-8") as f:
                t = f.read().strip()
            if t:
                return t
    except Exception:
        pass
    t = secrets.token_urlsafe(24)
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(STORY_TOKEN_FILE, "w", encoding="utf-8") as f:
            f.write(t)
        try:
            os.chmod(STORY_TOKEN_FILE, 0o600)
        except Exception:
            pass
    except Exception:
        pass
    return t


def read_stories():
    d = _read_json(STORIES_FILE, STORY_EMPTY)
    if not isinstance(d.get("stories"), list):
        return dict(STORY_EMPTY)
    return d


def write_stories(d):
    if not isinstance(d, dict) or not isinstance(d.get("stories"), list):
        raise ValueError("bad stories payload")
    with STORY_LOCK:
        _write_json(STORIES_FILE, d)


def _clean_stories(items):
    """最低限度的形状校验，与资讯同一个口径：缺字段的单篇整条丢掉，
    不让一条坏数据把整页渲染搞崩。"""
    clean = []
    for it in items[:200]:
        if not isinstance(it, dict):
            continue
        title = str(it.get("title", "")).strip()
        sid = str(it.get("sid", "")).strip()
        pages = it.get("pages")
        if not title or not sid or not isinstance(pages, list) or not pages:
            continue
        kept = []
        for p in pages[:60]:
            if not isinstance(p, dict):
                continue
            txt = str(p.get("text", "")).strip()
            if not txt:
                continue
            kept.append({"n": int(p.get("n") or len(kept) + 1),
                         "text": txt[:600],
                         "audio": str(p.get("audio", ""))[:500]})
        if not kept:
            continue
        it["title"] = title[:120]
        it["sid"] = sid[:8]
        it["pages"] = kept
        it["chars"] = sum(len(p["text"]) for p in kept)
        clean.append(it)
    return clean


def run_story_fetch():
    """跑一次抓取并落盘。返回篇数。失败抛异常，不写坏库。

    为什么抓回 0 篇时不覆盖：源站改版、或者手机那会儿没网，
    都会让一次抓取「成功但为空」。这时把旧库清掉，用户第二天打开就是白页。
    """
    if not os.path.isfile(STORY_SRC):
        raise RuntimeError("找不到抓取脚本 %s" % STORY_SRC)
    spec = importlib.util.spec_from_file_location("wb_story_fetch", STORY_SRC)
    if spec is None or spec.loader is None:
        raise RuntimeError("抓取脚本无法加载 %s" % STORY_SRC)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    doc = mod.build()
    stories = _clean_stories(doc.get("stories") or [])
    if not stories:
        raise RuntimeError("抓回 0 篇，保留旧库")
    doc["stories"] = stories
    doc["format"] = "nurture-desk-stories"
    doc["schemaVersion"] = 1
    doc["pushedAt"] = now_iso()
    write_stories(doc)
    return len(stories)


def _story_job_run():
    try:
        n = run_story_fetch()
        STORY_JOB["lastTotal"] = n
        STORY_JOB["lastError"] = ""
        print("[story] 抓取完成 %d 篇" % n, flush=True)
    except Exception as e:
        STORY_JOB["lastError"] = repr(e)
        print("[story] 抓取失败：%r" % (e,), flush=True)
    finally:
        STORY_JOB["running"] = False


def start_story_fetch():
    """起一个后台抓取。已经在跑就不重复起。返回是否真的起来了。"""
    with STORY_LOCK:
        if STORY_JOB["running"]:
            return False
        STORY_JOB["running"] = True
        STORY_JOB["startedAt"] = now_iso()
    t = threading.Thread(target=_story_job_run, name="story-fetch")
    t.daemon = True
    t.start()
    return True


def story_refresh_loop():
    """开机后隔一会儿抓第一次，之后每 STORY_HOURS 小时一次。

    为什么先睡 90 秒：手机上这是开机自启的服务，刚起来那会儿
    网络栈还没就绪，立刻抓必然失败，然后要等十二小时才有下一次。
    """
    time.sleep(90)
    while True:
        start_story_fetch()
        # 抓取本身在别的线程里跑，这里等它结束再睡，避免两轮叠在一起
        for _ in range(240):
            if not STORY_JOB["running"]:
                break
            time.sleep(1)
        time.sleep(max(600.0, STORY_HOURS * 3600))


# ---------------- 账号 ----------------
#
# 一个服务器可以住好几家人：
#   hid 为空  → 最早那个家（升级前就有），成员与家庭码记在 users["household"]
#   其它 hid  → 后来用「新家注册码」开出来的家，记在 users["households"][hid]
# 业务数据同样按 hid 分文件（见 state_path），所以朋友之间互相看不到记录。

def read_users():
    d = _read_json(USERS_FILE, {"users": {}, "household": {}})
    if not isinstance(d.get("users"), dict):
        d["users"] = {}
    if not isinstance(d.get("household"), dict):
        d["household"] = {}
    if not isinstance(d.get("households"), dict):
        d["households"] = {}
    if not isinstance(d.get("regcodes"), dict):
        d["regcodes"] = {}
    return d


def write_users(d):
    with AUTH_LOCK:
        _write_json(USERS_FILE, d)


def user_hid(users_doc, name):
    """这个账号属于哪个家；空串代表最早那个家（老账号没有 hid 字段）"""
    rec = (users_doc.get("users") or {}).get(name) or {}
    return str(rec.get("hid") or "")


def household_by_hid(users_doc, hid):
    hid = str(hid or "")
    if not hid:
        return users_doc.get("household") or {}
    return (users_doc.get("households") or {}).get(hid) or {}


def household_of(users_doc, name=None):
    """取某个人的家，返回 (hid, household)。

    name 为空时返回最早那个家：登录页判断「首次创建」时还没有身份可用。
    """
    if not name:
        return "", users_doc.get("household") or {}
    hid = user_hid(users_doc, name)
    return hid, household_by_hid(users_doc, hid)


def is_host(users_doc, name):
    """服务器主人 = 最早那个家的发起人。

    只有他能发「新家注册码」：那等于允许别人占用这台手机的存储，
    让朋友那个家的发起人也能发，就等于容量被别人转送了。
    """
    rec = (users_doc.get("users") or {}).get(name) or {}
    return rec.get("role") == "owner" and user_hid(users_doc, name) == ""


def is_viewer(users_doc, name):
    """只读成员：能看同一份数据，不能写记录/照片/触发抓取。

    由家庭发起人在「双亲协作 › 家庭成员」里切换；服务端每个写入口都自己挡，
    不依赖前端是否把按钮藏起来（旧标签页、直接发请求都绕不过）。
    """
    rec = (users_doc.get("users") or {}).get(name) or {}
    return rec.get("role") == "viewer"


def read_sessions():
    d = _read_json(SESS_FILE, {"sessions": {}})
    if not isinstance(d.get("sessions"), dict):
        d["sessions"] = {}
    t = now_ts()
    d["sessions"] = {k: v for k, v in d["sessions"].items()
                     if isinstance(v, dict) and v.get("exp", 0) > t}
    return d


def write_sessions(d):
    _write_json(SESS_FILE, d)


def hash_pw(password, salt_hex, rounds=None):
    r = int(rounds or PBKDF2_ROUNDS)
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                               bytes.fromhex(salt_hex), r).hex()


def verify_pw(password, rec):
    """验证口令，返回 (是否通过, 这份哈希当初用的迭代数)。

    迭代数记在用户记录里。老记录没有 rounds 字段，按 120000 验，
    验过之后登录流程按当前标准重算一次 —— 升级对用户完全无感。
    """
    rec = rec or {}
    try:
        rounds = int(rec.get("rounds") or PBKDF2_ROUNDS_LEGACY)
    except (TypeError, ValueError):
        rounds = PBKDF2_ROUNDS_LEGACY
    if rounds < 10000:
        rounds = PBKDF2_ROUNDS_LEGACY
    salt = str(rec.get("salt") or "")
    want = str(rec.get("hash") or "")
    if not salt or not want:
        return False, rounds
    try:
        got = hash_pw(password, salt, rounds)
    except (ValueError, TypeError):
        return False, rounds
    return hmac.compare_digest(got, want), rounds


def pw_problem(pw):
    """口令是否可用；不可用时返回给用户看的那句话。

    没要求大小写符号混排：「一家人共用一台手机」这个场景下，
    复杂度规则只会把人逼去写便签。真正拦住秒破的是
    「不能全数字」+ 常见口令黑名单 + 邀请码准入。
    """
    if len(pw) < PW_MIN:
        return "密码至少 %d 位" % PW_MIN
    if len(pw) > PW_MAX:
        return "密码最多 %d 位" % PW_MAX
    if pw.isdigit():
        return "密码不能全是数字"
    if pw.lower() in WEAK_PW:
        return "这个密码太容易被猜到，换一个"
    return ""


def new_invite_code():
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))


def new_reg_code():
    """服务级注册邀请码。

    和家庭邀请码刻意做成两种长度（8 位 vs 6 位），避免用户在两个输入框里
    抄错、也便于前端在填错框时直接提示。字母表去掉 I/O/0/1，手抄不歧义。
    """
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8))


def norm_code(s):
    """用户可能带空格或小写，统一成大写无分隔形式"""
    return str(s or "").strip().upper().replace("-", "").replace(" ", "")


# 一张码最多能邀请几个人。上限刻意给到 10：再多就不该发「一张码」，该开新家了。
REG_CODE_MAX = 10


def reg_max_uses(rec):
    """这张码总共能邀请几个人。老记录（没有 maxUses）按 1 次算。"""
    try:
        n = int((rec or {}).get("maxUses") or 1)
    except (TypeError, ValueError):
        n = 1
    return max(1, min(n, REG_CODE_MAX))


def reg_used_names(rec):
    """谁用过这张码，按先后顺序。

    新记录用 usedByList；老记录只有单个 usedBy。两种都要认，
    否则升级之后旧码会显示成「没用过」，名额被白送一次。
    """
    rec = rec or {}
    lst = rec.get("usedByList")
    if isinstance(lst, list):
        return [str(x) for x in lst if x]
    u = str(rec.get("usedBy") or "")
    return [u] if u else []


def reg_remaining(rec):
    return max(0, reg_max_uses(rec) - len(reg_used_names(rec)))


def consume_reg_code(codes, code, username):
    """把这张码记上「被谁用了」，返回更新后的记录。

    名额用满不作废记录：主人还要能看到这张码都请了谁。
    """
    rec = dict(codes.get(code) or {})
    names = reg_used_names(rec)
    if username not in names:
        names.append(username)
    rec["usedByList"] = names
    rec["usedBy"] = str(rec.get("usedBy") or username)
    rec["usedAt"] = str(rec.get("usedAt") or now_iso())
    rec["lastUsedAt"] = now_iso()
    rec["maxUses"] = reg_max_uses(rec)
    codes[code] = rec
    return rec


def reg_code_public(users_doc, name=None):
    """给所有者看的注册码清单：只暴露码本身与是否已用。

    多家庭之后只能看「自己发出去的」码（以及升级前那批无主的老码，
    它们属于最早那个家）。否则朋友那个家的发起人就能看到并挪用别人的名额。
    """
    my_hid = user_hid(users_doc, name) if name else ""
    out = []
    for c, r in (users_doc.get("regcodes") or {}).items():
        by = str(r.get("by") or "")
        rec_hid = str(r.get("hid") or "")
        if name:
            legacy = (not by) and rec_hid == "" and my_hid == ""
            if by != name and not legacy:
                continue
        names = reg_used_names(r)
        max_uses = reg_max_uses(r)
        out.append({
            "code": c,
            "createdAt": r.get("createdAt", ""),
            # used 保留原义（「这张码还能不能用」），老前端读到也不会错；
            # 名额制之后真正该看的是 remaining / maxUses。
            "used": len(names) >= max_uses,
            "usedBy": r.get("usedBy", ""),
            "usedAt": r.get("usedAt", ""),
            "maxUses": max_uses,
            "usedCount": len(names),
            "usedNames": names,
            "remaining": max(0, max_uses - len(names)),
            "kind": str(r.get("kind") or "family"),
        })
    out.sort(key=lambda x: x.get("createdAt", ""))
    return out


def ensure_reg_codes(users_doc, n=2):
    """已有账号但一个注册码都没有时补一批，否则第二个人根本注册不进来。

    只在启动时调用一次；返回新生成的码，方便打印到日志里。
    """
    if not users_doc.get("users"):
        return []
    codes = users_doc.get("regcodes") or {}
    if codes:
        return []
    users_doc["regcodes"] = codes
    made = []
    for _ in range(n):
        c = new_reg_code()
        codes[c] = {"createdAt": now_iso(), "usedBy": "", "usedAt": "",
                    "usedByList": [], "maxUses": 1, "kind": "family"}
        made.append(c)
    return made


def public_user(name, rec):
    return {
        "username": name,
        "displayName": rec.get("displayName") or name,
        "role": rec.get("role", "member"),
        "createdAt": rec.get("createdAt", ""),
        "lastSeenAt": rec.get("lastSeenAt", ""),
    }


def household_public(users_doc, name=None):
    """某个人的家：成员只列同一个 hid 的，别把别家的账号漏出去"""
    hid, hh = household_of(users_doc, name)
    members = []
    for n, r in (users_doc.get("users") or {}).items():
        if str(r.get("hid") or "") == hid:
            members.append(public_user(n, r))
    return {
        "id": hid,
        "name": hh.get("name") or "宝宝的家",
        "code": hh.get("code") or "",
        "createdAt": hh.get("createdAt", ""),
        "members": members,
    }


def token_of(handler):
    auth = handler.headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return handler.headers.get("X-Token", "").strip()


def current_user(handler):
    """返回 username；顺带滑动续期。"""
    tok = token_of(handler)
    if not tok:
        return None
    s = read_sessions()
    rec = s["sessions"].get(tok)
    if not rec:
        return None
    users = read_users()
    name = rec.get("u")
    if name not in users["users"]:
        return None
    rec["at"] = now_ts()
    rec["exp"] = now_ts() + SESSION_TTL
    s["sessions"][tok] = rec
    try:
        write_sessions(s)
        users["users"][name]["lastSeenAt"] = now_iso()
        write_users(users)
    except Exception:
        pass
    return name


# ---------------- 注册：名额必须原子 ----------------

def register_account(username, pw_hash, salt, display, reg_code, invite):
    """建账号，返回 (http_status, payload)。调用方必须已持有 REG_LOCK。

    为什么整段要进临界区：这里的实质是「读 users → 数这张码还剩几个名额
    → 写回 users」。中间只要有一次重入，两个请求就会看到同一个空名额。
    实测一张 maxUses=10 的码，24 个并发注册全部被放过去了（超发 2.4 倍）。
    """
    users = read_users()
    first = len(users["users"]) == 0
    join_hid = ""
    new_hid = ""
    if not first:
        # 两道门是两种东西，必须分开校验：
        #   注册邀请码 = 准入（这台服务器还允许几个人开号），有名额限制
        #   家庭邀请码 = 加入哪一个家（同一家里的数据共享）
        # 注册码分两种用途：
        #   family → 加入发码人那个家，必须再填 6 位家庭码
        #   new    → 开一个全新的家，注册人自己当发起人，不用家庭码
        codes = users.get("regcodes") or {}
        rec = codes.get(reg_code) if reg_code else None
        hh_codes = set()
        hh_codes.add(norm_code((users.get("household") or {}).get("code", "")))
        for h in (users.get("households") or {}).values():
            hh_codes.add(norm_code((h or {}).get("code", "")))
        hh_codes.discard("")
        # 先把「填错框」的情况单独指出来，比笼统报「码不对」有用
        if reg_code and reg_code in hh_codes:
            return 403, {"ok": False,
                         "error": "这是家庭邀请码。注册邀请码是 8 位、由服务端发放，两者不是同一个码"}
        if not rec:
            return 403, {"ok": False, "error": "注册邀请码不对（8 位，由服务端发放）"}
        if reg_remaining(rec) <= 0:
            return 403, {"ok": False,
                         "error": "这张注册邀请码的 %d 个名额已经用完了，找发起人再要一张"
                                  % reg_max_uses(rec)}
        kind = str(rec.get("kind") or "family")
        if kind == "new":
            if invite:
                return 403, {"ok": False,
                             "error": "这个注册码是用来开一个新家的，家庭邀请码请留空"}
            new_hid = "h" + secrets.token_hex(6)
            while new_hid in (users.get("households") or {}):
                new_hid = "h" + secrets.token_hex(6)
        else:
            join_hid = str(rec.get("hid") or "")
            hh_code = norm_code(household_by_hid(users, join_hid).get("code", ""))
            if invite and invite in codes and invite != hh_code:
                return 403, {"ok": False,
                             "error": "这是注册邀请码，填到「家庭邀请码」里了。家庭邀请码是 6 位"}
            if not hh_code or not hmac.compare_digest(invite, hh_code):
                return 403, {"ok": False, "error": "家庭邀请码不正确（6 位，向家里的发起人要）"}
    if username in users["users"]:
        # 走到这里说明请求方已经握着一枚有效注册码，能开号的人本来就知道
        # 用户名占不占用；所以这里不为了「防枚举」去牺牲注册页的可用性。
        return 409, {"ok": False, "error": "这个用户名不能用，换一个"}

    users["users"][username] = {
        "salt": salt,
        "hash": pw_hash,
        "rounds": PBKDF2_ROUNDS,
        "displayName": display[:24],
        "role": "owner" if (first or new_hid) else "member",
        "createdAt": now_iso(),
        "lastSeenAt": now_iso(),
        "hid": "" if first else (new_hid or join_hid),
    }
    if first:
        users["household"] = {
            "name": "宝宝的家",
            "code": new_invite_code(),
            "createdAt": now_iso(),
        }
        # 发起人一建号就先给两个注册码，否则另一半连注册入口都过不去
        users["regcodes"] = {}
        for _ in range(2):
            c = new_reg_code()
            users["regcodes"][c] = {"createdAt": now_iso(), "usedBy": "", "usedAt": "",
                                    "usedByList": [], "maxUses": 1,
                                    "kind": "family", "by": username, "hid": ""}
    elif new_hid:
        users.setdefault("households", {})[new_hid] = {
            "name": "宝宝的家",
            "code": new_invite_code(),
            "createdAt": now_iso(),
            "owner": username,
        }
        consume_reg_code(users.setdefault("regcodes", {}), reg_code, username)
    else:
        consume_reg_code(users.setdefault("regcodes", {}), reg_code, username)
    write_users(users)
    return 200, {"ok": True,
                 "user": public_user(username, users["users"][username]),
                 "household": household_public(users, username)}


# ---------------- HTTP ----------------

class Handler(BaseHTTPRequestHandler):
    # 不暴露产品版本与 Python 版本：版本号等于给扫描器一份「该翻哪个 CVE」的清单。
    server_version = "nurture-desk"
    sys_version = ""

    def log_message(self, fmt, *args):
        pass

    def _cors(self):
        """这一条响应该带的跨域头。

        Origin 必须回一个具体的值，不能写 `*`：一是带 Authorization 的
        请求在 `*` 下有历史特例，二是这里本来就只需要放行自己那几个域名。
        """
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        if not origin_allowed(origin):
            return {}
        # 不发 Allow-Credentials：认证走 Authorization 头，不用 cookie。
        # 发了它只会把「白名单内任意子域都能读响应」写进预检结果，
        # 换不来任何实际能力，纯属多开的一扇门。
        return {
            "Access-Control-Allow-Origin": origin,
            "Vary": "Origin",
        }

    def _send(self, code, body, ctype, extra=None):
        try:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            # extra 里带了 Cache-Control 就以它为准，否则默认不缓存。
            # 两个都发出去浏览器会按第一个（no-store）走，等于白设。
            if not (extra and "Cache-Control" in extra):
                self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            # 跨域头只放给 /api/*：静态资源是 <script>/<link> 拿的，不需要 CORS；
            # 给它们也挂上，反而会让 CDN 缓存出一份带着特定 Origin 的响应。
            cors = self._cors() if self.path.startswith("/api/") else {}
            for k, v in cors.items():
                # 调用方自己在 extra 里给了同名头（do_OPTIONS 要把 Allow-*
                # 和 Allow-Origin 一起发）时跳过，否则同一个头会发两遍。
                if extra and k in extra:
                    continue
                self.send_header(k, v)
            # 安全头先铺满，调用方在 extra 里给了同名的就以 extra 为准
            ex = dict(SECURITY_HEADERS)
            if extra:
                ex.update(extra)
                # 静态资源本来就要 Vary: Accept-Encoding，两条 Vary 分开发
                # 老中间层只认第一条，合起来发才稳。
                if "Vary" in cors and "Vary" in ex:
                    ex["Vary"] = ex["Vary"] + ", Origin"
            for k, v in ex.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    def _body(self, limit=8 * 1024 * 1024):
        n = int(self.headers.get("Content-Length", "0") or "0")
        if n <= 0 or n > limit:
            raise ValueError("bad length")
        d = json.loads(self.rfile.read(n).decode("utf-8"))
        if not isinstance(d, dict):
            raise ValueError("bad payload")
        return d

    # ---- 静态 ----

    def _file(self, rel):
        rel = urllib.parse.unquote(rel)
        rel = posixpath.normpath(rel).lstrip("/")
        if rel.startswith("..") or rel.startswith("/"):
            return None
        path = os.path.join(ROOT, rel)
        real = os.path.realpath(path)
        root_real = os.path.realpath(ROOT)
        if not (real == root_real or real.startswith(root_real + os.sep)):
            return None
        if os.path.isdir(real):
            real = os.path.join(real, INDEX)
        if not os.path.isfile(real):
            return None
        return real

    def _maybe_gzip(self, f, body, ctype):
        """大文本压一下再发。

        手机经隧道取 540KB 的 JS 要 20 秒以上，首屏就是一片空白
        —— 这个空白不是 bug，是没传完。压完约 180KB，首屏时间降到 1/3。
        只压文本类，图片（svg 除外）本来就不吃 gzip。
        """
        if len(body) < 1024:
            return body, ""
        base = ctype.split(";", 1)[0].strip().lower()
        if not (base.startswith("text/") or base in
                ("application/javascript", "application/json", "image/svg+xml")):
            return body, ""
        if "gzip" not in (self.headers.get("Accept-Encoding") or "").lower():
            return body, ""
        try:
            st = os.stat(f)
            key = (f, st.st_mtime, st.st_size)
        except Exception:
            key = (f, 0, len(body))
        with GZIP_LOCK:
            hit = GZIP_CACHE.get(key)
        if hit is not None:
            return hit, "gzip"
        try:
            packed = gzip.compress(body, 6)
        except Exception:
            return body, ""
        if len(packed) >= len(body):
            return body, ""
        with GZIP_LOCK:
            if len(GZIP_CACHE) >= GZIP_KEEP:
                GZIP_CACHE.clear()
            GZIP_CACHE[key] = packed
        return packed, "gzip"

    def _serve_static(self, path):
        f = self._file(path if path != "/" else INDEX)
        if not f:
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        ctype = mimetypes.guess_type(f)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        try:
            with open(f, "rb") as fp:
                body = fp.read()
            headers = {}
            if "/assets/" in path:
                headers["Cache-Control"] = "public, max-age=31536000, immutable"
            # 压不压是看客户端声明的，缓存键就得跟着区分；不写 Vary 的话
            # 边缘节点会把压缩体发给不支持 gzip 的客户端，结果是白屏
            if os.path.splitext(f)[1].lower() in (".js", ".css", ".html", ".svg", ".json"):
                headers["Vary"] = "Accept-Encoding"
            body, enc = self._maybe_gzip(f, body, ctype)
            if enc:
                headers["Content-Encoding"] = enc
            self._send(200, body, ctype, headers)
        except Exception:
            self._send(500, b"read error", "text/plain; charset=utf-8")

    # ---- GET ----

    def do_OPTIONS(self):
        """CORS 预检。

        跨域之后每一个带 Authorization 的请求之前都会先来一次这里。
        回不出来，浏览器就把真请求拦掉，界面上表现为「登录一直失败」
        「保存没反应」——而服务端日志里一条记录都没有，最难查的一类故障。
        """
        cors = self._cors()
        if not cors:
            # 不在白名单：明确回 403，别回 200 让人以为配好了
            self._send(403, b"origin not allowed", "text/plain; charset=utf-8")
            return
        cors["Access-Control-Allow-Methods"] = "GET, POST, HEAD, OPTIONS"
        cors["Access-Control-Allow-Headers"] = (
            "Authorization, Content-Type, X-Token, X-News-Token, X-Story-Token"
        )
        cors["Access-Control-Max-Age"] = "86400"
        # Vary 只发一次：它本来就在 cors 里，别再往 extra 里塞一份，
        # 否则会变成 `Vary: Origin, Origin`。
        cors.pop("Vary", None)
        self._send(204, b"", "text/plain; charset=utf-8", cors)

    def do_GET(self):
        path = self.path.split("?", 1)[0]

        if path == "/healthz":
            self._send(200, b"ok", "text/plain; charset=utf-8")
            return

        if path == "/api/link/probe":
            # 链路探针：不读盘、不鉴权，只回答「这个域上有没有活着的后端」。
            # 前端要在直连和隧道之间选一条，拿业务接口去探会连带读
            # users.json、给会话续期，代价大且没必要。
            self._json(200, {
                "ok": True,
                "role": "api",
                "server": "nurture-desk",
                "apiVersion": 2,
                # 前端据此判断「跨域配好了没有」，配不上会一直是 false
                "cors": bool(ALLOW_ORIGINS),
            })
            return

        if path == "/api/auth/status":
            users = read_users()
            name = current_user(self)
            known = name if name in users["users"] else None
            self._json(200, {
                "authRequired": True,
                "hasUsers": len(users["users"]) > 0,
                "user": public_user(known, users["users"][known]) if known else None,
                # 未登录一律不给家庭信息：6 位家庭码是「加入这个家」的第二道门，
                # 挂在登录页上等于把第二道门拆了；成员名单也不该对外。
                "household": household_public(users, known) if known else None,
            })
            return

        if path == "/api/auth/me":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            users = read_users()
            self._json(200, {"ok": True, "user": public_user(name, users["users"][name]),
                             "household": household_public(users, name)})
            return

        if path == "/api/household":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            users = read_users()
            hh = household_public(users, name)
            hh["me"] = name
            hh["isHost"] = is_host(users, name)
            st = read_state(user_hid(users, name))
            hh["state"] = {
                "events": len(st.get("events", [])),
                "updatedAt": st.get("updatedAt", ""),
                "hasProfile": isinstance(st.get("profile"), dict),
            }
            self._json(200, {"ok": True, "household": hh})
            return

        if path == "/api/backup/status":
            # 归档状态。归档里含所有人家的数据，所以只给服务器主人看，
            # 连「有几份、多大」都不该让普通成员知道。
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            if not is_host(read_users(), name):
                self._json(403, {"ok": False, "error": "只有服务器主人能看归档状态"})
                return
            self._json(200, {"ok": True, "backup": archive.status()})
            return

        if path == "/api/cloud/status":
            # 云盘那根管子的两头：上行（归档打了几份、多久以前）
            # 与下行（inbox 里还等着导什么、上次合进去多少）。
            # 和 /api/backup/status 同口径：全家的数据都在里面，只给主人看。
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            if not is_host(read_users(), name):
                self._json(403, {"ok": False, "error": "只有服务器主人能看云盘通道状态"})
                return
            self._json(200, {"ok": True, "up": archive.status(),
                             "down": restore.status(),
                             "cloud": cloudbridge.status()})
            return

        if path == "/api/regcodes":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            users = read_users()
            if users["users"][name].get("role") != "owner":
                self._json(403, {"ok": False, "error": "只有家庭发起人能看注册邀请码"})
                return
            self._json(200, {"ok": True, "codes": reg_code_public(users, name),
                             "isHost": is_host(users, name)})
            return

        if path == "/api/state":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            users = read_users()
            self._json(200, _state_for_client(read_state(user_hid(users, name)), name))
            return

        if path == "/api/news":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            d = read_news()
            # 资讯每天才变一两次，但用户会反复刷：给个短缓存 + ETag，
            # 命中就 304，省手机流量也省服务端序列化。
            etag = '"' + str(d.get("generatedAt", "")) + "-" + str(len(d.get("items", []))) + '"'
            if self.headers.get("If-None-Match") == etag:
                self._send(304, b"", "application/json; charset=utf-8",
                           {"ETag": etag, "Cache-Control": "private, max-age=300"})
                return
            body = dict(d)
            # 带上「抓取中」状态 —— 页面点刷新后靠它决定还要不要轮询
            body["job"] = {"running": NEWS_JOB["running"], "startedAt": NEWS_JOB["startedAt"],
                           "lastError": NEWS_JOB["lastError"], "lastAt": NEWS_JOB["lastAt"],
                           "lastTotal": NEWS_JOB["lastTotal"]}
            self._send(200, json.dumps(body, ensure_ascii=False).encode("utf-8"),
                       "application/json; charset=utf-8",
                       {"ETag": etag, "Cache-Control": "private, max-age=300"})
            return

        if path == "/api/stories":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            d = read_stories()
            # 绘本库一天才变一次，前端却每次进页面都拉：ETag 命中就 304。
            # 带上「抓取中」这个状态 —— 手动触发后前端靠它决定还要不要轮询。
            etag = '"' + str(d.get("generatedAt", "")) + "-" + str(len(d.get("stories", []))) + '"'
            if self.headers.get("If-None-Match") == etag:
                self._send(304, b"", "application/json; charset=utf-8",
                           {"ETag": etag, "Cache-Control": "private, max-age=300"})
                return
            body = dict(d)
            body["job"] = {"running": STORY_JOB["running"], "startedAt": STORY_JOB["startedAt"],
                           "lastError": STORY_JOB["lastError"]}
            self._send(200, json.dumps(body, ensure_ascii=False).encode("utf-8"),
                       "application/json; charset=utf-8",
                       {"ETag": etag, "Cache-Control": "private, max-age=300"})
            return

        if path == "/api/files/list":
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            hid = user_hid(read_users(), name)
            try:
                files = photostore.listing(hid)
                storage = photostore.stats(hid)
            except RuntimeError:
                self._json(503, {"ok": False, "error": "照片存储没准备好"})
                return
            self._json(200, {"ok": True, "files": files, "storage": storage})
            return

        if path.startswith("/api/files/"):
            name = current_user(self)
            if not name:
                self._json(401, {"ok": False, "error": "unauthorized"})
                return
            fid = path[len("/api/files/"):].strip("/")
            q = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            thumb = q.get("t", ["0"])[0] in ("1", "true", "yes")
            hid = user_hid(read_users(), name)
            try:
                data = photostore.read(hid, fid, thumb)
                known = data is not None or photostore.has_meta(hid, fid)
            except RuntimeError:
                self._json(503, {"ok": False, "error": "照片存储没准备好"})
                return
            if data is None and known:
                # 本机有这张的元数据、但图片不在：原图被清过（省空间），
                # 或者这台设备从来没下过这张。去云盘捞一次 —— 慢（起 node
                # 子进程），但只在第一次发生，捞回来就落在本机了。
                #
                # 注意这个判断不能省。没有元数据 = 服务器从来没收过这张
                # （打错了 id、或者已经删了），直接 404 就行；不判断的话
                # 每个错误 id 都要起两次子进程、把线程占住两分钟。
                data = cloudbridge.fetch_photo(hid, fid, thumb)
            if data is None:
                self._json(404, {"ok": False, "error": "找不到这张照片"})
                return
            # id 是前端一次性生成的，同一 id 的字节永远不变 → 可以长期缓存。
            # 必须是 private：这是带鉴权才给的东西，不能被任何中间层存下来共用。
            self._send(200, data, "image/jpeg",
                       {"Cache-Control": "private, max-age=31536000, immutable"})
            return

        self._serve_static(path)

    def do_HEAD(self):
        self.do_GET()

    # ---- POST ----

    def _client_key(self):
        """限速分桶用的客户端标识。

        本服务只以回环身份被 cloudflared / Caddy 访问，所以 peer 恒为 127.0.0.1。
        这种时候才采信 CF-Connecting-IP：CF 边缘会覆盖这个头，外部伪造不进来。
        请求若不是从回环来的（有人直连 8800），那个头一律不信 —— 否则
        攻击者换一个头就是一个新桶，限速等于没开。
        """
        peer = (self.client_address[0] or "").strip()
        if peer in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
            for h in ("CF-Connecting-IP", "X-Real-IP"):
                v = (self.headers.get(h) or "").strip()
                if v and len(v) <= 45 and re.match(r"^[0-9A-Fa-f:.]+$", v):
                    return v
        return peer

    def _guard_login_rate(self, username=""):
        """两道闸：同一个账号 5 次错就锁，同一个来源 30 次错也锁。

        只按来源分桶是不行的 —— 反代之后所有人共用 127.0.0.1，
        任何一个访客连错 5 次，全家的正常登录都会被 429 拦住 60 秒。
        """
        t = now_ts()
        src = self._client_key()
        ukey = (src, (username or "").strip())
        with FAILS_LOCK:
            until = FAILS.get(ukey, (0, 0))[1]
            if until > t:
                return False, until - t
            guntil = FAILS_G.get(src, (0, 0))[1]
            if guntil > t:
                return False, guntil - t
        return True, 0

    def _note_fail(self, username=""):
        t = now_ts()
        src = self._client_key()
        ukey = (src, (username or "").strip())
        with FAILS_LOCK:
            fails, until = FAILS.get(ukey, (0, 0))
            fails += 1
            FAILS[ukey] = ((0, t + 60) if fails >= 5 else (fails, until))
            gf, guntil = FAILS_G.get(src, (0, 0))
            gf += 1
            # 来源级阈值放宽：一家人一分钟错 30 次不正常，
            # 但这条闸是留给「同一个 IP 挨个试不同用户名」的。
            FAILS_G[src] = ((0, t + 60) if gf >= 30 else (gf, guntil))
            # 桶只增不减会慢慢吃内存，顺手清掉已经过期的锁
            if len(FAILS) > 4096:
                for k in [x for x in FAILS if FAILS[x][1] < t]:
                    FAILS.pop(k, None)
                for k in [x for x in FAILS_G if FAILS_G[x][1] < t]:
                    FAILS_G.pop(k, None)

    def _clear_fails(self, username=""):
        src = self._client_key()
        with FAILS_LOCK:
            FAILS.pop((src, (username or "").strip()), None)
            FAILS_G.pop(src, None)

    def _issue_token(self, username, device=""):
        tok = secrets.token_urlsafe(32)
        with AUTH_LOCK:
            s = read_sessions()
            s["sessions"][tok] = {"u": username, "at": now_ts(), "exp": now_ts() + SESSION_TTL,
                                  "dev": (device or "")[:40]}
            write_sessions(s)
        return tok

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/auth/register":
            self._do_register()
            return
        if path == "/api/auth/login":
            self._do_login()
            return
        if path == "/api/auth/logout":
            self._do_logout()
            return
        if path == "/api/household/rotate":
            self._do_rotate()
            return
        if path == "/api/household/rename":
            self._do_rename_household()

        if path == "/api/household/member-role":
            self._do_member_role()
            return
        if path == "/api/auth/profile":
            self._do_update_profile()
            return
        if path == "/api/auth/password":
            self._do_change_password()
            return
        if path == "/api/regcodes/new":
            self._do_new_regcode()
            return
        if path == "/api/regcodes/set":
            self._do_set_regcode()
            return
        if path == "/api/state":
            self._do_state()
            return
        if path == "/api/news/ingest":
            self._do_news_ingest()
            return
        if path == "/api/news/refresh":
            self._do_news_refresh()
            return
        if path == "/api/stories/ingest":
            self._do_stories_ingest()
            return
        if path == "/api/stories/refresh":
            self._do_stories_refresh()
            return
        if path == "/api/backup/run":
            self._do_backup()
            return
        if path == "/api/cloud/import":
            self._do_import()
            return
        if path == "/api/cloud/sync":
            self._do_cloud_sync()
            return
        if path == "/api/files/put":
            self._do_file_put()
            return
        if path == "/api/files/del":
            self._do_file_del()
            return
        self._send(404, b"not found", "text/plain; charset=utf-8")

    def _do_backup(self):
        """立刻打一份归档（平时是每天自动跑一次）。

        权限只给服务器主人：这个动作会整包复制所有人家的数据并写盘，
        让任何一个成员都能触发，等于给了他们一个「把别人的数据写成
        一个我能下载的文件」的入口。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if not is_host(read_users(), name):
            self._json(403, {"ok": False, "error": "只有服务器主人能触发归档"})
            return
        _BACKUP_GATE.acquire()
        try:
            # 两次触发至少隔 30 秒：打包要压几 MB，连着点会把设备卡住
            if time.time() - _LAST_BACKUP[0] < 30:
                self._json(429, {"ok": False, "error": "刚刚才打过一份，等一会儿再来"})
                return
            _LAST_BACKUP[0] = time.time()
        finally:
            _BACKUP_GATE.release()
        r = archive.run_once()
        self._json(200 if r.get("ok") else 500, {"ok": bool(r.get("ok")), "backup": r,
                                                 "error": "" if r.get("ok") else (r.get("error") or "归档失败")})

    def _do_import(self):
        """把 inbox 里等着的那份备份合进本地库（下行通道的手动扳机）。

        平时不用点：restore 的线程每 5 分钟看一次 inbox，有文件就自己合。
        这个接口是给「刚在云盘里点完下载、想立刻看到结果」的时候用的，
        以及出问题时要一个明确的、带数量的回执。

        权限同样只给服务器主人 —— 导入是往全家的数据里写东西。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if not is_host(read_users(), name):
            self._json(403, {"ok": False, "error": "只有服务器主人能导入备份"})
            return
        try:
            body = self._body(64 * 1024)
        except Exception:
            body = {}
        want = ""
        if isinstance(body, dict):
            want = str(body.get("file") or "").strip()
        if want:
            # 只认 inbox 里真实存在、且名字对得上的文件。
            # 放开路径的话，这个接口就成了「读服务器上任意文件」的口子。
            if want not in restore.pending():
                self._json(400, {"ok": False, "error": "inbox 里没有这个文件：" + want})
                return
            rep = restore.import_file(os.path.join(restore.INBOX_DIR, want))
            if rep.get("ok"):
                restore._archive_done(os.path.join(restore.INBOX_DIR, want))
        else:
            rep = restore.run_once()
        self._json(200 if rep.get("ok") else 400,
                   {"ok": bool(rep.get("ok")), "import": rep,
                    "waiting": restore.pending(),
                    "error": "" if rep.get("ok") else (rep.get("error") or "没有可导入的文件")})

    def _do_cloud_sync(self):
        """立刻跟云盘对一次（传上去 + 取下来）。

        平时每 6 小时自己跑一轮，这个接口是给「刚改完数据、想马上看到云盘里有
        新版本」用的。会起子进程调 wocloud，所以别连点：给个 20 秒节流。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if not is_host(read_users(), name):
            self._json(403, {"ok": False, "error": "只有服务器主人能触发云盘同步"})
            return
        if not cloudbridge.status().get("loggedIn"):
            self._json(409, {"ok": False, "error": "云盘还没登录：需要扫一次码",
                             "needLogin": True, "cloud": cloudbridge.status()})
            return
        r = cloudbridge.sync_once()
        # 取下来的东西顺手合一下，不然要等 restore 的 5 分钟
        imp = restore.run_once() if restore.pending() else None
        self._json(200 if r.get("ok") else 500,
                   {"ok": bool(r.get("ok")), "cloud": r, "import": imp,
                    "error": "" if r.get("ok") else (r.get("error") or "云盘同步失败")})

    def _do_file_put(self):
        """存一张报告单。

        原图和缩略图分开传（都在同一个 JSON 里，各自 base64）：缩略图必须存，
        因为列表要靠它「不联网也能画出九宫格」；原图可以缺。

        这一层不做图片处理 —— 压缩、EXIF 转正、1600 边这些都在浏览器里做完了。
        服务端只当仓库，好处是换台设备来取值时拿到的就是最终字节，
        不需要在手机上再跑一遍解码（那台手机还得省电）。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if is_viewer(read_users(), name):
            self._json(403, {"ok": False, "error": "只读成员只能查看，不能传照片"})
            return
        try:
            d = self._body(photostore.MAX_B64 * 2)
        except Exception:
            self._json(400, {"ok": False, "error": "payload 太大或不是 JSON"})
            return
        hid = user_hid(read_users(), name)
        try:
            rec = photostore.put(hid, d.get("meta") or {},
                                 d.get("full") or "", d.get("thumb") or "")
        except photostore.BadRequest as e:
            self._json(400, {"ok": False, "error": str(e)})
            return
        except (OSError, RuntimeError) as e:
            # 手机磁盘满、权限不对、照片存储没初始化好：把原话给出去，
            # 别只回一个 500 —— 现场看不出是哪种。
            self._json(500, {"ok": False, "error": "写盘失败：" + str(e)})
            return
        self._json(200, {"ok": True, "file": rec, "storage": photostore.stats(hid)})

    def _do_file_del(self):
        """删几张。删不存在的 id 不算错——客户端重试时不该因此一直失败。"""
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if is_viewer(read_users(), name):
            self._json(403, {"ok": False, "error": "只读成员只能查看，不能删照片"})
            return
        try:
            d = self._body(64 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "bad payload"})
            return
        ids = d.get("ids")
        if not isinstance(ids, list):
            self._json(400, {"ok": False, "error": "ids must be a list"})
            return
        hid = user_hid(read_users(), name)
        n = photostore.delete(hid, [str(x) for x in ids[:200]])
        self._json(200, {"ok": True, "deleted": n, "storage": photostore.stats(hid)})

    def _do_news_refresh(self):
        """让手机立刻抓一次资讯。后台线程跑，这里只回「起来了没有」。

        和绘本刷新同一套：抓一次十几个源约 15–20 秒，同步做浏览器那边早断了。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if is_viewer(read_users(), name):
            self._json(403, {"ok": False, "error": "只读成员只能查看，不能触发抓取"})
            return
        if not os.path.isfile(NEWS_SRC):
            self._json(500, {"ok": False, "error": "抓取脚本不在 %s" % NEWS_SRC})
            return
        started = start_news_fetch()
        self._json(200, {"ok": True, "started": started,
                         "running": True, "lastError": NEWS_JOB["lastError"]})

    def _do_news_ingest(self):
        """接收 PC 采集器推上来的资讯快照（全量覆盖，不做增量合并）。

        手机自抓成为主路径后，这个入口保留为备用通道：在 PC 上改完过滤规则、
        想直接推一版过来时用。鉴权只认 X-News-Token，不看登录态。
        全量覆盖的好处是采集端可以随时改过滤规则、重新聚簇，推一次就生效，
        不会在服务端留下历史脏数据。
        """
        got = (self.headers.get("X-News-Token") or "").strip()
        if not got or not hmac.compare_digest(got, news_token()):
            self._json(403, {"ok": False, "error": "bad news token"})
            return
        try:
            d = self._body(4 * 1024 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "bad payload"})
            return
        items = d.get("items")
        if not isinstance(items, list):
            self._json(400, {"ok": False, "error": "items must be a list"})
            return
        # 只做最低限度的形状校验：前端拿到的每条都至少要有标题和链接，
        # 否则整条丢弃，避免一条坏数据把整页渲染搞崩。
        clean = _clean_news(items)
        d = dict(d)
        d["items"] = clean
        d["format"] = "nurture-desk-news"
        d["schemaVersion"] = 1
        d["pushedAt"] = now_iso()
        try:
            write_news(d)
        except Exception as e:
            self._json(500, {"ok": False, "error": "write failed: %r" % (e,)})
            return
        self._json(200, {"ok": True, "items": len(clean),
                         "generatedAt": d.get("generatedAt", "")})

    def _do_stories_ingest(self):
        """外部推绘本库进来（全量覆盖）。鉴权只认 X-Story-Token。

        手机自己抓的时候不走这个接口 —— 那条路在进程内直接写盘，
        少一次 HTTP 往返，也不需要把令牌交给自己。这个入口留给
        「在 PC 上改完抓取规则、想直接推一版过来看效果」这种场景。
        """
        got = (self.headers.get("X-Story-Token") or "").strip()
        if not got or not hmac.compare_digest(got, story_token()):
            self._json(403, {"ok": False, "error": "bad story token"})
            return
        try:
            d = self._body(8 * 1024 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "bad payload"})
            return
        items = d.get("stories")
        if not isinstance(items, list):
            self._json(400, {"ok": False, "error": "stories must be a list"})
            return
        clean = _clean_stories(items)
        if not clean:
            self._json(400, {"ok": False, "error": "no valid stories"})
            return
        d["stories"] = clean
        d["format"] = "nurture-desk-stories"
        d["schemaVersion"] = 1
        d["pushedAt"] = now_iso()
        try:
            write_stories(d)
        except Exception as e:
            self._json(500, {"ok": False, "error": "write failed: %r" % (e,)})
            return
        self._json(200, {"ok": True, "total": len(clean)})

    def _do_stories_refresh(self):
        """立刻抓一次。后台线程跑，这里只回「起来了没有」。

        同步做不行：串行取四十来个页面要一分钟，浏览器那边早就断了，
        而且手机上这一分钟里服务端会一直被这一个请求占着线程。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        if is_viewer(read_users(), name):
            self._json(403, {"ok": False, "error": "只读成员只能查看，不能触发抓取"})
            return
        if not os.path.isfile(STORY_SRC):
            self._json(500, {"ok": False, "error": "抓取脚本不在 %s" % STORY_SRC})
            return
        started = start_story_fetch()
        self._json(200, {"ok": True, "started": started,
                         "running": True, "lastError": STORY_JOB["lastError"]})

    def _do_register(self):
        try:
            d = self._body(64 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "请求格式不对"})
            return
        username = str(d.get("username", "")).strip()
        password = str(d.get("password", ""))
        display = str(d.get("displayName", "")).strip() or username
        invite = norm_code(d.get("invite", ""))
        reg_code = norm_code(d.get("regCode", ""))
        device = str(d.get("device", ""))

        if not (NAME_MIN <= len(username) <= NAME_MAX) or any(c in username for c in " \t\r\n/:\\"):
            self._json(400, {"ok": False, "error": "用户名需 2–16 个字符，且不含空格与斜杠"})
            return
        why = pw_problem(password)
        if why:
            self._json(400, {"ok": False, "error": why})
            return

        # PBKDF2 是最慢的一步，放在锁外算：否则并发注册会在临界区里排队，
        # 而排队本身又会把 TTFB 拖到几秒，看起来像「注册卡死」。
        salt = secrets.token_hex(16)
        pw_hash = hash_pw(password, salt, PBKDF2_ROUNDS)
        try:
            with REG_LOCK:
                code, payload = register_account(username, pw_hash, salt, display, reg_code, invite)
            if code != 200:
                self._json(code, payload)
                return
            tok = self._issue_token(username, device)
            payload = dict(payload)
            payload["token"] = tok
        except Exception:
            # 不回 str(e)：异常文本可能带文件路径与内部结构
            self._json(500, {"ok": False, "error": "注册失败，稍后再试"})
            return
        self._json(200, payload)

    def _do_login(self):
        try:
            d = self._body(64 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "请求格式不对"})
            return
        username = str(d.get("username", "")).strip()
        password = str(d.get("password", ""))
        device = str(d.get("device", ""))
        if not username or len(password) > PW_MAX:
            self._json(400, {"ok": False, "error": "用户名或密码不对"})
            return
        # 先拿到用户名再判限速：桶的键是（来源, 账号），
        # 否则反代之下全站共用一把锁，一个人打错 5 次全家都进不来。
        ok, wait = self._guard_login_rate(username)
        if not ok:
            self._json(429, {"ok": False, "error": "试错次数太多，请 %d 秒后再试" % wait})
            return
        try:
            users = read_users()
            rec = users["users"].get(username)
            passed, rounds = verify_pw(password, rec) if rec else (False, 0)
            if not rec or not passed:
                self._note_fail(username)
                self._json(401, {"ok": False, "error": "用户名或密码不对"})
                return
            # 老记录还是 120k：登录成功这一刻顺手升到当前标准
            if rounds < PBKDF2_ROUNDS:
                salt = secrets.token_hex(16)
                rec["salt"] = salt
                rec["rounds"] = PBKDF2_ROUNDS
                rec["hash"] = hash_pw(password, salt, PBKDF2_ROUNDS)
            rec["lastSeenAt"] = now_iso()
            write_users(users)
            self._clear_fails(username)
            tok = self._issue_token(username, device)
            self._json(200, {"ok": True, "token": tok,
                             "user": public_user(username, rec),
                             "household": household_public(users, username)})
        except Exception:
            # 不回 str(e)：异常文本里可能带文件路径和内部结构
            self._json(400, {"ok": False, "error": "登录失败，稍后再试"})

    def _do_logout(self):
        tok = token_of(self)
        if tok:
            with AUTH_LOCK:
                s = read_sessions()
                s["sessions"].pop(tok, None)
                write_sessions(s)
        self._json(200, {"ok": True})

    def _do_rotate(self):
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        users = read_users()
        if users["users"][name].get("role") != "owner":
            self._json(403, {"ok": False, "error": "只有家庭创建者能换邀请码"})
            return
        hid, hh = household_of(users, name)
        if not hh:
            self._json(400, {"ok": False, "error": "这个账号还没有家，重新登录后再试"})
            return
        hh = dict(hh)
        hh["code"] = new_invite_code()
        if hid:
            users["households"][hid] = hh
        else:
            users["household"] = hh
        write_users(users)
        self._json(200, {"ok": True, "code": hh["code"]})

    def _do_update_profile(self):
        """改自己的显示名。

        用户名（登录名）不让改：它是署名、也是 users 表的主键，
        改了会把历史记录的 "by" 指空。想换称呼改 displayName 就够了。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            d = self._body(8 * 1024)
            display = str(d.get("displayName", "")).strip()
            if not display:
                self._json(400, {"ok": False, "error": "称呼不能为空"})
                return
            if len(display) > 16:
                self._json(400, {"ok": False, "error": "称呼最多 16 个字符"})
                return
            if any(ch in display for ch in "\r\n\t"):
                self._json(400, {"ok": False, "error": "称呼里不能有换行或制表符"})
                return
            users = read_users()
            rec = users["users"].get(name)
            if not rec:
                self._json(404, {"ok": False, "error": "账号不存在"})
                return
            rec["displayName"] = display
            write_users(users)
            self._json(200, {"ok": True, "user": public_user(name, rec)})
        except Exception as e:
            self._json(400, {"ok": False, "error": str(e)})

    def _do_change_password(self):
        """改密码：必须给旧密码。

        改完把这个账号的其它登录（别的设备）踢掉，当前这台保留 ——
        密码都是在「怀疑泄露」时才改的，留着别的会话等于没改。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        ok, wait = self._guard_login_rate(name)
        if not ok:
            self._json(429, {"ok": False, "error": "试错次数太多，请 %d 秒后再试" % wait})
            return
        try:
            d = self._body(8 * 1024)
            old = str(d.get("oldPassword", ""))
            new = str(d.get("newPassword", ""))
            users = read_users()
            rec = users["users"].get(name)
            if not rec:
                self._json(404, {"ok": False, "error": "账号不存在"})
                return
            old_ok, _old_rounds = verify_pw(old, rec)
            if not old_ok:
                self._note_fail(name)
                self._json(403, {"ok": False, "error": "旧密码不对"})
                return
            why = pw_problem(new)
            if why:
                self._json(400, {"ok": False, "error": why})
                return
            if new == old:
                self._json(400, {"ok": False, "error": "新密码和旧的一样，换一个吧"})
                return
            salt = secrets.token_hex(16)
            rec["salt"] = salt
            rec["rounds"] = PBKDF2_ROUNDS
            rec["hash"] = hash_pw(new, salt, PBKDF2_ROUNDS)
            write_users(users)
            # 踢掉这个账号的其它会话，只留当前这根 token
            keep = token_of(self)
            with AUTH_LOCK:
                s = read_sessions()
                for t in list(s["sessions"].keys()):
                    if s["sessions"][t].get("u") == name and t != keep:
                        s["sessions"].pop(t, None)
                write_sessions(s)
            self._clear_fails(name)
            self._json(200, {"ok": True})
        except Exception:
            self._json(400, {"ok": False, "error": "改密码失败，稍后再试"})

    def _do_member_role(self):
        """发起人把同一家的成员切成「只读」或「成员」。

        只允许 member ↔ viewer；发起人自己与别家的账号都不能动。
        只读成员能读同一份档案/记录/照片，但写入口（记录、照片、抓取）服务端一律 403。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        users = read_users()
        me = users["users"].get(name) or {}
        if me.get("role") != "owner":
            self._json(403, {"ok": False, "error": "只有家庭发起人能设置成员权限"})
            return
        try:
            d = self._body(8 * 1024)
        except Exception:
            self._json(400, {"ok": False, "error": "请求格式不对"})
            return
        target = str(d.get("username", "")).strip()
        role = str(d.get("role", "")).strip().lower()
        if role not in ("member", "viewer"):
            self._json(400, {"ok": False, "error": "角色只能是 member 或 viewer"})
            return
        if not target or target == name:
            self._json(400, {"ok": False, "error": "不能改自己的权限"})
            return
        rec = users["users"].get(target)
        if not rec or str(rec.get("hid") or "") != user_hid(users, name):
            self._json(404, {"ok": False, "error": "这个账号不在你家里"})
            return
        if rec.get("role") == "owner":
            self._json(403, {"ok": False, "error": "不能改发起人的权限"})
            return
        rec["role"] = role
        write_users(users)
        self._json(200, {"ok": True, "user": public_user(target, rec)})

    def _do_rename_household(self):
        """改家里显示的名字。只有发起人能改 —— 这名字是两个人共用的。"""
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        users = read_users()
        if users["users"][name].get("role") != "owner":
            self._json(403, {"ok": False, "error": "只有家庭发起人能改这个名字"})
            return
        try:
            d = self._body(8 * 1024)
            label = str(d.get("name", "")).strip()
            if not label:
                self._json(400, {"ok": False, "error": "名字不能为空"})
                return
            if len(label) > 12:
                self._json(400, {"ok": False, "error": "名字最多 12 个字符"})
                return
            if any(ch in label for ch in "\r\n\t"):
                self._json(400, {"ok": False, "error": "名字里不能有换行或制表符"})
                return
            hid, hh = household_of(users, name)
            if not hh:
                self._json(400, {"ok": False, "error": "这个账号还没有家，重新登录后再试"})
                return
            hh = dict(hh)
            hh["name"] = label
            if hid:
                users["households"][hid] = hh
            else:
                users["household"] = hh
            write_users(users)
            self._json(200, {"ok": True, "name": label})
        except Exception as e:
            self._json(400, {"ok": False, "error": str(e)})

    def _do_new_regcode(self):
        """owner 生成一个注册码。可指定名额（默认 1 人），用满即失效。

        kind=family → 拿到的人加入发码人这个家（还要填 6 位家庭码）
        kind=new    → 拿到的人开一个全新的家，数据与发码人完全隔离；
                      这种名额等于消耗这台手机的存储，只有服务器主人能发。
        maxUses     → 这张码一共能请几个人（1–10）
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            body = self._body(8 * 1024)
        except Exception:
            body = {}
        kind = str((body or {}).get("kind") or "family").strip().lower()
        if kind not in ("family", "new"):
            kind = "family"
        # 注意别写成 int(body.get("maxUses") or 1)：0 会被 or 变成 1，
        # 于是「填 0」这种明显错误的请求反而静默生成一张 1 人码。
        raw_uses = (body or {}).get("maxUses")
        if raw_uses is None or raw_uses == "":
            raw_uses = 1
        try:
            max_uses = int(raw_uses)
        except (TypeError, ValueError):
            self._json(400, {"ok": False, "error": "邀请人数要是 1–%d 的整数" % REG_CODE_MAX})
            return
        if max_uses < 1 or max_uses > REG_CODE_MAX:
            self._json(400, {"ok": False, "error": "邀请人数要在 1–%d 之间" % REG_CODE_MAX})
            return
        with REG_LOCK:
            # 重读一次再算：发码的总量闸门必须和注册互斥，
            # 否则两边各按各的旧账算，「手上还剩几个名额」会同时算成可用。
            users = read_users()
            if users["users"][name].get("role") != "owner":
                self._json(403, {"ok": False, "error": "只有家庭发起人能生成注册邀请码"})
                return
            if kind == "new" and not is_host(users, name):
                self._json(403, {"ok": False, "error": "只有服务器主人能发「新家」名额"})
                return
            codes = users.setdefault("regcodes", {})
            # 限额看「还没用掉的名额总数」，不是「有几张码」：
            # 一张 10 人的码比十张 1 人的码更能把服务端撑满。
            left = 0
            for c0, r in codes.items():
                by = str(r.get("by") or "")
                if by == name or (not by and is_host(users, name) and str(r.get("hid") or "") == ""):
                    left += reg_remaining(r)
            if left + max_uses > REG_CODE_MAX * 2:
                self._json(429, {"ok": False,
                                 "error": "手上还有 %d 个没用完的邀请名额，先用掉再生成" % left})
                return
            c = new_reg_code()
            while c in codes:
                c = new_reg_code()
            codes[c] = {"createdAt": now_iso(), "usedBy": "", "usedAt": "",
                        "usedByList": [], "maxUses": max_uses,
                        "kind": kind, "by": name, "hid": user_hid(users, name)}
            write_users(users)
        self._json(200, {"ok": True, "code": c, "kind": kind, "maxUses": max_uses})

    def _do_set_regcode(self):
        """改一张已有码的邀请名额。

        为什么要能改：主人常把「另一半 + 双方父母」一次发出去，
        发完才发现少了一格；现在可以就地补，不用让已发出的码作废。
        名额不能调到比已经用过的人数还小 —— 那等于把已经进门的成员挂空。
        """
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            d = self._body(8 * 1024)
        except Exception:
            d = {}
        code = norm_code((d or {}).get("code", ""))
        try:
            max_uses = int((d or {}).get("maxUses") or 0)
        except (TypeError, ValueError):
            self._json(400, {"ok": False, "error": "邀请人数要是 1–%d 的整数" % REG_CODE_MAX})
            return
        # 与注册共用一把锁：这里同样是「读 users → 算 → 写」。
        # 不串行的话，一次 set 会把并发注册刚写下的「某张码已被用掉」覆盖回去，
        # 名额就被白送出去一个。
        with REG_LOCK:
            users = read_users()
            if users["users"][name].get("role") != "owner":
                self._json(403, {"ok": False, "error": "只有家庭发起人能改注册邀请码"})
                return
            codes = users.setdefault("regcodes", {})
            rec = codes.get(code)
            if not rec:
                self._json(404, {"ok": False, "error": "没有这张注册邀请码"})
                return
            owner_of_code = str(rec.get("by") or "")
            if owner_of_code != name:
                # 升级前的老码没有 by：只有服务器主人能碰
                if not (not owner_of_code and is_host(users, name)):
                    self._json(403, {"ok": False, "error": "只能改自己发出去的码"})
                    return
            used = len(reg_used_names(rec))
            if max_uses < 1 or max_uses > REG_CODE_MAX:
                self._json(400, {"ok": False, "error": "邀请人数要在 1–%d 之间" % REG_CODE_MAX})
                return
            if max_uses < used:
                self._json(400, {"ok": False,
                                 "error": "这张码已经有 %d 个人用了，名额不能小于 %d" % (used, used)})
                return
            rec = dict(rec)
            rec["maxUses"] = max_uses
            codes[code] = rec
            write_users(users)
        self._json(200, {"ok": True, "code": code, "maxUses": max_uses,
                         "usedCount": used, "remaining": max(0, max_uses - used)})

    def _do_state(self):
        name = current_user(self)
        if not name:
            self._json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            incoming = self._body()
            if not isinstance(incoming.get("events"), list):
                raise ValueError("bad payload")

            events_in = incoming.get("events") or []
            if len(events_in) > MAX_EVENTS_PER_POST:
                self._json(413, {"ok": False,
                                 "error": "一次最多提交 %d 条记录" % MAX_EVENTS_PER_POST})
                return
            users = read_users()
            if is_viewer(users, name):
                self._json(403, {"ok": False, "error": "只读成员只能查看，不能修改记录"})
                return
            hid = user_hid(users, name)
            params = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            replace = params.get("mode", [""])[0] == "replace"
            if replace and users["users"][name].get("role") != "owner":
                # 全量替换会把别人写的事件一起删掉（宝宝档案也在同一份里）。
                # 成员照样能增量写，只是不能一个人把整库清空。
                self._json(403, {"ok": False, "error": "只有家庭发起人能整库替换"})
                return
            stamp = now_iso()

            current = read_state(hid)
            added = updated = 0
            if replace:
                # 全量替换：用于「清空并恢复」，允许删除事件
                by_id = {}
                for e in events_in:
                    if isinstance(e, dict) and e.get("id"):
                        by_id[e["id"]] = self._stamp_author(e, name, stamp)
            else:
                # 按 id + updatedAt 合并：两台设备各写各的，互不覆盖
                by_id = {}
                for e in current.get("events", []):
                    if isinstance(e, dict) and e.get("id"):
                        by_id[e["id"]] = e
                for e in events_in:
                    if not isinstance(e, dict) or not e.get("id"):
                        continue
                    old = by_id.get(e["id"])
                    if old is None:
                        by_id[e["id"]] = self._stamp_author(e, name, stamp)
                        added += 1
                    elif str(e.get("updatedAt", "")) > str(old.get("updatedAt", "")):
                        by_id[e["id"]] = self._stamp_author(e, name, stamp)
                        updated += 1

            old_profile = current.get("profile")
            new_profile = incoming.get("profile")
            profile = self._pick_profile(old_profile, new_profile)
            # 界面布局：家庭布局只有发起人能写；每用户覆盖只认调用者自己的条目
            ui = _merge_ui(
                current.get("ui"),
                incoming.get("ui"),
                name,
                users["users"][name].get("role") == "owner",
                stamp,
            )
            # 主题与背景：每个账号只写自己那一份，按 updatedAt 取新
            theme = _merge_theme(current.get("theme"), incoming.get("theme"), name, stamp)

            merged = dict(current)
            merged["format"] = "nurture-desk-state"
            merged["schemaVersion"] = 1
            merged["ui"] = ui
            merged["theme"] = theme
            merged["profile"] = profile
            if len(by_id) > MAX_EVENTS_TOTAL:
                self._json(413, {"ok": False,
                                 "error": "记录总数超过上限 %d，先清理一批旧记录" % MAX_EVENTS_TOTAL})
                return
            merged["events"] = list(by_id.values())
            merged["updatedAt"] = stamp
            write_state(merged, hid)
            self._json(200, {"ok": True, "added": added, "updated": updated,
                             "total": len(merged["events"]), "updatedAt": stamp})
        except Exception:
            # payload 不合法走到这里；不回 str(e)，免得把内部结构带出去
            self._json(400, {"ok": False, "error": "数据格式不对，没写进去"})

    def _pick_profile(self, current, incoming):
        """档案取舍：谁改得更晚用谁；时间戳相同（含老数据都无时间戳）时保留服务端。"""
        if not isinstance(incoming, dict):
            return current
        if not isinstance(current, dict):
            return incoming
        return incoming if str(incoming.get("updatedAt") or "") > str(current.get("updatedAt") or "") else current

    def _stamp_author(self, e, name, stamp):
        """补「谁写的」：只在缺失时写，避免把对方的署名覆盖掉。"""
        out = dict(e)
        if not out.get("by"):
            out["by"] = name
        if not out.get("byAt"):
            out["byAt"] = stamp
        return out


def port_in_use(port):
    """端口上是不是已经有人在听。

    Windows 下 http.server.HTTPServer 默认 allow_reuse_address=1，端口被占着
    也能「绑定成功」，请求全被老进程接走 —— 表现就是「改了代码没生效」，
    排查半天以为改错了。所以起服前自己先探一下。
    """
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.35)
    try:
        s.connect(("127.0.0.1", int(port)))
        return True
    except Exception:
        return False
    finally:
        try:
            s.close()
        except Exception:
            pass


class DualStackHTTPServer(ThreadingHTTPServer):
    """同时接 IPv4 与 IPv6。

    基类 HTTPServer 固定 address_family = AF_INET，手机上的这台服务就没有
    IPv6 入口；而「IPv6 直连」正是分享面板里那条备用链接依赖的能力。
    Linux 下 bind "::" + IPV6_V6ONLY=0 就能一箭双雕：IPv4 客户端会以
    v4-mapped 地址收进来，Host/来源判断都不用改。
    """

    address_family = socket.AF_INET6
    daemon_threads = True

    # listen 的等待队列。基类默认只有 5，第 6 个还没被 accept 的连接会被内核
    # 直接拒掉（Windows 上表现为客户端 ECONNREFUSED，Linux 上是 SYN 丢弃）。
    # 一家人同时打开、或注册码被多人并发使用时会撞上，所以抬高到 128。
    request_queue_size = 128

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except OSError:
            pass  # 有些栈不接受这个选项，交给系统默认
        super().server_bind()


class IPv4HTTPServer(ThreadingHTTPServer):
    """IPv6 不可用时的退路。队列长度与双栈版一致，不然换条绑法就把毛病带回来了。"""

    daemon_threads = True
    request_queue_size = 128


def main():
    os.makedirs(ROOT, exist_ok=True)
    os.makedirs(DATA_DIR, exist_ok=True)

    # 老数据（升级前只有账号、没有注册码）在这里补一批，
    # 否则「注册邀请码」一上线，家里第二个人就被挡在门外。
    try:
        users = read_users()
        made = ensure_reg_codes(users)
        if made:
            write_users(users)
            print("[regcode] 初始化注册邀请码：" + ", ".join(made), flush=True)
        print("[household] 共 %d 个家、%d 个账号" % (
            1 + len(users.get("households") or {}) if users.get("users") else 0,
            len(users.get("users") or {})), flush=True)
    except Exception as e:
        print("[regcode] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 资讯：手机自己抓 + 推送令牌（PC 备用通道）。
    try:
        t = news_token()
        n = len(read_news().get("items", []))
        print("[news] 推送令牌已就绪（%s…，完整值见 %s）" % (t[:4], NEWS_TOKEN_FILE), flush=True)
        print("[news] 当前库内 %d 条，写入 %s" % (n, NEWS_FILE), flush=True)
        if os.path.isfile(NEWS_SRC):
            th = threading.Thread(target=news_refresh_loop, name="news-refresh")
            th.daemon = True
            th.start()
            print("[news] 每 %g 小时手机自动抓一次（%s）" % (NEWS_HOURS, NEWS_SRC), flush=True)
        else:
            print("[news] 没找到 %s，仍只靠 PC 推送" % NEWS_SRC, flush=True)
    except Exception as e:
        print("[news] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 有声绘本：手机自己抓，所以要在这里起一个后台循环。
    # 没有抓取脚本（比如还没部署 tools/）就只打一行日志，不影响别的功能。
    try:
        t = story_token()
        n = len(read_stories().get("stories", []))
        print("[story] 推送令牌已就绪（%s…，完整值见 %s）" % (t[:4], STORY_TOKEN_FILE), flush=True)
        print("[story] 当前库内 %d 本，写入 %s" % (n, STORIES_FILE), flush=True)
        if os.path.isfile(STORY_SRC):
            th = threading.Thread(target=story_refresh_loop, name="story-refresh")
            th.daemon = True
            th.start()
            print("[story] 每 %g 小时自动抓一次（%s）" % (STORY_HOURS, STORY_SRC), flush=True)
        else:
            print("[story] 没找到 %s，不自动抓取" % STORY_SRC, flush=True)
    except Exception as e:
        print("[story] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 全量归档：所有家的数据按周期打成一个 zip，落在 archive/ 下。
    # 这一步跟云盘没关系 —— 它只保证「就算这台手机明天坏了，数据也有一份
    # 完整的文件在磁盘上」。往云盘上挪，是宿主侧再复制一次的事。
    try:
        archive.init(DATA_DIR)
        archive.start()
        _bs = archive.status()
        print("[archive] 每 %g 小时归档到 %s（保留 %d 份）"
              % (_bs["hours"], _bs["dir"], _bs["keep"]), flush=True)
    except Exception as e:
        print("[archive] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 回传：云盘里下载下来的备份落进 inbox/，这里认它、并进本地库。
    # 上行靠「打一份 zip」，下行靠「收一份 zip」，两头合起来才是完整的
    # 通道 —— 只有上行的话，云盘里那堆文件其实一次都没被读过。
    try:
        restore.init(DATA_DIR)
        restore.start()
        _rs = restore.status()
        print("[restore] 监视 %s（待导入 %d 份）" % (_rs["dir"], len(_rs["waiting"])), flush=True)
    except Exception as e:
        print("[restore] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 报告单照片：从浏览器的 IndexedDB 挪到服务端磁盘，本机只留缩略图。
    # 这一块不做定时任务，它只在两个方向的请求里被读写（put/get），
    # 往云盘推是 cloudbridge 的事。
    try:
        photostore.init(os.path.dirname(DATA_DIR))
        os.makedirs(photostore.FILES_DIR, exist_ok=True)
        print("[photo] 报告单存到 %s" % photostore.FILES_DIR, flush=True)
    except Exception as e:
        print("[photo] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 云盘桥：走 wocloud（Node）把归档真正传上去、把云盘里的备份取下来。
    # 没登录也照常启动 —— 只是状态里会写「需要扫码」，界面照实显示。
    try:
        cloudbridge.init(DATA_DIR)
        cloudbridge.start()
        print("[cloud] " + cloudbridge.boot_line(), flush=True)
    except Exception as e:
        print("[cloud] 初始化失败（不影响启动）：" + repr(e), flush=True)

    # 端口被人占着时，Windows 会「绑定成功」但请求全进老进程。
    # 默认只警告（手机上重启时新旧进程交叠一下不至于把站点弄下线），
    # 验收脚本用 WORKBENCH_STRICT_PORT=1 直接失败，避免拿旧进程的结果当真。
    if port_in_use(PORT):
        msg = "[boot] 端口 %d 已被占用：这次的改动不会生效，请求会进那个老进程" % PORT
        if os.environ.get("WORKBENCH_STRICT_PORT") == "1":
            print(msg + "（严格模式，退出）", flush=True)
            sys.exit(2)
        print(msg + "（继续启动，仅供观察）", flush=True)

    # 双栈：默认的 HTTPServer 只 bind AF_INET，手机上就没有 IPv6 入口，
    # 而「IPv6 直连」那条分享链接正是靠它。Linux 上 bind "::" 再关掉
    # IPV6_V6ONLY，IPv4 请求会以 v4-mapped 形式收进来，老地址照样能访问。
    try:
        httpd = DualStackHTTPServer(("::", PORT), Handler)
        print("[boot] 监听 [::]:%d（IPv4 + IPv6 双栈）" % PORT, flush=True)
    except OSError as e:
        print("[boot] IPv6 绑定失败，退回 IPv4-only：%r" % (e,), flush=True)
        httpd = IPv4HTTPServer(("0.0.0.0", PORT), Handler)
    httpd.daemon_threads = True

    # 自写 PID：setsid 可能 fork，用 $! 会记错 PID
    pidfile = os.environ.get("WORKBENCH_PIDFILE", "")
    if pidfile:
        try:
            with open(pidfile, "w") as f:
                f.write(str(os.getpid()))
        except Exception:
            pass

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
暖孕台 —— 应用图标生成器（六款功能/理念图标）。

设计理念：温柔陪伴、把孕期每一天过踏实。六款图标各自对应一项核心功能或设计意象：

  default 「暖怀」  暖橙：准妈妈侧影里一颗小心 —— 守护与陪伴（默认）
  sakura  「小脚印」 樱粉紫：一对小脚印 —— 胎动与成长记录
  night   「晚安曲」 夜空：月牙与星 —— 胎教故事、睡前陪伴
  matcha  「新芽」   抹茶：两片嫩叶 —— 一天天长大
  book    「绘本」   晴空蓝：翻开的书与星 —— 故事与知识库
  sunrise 「晨光」   蜜桃金：地平线上的太阳 —— 等待相见的日子

每款输出（Android 桌面图标由 activity-alias 切换）：
  - legacy 圆角 / 圆形图标（mipmap-*/ic_launcher[后缀].png、ic_launcher[后缀]_round.png）
  - 自适应图标前景（108dp 画布，设计 1024 宽约占可见区 72dp；*_foreground.png）
  - 单色主题图标（Android 13 主题图标用 alpha 剪影：*_mono.png）
  - 自适应图标背景渐变（drawable/ic_launcher_bg_<id>.xml）与 mipmap-anydpi-v26 的 adaptive-icon XML
  - 应用内预览图（src/assets/app-icons/<id>.webp，144px，内联进分包）
  - 默认款另出：启动图 drawable*/splash.png、网页 favicon.svg、桌面端 icon.png + icon.ico

只依赖 Pillow：
  python tools/icons/gen_icons.py            # 生成全部资源
  python tools/icons/gen_icons.py --preview  # 只输出预览拼图到 .tmp/icon-preview/
"""
from __future__ import annotations

import base64
import io
import math
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
DESKTOP_BUILD = os.path.join(ROOT, "desktop", "build")
PUBLIC = os.path.join(ROOT, "public")
APP_ASSETS = os.path.join(ROOT, "src", "assets", "app-icons")
PREVIEW_DIR = os.path.join(ROOT, ".tmp", "icon-preview")

# ---------------------------------------------------------------------------
# 设计参数：设计坐标 1024×1024，中心 (512, 512)
# ---------------------------------------------------------------------------

DESIGN = 1024
CX, CY = 512.0, 512.0
REF_W = 604.0            # 参考宽度：ratio 表示「设计里 604 单位宽」占画布边长的比例
LEGACY_RATIO = 0.59      # legacy 图标：设计 1024 单位铺满整个画布
FG_RATIO = 0.40          # 自适应前景 108dp 只露中心 72dp：设计 1024 ≈ 可见区，内容落在安全圆内

PAGE_BG = (255, 248, 243)  # #FFF8F3，与 res/values/colors.xml 的 pageBg 一致

# key 与 AndroidManifest 的 activity-alias、AppIconPlugin 的 IDS、gen_icons 的 ORDER 一致
DESIGNS = {
    "default": {
        "bg": ["#FFD3AC", "#FF9C6E", "#F2603F"],
        "fg": "#FFFFFF",
        "accent": ["#FFB58F", "#F26A45"],
        "glow": None,
        "shadow": (112, 38, 18),
    },
    "sakura": {
        "bg": ["#FFB3D6", "#D6A0F8", "#8C6DF2"],
        "fg": "#FFFFFF",
        "accent": ["#E08CF8", "#7C5CF0"],
        "glow": None,
        "shadow": (84, 44, 140),
    },
    "night": {
        "bg": ["#3D2D96", "#241C68", "#0D0F3C"],
        "fg": "#FFF4CC",
        "accent": ["#FF7AC8", "#FF3D9A"],
        "glow": "#3FE0FF",
        "shadow": (6, 6, 36),
    },
    "matcha": {
        "bg": ["#DCF7A2", "#84DFAB", "#20AB7B"],
        "fg": "#FFFFFF",
        "accent": ["#27B685", "#0F9A6C"],
        "glow": None,
        "shadow": (12, 86, 56),
    },
    "book": {
        "bg": ["#9FDDFF", "#66A6F2", "#3A5EDB"],
        "fg": "#FFFFFF",
        "accent": ["#FFE58A", "#FFB347"],
        "glow": None,
        "shadow": (22, 44, 124),
    },
    "sunrise": {
        "bg": ["#FFE08A", "#FFB24D", "#F0873E"],
        "fg": "#FFFFFF",
        "accent": ["#FF9F43", "#F4692E"],
        "glow": None,
        "shadow": (140, 66, 10),
    },
}
ORDER = ["default", "sakura", "night", "matcha", "book", "sunrise"]

# key → Android 资源名后缀（默认款沿用 ic_launcher）
SUFFIX = {
    "default": "",
    "sakura": "_sakura",
    "night": "_night",
    "matcha": "_matcha",
    "book": "_book",
    "sunrise": "_sunrise",
}

# mipmap 密度 → legacy 图标边长 px（48dp）
MIPMAPS = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
# 自适应前景：108dp
MIPMAP_FG = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------

def hx(s: str):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def hex_of(rgb):
    return "%02X%02X%02X" % (rgb[0], rgb[1], rgb[2])


def stops_of(cols):
    return [(0.0, hx(cols[0])), (0.52, hx(cols[1])), (1.0, hx(cols[2]))]


def lerp_rgb(a, b, t):
    return (
        round(a[0] + (b[0] - a[0]) * t),
        round(a[1] + (b[1] - a[1]) * t),
        round(a[2] + (b[2] - a[2]) * t),
    )


def pick_stops(stops, t):
    for i in range(len(stops) - 1):
        p0, c0 = stops[i]
        p1, c1 = stops[i + 1]
        if t <= p1:
            u = 0.0 if p1 == p0 else (t - p0) / (p1 - p0)
            return lerp_rgb(c0, c1, u)
    return stops[-1][1]


def diag_gradient(n, stops):
    """左上 (0,0) → 右下 (1,1) 的线性渐变，输出 n×n RGB。"""
    img = Image.new("RGB", (n, n))
    px = img.load()
    lut = [pick_stops(stops, i / 1023.0) for i in range(1024)]
    for y in range(n):
        for x in range(n):
            t = (x + y) / float(2 * (n - 1))
            px[x, y] = lut[min(1023, int(t * 1023))]
    return img


def horiz_gradient(n, c0, c1):
    """左 → 右的线性渐变（n×n RGB），给强调色形状用。"""
    img = Image.new("RGB", (n, n))
    px = img.load()
    lut = [lerp_rgb(c0, c1, i / 1023.0) for i in range(1024)]
    for x in range(n):
        c = lut[min(1023, int(x / float(max(1, n - 1)) * 1023))]
        for y in range(n):
            px[x, y] = c
    return img


def cub(p0, p1, p2, p3, n=24):
    """三次贝塞尔采样（不含起点 p0，含终点 p3）。"""
    out = []
    for i in range(1, n + 1):
        t = i / float(n)
        u = 1.0 - t
        out.append((
            u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ))
    return out


# 心形轮廓（原始设计坐标，宽 604，中心约 (512, 507)）
HEART_SEGS = [
    ((512, 800), (512, 800), (210, 612), (210, 390)),
    ((210, 390), (210, 286), (296, 216), (388, 216)),
    ((388, 216), (444, 216), (489, 246), (512, 302)),
    ((512, 302), (535, 246), (580, 216), (636, 216)),
    ((636, 216), (728, 216), (814, 286), (814, 390)),
    ((814, 390), (814, 612), (512, 800), (512, 800)),
]


def heart_pts(cx=512.0, cy=507.0, w=604.0, n=24):
    s = w / 604.0
    pts = [(512.0, 800.0)]
    for seg in HEART_SEGS:
        pts += cub(*seg, n=n)
    return [(cx + (x - 512.0) * s, cy + (y - 507.0) * s) for x, y in pts]


def sparkle(cx, cy, r, inner=0.30):
    """四角星（菱形内凹）多边形。"""
    pts = []
    for i in range(8):
        ang = -math.pi / 2 + i * math.pi / 4
        rr = r if i % 2 == 0 else r * inner
        pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
    return pts


def leaf_pts(base, angle_deg, scale, n=24):
    """叶片（两段贝塞尔围成的透镜形），从 base 出发朝 angle 方向（0° 朝上）。"""
    local = [(0.0, 116.0)]
    local += cub((0, 116), (86, 58), (86, -108), (0, -196), n=n)
    local += cub((0, -196), (-86, -108), (-86, 58), (0, 116), n=n)
    th = math.radians(angle_deg)
    c, s = math.cos(th), math.sin(th)
    out = []
    for x, y in local:
        x *= scale
        y *= scale
        out.append((base[0] + x * c - y * s, base[1] + x * s + y * c))
    return out


# ---------------------------------------------------------------------------
# 蒙版画笔：设计坐标 → 像素
# ---------------------------------------------------------------------------

class Sketch:
    def __init__(self, big: int, unit: float):
        self.big = big
        self.u = unit
        self.c = big / 2.0

    def pt(self, p):
        return (self.c + (p[0] - CX) * self.u, self.c + (p[1] - CY) * self.u)

    def mask(self):
        return Image.new("L", (self.big, self.big), 0)

    def poly(self, pts):
        m = self.mask()
        ImageDraw.Draw(m).polygon([self.pt(p) for p in pts], fill=255)
        return m

    def ell(self, c, rx, ry):
        m = self.mask()
        x, y = self.pt(c)
        ImageDraw.Draw(m).ellipse([x - rx * self.u, y - ry * self.u, x + rx * self.u, y + ry * self.u], fill=255)
        return m

    def circ(self, c, r):
        return self.ell(c, r, r)

    def rrect(self, box, radius):
        m = self.mask()
        x0, y0 = self.pt((box[0], box[1]))
        x1, y1 = self.pt((box[2], box[3]))
        ImageDraw.Draw(m).rounded_rectangle([x0, y0, x1, y1], radius=radius * self.u, fill=255)
        return m

    def stroke(self, pts, width):
        m = self.mask()
        d = ImageDraw.Draw(m)
        p = [self.pt(q) for q in pts]
        w = max(2, int(round(width * self.u)))
        d.line(p, fill=255, width=w, joint="curve")
        r = w / 2.0
        for q in p:
            d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=255)
        return m


def _or(*masks):
    out = masks[0]
    for m in masks[1:]:
        out = ImageChops.lighter(out, m)
    return out


# ---------------------------------------------------------------------------
# 六款图标的形状（返回 main / overlay / extra / cut 四个蒙版）
#   main    主形（白，单色模式的主体）
#   overlay 叠在主形上的强调色形状（单色模式下镂空）
#   extra   主形外的强调色形状（单色模式下并入白色剪影）
#   cut     主形上的镂空（露出底色）
# ---------------------------------------------------------------------------

def build_warm(k: Sketch):
    """暖怀：准妈妈侧影（面朝右）+ 腹中一颗小心（镂空）。"""
    body = [(363, 350)]
    body += cub((363, 350), (318, 440), (296, 545), (330, 645))   # 后背
    body += cub((330, 645), (358, 735), (368, 800), (400, 820))   # 腰背 → 底
    body += cub((400, 820), (450, 850), (565, 850), (645, 800))   # 底
    body += cub((645, 800), (712, 790), (766, 726), (766, 640))   # 前下 → 孕肚最高点
    body += cub((766, 640), (766, 570), (716, 516), (648, 500))   # 孕肚 → 胸下
    body += cub((648, 500), (678, 468), (662, 420), (600, 392))   # 胸
    body += cub((600, 392), (556, 372), (516, 350), (470, 350))   # 胸 → 颈前
    head = k.circ((405, 272), 90)
    main = _or(k.poly(body), head)
    cut = k.poly(heart_pts(cx=616, cy=630, w=152))
    return {"main": main, "cut": cut}


def build_lullaby(k: Sketch):
    """晚安曲：月牙 + 两颗四角星与一颗小星点（粉调）。"""
    moon = ImageChops.subtract(k.circ((470, 500), 250), k.circ((577, 414), 214))
    stars = _or(k.poly(sparkle(670, 398, 76)), k.poly(sparkle(778, 566, 42)), k.circ((700, 300), 18))
    return {"main": moon, "extra": stars}


def build_steps(k: Sketch):
    """小脚印：两只小脚（脚掌 + 五趾），一低一高像在往前走。"""
    feet = [
        ((372, 574), 92, 140, [((316, 404), 44), ((384, 376), 33), ((438, 386), 27), ((482, 410), 22), ((508, 446), 17)]),
        ((642, 474), 86, 132, [((600, 314), 42), ((662, 290), 31), ((712, 300), 25), ((750, 324), 21), ((774, 360), 17)]),
    ]
    masks = []
    for (c, rx, ry, toes) in feet:
        masks.append(k.ell(c, rx, ry))
        for tc, tr in toes:
            masks.append(k.circ(tc, tr))
    return {"main": _or(*masks)}


def build_sprout(k: Sketch):
    """新芽：茎 + 左右两片嫩叶。"""
    stem = k.stroke([(512, 700), (512, 470)], 42)
    left = k.poly(leaf_pts((486, 572), -44, 1.42))
    right = k.poly(leaf_pts((538, 572), 44, 1.42))
    return {"main": _or(stem, left, right)}


def build_book(k: Sketch):
    """绘本：翻开的书（书脊留缝）+ 右页镂空一颗小心 + 上方一颗星与星点（金色）。"""
    left = [(505, 406)]
    left += cub((505, 406), (430, 376), (330, 396), (248, 438))
    left += [(248, 718)]
    left += cub((248, 718), (330, 746), (430, 766), (505, 758))
    right = [(519, 406)]
    right += cub((519, 406), (594, 376), (694, 396), (776, 438))
    right += [(776, 718)]
    right += cub((776, 718), (694, 746), (594, 766), (519, 758))
    main = _or(k.poly(left), k.poly(right))
    cut = k.poly(heart_pts(cx=646, cy=578, w=104))
    star = _or(k.poly(sparkle(700, 296, 62)), k.circ((792, 376), 14))
    return {"main": main, "cut": cut, "extra": star}


def build_sunrise(k: Sketch):
    """晨光：地平线上的半个太阳 + 五道光芒 + 地平线。"""
    cx, cy, r = 512.0, 640.0, 200.0
    sun = k.mask()
    x, y = k.pt((cx, cy))
    ImageDraw.Draw(sun).pieslice([x - r * k.u, y - r * k.u, x + r * k.u, y + r * k.u], start=180, end=360, fill=255)
    bar = k.rrect((262, 652, 762, 710), 29)
    main = _or(sun, bar)
    rays = None
    for ang in (-150, -120, -90, -60, -30):
        a = math.radians(ang)
        p1 = (cx + math.cos(a) * 262, cy + math.sin(a) * 262)
        p2 = (cx + math.cos(a) * 332, cy + math.sin(a) * 332)
        m = k.stroke([p1, p2], 42)
        rays = m if rays is None else ImageChops.lighter(rays, m)
    return {"main": main, "extra": rays}


BUILDERS = {
    "default": build_warm,
    "sakura": build_steps,
    "night": build_lullaby,
    "matcha": build_sprout,
    "book": build_book,
    "sunrise": build_sunrise,
}


# ---------------------------------------------------------------------------
# 渲染
# ---------------------------------------------------------------------------

def rounded_mask(size: int, radius_ratio: float = 226 / 1024.0):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(round(size * radius_ratio)), fill=255)
    return m


def circle_mask(size: int):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    return m


def paint_rgba(design: str, out_px: int, ratio: float, mono: bool = False, ss: int = 2) -> Image.Image:
    """在透明底上画图标标记（超采样 big×big 的 RGBA）。"""
    big = out_px * ss
    unit = (out_px * ratio * ss) / REF_W
    v = DESIGNS[design]
    parts = BUILDERS[design](Sketch(big, unit))
    main = parts["main"]
    overlay = parts.get("overlay")
    extra = parts.get("extra")
    cut = parts.get("cut")

    sil = main if extra is None else ImageChops.lighter(main, extra)
    if cut is not None:
        sil = ImageChops.subtract(sil, cut)

    if mono:
        a = sil if overlay is None else ImageChops.subtract(sil, overlay)
        img = Image.new("RGBA", (big, big), (255, 255, 255, 0))
        img.putalpha(a)
        return img

    out = Image.new("RGBA", (big, big), (0, 0, 0, 0))

    if v.get("glow"):
        glow = sil.filter(ImageFilter.GaussianBlur(max(1.0, 34.0 * unit)))
        ga = glow.point(lambda p: int(p * 0.55))
        gimg = Image.new("RGBA", (big, big), hx(v["glow"]) + (0,))
        gimg.putalpha(ga)
        out = Image.alpha_composite(out, gimg)

    # 阴影：剪影下移 + 模糊
    sh = Image.new("L", (big, big), 0)
    sh.paste(sil, (0, int(round(26 * unit))))
    sh = sh.filter(ImageFilter.GaussianBlur(max(1.0, 36 * unit)))
    sa = sh.point(lambda p: int(p * 0.30))
    simg = Image.new("RGBA", (big, big), v["shadow"] + (0,))
    simg.putalpha(sa)
    out = Image.alpha_composite(out, simg)

    # 主形（白色）
    base = main
    if cut is not None:
        base = ImageChops.subtract(base, cut)
    if overlay is not None:
        base = ImageChops.subtract(base, overlay)
    wimg = Image.new("RGBA", (big, big), hx(v["fg"]) + (0,))
    wimg.putalpha(base)
    out = Image.alpha_composite(out, wimg)

    # 强调色（横向渐变）
    acc = overlay
    if extra is not None:
        acc = extra if acc is None else ImageChops.lighter(acc, extra)
    if acc is not None:
        if cut is not None:
            acc = ImageChops.subtract(acc, cut)
        lg = horiz_gradient(big, hx(v["accent"][0]), hx(v["accent"][1])).convert("RGBA")
        lg.putalpha(acc)
        out = Image.alpha_composite(out, lg)
    return out


_GRAD_CACHE = {}


def design_gradient(design: str, size: int) -> Image.Image:
    if design not in _GRAD_CACHE:
        _GRAD_CACHE[design] = diag_gradient(512, stops_of(DESIGNS[design]["bg"]))
    return _GRAD_CACHE[design].resize((size, size), Image.BICUBIC).convert("RGBA")


def render_legacy(design: str, size: int, round_shape: bool = False) -> Image.Image:
    """传统图标：渐变圆角方块（或圆形）+ 标记。输出 size×size RGBA（外部透明）。"""
    ss = 2
    big = size * ss
    grad = design_gradient(design, big)

    # 左上柔光
    hi = Image.new("RGBA", (big, big), (255, 255, 255, 0))
    hd = ImageDraw.Draw(hi)
    hd.ellipse([int(-0.16 * big), int(-0.20 * big), int(0.60 * big), int(0.46 * big)], fill=(255, 255, 255, 54))
    hi = hi.filter(ImageFilter.GaussianBlur(int(0.10 * big)))
    bg = Image.alpha_composite(grad, hi)

    mark = paint_rgba(design, size, LEGACY_RATIO, mono=False, ss=ss)
    canvas = Image.alpha_composite(bg, mark)

    shape = circle_mask(big) if round_shape else rounded_mask(big)
    canvas.putalpha(shape)
    return canvas.resize((size, size), Image.LANCZOS)


def render_foreground(design: str, size: int, mono: bool = False) -> Image.Image:
    """自适应图标前景：透明底，设计 1024 ≈ 可见区 72dp，落在 66dp 安全圆内。"""
    img = paint_rgba(design, size, FG_RATIO, mono=mono, ss=2)
    return img.resize((size, size), Image.LANCZOS)


def adaptive_stops(bg_cols):
    """自适应背景：108dp 里只露出中段 72dp，把停靠点重映射成「可见区域走完整个渐变」。"""
    s = stops_of(bg_cols)
    return [
        (0.0, pick_stops(s, 0.08)),
        (0.52, pick_stops(s, 0.52)),
        (1.0, pick_stops(s, 0.92)),
    ]


def render_adaptive(design: str, out_px: int, shape: str = "circle") -> Image.Image:
    """按启动器遮罩效果渲染自适应图标（预览 / 测试用）。"""
    big = out_px * 2
    full = int(round(big * 108.0 / 72.0))
    bg = diag_gradient(512, adaptive_stops(DESIGNS[design]["bg"])).resize((full, full), Image.BICUBIC).convert("RGBA")
    fg = render_foreground(design, full)
    canvas = Image.alpha_composite(bg, fg)
    off = (full - big) // 2
    crop = canvas.crop((off, off, off + big, off + big))
    mask = circle_mask(big) if shape == "circle" else rounded_mask(big, 0.30)
    crop.putalpha(mask)
    return crop.resize((out_px, out_px), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 文本资源（Android XML / SVG）
# ---------------------------------------------------------------------------

def write_text(path: str, text: str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def bg_vector_xml(design: str) -> str:
    st = adaptive_stops(DESIGNS[design]["bg"])
    c0, c1, c2 = hex_of(st[0][1]), hex_of(st[1][1]), hex_of(st[2][1])
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    xmlns:aapt="http://schemas.android.com/aapt"\n'
        '    android:width="108dp"\n'
        '    android:height="108dp"\n'
        '    android:viewportWidth="108"\n'
        '    android:viewportHeight="108">\n'
        '    <path android:pathData="M0,0h108v108h-108z">\n'
        '        <aapt:attr name="android:fillColor">\n'
        '            <gradient\n'
        '                android:type="linear"\n'
        '                android:startX="0"\n'
        '                android:startY="0"\n'
        '                android:endX="108"\n'
        '                android:endY="108">\n'
        '                <item android:offset="0" android:color="#FF' + c0 + '" />\n'
        '                <item android:offset="0.52" android:color="#FF' + c1 + '" />\n'
        '                <item android:offset="1" android:color="#FF' + c2 + '" />\n'
        '            </gradient>\n'
        '        </aapt:attr>\n'
        '    </path>\n'
        '</vector>\n'
    )


def adaptive_xml(design: str) -> str:
    suffix = SUFFIX[design]
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@drawable/ic_launcher_bg_' + design + '" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher' + suffix + '_foreground" />\n'
        '    <monochrome android:drawable="@mipmap/ic_launcher' + suffix + '_mono" />\n'
        '</adaptive-icon>\n'
    )


def favicon_svg() -> str:
    """64×64 网页图标：内嵌默认款 128px 图标 PNG（data URI），保证与桌面图标一致。"""
    img = render_legacy("default", 128, False)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">\n'
        '  <image width="64" height="64" href="data:image/png;base64,' + b64 + '"/>\n'
        '</svg>\n'
    )


# ---------------------------------------------------------------------------
# 输出（资源落盘）
# ---------------------------------------------------------------------------

def write_png(img: Image.Image, path: str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, "PNG", optimize=True)


def gen_android():
    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    for design in ORDER:
        suffix = SUFFIX[design]
        for dpi, px in MIPMAPS.items():
            d = os.path.join(RES, "mipmap-" + dpi)
            write_png(render_legacy(design, px, False), os.path.join(d, "ic_launcher" + suffix + ".png"))
            write_png(render_legacy(design, px, True), os.path.join(d, "ic_launcher" + suffix + "_round.png"))
            fg = MIPMAP_FG[dpi]
            write_png(render_foreground(design, fg, False), os.path.join(d, "ic_launcher" + suffix + "_foreground.png"))
            write_png(render_foreground(design, fg, True), os.path.join(d, "ic_launcher" + suffix + "_mono.png"))
        write_text(os.path.join(RES, "drawable", "ic_launcher_bg_" + design + ".xml"), bg_vector_xml(design))
        xml = adaptive_xml(design)
        write_text(os.path.join(anydpi, "ic_launcher" + suffix + ".xml"), xml)
        write_text(os.path.join(anydpi, "ic_launcher" + suffix + "_round.xml"), xml)
        print("  android:", design, "mipmaps + adaptive xml")


def gen_app_assets():
    """应用内预览图（「我的 → 名称与图标 → 手机桌面图标」卡片用，48px 显示 × 3 倍屏）。
    用 WebP 控制体积：六张会被内联进分包，避免被 prune-assets 当成孤儿文件清掉。"""
    os.makedirs(APP_ASSETS, exist_ok=True)
    for design in ORDER:
        img = render_legacy(design, 144, False)
        img.save(os.path.join(APP_ASSETS, design + ".webp"), "WEBP", quality=90, method=6)
    print("  app assets: 6 webp")


SPLASH_FILES = [
    ("drawable", (480, 320)),
    ("drawable-land-mdpi", (480, 320)),
    ("drawable-land-hdpi", (800, 480)),
    ("drawable-land-xhdpi", (1280, 720)),
    ("drawable-land-xxhdpi", (1600, 960)),
    ("drawable-land-xxxhdpi", (1920, 1280)),
    ("drawable-port-mdpi", (320, 480)),
    ("drawable-port-hdpi", (480, 800)),
    ("drawable-port-xhdpi", (720, 1280)),
    ("drawable-port-xxhdpi", (960, 1600)),
    ("drawable-port-xxxhdpi", (1280, 1920)),
]


def gen_splash():
    """启动图：页面底色上居中放默认款图标。"""
    for folder, (w, h) in SPLASH_FILES:
        icon_px = int(round(min(w, h) * 0.30))
        img = Image.new("RGBA", (w, h), PAGE_BG + (255,))
        icon = render_legacy("default", icon_px, False)
        img.alpha_composite(icon, ((w - icon_px) // 2, (h - icon_px) // 2))
        write_png(img.convert("RGB"), os.path.join(RES, folder, "splash.png"))
    print("  splash: 11 png")


def gen_desktop():
    img = render_legacy("default", 256, False)
    write_png(img, os.path.join(DESKTOP_BUILD, "icon.png"))
    ico_path = os.path.join(DESKTOP_BUILD, "icon.ico")
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [render_legacy("default", s, False) for s in sizes]
    frames[-1].save(ico_path, format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
    print("  desktop: icon.png + icon.ico")


def gen_favicon():
    write_text(os.path.join(PUBLIC, "favicon.svg"), favicon_svg())
    print("  favicon.svg")


def gen_preview():
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    cell = 240
    pad = 24
    rows = 4
    cols = len(ORDER)
    sheet = Image.new("RGBA", (pad + cols * (cell + pad), pad + rows * (cell + pad)), (246, 243, 240, 255))
    for i, design in enumerate(ORDER):
        x = pad + i * (cell + pad)
        sheet.alpha_composite(render_legacy(design, cell, False), (x, pad))
        sheet.alpha_composite(render_adaptive(design, cell, "circle"), (x, pad + 1 * (cell + pad)))
        sheet.alpha_composite(render_adaptive(design, cell, "squircle"), (x, pad + 2 * (cell + pad)))
        mono = render_foreground(design, cell, True)
        tinted = Image.new("RGBA", (cell, cell), (190, 220, 255, 0))
        tinted.putalpha(mono.split()[3].point(lambda p: int(p * 0.95)))
        tile2 = Image.new("RGBA", (cell, cell), (34, 38, 48, 255))
        tile2.alpha_composite(tinted, (0, 0))
        sheet.alpha_composite(tile2, (x, pad + 3 * (cell + pad)))
    out = os.path.join(PREVIEW_DIR, "sheet.png")
    sheet.convert("RGB").save(out, "PNG")
    print("  preview →", os.path.relpath(out, ROOT))

    for design in ORDER:
        render_legacy(design, 512, False).save(os.path.join(PREVIEW_DIR, "legacy-" + design + ".png"), "PNG")

    # 桌面（48px）实际像素放大 4 倍（最近邻）看小尺寸辨识度
    small = Image.new("RGB", (cols * (48 * 4 + 16) + 16, 48 * 4 + 32), (246, 243, 240))
    for i, design in enumerate(ORDER):
        ic = render_legacy(design, 48, False).resize((192, 192), Image.NEAREST)
        small.paste(ic, (16 + i * (192 + 16), 16), ic)
    small.save(os.path.join(PREVIEW_DIR, "small-48.png"), "PNG")

    render_adaptive("default", 512, "circle").save(os.path.join(PREVIEW_DIR, "adaptive-default-circle.png"), "PNG")


def main():
    if "--preview" in sys.argv:
        gen_preview()
        return
    print("[icons] android mipmaps + adaptive xml…")
    gen_android()
    print("[icons] app preview assets…")
    gen_app_assets()
    print("[icons] splash…")
    gen_splash()
    print("[icons] desktop…")
    gen_desktop()
    print("[icons] favicon…")
    gen_favicon()
    gen_preview()
    print("[icons] done.")


if __name__ == "__main__":
    main()

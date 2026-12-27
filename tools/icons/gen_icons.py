#!/usr/bin/env python3
"""
暖橙育儿台 —— 应用图标生成器。

设计：渐变的圆角方块上一颗白色爱心，心口一条心跳折线；另有「樱粉紫」「霓虹夜」「抹茶」
三套配色（Android 桌面可切换的图标变体，见 AndroidManifest 的 activity-alias）。同一个图形输出：

  - legacy 圆角 / 圆形图标（mipmap-*/ic_launcher[后缀].png、ic_launcher[后缀]_round.png）
  - 自适应图标前景（108dp 画布，心宽占 40%（可见区 60%）：落在 66dp 安全圆内；mipmap-*/ic_launcher[后缀]_foreground.png）
  - 单色主题图标（Android 13 主题图标用 alpha 剪影：心形实心、心跳线镂空；*_mono.png）
  - 自适应图标背景渐变（drawable/ic_launcher_bg_[变体].xml）与 mipmap-anydpi-v26 的 adaptive-icon XML
  - 启动图底图（drawable*/splash.png，页面底色 #FFF8F3 上居中 96dp 新图标）
  - 网页 favicon.svg / 桌面端 icon.png + icon.ico / 预览拼图

只依赖 Pillow：
  python tools/icons/gen_icons.py            # 生成全部资源
  python tools/icons/gen_icons.py --preview  # 只输出预览拼图到 .tmp/icon-preview/
"""
from __future__ import annotations

import os
import sys
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
DESKTOP_BUILD = os.path.join(ROOT, "desktop", "build")
PUBLIC = os.path.join(ROOT, "public")
PREVIEW_DIR = os.path.join(ROOT, ".tmp", "icon-preview")

# ---------------------------------------------------------------------------
# 设计参数（设计坐标 1024×1024；心形边界 x 210..814、y 216..800、中线 y≈507）
# ---------------------------------------------------------------------------

DESIGN = 1024
HEART_CX, HEART_CY = 512, 507
HEART_W = 604.0
LINE_W = 40.0

# legacy 图标里心宽占 59%；自适应图层的 108dp 画布只露出中心 72dp，
# 所以前景里心宽取 108dp 的 40%（≈ 72dp 可见区的 60%，与 legacy 观感一致），
# 心形最宽处到画布中心约 23dp，落在 66dp 安全圆（半径 33dp）内绰绰有余
LEGACY_HEART_RATIO = 0.59
FG_HEART_RATIO = 0.40
ADAPTIVE_VISIBLE = 72.0 / 108.0   # 自适应图层 108dp 中真正显示的中段 72dp

PAGE_BG = (255, 248, 243)         # #FFF8F3，与 res/values/colors.xml 的 pageBg 一致

VARIANTS = {
    "default": {
        "name": "暖橙",
        "bg": ["#FFC59C", "#FF8F63", "#F05A3F"],
        "heart": "#FFFFFF",
        "line": ["#FF9F74", "#EE5138"],
        "glow": None,
        "shadow": (112, 38, 18),
    },
    "sakura": {
        "name": "樱粉紫",
        "bg": ["#FFB0D4", "#D29BF7", "#8C6DF2"],
        "heart": "#FFFFFF",
        "line": ["#E08CF8", "#7C5CF0"],
        "glow": None,
        "shadow": (84, 44, 140),
    },
    "night": {
        "name": "霓虹夜",
        "bg": ["#2C2170", "#1A1654", "#0C1038"],
        "heart": "#ECFEFF",
        "line": ["#FF6FC4", "#FF2D8D"],
        "glow": "#22D3EE",
        "shadow": (4, 4, 26),
    },
    "matcha": {
        "name": "抹茶",
        "bg": ["#DCF7A2", "#84DFAB", "#20AB7B"],
        "heart": "#FFFFFF",
        "line": ["#27B685", "#0F9A6C"],
        "glow": None,
        "shadow": (12, 86, 56),
    },
}
VARIANT_ORDER = ["default", "sakura", "night", "matcha"]

# 变体 key → Android 资源名后缀（默认那套沿用 ic_launcher）
RES_SUFFIX = {
    "default": "",
    "sakura": "_sakura",
    "night": "_night",
    "matcha": "_matcha",
}

# mipmap 密度 → legacy 图标边长 px（48dp）
MIPMAPS = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
# 自适应前景：108dp
MIPMAP_FG = {
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}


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
    """左 → 右的线性渐变（n×n RGB），给心跳线用。"""
    img = Image.new("RGB", (n, n))
    px = img.load()
    for x in range(n):
        c = lerp_rgb(c0, c1, x / float(max(1, n - 1)))
        for y in range(n):
            px[x, y] = c
    return img


def cubic(p0, p1, p2, p3, n=48):
    out = []
    for i in range(1, n + 1):
        t = i / float(n)
        u = 1.0 - t
        out.append(
            (
                u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
                u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
            )
        )
    return out


# 心形轮廓：6 段三次贝塞尔（M 512 800 → 左弧 → 左顶 → 中间凹 → 右顶 → 右弧 → 回底）
HEART_SEGS = [
    ((512, 800), (512, 800), (210, 612), (210, 390)),
    ((210, 390), (210, 286), (296, 216), (388, 216)),
    ((388, 216), (444, 216), (489, 246), (512, 302)),
    ((512, 302), (535, 246), (580, 216), (636, 216)),
    ((636, 216), (728, 216), (814, 286), (814, 390)),
    ((814, 390), (814, 612), (512, 800), (512, 800)),
]


def heart_design_pts():
    pts = [(512.0, 800.0)]
    for s in HEART_SEGS:
        pts += cubic(*s)
    return pts


# 心跳折线（设计坐标）：基线 → 小上 → 深谷 → 高峰 → 回基线
LINE_DESIGN_PTS = [(322, 516), (424, 516), (460, 458), (504, 588), (542, 444), (578, 516), (702, 516)]


# ---------------------------------------------------------------------------
# 渲染
# ---------------------------------------------------------------------------

class MarkPainter:
    """在超采样画布上画心形标记（白心 + 渐变心跳线），可复用到各种输出。"""

    def __init__(self, variant: str, out_px: int, heart_w_px: float, ss: int = 2):
        self.v = VARIANTS[variant]
        self.out_px = out_px
        self.ss = ss
        self.big = out_px * ss
        self.k = (heart_w_px * ss) / HEART_W  # 设计单位 → 超采样像素
        self.heart = self._tf(heart_design_pts())
        self.line = self._tf(LINE_DESIGN_PTS)
        self.line_w = max(2, int(round(LINE_W * self.k)))

    def _tf(self, pts):
        cx = cy = self.big / 2.0
        # 心形中线 y=507，设计 x=512；映射到画布中心
        return [((x - HEART_CX) * self.k + cx, (y - HEART_CY) * self.k + cy) for x, y in pts]

    def mask_heart(self):
        m = Image.new("L", (self.big, self.big), 0)
        ImageDraw.Draw(m).polygon(self.heart, fill=255)
        return m

    def mask_line(self):
        m = Image.new("L", (self.big, self.big), 0)
        d = ImageDraw.Draw(m)
        d.line(self.line, fill=255, width=self.line_w, joint="curve")
        r = self.line_w / 2.0
        for p in (self.line[0], self.line[-1]):
            d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=255)
        return m

    def layers(self):
        """返回 (心形蒙版, 心跳线蒙版, 阴影蒙版, 光晕蒙版)，均为超采样尺寸。"""
        h = self.mask_heart()
        ln = self.mask_line()
        # 心形阴影：下移 + 模糊
        sh = Image.new("L", (self.big, self.big), 0)
        sh.paste(h, (0, int(round(26 * self.k))))
        sh = sh.filter(ImageFilter.GaussianBlur(max(1, 36 * self.k)))
        glow = h.filter(ImageFilter.GaussianBlur(max(1, 34 * self.k)))
        return h, ln, sh, glow

    def paint_mark_rgba(self):
        """透明底上只画标记（阴影 + 心 + 心电线 [+ 光晕]），超采样尺寸 RGBA。"""
        h, ln, sh, glow = self.layers()
        v = self.v
        out = Image.new("RGBA", (self.big, self.big), (0, 0, 0, 0))

        if v.get("glow"):
            gcol = hx(v["glow"])
            # 光晕只在心形轮廓附近，alpha 由 glow 蒙版 * 0.55
            ga = glow.point(lambda p: int(p * 0.55))
            gimg = Image.new("RGBA", (self.big, self.big), gcol + (0,))
            gimg.putalpha(ga)
            out = Image.alpha_composite(out, gimg)

        # 阴影
        sc = v["shadow"]
        sa = sh.point(lambda p: int(p * 0.30))
        simg = Image.new("RGBA", (self.big, self.big), sc + (0,))
        simg.putalpha(sa)
        out = Image.alpha_composite(out, simg)

        # 心形
        hcol = hx(v["heart"])
        himg = Image.new("RGBA", (self.big, self.big), hcol + (0,))
        himg.putalpha(h)
        out = Image.alpha_composite(out, himg)

        # 心跳线（横向渐变）
        lg = horiz_gradient(self.big, hx(v["line"][0]), hx(v["line"][1])).convert("RGBA")
        lg.putalpha(ln)
        out = Image.alpha_composite(out, lg)
        return out

    def paint_mono_rgba(self):
        """单色主题图标：心形实心，心跳线镂空（alpha = heart - line）。"""
        h, ln, _sh, _glow = self.layers()
        a = Image.new("L", (self.big, self.big), 0)
        hp = h.load()
        lp = ln.load()
        ap = a.load()
        w = self.big
        for y in range(w):
            for x in range(w):
                hv = hp[x, y]
                if hv:
                    v = hv - lp[x, y]
                    ap[x, y] = v if v > 0 else 0
        img = Image.new("RGBA", (self.big, self.big), (255, 255, 255, 0))
        img.putalpha(a)
        return img

    def downsample(self, img):
        return img.resize((self.out_px, self.out_px), Image.LANCZOS)


def rounded_mask(size: int, radius_ratio: float = 226 / 1024.0):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(round(size * radius_ratio)), fill=255)
    return m


def circle_mask(size: int):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    return m


def render_legacy(variant: str, size: int, round_shape: bool = False) -> Image.Image:
    """传统图标：渐变圆角方块（或圆形）+ 标记。输出 size×size RGBA（外部透明）。"""
    ss = 2
    big = size * ss
    v = VARIANTS[variant]

    # 背景渐变（在 512 上算好再放大，平滑且快）
    grad = diag_gradient(512, stops_of(v["bg"])).resize((big, big), Image.BICUBIC).convert("RGBA")

    # 左上柔光
    hi = Image.new("RGBA", (big, big), (255, 255, 255, 0))
    hd = ImageDraw.Draw(hi)
    hd.ellipse([int(-0.16 * big), int(-0.20 * big), int(0.60 * big), int(0.46 * big)], fill=(255, 255, 255, 54))
    hi = hi.filter(ImageFilter.GaussianBlur(int(0.10 * big)))
    bg = Image.alpha_composite(grad, hi)

    # 标记（心宽占 59%）
    painter = MarkPainter(variant, big, heart_w_px=size * LEGACY_HEART_RATIO * ss, ss=1)
    mark = painter.paint_mark_rgba()
    canvas = Image.alpha_composite(bg, mark)

    shape = circle_mask(big) if round_shape else rounded_mask(big)
    canvas.putalpha(shape)
    return canvas.resize((size, size), Image.LANCZOS)


def render_foreground(variant: str, size: int, mono: bool = False) -> Image.Image:
    """自适应图标前景：透明底，心宽占 108dp 画布的 40%（可见区 72dp 的 60%，落在 66dp 安全圆内）。"""
    painter = MarkPainter(variant, size, heart_w_px=size * FG_HEART_RATIO, ss=2)
    img = painter.paint_mono_rgba() if mono else painter.paint_mark_rgba()
    return painter.downsample(img)


def adaptive_stops(bg_cols):
    """自适应背景矢量：108dp 里只露出中段 72dp（t∈[1/6, 5/6]），
    把颜色停靠点重映射成「可见区域走完整个 legacy 渐变」，看起来和 legacy 图标一致。
    两端取 0.08 / 0.92（略超出可见区，抵消圆角遮罩切掉的四角），饱和度更接近 legacy。"""
    s = stops_of(bg_cols)
    return [
        (0.0, pick_stops(s, 0.08)),
        (0.52, pick_stops(s, 0.52)),
        (1.0, pick_stops(s, 0.92)),
    ]


def render_adaptive(variant: str, out_px: int, shape: str = "circle") -> Image.Image:
    """按启动器的遮罩效果渲染自适应图标（预览 / 测试用）：可见区 72/108，圆形或圆角方形遮罩。"""
    big = out_px * 2
    full = int(round(big * 108.0 / 72.0))
    v = VARIANTS[variant]
    bg = diag_gradient(512, adaptive_stops(v["bg"])).resize((full, full), Image.BICUBIC).convert("RGBA")
    fg = render_foreground(variant, full)
    canvas = Image.alpha_composite(bg, fg)
    off = (full - big) // 2
    crop = canvas.crop((off, off, off + big, off + big))
    if shape == "circle":
        mask = circle_mask(big)
    else:
        mask = rounded_mask(big, 0.30)  # 常见圆角方形遮罩约 30%
    crop.putalpha(mask)
    return crop.resize((out_px, out_px), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 文本资源（Android XML / SVG）
# ---------------------------------------------------------------------------

def write_text(path: str, text: str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print("  wrote", os.path.relpath(path, ROOT))


def bg_vector_xml(variant: str) -> str:
    st = adaptive_stops(VARIANTS[variant]["bg"])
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


def adaptive_xml(variant: str) -> str:
    suffix = RES_SUFFIX[variant]
    bg_name = "ic_launcher_bg_" + variant
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@drawable/' + bg_name + '" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher' + suffix + '_foreground" />\n'
        '    <monochrome android:drawable="@mipmap/ic_launcher' + suffix + '_mono" />\n'
        '</adaptive-icon>\n'
    )


def favicon_svg() -> str:
    """64×64 网页图标：设计坐标按 1/16 缩放（1024 → 64）。"""
    k = 64.0 / DESIGN
    fmt = lambda v: ("%.4f" % (v * k)).rstrip("0").rstrip(".")
    d = "M" + fmt(512) + " " + fmt(800)
    for seg in HEART_SEGS:
        p1, p2, p3 = seg[1], seg[2], seg[3]
        d += " C" + fmt(p1[0]) + " " + fmt(p1[1]) + " " + fmt(p2[0]) + " " + fmt(p2[1]) + " " + fmt(p3[0]) + " " + fmt(p3[1])
    d += " Z"
    line = " ".join(fmt(x) + "," + fmt(y) for x, y in LINE_DESIGN_PTS)
    v = VARIANTS["default"]
    st = stops_of(v["bg"])
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">\n'
        '  <defs>\n'
        '    <linearGradient id="bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">\n'
        '      <stop offset="0" stop-color="' + "#" + hex_of(st[0][1]) + '"/>\n'
        '      <stop offset="0.52" stop-color="' + "#" + hex_of(st[1][1]) + '"/>\n'
        '      <stop offset="1" stop-color="' + "#" + hex_of(st[2][1]) + '"/>\n'
        '    </linearGradient>\n'
        '    <linearGradient id="ecg" x1="' + fmt(LINE_DESIGN_PTS[0][0]) + '" y1="0" x2="' + fmt(LINE_DESIGN_PTS[-1][0]) + '" y2="0" gradientUnits="userSpaceOnUse">\n'
        '      <stop offset="0" stop-color="' + v["line"][0] + '"/>\n'
        '      <stop offset="1" stop-color="' + v["line"][1] + '"/>\n'
        '    </linearGradient>\n'
        '  </defs>\n'
        '  <rect width="64" height="64" rx="' + fmt(226) + '" fill="url(#bg)"/>\n'
        '  <path d="' + d + '" fill="' + v["heart"] + '"/>\n'
        '  <polyline points="' + line + '" fill="none" stroke="url(#ecg)" stroke-width="' + fmt(LINE_W) + '" stroke-linecap="round" stroke-linejoin="round"/>\n'
        '</svg>\n'
    )


# ---------------------------------------------------------------------------
# 输出（资源落盘）
# ---------------------------------------------------------------------------

def write_png(img: Image.Image, path: str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, "PNG", optimize=True)
    print("  wrote", os.path.relpath(path, ROOT))


def gen_android():
    for variant in VARIANT_ORDER:
        suffix = RES_SUFFIX[variant]
        for dpi, px in MIPMAPS.items():
            d = os.path.join(RES, "mipmap-" + dpi)
            write_png(render_legacy(variant, px, False), os.path.join(d, "ic_launcher" + suffix + ".png"))
            write_png(render_legacy(variant, px, True), os.path.join(d, "ic_launcher" + suffix + "_round.png"))
            fg = MIPMAP_FG[dpi]
            write_png(render_foreground(variant, fg, False), os.path.join(d, "ic_launcher" + suffix + "_foreground.png"))
            write_png(render_foreground(variant, fg, True), os.path.join(d, "ic_launcher" + suffix + "_mono.png"))

        # 自适应背景渐变 + adaptive-icon XML（API 26+）
        write_text(os.path.join(RES, "drawable", "ic_launcher_bg_" + variant + ".xml"), bg_vector_xml(variant))
        anydpi = os.path.join(RES, "mipmap-anydpi-v26")
        xml = adaptive_xml(variant)
        if suffix == "":
            write_text(os.path.join(anydpi, "ic_launcher.xml"), xml)
            write_text(os.path.join(anydpi, "ic_launcher_round.xml"), xml)
        else:
            write_text(os.path.join(anydpi, "ic_launcher" + suffix + ".xml"), xml)
            write_text(os.path.join(anydpi, "ic_launcher" + suffix + "_round.xml"), xml)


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
    """启动图：页面底色上居中放 96dp 新图标（尺寸沿用各密度目录的既有规格）。"""
    for folder, (w, h) in SPLASH_FILES:
        icon_px = int(round(min(w, h) * 0.30))
        img = Image.new("RGBA", (w, h), PAGE_BG + (255,))
        icon = render_legacy("default", icon_px, False)
        img.alpha_composite(icon, ((w - icon_px) // 2, (h - icon_px) // 2))
        write_png(img.convert("RGB"), os.path.join(RES, folder, "splash.png"))


def gen_desktop():
    # Electron: icon.png(256) + icon.ico（多尺寸）
    img = render_legacy("default", 256, False)
    write_png(img, os.path.join(DESKTOP_BUILD, "icon.png"))
    ico_path = os.path.join(DESKTOP_BUILD, "icon.ico")
    os.makedirs(os.path.dirname(ico_path), exist_ok=True)
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [render_legacy("default", s, False) for s in sizes]
    frames[-1].save(ico_path, format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
    print("  wrote", os.path.relpath(ico_path, ROOT))


def gen_favicon():
    write_text(os.path.join(PUBLIC, "favicon.svg"), favicon_svg())


def gen_preview():
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    cell = 240
    pad = 24
    rows = 4
    sheet = Image.new("RGBA", (pad + 4 * (cell + pad), pad + rows * (cell + pad)), (246, 243, 240, 255))
    for i, v in enumerate(VARIANT_ORDER):
        x = pad + i * (cell + pad)
        # 行 0：legacy 圆角方块
        sheet.alpha_composite(render_legacy(v, cell, False), (x, pad))
        # 行 1：自适应圆形遮罩
        sheet.alpha_composite(render_adaptive(v, cell, "circle"), (x, pad + 1 * (cell + pad)))
        # 行 2：自适应圆角方形遮罩
        sheet.alpha_composite(render_adaptive(v, cell, "squircle"), (x, pad + 2 * (cell + pad)))
        # 行 3：Android 13 单色主题图标（模拟系统着色）
        mono = render_foreground(v, cell, True)
        tinted = Image.new("RGBA", (cell, cell), (190, 220, 255, 0))
        tinted.putalpha(mono.split()[3].point(lambda p: int(p * 0.95)))
        tile2 = Image.new("RGBA", (cell, cell), (34, 38, 48, 255))
        tile2.alpha_composite(tinted, (0, 0))
        sheet.alpha_composite(tile2, (x, pad + 3 * (cell + pad)))
    out = os.path.join(PREVIEW_DIR, "sheet.png")
    sheet.convert("RGB").save(out, "PNG")
    print("  preview →", os.path.relpath(out, ROOT))

    for v in VARIANT_ORDER:
        render_legacy(v, 512, False).save(os.path.join(PREVIEW_DIR, "legacy-" + v + ".png"), "PNG")

    # 桌面（48px）实际像素放大 4 倍（最近邻）看小尺寸辨识度
    small = Image.new("RGB", (4 * (48 * 4 + 16) + 16, 48 * 4 + 32), (246, 243, 240))
    for i, v in enumerate(VARIANT_ORDER):
        ic = render_legacy(v, 48, False).resize((192, 192), Image.NEAREST)
        small.paste(ic, (16 + i * (192 + 16), 16), ic)
    small.save(os.path.join(PREVIEW_DIR, "small-48.png"), "PNG")

    # 自适应圆形图标 512 特写（默认套）
    render_adaptive("default", 512, "circle").save(os.path.join(PREVIEW_DIR, "adaptive-default-circle.png"), "PNG")


def main():
    if "--preview" in sys.argv:
        gen_preview()
        return
    print("[icons] android mipmaps + adaptive xml…")
    gen_android()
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

"""產生品牌檔案到 public/ui：標題字型、數字字型（都只含用到的字）、App 圖示、分享圖。

平常不用跑；改了標題文字（出現新的字）或標誌時才需要：
    python scripts/brand.py <放原始字型的資料夾>
原始字型（SIL OFL 1.1，可自由裁切與內嵌）從 https://github.com/google/fonts 下載：
    NotoSansTC[wght].ttf（ofl/notosanstc）、BarlowCondensed-ExtraBold.ttf（ofl/barlowcondensed）
需要 fonttools、brotli、Pillow。
"""
import io
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "ui"
BARS = ["#F2EFE6", "#FFC917", "#14D9E6", "#2FE07A", "#FF3FA4", "#FF4B3A", "#3D6BFF"]
OFFSET = [0, 1, 2, 1, 2, 1, 0]


def used_text():
    text = ""
    for f in ("src/ui.js", "src/pages.js", "public/ui/app.js", "src/catalog.js"):
        text += re.sub(r"(?m)^\s*(//|\*|/\*).*$", "", (ROOT / f).read_text(encoding="utf-8"))
    return "".join(sorted(set(re.findall(r"[㐀-鿿　-〿＀-￯・—～]", text))))


def make_font(src, dst, text, black=False):
    font = TTFont(src)
    if black:
        instantiateVariableFont(font, {"wght": 900}, inplace=True)
    opt = subset.Options()
    opt.flavor = "woff2"
    opt.layout_features = ["kern", "liga", "palt", "vert", "vrt2"] if black else ["kern"]
    opt.name_IDs = [0, 1, 2, 13, 14]
    opt.drop_tables += ["STAT", "DSIG"]
    s = subset.Subsetter(opt)
    s.populate(text=text)
    s.subset(font)
    font.flavor = "woff2"
    font.save(dst)
    print(dst.name, dst.stat().st_size, "bytes,", len(text), "字")


def mark(draw, x, y, h):
    """W 標誌：高 h，左上角 (x, y)；回傳寬"""
    u = h / 90
    for i, c in enumerate(BARS):
        x0, y0 = x + i * 12 * u, y + OFFSET[i] * 22 * u
        draw.rectangle([round(x0), round(y0), round(x0 + 12 * u) - 1, round(y0 + 46 * u) - 1], fill=c)
    return 84 * u


def make_icon(size, dst, radius, scale):
    k = 4
    im = Image.new("RGBA", (size * k, size * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if radius:
        d.rounded_rectangle([0, 0, size * k - 1, size * k - 1], radius=round(size * k * radius), fill="#0A0A0C")
    else:
        d.rectangle([0, 0, size * k, size * k], fill="#0A0A0C")
    h = size * k * scale
    mark(d, (size * k - h * 84 / 90) / 2, (size * k - h) / 2, h)
    im.resize((size, size), Image.LANCZOS).save(dst, optimize=True)


def make_og(head, dst):
    w, h = 1200, 630
    im = Image.new("RGB", (w, h), "#08080A")
    d = ImageDraw.Draw(im)
    for i, c in enumerate(BARS):
        d.rectangle([round(i * w / 7), 0, round((i + 1) * w / 7) - 1, 421], fill=c)
    low = ["#3D6BFF", "#101014", "#FF3FA4", "#101014", "#14D9E6", "#101014", "#F2EFE6"]
    for i, c in enumerate(low):
        d.rectangle([round(i * w / 7), 422, round((i + 1) * w / 7) - 1, 471], fill=c)
    x = 0
    for c, n in (("#13294B", 125), ("#F2EFE6", 125), ("#33127A", 125), ("#101014", 125), ("#1A1A1F", 100), ("#101014", 100)):
        d.rectangle([x, 472, x + round(n * w / 700) - 1, h], fill=c)
        x += round(n * w / 700)
    shade = Image.new("L", (w, h), 0)   # 掃描線
    s = ImageDraw.Draw(shade)
    for y in range(0, h, 4):
        s.rectangle([0, y, w, y + 1], fill=34)
    im.paste(Image.new("RGB", (w, h), "#000000"), (0, 0), shade)
    d.rectangle([150, 112, 1049, 517], fill="#08080A")
    mark(d, 222, 204, 222)
    d.text((484, 184), "偉電視", font=ImageFont.truetype(io.BytesIO(head), 148), fill="#F2EFE6")
    d.text((492, 384), "家裡每一台電視，都看得到。", font=ImageFont.truetype(io.BytesIO(head), 37), fill="#C9C6BD")
    im.quantize(128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(dst, optimize=True)
    print(dst.name, dst.stat().st_size, "bytes")


def main():
    src = Path(sys.argv[1])
    noto = next(src.glob("*NotoSansTC*wght*.ttf"))
    barlow = next(src.glob("*BarlowCondensed-ExtraBold.ttf"))
    ascii_ = "".join(chr(c) for c in range(32, 127))
    make_font(noto, OUT / "head.woff2", used_text() + ascii_, black=True)
    make_font(barlow, OUT / "num.woff2", ascii_ + "—–・…")
    big = TTFont(noto)
    instantiateVariableFont(big, {"wght": 900}, inplace=True)
    buf = io.BytesIO()
    big.save(buf)
    make_og(buf.getvalue(), OUT / "og.png")
    make_icon(180, OUT / "icon-180.png", 0, 0.62)
    make_icon(192, OUT / "icon-192.png", 0.22, 0.66)
    make_icon(512, OUT / "icon-512.png", 0.22, 0.66)
    make_icon(512, OUT / "icon-mask.png", 0, 0.52)


main()

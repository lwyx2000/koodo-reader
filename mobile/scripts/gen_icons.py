#!/usr/bin/env python
"""生成 Android 图标与启动图（纸色 · 墨色 · 赭石）。

只需要 Pillow：

    pip install pillow
    python mobile/scripts/gen_icons.py

产物直接写进 mobile/android/app/src/main/res/，覆盖 Capacitor 默认图标。
设计就是「墨色书封 + 赭石书签」这一枚标记，改下面的常量后重跑即可。
"""

from __future__ import annotations

import os

from PIL import Image, ImageDraw

RES = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "..",
    "android",
    "app",
    "src",
    "main",
    "res",
)

PAPER = (246, 241, 230, 255)
PAPER_LIGHT = (253, 250, 243, 255)
INK = (62, 56, 47, 255)
OCHRE = (157, 83, 39, 255)

CANVAS = 1024

LAUNCHER_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOREGROUND_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def draw_mark(size: int, scale: float, shadow: bool = False) -> Image.Image:
    """墨色书封 + 赭石书签，按 bbox 居中，scale 为标记高度占画布比例。"""
    design_h = 640
    design_w = 500
    k = size * scale / design_h

    pad = 80
    box_w = int(design_w * k + pad * 2)
    box_h = int(design_h * k + pad * 2)
    layer = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    left = pad
    top = pad
    right = left + design_w * k
    bottom = top + design_h * k
    radius = 34 * k

    if shadow:
        d.rounded_rectangle(
            [left + 12 * k, bottom - 40 * k, right + 12 * k, bottom + 26 * k],
            radius=radius,
            fill=(58, 44, 26, 22),
        )

    # 书封
    d.rounded_rectangle([left, top, right, bottom], radius=radius, fill=INK)

    # 左侧页缘：一条浅色细边，暗示这是书不是方块
    d.rounded_rectangle(
        [left + 30 * k, top + 30 * k, left + 44 * k, bottom - 30 * k],
        radius=7 * k,
        fill=PAPER_LIGHT,
    )

    # 赭石书签：从顶部垂下，底部剪出 V 形缺口
    bw = 104 * k
    bx = left + design_w * k * 0.62 - bw / 2
    by = top
    bh = 300 * k
    d.rectangle([bx, by, bx + bw, by + bh - 30 * k], fill=OCHRE)
    d.polygon(
        [
            (bx, by + bh - 30 * k),
            (bx + bw, by + bh - 30 * k),
            (bx + bw / 2, by + bh),
        ],
        fill=OCHRE,
    )

    bbox = layer.getbbox()
    if bbox:
        layer = layer.crop(bbox)

    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.alpha_composite(
        layer, ((size - layer.width) // 2, (size - layer.height) // 2)
    )
    return out


def paper_background(size: int) -> Image.Image:
    bg = Image.new("RGBA", (size, size), PAPER)
    # 极淡的自上而下暖色渐层，避免大块纯色发死
    gradient = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gradient)
    steps = 64
    for i in range(steps):
        alpha = int(12 * (i / steps))
        gd.rectangle(
            [0, size * i / steps, size, size * (i + 1) / steps],
            fill=(157, 83, 39, alpha),
        )
    bg.alpha_composite(gradient)
    return bg


def full_icon(size: int, mask_shape: str = "none") -> Image.Image:
    icon = paper_background(size)
    icon.alpha_composite(draw_mark(size, scale=0.52, shadow=True))

    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    if mask_shape == "circle":
        md.ellipse([0, 0, size - 1, size - 1], fill=255)
    elif mask_shape == "round":
        md.rounded_rectangle(
            [0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=255
        )
    else:
        md.rectangle([0, 0, size, size], fill=255)

    empty = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    return Image.composite(icon, empty, mask)


def foreground(size: int) -> Image.Image:
    # Adaptive icon 安全区是中间 66dp 的圆，标记高度取 0.40，四周留出安全边距
    return draw_mark(size, scale=0.40, shadow=False)


def splash(width: int, height: int) -> Image.Image:
    img = paper_background(max(width, height)).resize((width, height))
    mark_size = int(min(width, height) * 0.62)
    mark = draw_mark(mark_size, scale=0.55, shadow=True)
    img.alpha_composite(
        mark,
        ((width - mark_size) // 2, (height - mark_size) // 2 - int(height * 0.04)),
    )
    return img


def save(img: Image.Image, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.convert("RGBA").save(path, "PNG")
    print("wrote", os.path.relpath(path, RES))


def main() -> None:
    for density, size in LAUNCHER_SIZES.items():
        save(
            full_icon(size, "round"),
            os.path.join(RES, f"mipmap-{density}", "ic_launcher.png"),
        )
        save(
            full_icon(size, "circle"),
            os.path.join(RES, f"mipmap-{density}", "ic_launcher_round.png"),
        )
    for density, size in FOREGROUND_SIZES.items():
        save(
            foreground(size),
            os.path.join(RES, f"mipmap-{density}", "ic_launcher_foreground.png"),
        )

    # 启动图沿用现有尺寸，只换画面
    for root, _dirs, files in os.walk(RES):
        for name in files:
            if name != "splash.png":
                continue
            path = os.path.join(root, name)
            with Image.open(path) as old:
                w, h = old.size
            save(splash(w, h), path)

    bg = os.path.join(RES, "values", "ic_launcher_background.xml")
    with open(bg, "w", encoding="utf-8") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<resources>\n"
            '    <color name="ic_launcher_background">#F6F1E6</color>\n'
            "</resources>\n"
        )
    print("wrote", os.path.relpath(bg, RES))


if __name__ == "__main__":
    main()

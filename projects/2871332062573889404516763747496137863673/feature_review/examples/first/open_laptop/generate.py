"""Rebuild the initial laptop encoder's measurements on the page-header frame."""
import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

FOLDER = Path(__file__).resolve().parent
EXAMPLES = FOLDER.parents[1]
sys.path.insert(0, str(EXAMPLES))
import make_laptop as header


def generate(rgb_path):
    page = json.loads((EXAMPLES / "open_laptop.json").read_text())
    frame = np.load(rgb_path, mmap_mode="r", allow_pickle=False)[228]
    base = Image.fromarray(frame).crop(header.CROP).resize(header.SIZE, Image.Resampling.BILINEAR)
    with Image.open(header.REVIEW / page["image"]) as image:
        np.testing.assert_array_equal(base, image)

    model = header.laptop.model
    gray = model.canonical_gray(frame)
    np.testing.assert_array_equal(gray, cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY))
    state = model.First().encode(frame)
    anchor, span, bottom, fraction = model.trace_silhouette(gray)
    columns = np.arange(anchor + 12, anchor + 24)
    dark = gray[47:208, columns] < 201
    valid = dark.any(axis=0)
    assert valid.all()  # This frame has no fallback rows.
    top = 47 + dark.argmax(axis=0)
    last = 207 - dark[::-1].argmax(axis=0)
    heights = last - top
    np.testing.assert_allclose([span, bottom, fraction],
                               [np.median(heights), np.median(last), valid.mean()])
    np.testing.assert_allclose(state, [np.clip(1.06 * span - 54, -52, 48), anchor, bottom, fraction])

    rows = []

    def add(overlay, filename, target, name, value, how):
        img_path = FOLDER / (filename + ".png")
        xy = header.point(target)
        assert overlay.getpixel(xy)[3]
        overlay.save(img_path)
        rows.append(dict(name=name, value=value, how=how, index=len(rows), target=xy,
                         layer=img_path.relative_to(header.REVIEW).as_posix()))

    # Highlight the two middle heights that determine this even-sample median.
    middle = np.argsort(heights, kind="stable")[5:7]
    overlay = Image.new("RGBA", header.SIZE)
    draw = ImageDraw.Draw(overlay)
    color = header.COLORS[0]
    for x, y1, y2 in zip(columns, top, last):
        for y in (y1, y2):
            u, v = header.point([x, y])
            draw.rectangle((u-1, v-1, u+1, v+1), fill=color)
    for j in middle:
        x = columns[j]
        p, q = header.point([x, top[j]]), header.point([x, last[j]])
        draw.line([p, q], fill="#fffff5", width=4)
        draw.line([p, q], fill=color, width=2)
    j = middle[0]
    add(overlay, "silhouette-height", [columns[j], (top[j] + last[j]) / 2],
        "暗轮廓换算盖宽 d", f"{state[0]:+.2f} px",
        f"在锚点右侧 12 列分别取最下与最上暗像素的行号差。绿线标出排序后居中的两个高度 {heights[middle[0]]} 和 {heights[middle[1]]} px。中位数 {span:g} px 代入 1.06 × 高度 − 54 得到盖宽估计。")

    # Both encoder versions call the same trace_silhouette anchor calculation.
    anchor_row = page["groups"][0]["rows"][1]
    assert anchor_row["value"] == f"{anchor} px"
    rows.append(anchor_row.copy())

    overlay = Image.new("RGBA", header.SIZE)
    draw = ImageDraw.Draw(overlay)
    color = header.COLORS[2]
    j1, j2 = np.argsort(last, kind="stable")[5:7]
    for x, y in zip(columns, last):
        u, v = header.point([x, y])
        draw.rectangle((u-1, v-1, u+1, v+1), fill=color)
    for j in (j1, j2):
        header.dot(draw, (columns[j], last[j]), color, radius=1.25)
    start = np.array([columns[-1] + 2, bottom])
    stop = start + [22, 0]
    header.dashes(draw, start, stop, color)
    add(overlay, "bottom-row", start, "暗轮廓底行", f"{bottom:g} px",
        f"每列取最下方暗像素的行号。12 个底行的中间两项为 {last[j1]} 和 {last[j2]}，蓝色虚线标出中位数第 {bottom:g} 行。")

    overlay = Image.new("RGBA", header.SIZE)
    draw = ImageDraw.Draw(overlay)
    color = header.COLORS[3]
    # Tick track below the measured pixels, one tick at the x of each valid column.
    track = int(last.max()) + 7
    for x in columns[valid]:
        p, q = header.point([x, track]), header.point([x, track + 3])
        draw.line([p, q], fill="#fffff5", width=4)
        draw.line([p, q], fill=color, width=2)
    add(overlay, "valid-columns", (columns[6], track + 1), "有效采样列占比", f"{valid.sum()} / {len(valid)} = {fraction:.2f}",
        f"采样范围是 x = {columns[0]} 至 {columns[-1]}。列中有至少一个灰度 < 201 的像素就算有效。紫色短线逐列标出有效位置。")

    output = dict(title="初版 E 怎样从暗轮廓估计盖宽？",
                  summary="初版用锚点右侧 12 列的暗轮廓估算盖宽，另记锚点列、轮廓底行和有效列占比。",
                  frame=page["frame"], image=page["image"], width=page["width"], height=page["height"],
                  groups=[dict(label="盖板", rows=rows)])
    (FOLDER.parent / "open_laptop.json").write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb", type=Path, help="Development episode 039's native rgb.npy")
    generate(parser.parse_args().rgb)

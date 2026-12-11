"""Rebuild the lift example from development episode 009's native rgb.npy."""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
REVIEW = HERE.parent
sys.path.insert(0, str(REVIEW.parent))
from feature_review.lift import _outline
from lift.model import Encoder, SELECTED


# Pixel centres in the native image are integers. Keep every pixel square.
CROP = (22, 26, 62, 56)
SCALE = 16
SIZE = ((CROP[2] - CROP[0]) * SCALE, (CROP[3] - CROP[1]) * SCALE)
REL = Path("media/examples/lift")


def point(x, y):
    return [round((x - CROP[0] + 0.5) * SCALE), round((y - CROP[1] + 0.5) * SCALE)]


def cell(d, x, y, fill, border=None):
    cx, cy = point(x, y)
    half = SCALE // 2
    d.rectangle((cx-half, cy-half, cx+half-1, cy+half-1), fill=fill, outline=border)


def rule(d, start, end, color, width=4):
    coords = [point(*start), point(*end)]
    d.line(coords, fill="white", width=width+3)
    d.line(coords, fill=color, width=width)


def make(rgb_file):
    frame = np.load(rgb_file, mmap_mode="r")[28]
    state = Encoder(SELECTED).encode(frame)
    np.testing.assert_equal(state, [40.5, 48, 39, 1])
    mid, bottom, bar, visible = state
    bottom, bar = int(bottom), int(bar)
    r, g, b = frame.astype(int).transpose(2, 0, 1)
    seed = (r-g > 40) & (r-b > 22) & (g < 135)
    region, columns, rows = _outline(r, g, seed, SELECTED)
    left, right = int(columns.min()), int(columns.max())
    bottom_cols = [x for x in np.flatnonzero(region[bottom])
                   if region[bottom-1, x-1:x+2].sum() >= 2]
    neutral = (g > 98) & (g < 195) & (abs(r-g) < 18)
    bar_cols = 31 + np.flatnonzero(neutral[bar, 31:53])
    assert (left, right, mid, rows.max(), bottom_cols) == (37, 44, 40.5, 48, [41])
    assert len(bar_cols) == 19 and seed.sum() == 38 and visible == 1

    dest = REVIEW / REL
    dest.mkdir(parents=True, exist_ok=True)
    Image.fromarray(frame).crop(CROP).resize(SIZE, Image.Resampling.NEAREST).save(dest / "frame.png")
    layers = [Image.new("RGBA", SIZE) for _ in state]
    dx, dy, db, dv = map(ImageDraw.Draw, layers)

    # A ruler under the block measures the span of the retained outer columns.
    for x in (left, right):
        for y in np.flatnonzero(region[:, x] & (r[:, x] - g[:, x] > 17)):
            cell(dx, x, y, (0, 121, 103, 140), "#78edcf")
        rule(dx, (x, 50.65), (x, 52.05), "#007967")
    rule(dx, (left, 51.35), (right, 51.35), "#007967")
    rule(dx, (mid, 50.35), (mid, 52.35), "#007967", 5)

    # Mark the supported tip and the region pixels directly above it.
    for x in bottom_cols:
        for adj in range(x-1, x+2):
            if region[bottom-1, adj]:
                cell(dy, adj, bottom-1, (179, 78, 35, 112), "#ffbe82")
        cell(dy, x, bottom, "#b34e23", "white")
    rule(dy, (left-3, bottom), (left-0.7, bottom), "#b34e23")
    rule(dy, (right+0.7, bottom), (right+3, bottom), "#b34e23")

    # Paint just the passing pixels in the last row that reached quorum.
    for x in bar_cols:
        cell(db, x, bar, (53, 101, 178, 154), "#cce9ff")

    # Separate dots keep all counted seed pixels distinct.
    for y, x in zip(*np.where(seed)):
        cx, cy = point(x, y)
        dv.ellipse((cx-5, cy-5, cx+5, cy+5), fill="#795395", outline="#f9e7ff", width=2)

    names = ["方块横向中点 x", "方块底行 y", "夹爪横杆底行 bar", "方块检测标记 v"]
    values = [f"{mid:g} px", f"{bottom} px", f"{bar} px", f"{visible:g}"]
    explanations = [
        "轮廓中每列至少有 2 个 R−G>17 的像素才入选。取两端第 37、44 列的中点。",
        "第 48 行的尖角上方有 3 个相邻轮廓像素。这是满足至少 2 个支撑像素的最低一行。",
        "在第 31–52 列找至少有 14 个灰色像素的行。最下方是第 39 行，有 19 个。",
        "全图共有 38 个强红像素，达到 6 个就记为 1。每个紫点代表一个计入的像素。",
    ]
    targets = [point(mid, 51.35), point(bottom_cols[0], bottom), point(bar_cols[-2], bar), point(38, 42)]
    rows_json = []
    for i, (layer, stem) in enumerate(zip(layers, ["midpoint", "bottom", "bar", "detected"])):
        path = REL / f"{stem}.png"
        layer.save(REVIEW / path)
        rows_json.append(dict(name=names[i], value=values[i], how=explanations[i], index=i,
                              target=targets[i], layer=path.as_posix()))
    data = dict(title="方块在哪里，夹爪离它还有多远？",
                summary="E 量方块的横向中点、可见底行和夹爪横梁的底行，同时记录是否检测到方块。读数沿用 84 × 84 原图坐标，从左上角向右数列、向下数行。",
                frame="开发 009 · 第 28 帧", image=(REL / "frame.png").as_posix(),
                width=SIZE[0], height=SIZE[1], groups=[dict(label="方块与夹爪", rows=rows_json)])
    (HERE / "lift.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb_file", type=Path, help="Path to c/train/009/rgb.npy")
    make(parser.parse_args().rgb_file)

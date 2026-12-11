"""Rebuild the first lift encoder's measurements on the page's development frame."""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

EXAMPLES = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(EXAMPLES))
from make_lift import CROP, REVIEW, SIZE, cell, point, rule
from lift.model import Encoder


def make(rgb_file):
    frame = np.load(rgb_file, mmap_mode="r")[28]
    state = Encoder("first").encode(frame)
    mid, bottom, bar, visible = state
    data = json.loads((EXAMPLES / "lift.json").read_text())
    crop = Image.fromarray(frame).crop(CROP).resize(SIZE, Image.Resampling.NEAREST)
    np.testing.assert_array_equal(crop, Image.open(REVIEW / data["image"]))
    r, g, b = frame.astype(int).transpose(2, 0, 1)
    seed = (r - g > 40) & (r - b > 22) & (g < 135)
    ys, xs = np.where(seed)
    left, right = int(xs.min()), int(xs.max())
    low = int(ys.max())
    np.testing.assert_array_equal(state, [(left + right) / 2, low, 39, 1])
    assert len(ys) == 38
    bottom_cols = np.flatnonzero(seed[low])

    mid_layer = Image.new("RGBA", SIZE)
    dx = ImageDraw.Draw(mid_layer)
    for x in (left, right):
        for y in np.flatnonzero(seed[:, x]):
            cell(dx, x, y, (0, 121, 103, 140), "#78edcf")
        rule(dx, (x, 50.65), (x, 52.05), "#007967")
    rule(dx, (left, 51.35), (right, 51.35), "#007967")
    rule(dx, (mid, 50.35), (mid, 52.35), "#007967", 5)

    bottom_layer = Image.new("RGBA", SIZE)
    dy = ImageDraw.Draw(bottom_layer)
    for x in bottom_cols:
        cell(dy, x, low, (179, 78, 35, 168), "#ffbe82")
    rule(dy, (left - 3, low), (left - 0.7, low), "#b34e23")
    rule(dy, (right + 0.7, low), (right + 3, low), "#b34e23")

    data["summary"] = "初版 E 从强红像素量出方块中点与底行，并记录夹爪横杆底行及方块检测标记。四个读数使用页首同一帧。"
    rows = data["groups"][0]["rows"]
    rows[0].update(value=f"{mid:g} px", target=point(mid, 51.35),
                   how=f"在满足 R−G>40、R−B>22、G<135 的强红像素中，取最左第 {left} 列与最右第 {right} 列的中点。")
    rows[1].update(value=f"{bottom:g} px", target=point(int(bottom_cols[len(bottom_cols)//2]), low),
                   how=f"取强红像素的最低一行。第 {low} 行仍有 {len(bottom_cols)} 个像素达标，下方暗红尖角未通过颜色阈值。")
    assert rows[2]["value"] == f"{bar:g} px" and rows[3]["value"] == f"{visible:g}"
    for row, layer, name in ((rows[0], mid_layer, "midpoint"), (rows[1], bottom_layer, "bottom")):
        path = Path(__file__).parent / f"{name}.png"
        layer.save(path)
        row["layer"] = path.resolve().relative_to(REVIEW).as_posix()
    (EXAMPLES / "first" / "lift.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb_file", type=Path, help="Path to development 009/rgb.npy")
    make(parser.parse_args().rgb_file)

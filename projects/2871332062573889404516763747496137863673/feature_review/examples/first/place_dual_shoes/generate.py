"""Draw the first shoe encoder on the same development frame as the feature review."""
import argparse
from itertools import islice
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

ASSETS = Path(__file__).resolve().parent
EXAMPLES = ASSETS.parents[1]
REVIEW = EXAMPLES.parent
sys.path.insert(0, str(EXAMPLES))
import make_shoes as draw

sys.path.insert(0, str(REVIEW.parent / "place_dual_shoes"))
import model


def generate(rgb_path):
    revised = json.loads((EXAMPLES / "place_dual_shoes.json").read_text())
    frame = np.load(rgb_path, mmap_mode="r")[142]
    cropped_frame = Image.fromarray(frame).crop(draw.CROP).resize(draw.SIZE, Image.Resampling.NEAREST)
    np.testing.assert_array_equal(cropped_frame, Image.open(REVIEW / revised["image"]))

    state = model.build_encoder([], "first").encode(frame)
    red, green, blue = frame[140:220, 115:240].astype(np.int16).transpose(2, 0, 1)
    material = ((red - blue < 30) & (green > 85)) | (red - green > 42) | (green - red > 10)
    dark = (green < 55) & (red < 60)
    groups = []
    for original_group in revised["groups"]:
        first_index = original_group["rows"][0]["index"]
        band_index = first_index // 4
        top, bottom = model.BANDS[band_index]
        region = slice(top - 140, bottom - 140)
        supported = material[region].sum(axis=0) >= 4
        cols = np.flatnonzero(supported) + 115
        lo, hi = int(cols[0]), int(cols[-1])
        midpoint = (lo + hi) / 2
        span = hi - lo + 1
        dim_values = state[first_index:first_index + 4]
        np.testing.assert_allclose(dim_values, [span, midpoint - 177, len(cols), dark[region].mean()])

        band = draw.BandEvidence(original_group["label"], band_index, top, bottom, cols,
                                 material[region] & supported, dark[region], None)
        targets = [draw.xy(hi + .5, bottom - 4), draw.xy(midpoint, top + (bottom - top) // 2),
                   draw.xy(int(cols[len(cols) * 2 // 3]), top + 1), draw.mask_target(band.dark, top)]
        side = "左" if midpoint < 177 else "右"
        how = [
            f"最左达标列在 x＝{lo}，最右达标列在 {hi}，从左到右共 {span} 列，中间的空列也计入跨度。",
            f"两端的中点在 x＝{midpoint:g}，位于盒心虚线（x＝177）{side}边 {abs(midpoint-177):g} px。",
            f"每列至少有 4 个颜色符合条件的像素才画蓝刻线。这 {span} 列中有 {len(cols)} 列达标，另 {span-len(cols)} 列未达标。",
            original_group["rows"][3]["how"],
        ]
        values = [f"{dim_values[0]:.0f} px", f"{dim_values[1]:+.1f} px", f"{dim_values[2]:.0f} 列",
                  f"{100*dim_values[3]:.2f}%"]
        rows = []
        for j, layer in enumerate(islice(draw.feature_layers(band), 4)):
            original = original_group["rows"][j]
            target = targets[j]
            assert layer.size == draw.SIZE and layer.getpixel(target)[3] > 0
            path = REVIEW / original["layer"]
            if not np.array_equal(layer, Image.open(path)):
                path = ASSETS / f"s{first_index+j:02d}.png"
                layer.save(path)
            rows.append(dict(name=original["name"], value=values[j], how=how[j],
                             index=first_index+j, target=target, layer=path.relative_to(REVIEW).as_posix()))
        groups.append(dict(label=band.label, rows=rows,
                           columnRuler=dict(left=115, right=239, center=177, supported=cols.tolist())))

    data = dict(revised, summary="初版 E 在远排、近排和盒口上方三条带按颜色找鞋材候选。每条带量跨度、中点偏移、达标列数与暗像素占比，共 12 维。远排左侧的灰色夹爪挡片也满足颜色规则，拉长了测出的跨度。", groups=groups)
    path = ASSETS.with_suffix(".json")
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb", nargs="?", default=draw.DEFAULT_RGB, help="Original development 039 rgb.npy")
    generate(parser.parse_args().rgb)

"""Render each coordinate of the frozen shoe encoder on development 039, frame 142."""
import argparse
from dataclasses import dataclass
import importlib.util
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageColor, ImageDraw


REVIEW = Path(__file__).resolve().parents[1]
MEDIA = REVIEW / "media/examples/shoes"
DEFAULT_RGB = "/private/tmp/state-ed-NUF3Gl/a/train/039/rgb.npy"
CROP = (94, 118, 256, 235)
SCALE = 4
SIZE = ((CROP[2] - CROP[0]) * SCALE, (CROP[3] - CROP[1]) * SCALE)
COLORS = ("#007967", "#b34e23", "#3565b2", "#795395", "#9a6b08")


def xy(x, y):
    """Map a source pixel center to the upscaled crop."""
    return (round((x - CROP[0] + .5) * SCALE), round((y - CROP[1] + .5) * SCALE))


def stroke(layer, points, color, width=3):
    draw = ImageDraw.Draw(layer)
    pixels = [xy(x, y) for x, y in points]
    draw.line(pixels, fill=(255, 251, 239, 245), width=width + 3)
    draw.line(pixels, fill=color, width=width)


def mask_layer(mask, top, color, denominator=False):
    rgb = np.array(ImageColor.getrgb(color))
    rgba = np.zeros((*mask.shape, 4), np.uint8)
    if denominator:
        rgba[:] = (*rgb, 26)
    rgba[mask] = (*rgb, 166)
    inside = cv2.erode(mask.astype("uint8"), np.ones((3, 3), np.uint8),
                       borderType=cv2.BORDER_CONSTANT, borderValue=0)
    rgba[mask & (inside == 0)] = (*np.rint(.57 * rgb + .43 * 255), 230)
    layer = Image.new("RGBA", SIZE)
    patch = Image.fromarray(rgba).resize((mask.shape[1] * SCALE, mask.shape[0] * SCALE),
                                         Image.Resampling.NEAREST)
    corner = xy(114.5, top - .5)
    layer.paste(patch, corner)
    if denominator:
        ImageDraw.Draw(layer).rectangle(
            (corner[0] - 1, corner[1] - 1, corner[0] + patch.width, corner[1] + patch.height),
            outline=(*rgb, 230), width=1)
    return layer


def mask_target(mask, top):
    padded = np.pad(mask.astype("uint8"), 1)
    distance = cv2.distanceTransform(padded, cv2.DIST_L2, 5)[1:-1, 1:-1]
    y, x = np.unravel_index(distance.argmax(), mask.shape)
    assert mask[y, x]
    return xy(115 + int(x), top + int(y))


@dataclass
class BandEvidence:
    label: str
    index: int
    top: int
    bottom: int
    cols: np.ndarray
    material: np.ndarray
    dark: np.ndarray
    tool: np.ndarray

    @property
    def indices(self):
        return [4 * self.index + i for i in range(4)] + [12 + self.index]


def measured_bands(frame, encoder, state, bounds):
    """Locate each of the selected encoder's 15 measurements in this RGB frame."""
    red, green, blue = frame[140:220, 115:240].astype(np.int16).transpose(2, 0, 1)
    tool = encoder.paddle_mask(frame)
    candidates = ((red - blue < 30) & (green > 85)) | (red - green > 42) | (green - red > 10)
    material = candidates & ~tool
    dark = (green < 55) & (red < 60)
    for label, index in (("远排", 1), ("近排", 0), ("盒口上方", 2)):
        top, bottom = bounds[index]
        area = slice(top - 140, bottom - 140)
        supported = material[area].sum(axis=0) >= 4
        cols = np.flatnonzero(supported) + 115
        band = BandEvidence(label, index, top, bottom, cols, material[area] & supported,
                            dark[area], tool[area])
        width = cols[-1] - cols[0] + 1 if len(cols) else 0
        offset = (cols[-1] + cols[0]) / 2 - 177 if len(cols) else 0
        np.testing.assert_allclose([width, offset, len(cols), band.dark.mean(), band.tool.mean()],
                                   state[band.indices], atol=1e-12, rtol=0)
        yield band


def feature_layers(band):
    """Yield the five independent RGBA layers used by the static example and the replay."""
    top, bottom, cols = band.top, band.bottom, band.cols
    span = Image.new("RGBA", SIZE)
    offset = Image.new("RGBA", SIZE)
    for y in range(top + 2, bottom - 2, 4):
        stroke(offset, [(177, y), (177, y + 1)], "#40443f", 2)
    if len(cols):
        lo, hi = int(cols[0]), int(cols[-1])
        y = bottom - 4
        stroke(span, [(lo - .5, y - 2), (lo - .5, y), (hi + .5, y), (hi + .5, y - 2)], COLORS[0])
        y = top + (bottom - top) // 2
        mid = (lo + hi) / 2
        stroke(offset, [(177, y), (mid, y)], COLORS[1], 2)
        stroke(offset, [(mid, y - 3), (mid, y + 3)], COLORS[1])
    yield span
    yield offset
    counted = mask_layer(band.material, top, COLORS[2])
    draw = ImageDraw.Draw(counted)
    for x in cols:
        at, _ = xy(int(x), top)
        draw.line([(at, xy(0, top)[1]), (at, xy(0, top + 2)[1])], fill=COLORS[2], width=2)
    yield counted
    yield mask_layer(band.dark, top, COLORS[3], denominator=True)
    yield mask_layer(band.tool, top, COLORS[4], denominator=True)


def example(rgb_path):
    spec = importlib.util.spec_from_file_location("shoe_model", REVIEW.parent / "place_dual_shoes/model.py")
    model = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(model)
    frame = np.load(rgb_path, mmap_mode="r")[142]
    encoder = model.build_encoder([], model.SELECTED)
    z = encoder.encode(frame)
    MEDIA.mkdir(parents=True, exist_ok=True)
    Image.fromarray(frame).crop(CROP).resize(SIZE, Image.Resampling.NEAREST).save(MEDIA / "frame.png")
    groups = []

    for band in measured_bands(frame, encoder, z, model.BANDS):
        top, bottom, cols = band.top, band.bottom, band.cols
        span, offset, counted, dark_layer, tool_layer = feature_layers(band)
        lo, hi = int(cols[0]), int(cols[-1])
        mid = (lo + hi) / 2
        indices = band.indices
        rows = []

        def add(name, value, how, target, layer):
            index = indices[len(rows)]
            path = MEDIA / f"s{index:02d}.png"
            assert layer.size == SIZE and layer.getpixel(target)[3] > 0
            layer.save(path)
            rows.append(dict(name=name, value=value, how=how, index=index, target=target,
                             layer=path.relative_to(REVIEW).as_posix()))

        y = bottom - 4
        add("鞋材跨度", f"{z[indices[0]]:.0f} px",
            f"像鞋面的部分横跨多宽？最左一列在 x＝{lo}，最右一列在 {hi}。把尺子搭在两端，中间没检出的列也算进跨度。",
            xy(hi + .5, y), span)

        y = top + (bottom - top) // 2
        direction = "左" if mid < 177 else "右"
        add("跨度中点偏移", f"{z[indices[1]]:+.1f} px",
            f"这一段偏哪边？取两端正中间的 x＝{mid:g}，它在盒心虚线（x＝177）{direction}边 {abs(mid - 177):g} px。",
            xy(mid, y), offset)

        tick = int(cols[len(cols) * 2 // 3])
        add("检出鞋材的列数", f"{z[indices[2]]:.0f} 列",
            f"跨度内有几列真的满足判据？每列有至少 4 个鞋材候选像素才画一条蓝刻线。这 {hi-lo+1} 列里有 {len(cols)} 列达标，另 {hi-lo+1-len(cols)} 列未达标。",
            xy(tick, top + 1), counted)

        for name, mask, layer, index, meaning in (
            ("暗像素占比", band.dark, dark_layer, indices[3],
             "整条带有多大面积很暗？阴影、深色鞋面和机械臂暗处，只要 G＜55 且 R＜60 都算。"),
            ("灰色挡片占比", band.tool, tool_layer, indices[4],
             "夹爪的灰色片状部件占了多少画面？E 按灰度和形状框出它，连同边缘一起从鞋材候选中剔除。"),
        ):
            add(name, f"{100 * z[index]:.2f}%", f"{meaning} 着色 {mask.sum()} 像素 ÷ 整条带 {mask.size} 像素。",
                mask_target(mask, top), layer)
        groups.append(dict(label=band.label, rows=rows,
                           columnRuler=dict(left=115, right=239, center=177, supported=cols.tolist())))

    return dict(title="鞋盒的每一排，哪里能看见鞋面？",
                summary="E 固定看鞋盒远排、近排和盒口上方三条水平带。它按颜色挑出像鞋面的像素，剔除灰色挡片，再逐列数像素。每条带的前三个数描述可见鞋材的分布，两只鞋落入同一条带时会合在一起量。后两个数描述这条带里有多少暗处、多少像挡片的区域。每条带测同样五项，共 15 维。",
                frame="开发 039 · 第 142 帧", image="media/examples/shoes/frame.png",
                width=SIZE[0], height=SIZE[1], groups=groups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb", nargs="?", default=DEFAULT_RGB, help="Path to the original development 039 rgb.npy")
    data = example(parser.parse_args().rgb)
    Path(__file__).with_name("place_dual_shoes.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

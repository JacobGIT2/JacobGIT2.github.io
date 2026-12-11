"""Display the native RGB evidence used by the historical shoe-box encoder."""
from functools import lru_cache

import cv2
import numpy as np
from PIL import Image, ImageDraw

from examples import make_shoes as example
from replay_style import cjk_font


GREEN = (75, 246, 119)
ORANGE = (255, 153, 44)
CYAN = (56, 214, 243)
INK = (18, 32, 37)
X0, X1 = 115, 240
Y0, Y1 = 140, 220
BANDS = (("N", 198, 220), ("F", 164, 188), ("U", 140, 164))
REPLAY_SIZE = (1320, 550)
BAND_BOUNDS = tuple((top, bottom) for _, top, bottom in BANDS)
FIELD_NAMES = ("鞋材跨度", "跨度中点偏移", "检出鞋材的列数", "暗像素占比", "灰色挡片占比")
CELL_X = (345, 669, 993)
CELL_WIDTH = 304
ROW_Y = tuple(45 + i * 100 for i in range(5))


def _tint(image, mask, rgb, alpha):
    image[mask] = np.rint((1 - alpha) * image[mask] + alpha * np.asarray(rgb))


def draw(frame, encoder, state):
    """Draw measured evidence and check every displayed measurement against E."""
    painted = frame.copy()
    red, green, blue = frame[Y0:Y1, X0:X1].astype(np.int16).transpose(2, 0, 1)
    material = ((red - blue < 30) & (green > 85)) | (red - green > 42) | (green - red > 10)
    dark = (green < 55) & (red < 60)
    paddle = encoder.paddle_mask(frame)
    if paddle is not None:
        material &= ~paddle

    measured = []
    tool_fractions = []
    for label, top, bottom in BANDS:
        rows = slice(top - Y0, bottom - Y0)
        band = painted[top:bottom, X0:X1]
        shoe = material[rows]
        supported = shoe.sum(axis=0) >= 4
        xs = np.flatnonzero(supported) + X0
        width = xs[-1] - xs[0] + 1 if xs.size else 0
        midpoint = (xs[0] + xs[-1]) / 2 - 177 if xs.size else 0
        measured.extend((width, midpoint, len(xs), dark[rows].mean()))

        _tint(band, dark[rows], CYAN, .42)
        _tint(band, shoe & supported, GREEN, .60)
        if paddle is not None:
            _tint(band, paddle[rows], ORANGE, .69)
            tool_fractions.append(paddle[rows].mean())

        # Brackets sit outside the measured columns, including on an empty row.
        for x, tick in ((X0 - 2, -3), (X1 + 1, 3)):
            cv2.line(painted, (x, top), (x, bottom - 1), CYAN, 1)
            cv2.line(painted, (x + tick, top), (x, top), CYAN, 1)
            cv2.line(painted, (x + tick, bottom - 1), (x, bottom - 1), CYAN, 1)
        at = (X0 - 17, (top + bottom) // 2 + 3)
        cv2.putText(painted, label, at, cv2.FONT_HERSHEY_SIMPLEX, .34, INK, 2, cv2.LINE_AA)
        cv2.putText(painted, label, at, cv2.FONT_HERSHEY_SIMPLEX, .34, CYAN, 1, cv2.LINE_AA)

        if xs.size:
            # The horizontal bar includes any unsupported columns between its ends.
            y = bottom - 2
            lo, hi = int(xs[0]), int(xs[-1])
            cv2.line(painted, (lo, y), (hi, y), INK, 3)
            cv2.line(painted, (lo, y), (hi, y), GREEN, 1)
            for x in (lo, hi):
                cv2.line(painted, (x, y - 3), (x, y), GREEN, 1)
            x_mid = int(np.rint(177 + midpoint))
            cv2.line(painted, (x_mid, y - 2), (x_mid, y + 1), GREEN, 1)

    np.testing.assert_allclose(measured + tool_fractions, state, atol=1e-7, rtol=0)
    return painted


def values(state):
    """Rows list the dimensions in their order in the frozen 15-vector."""
    z = np.asarray(state)
    lines = ["             span   mid-x   #cols  (px)"]
    for index, name in ((0, "Near"), (4, "Far"), (8, "Upper")):
        width, middle, count = z[index:index + 3]
        lines.append(f"{index:>1}-{index+2:<2} {name:<5}   {width:4.0f}   {middle:+5.1f}   {count:4.0f}")
    lines.extend([
        "mid-x is relative to x=177 px",
        "                   Near     Far   Upper",
        f"3,7,11   dark     {z[3]:.3f}   {z[7]:.3f}   {z[11]:.3f}",
        f"12-14    tool     {z[12]:.3f}   {z[13]:.3f}   {z[14]:.3f}",
        "Fractions of band area, 0 to 1",
    ])
    return lines


@lru_cache(maxsize=1)
def _replay_template():
    """Draw stable labels once; the RGB and all 15 measurements change each frame."""
    panel = Image.new("RGB", REPLAY_SIZE, "#fafbf8")
    d = ImageDraw.Draw(panel)
    ink, muted = "#19343b", "#506669"
    d.text((16, 3), "当前 RGB", font=cjk_font(22, True), fill=ink)
    d.text((16, 282), "原图上的三条采样带", font=cjk_font(21, True), fill=ink)
    d.text((16, 316), "每个框从 x = 115 到 239", font=cjk_font(16), fill=muted)
    d.text((16, 513), "偏移以盒心 x = 177 为零点", font=cjk_font(16), fill=muted)
    d.line((330, 2, 330, 535), fill="#cbd6d0")
    for left, name, index in zip(CELL_X, ("远排", "近排", "盒口上方"), (1, 0, 2)):
        top, bottom = BAND_BOUNDS[index]
        d.text((left, 3), name, font=cjk_font(22, True), fill=ink)
        d.text((left + CELL_WIDTH, 7), f"y = {top}–{bottom - 1}", font=cjk_font(15), fill=muted, anchor="rt")
        d.line((left, 35, left + CELL_WIDTH - 1, 35), fill="#a5b7ae")
        for j, y in enumerate(ROW_Y):
            color = example.COLORS[j]
            d.rectangle((left, y + 1, left + 3, y + 21), fill=color)
            d.text((left + 10, y), FIELD_NAMES[j], font=cjk_font(17), fill=ink, anchor="lt")
    return panel


def _locator(canvas, source):
    """Use the original frame coordinates to locate the three matrix columns."""
    crop = (108, 128, 247, 226)
    width = 214
    scale = width / (crop[2] - crop[0])
    left, top = 96, 348
    locator = source.crop(crop).resize((width, round((crop[3] - crop[1])*scale)), Image.Resampling.NEAREST)
    canvas.paste(locator, (left, top))
    d = ImageDraw.Draw(canvas)
    for name, i in (("盒口上方", 2), ("远排", 1), ("近排", 0)):
        y1, y2 = BAND_BOUNDS[i]
        x0, x1 = left + (X0 - crop[0])*scale, left + (X1 - crop[0])*scale
        y0, y1 = top + (y1 - crop[1])*scale, top + (y2 - crop[1])*scale
        box = (round(x0), round(y0), round(x1)-1, round(y1)-1)
        d.rectangle(box, outline="#fffdf4", width=3)
        d.rectangle(box, outline="#254d49", width=1)
        mid = round((y0 + y1) / 2)
        d.line((84, mid, box[0], mid), fill="#254d49", width=2)
        d.text((78, mid), name, font=cjk_font(16, True), fill="#23494b", anchor="rm")


def replay_panel(frame, encoder, state):
    """Per-frame RGB, locator, and fifteen independent static-example overlays."""
    panel = _replay_template().copy()
    source = Image.fromarray(frame)
    panel.paste(source.resize((300, 225), Image.Resampling.NEAREST), (16, 40))
    _locator(panel, source)
    d = ImageDraw.Draw(panel)
    bands = example.measured_bands(frame, encoder, state, BAND_BOUNDS)
    for left, band in zip(CELL_X, bands):
        # Crop both the RGB and the annotation to E's half-open sampling bounds
        # before resampling, so even pixels along the edge use only this band.
        crop = (X0, band.top, X1, band.bottom)
        native = source.crop(crop)
        tile_size = (CELL_WIDTH, round(CELL_WIDTH * native.height / native.width))
        raw = native.resize((native.width * example.SCALE, native.height * example.SCALE),
                            Image.Resampling.NEAREST).convert("RGBA")
        layer_crop = tuple((v - example.CROP[i % 2]) * example.SCALE for i, v in enumerate(crop))
        width, offset, count, dark, tool = state[band.indices]
        display = (f"{width:.0f} px", f"{offset:+.1f} px" if count else "0 px · 无达标列",
                   f"{count:.0f} 列", f"{dark:.2%}", f"{tool:.2%}")
        for field, (layer, value, y) in enumerate(zip(example.feature_layers(band), display, ROW_Y)):
            d.text((left + CELL_WIDTH, y), value, fill=example.COLORS[field],
                   font=cjk_font(18, True), anchor="rt")
            evidence = Image.alpha_composite(raw, layer.crop(layer_crop)).convert("RGB")
            tile = evidence.resize(tile_size, Image.Resampling.LANCZOS)
            panel.paste(tile, (left, y + 24))
    return panel

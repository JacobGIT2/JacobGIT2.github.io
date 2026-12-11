"""Rebuild laptop feature layers and rule examples from development videos 019 and 039."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

EXAMPLES = Path(__file__).resolve().parent
REVIEW = EXAMPLES.parent
sys.path.insert(0, str(REVIEW))
import laptop

CROP = (100, 54, 278, 206)
SCALE = 4
SIZE = ((CROP[2] - CROP[0]) * SCALE, (CROP[3] - CROP[1]) * SCALE)
COLORS = ["#007967", "#b34e23", "#3565b2", "#795395", "#9a6b08"]
MEDIA = Path("media/examples/laptop")


def point(native):
    # Pixel centers stay aligned with Pillow's crop and resize operations.
    local = (np.asarray(native) - CROP[:2] + 0.5) * SCALE - 0.5
    return tuple(int(i) for i in np.rint(local))


def stroke(draw, points, color, width=1.2):
    coords = [point(p) for p in points]
    draw.line(coords, fill="#fffff5", width=round((width + 1.15) * SCALE))
    draw.line(coords, fill=color, width=round(width * SCALE))


def dashes(draw, start, end, color):
    delta = end - start
    length = np.linalg.norm(delta)
    for i in np.arange(0, length, 5):
        a, b = i / length, min(length, i + 3) / length
        stroke(draw, [start + a * delta, start + b * delta], color, 0.85)


def dot(draw, center, color, radius=1.7):
    x, y = point(center)
    r = round(radius * SCALE)
    draw.ellipse((x-r, y-r, x+r, y+r), fill=color, outline="#fffff5", width=3)


def rule_comparison(encoder, videos_dir):
    references = json.loads((REVIEW.parent / "open_laptop/references.json").read_text())["readings"]
    cases = [
        ("039", 228, False, .86, "斜视。转轴边上方有一条近似平行的屏幕上沿，沿垂直方向量两边的间距。"),
        ("019", 0, True, .86, "正视。用底座前沿估计转轴，再用外盖的两条边估算露出的盖宽。外盖朝向相机，取负值。"),
        ("039", 20, False, .50, "斜视。E 把一条边当作转轴，剩下的线没有通过盖边筛选。E 在这条规则里直接填 0 px。"),
    ]
    rows, images = [], []
    for episode, n, frontal, expected_score, description in cases:
        frame = np.load(videos_dir / episode / "rgb.npy", mmap_mode="r", allow_pickle=False)[n]
        gray = laptop.model.canonical_gray(frame)
        assert np.array_equal(gray, cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY))
        anchor, span, bottom, _ = laptop.model.trace_silhouette(gray)
        lines = encoder.lines(gray, anchor)
        assert (encoder.frontal(lines, anchor, gray) is not None) == frontal
        result, edges = laptop._boundary_evidence(encoder, lines, gray, anchor, span, bottom)
        d, _, _, q = result
        state = encoder.encode(frame)
        np.testing.assert_allclose([d, q], state[[0, 4]])
        assert q == expected_score and edges
        marked = frame.copy()
        for a, b, color in edges:
            laptop._line(marked, a, b, color, 2)
        dest = MEDIA / f"rule-{episode}-{n}.png"
        Image.fromarray(marked).crop(CROP).resize(
            (SIZE[0] // 2, SIZE[1] // 2), Image.Resampling.BILINEAR
        ).save(REVIEW / dest)
        reference = references[episode][str(n)]
        measured = f"{d:+.2f}" if d else "0"
        rows.append([f"{episode} / {n}", description,
                     f"{measured} / 约 {reference:+d} px".replace("-", "−"), f"{q:.2f}"])
        images.append(dict(src=dest.as_posix(), alt=f"开发 {episode} 第 {n} 帧。{description}"))
    return dict(title="同样的 0.86，怎么会量出相反的盖宽？",
                headers=["示范 / 帧", "E 怎么量", "盖宽 d（E / RGB 估读）", "规则分数 q"],
                rows=rows, images=images,
                note="橙线标出 E 采用的底座或转轴边，绿线标出参与测量的盖边。RGB 估读是从原帧独立量出的近似值。前两帧的测量规则和盖宽符号都不同，两条规则却都写了 0.86。最后一帧的 0 px 暴露了漏检，银色外盖在画面里仍有明显宽度。")


def generate(rgb_path):
    frame = np.load(rgb_path, mmap_mode="r", allow_pickle=False)[228]
    if hashlib.sha256(frame.tobytes()).hexdigest() != "79027284e314c84eb9bfeddfdf49e3acd425fb048512831dcea88537fc62b836":
        raise ValueError("Expected native RGB from open_laptop development 039, frame 228")
    fit = json.loads((REVIEW.parent / "rgb_decoder/open_laptop/fit.json").read_text())
    if hashlib.sha256(laptop.source.read_bytes()).hexdigest() != fit["ed_sha256"]:
        raise ValueError("The historical encoder source has changed")

    encoder = laptop.model.build_encoder([], laptop.model.SELECTED)
    width, x, hinge_y, theta, score = encoder.encode(frame)
    gray = laptop.model.canonical_gray(frame)
    assert np.array_equal(gray, cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY))
    anchor, span, bottom, _ = laptop.model.trace_silhouette(gray)
    lines = encoder.lines(gray, anchor)
    measured, edges = laptop._boundary_evidence(encoder, lines, gray, anchor, span, bottom)
    np.testing.assert_allclose([width, hinge_y, theta, score], measured)
    assert x == anchor and encoder.frontal(lines, x, gray) is None and score == 0.86
    top, = [(np.array(a), np.array(b)) for a, b, c in edges if c == laptop.GREEN]
    base, = [(np.array(a), np.array(b)) for a, b, c in edges if c == laptop.ORANGE]

    hinge = np.array([x, hinge_y])
    tangent = np.array([np.cos(theta), np.sin(theta)])
    normal = np.array([tangent[1], -tangent[0]])
    top_point = top[0]
    foot = top_point - width * normal
    np.testing.assert_allclose((foot - hinge) @ normal, 0, atol=1e-6)
    dx, dy = base[1] - base[0]
    np.testing.assert_allclose(np.arctan2(dy, dx), theta, atol=1e-6)

    folder = REVIEW / MEDIA
    folder.mkdir(parents=True, exist_ok=True)
    Image.fromarray(frame).crop(CROP).resize(SIZE, Image.Resampling.BILINEAR).save(folder / "frame.png")
    rows = []

    def layer(index):
        overlay = Image.new("RGBA", SIZE)
        return overlay, ImageDraw.Draw(overlay), COLORS[index]

    def save(overlay, filename, target, name, value, how):
        dest = MEDIA / (filename + ".png")
        target_xy = point(target)
        assert overlay.getpixel(target_xy)[3] > 0
        overlay.save(REVIEW / dest)
        rows.append(dict(name=name, value=value, how=how, index=len(rows),
                         target=target_xy, layer=dest.as_posix()))

    overlay, draw, color = layer(0)
    stroke(draw, [top_point, foot], color, 1.6)
    for p in (top_point, foot):
        stroke(draw, [p - tangent * 3, p + tangent * 3], color)
    save(overlay, "width", (foot + top_point) / 2, "盖板投影宽度 d", f"{width:+.2f} px",
         "从屏幕上沿左端向转轴作垂线。两端的距离是盖宽，露出内屏时取正值。")

    overlay, draw, color = layer(1)
    # Frozen trace_silhouette sums dark pixels by column over these rows.
    # Stop at the first column where the cumulative count reaches six.
    evidence = gray[71:198, 65:anchor+1] < 201
    assert evidence[:, :-1].sum() < 6 <= evidence.sum()
    yy, xx = np.nonzero(evidence)
    evidence_xy = np.column_stack((65 + xx, 71 + yy))
    in_column = evidence_xy[evidence_xy[:, 0] == anchor]
    start, end = in_column[0], in_column[-1]
    dashes(draw, [anchor, start[1] - 9], start, color)
    dashes(draw, end, [anchor, end[1] + 7], color)
    for p in evidence_xy:
        cx, cy = point(p)
        draw.rectangle([cx-2, cy-2, cx+1, cy+1], fill=color)
    save(overlay, "anchor-x", in_column[len(in_column) // 2], "锚点横坐标 x", f"{x:.0f} px",
         "从左向右累计灰度低于 201 的像素。第 6 个暗像素所在的列就是锚点。")

    overlay, draw, color = layer(2)
    dashes(draw, np.array([CROP[0] + 8, hinge_y]), hinge, color)
    stroke(draw, [hinge, base[0]], color)
    dot(draw, hinge, color, 2.1)
    save(overlay, "hinge-y", hinge, "转轴纵坐标 y", f"{hinge_y:.2f} px",
         "把检测到的转轴边延长到锚点列，取交点在原图中的行号。")

    overlay, draw, color = layer(3)
    angle_origin = hinge + 18 * tangent
    stroke(draw, [angle_origin, angle_origin + tangent * 44], color)
    dashes(draw, angle_origin, angle_origin + [23, 0], color)
    arc = [angle_origin + 16 * np.array([np.cos(t), np.sin(t)]) for t in np.linspace(0, theta, 18)]
    stroke(draw, arc, color, 0.85)
    save(overlay, "angle", arc[len(arc) // 2], "转轴方向 θ", f"{theta:+.3f} rad".replace("-", "−"),
         "读转轴边与向右水平线的夹角。图像的纵轴向下，这条边向右上倾斜，角度为负。")

    overlay, draw, color = layer(4)
    for a, b in [base, top]:
        stroke(draw, [a, b], color, 1.25)
        for p in (a, b):
            dot(draw, p, color)
    save(overlay, "rule-score", top[0] + 0.72 * (top[1] - top[0]), "预设置信档位 q", f"{score:.2f}",
         "本帧选中了转轴候选边和近似平行的屏幕上沿。E 用它们量出 +41.61 px，并返回这条规则预设的 0.86。另一条测外盖的规则也取 0.86，单看 q 分不出两者。")

    example = dict(title="盖板相对转轴露出了多宽？",
                   summary="E 沿垂直于转轴的方向量盖板投影，用正负号区分屏幕面和外盖。另有三个数定位转轴和测量方向，最后一项 q 是作者给所用规则预设的置信档位。本帧保持原图左右方向。",
                   frame="开发 039 · 第 228 帧", image=(MEDIA / "frame.png").as_posix(),
                   width=SIZE[0], height=SIZE[1], groups=[dict(label="盖板", rows=rows)],
                   ruleComparison=rule_comparison(encoder, rgb_path.parent.parent))
    (EXAMPLES / "open_laptop.json").write_text(json.dumps(example, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb", type=Path, help="Native laptop b/train/039/rgb.npy, alongside b/train/019")
    generate(parser.parse_args().rgb)

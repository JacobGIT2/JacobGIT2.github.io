"""Render the checked reverse step CSV against the original RGB at each source frame.

Requires Python 3, NumPy, Pillow, FFmpeg/FFprobe with libx264 and a CJK font.
Run evaluate.py first, then python -B render.py [--test ROOT | --source-root ROOT].
"""

import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
RUN = HERE.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(RUN.parents[1] / "annotated_runs/place_dual_shoes/data"))
sys.path.insert(0, str(RUN / "feature_review"))
from packets import check_arrays, read_source, read_table
from reader_replay import read_labels

TARGETS = ((176, 206), (176, 172))
SIDES = ("left", "right")
MODES = ("label", "observed", "chained")
INK, MUTED, PAPER, RULE = "#18372e", "#52685f", "#f6f8f5", "#d0dcd3"
COLORS = ("#344b58", "#0a8066", "#ae501b")
TARGET_COLORS = ("#42e6b5", "#ffc675")
FONT_PATHS = (
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
)
SIZE = (1088, 540)
GRAPH_LEFT, GRAPH_RIGHT = 600, 1047
GRAPH_TOPS = (311, 398)
GRAPH_HEIGHT = 53


def load_fonts(override):
    path = override or next((p for p in FONT_PATHS if Path(p).is_file()), None)
    if not path:
        raise RuntimeError("Pass --font with a Chinese TrueType/OpenType font.")
    return {size: ImageFont.truetype(str(path), size) for size in (16, 17, 19, 21, 24)}


def read_rows(path):
    with path.open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def number(value):
    return float(value) if value else None


def format_distance(value):
    return "—" if value is None else f"{value:.2f}"


def plot_y(reading, shoe):
    return GRAPH_TOPS[shoe] + GRAPH_HEIGHT * (1 - reading / 100)


def plot_x(k, last):
    return GRAPH_LEFT + (GRAPH_RIGHT - GRAPH_LEFT) * k / last


def trace(draw, points, color, width, dash=False):
    for i, (a, b) in enumerate(zip(points, points[1:])):
        if a and b and (not dash or i % 8 < 4):
            draw.line((a, b), fill=color, width=width)


def template(episode, seed, values, fonts):
    image = Image.new("RGB", SIZE, PAPER)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, SIZE[0], 49), fill="#173c32")
    draw.text((20, 10), "双鞋入盒  /  逆序指令回放", font=fonts[24], fill="white")
    draw.text((1066, 13), f"外部测试 {episode}    种子 {seed}",
              font=fonts[19], fill="#d8e9df", anchor="rt")
    draw.text((20, 60), "原示范 RGB 倒放", font=fonts[21], fill=INK)
    draw.text((500, 67), "带独立标注", font=fonts[16], fill=MUTED, anchor="rt")
    draw.text((525, 60), "当前距离与绝对误差", font=fonts[21], fill=INK)
    draw.text((1066, 67), "原图像素 px", font=fonts[16], fill=MUTED, anchor="rt")
    for x, title in zip((528, 750, 850, 953, 1061), ("来源", "左鞋", "右鞋", "左误差", "右误差")):
        draw.text((x, 102), title, font=fonts[17], fill=MUTED, anchor="lt" if x == 528 else "rt")
    for j, label in enumerate(("独立标注", "末帧 E 初始化", "正向 D 终点初始化")):
        y = 140 + 43*j
        draw.line((525, y-11, 1066, y-11), fill=RULE)
        draw.text((528, y), label, font=fonts[17], fill=COLORS[j], anchor="lt")
    draw.text((525, 266), "整段距离变化", font=fonts[21], fill=INK)
    draw.text((1066, 273), "竖线为当前逆序步", font=fonts[16], fill=MUTED, anchor="rt")
    last = len(values["label"]) - 1
    for shoe, title in enumerate(("左鞋", "右鞋")):
        top = GRAPH_TOPS[shoe]
        draw.text((530, top+18), title, font=fonts[19], fill=INK, anchor="lt")
        draw.text((594, top-2), "100", font=fonts[16], fill=MUTED, anchor="rt")
        draw.text((594, top+GRAPH_HEIGHT-10), "0", font=fonts[16], fill=MUTED, anchor="rt")
        for fraction in (0, .5, 1):
            y = top + GRAPH_HEIGHT * fraction
            draw.line((GRAPH_LEFT, y, GRAPH_RIGHT, y), fill=RULE)
        for index, mode in enumerate(MODES):
            points = [(plot_x(k, last), plot_y(pair[shoe], shoe)) if pair[shoe] is not None else None
                      for k, pair in enumerate(values[mode])]
            trace(draw, points, COLORS[index], (3, 4, 2)[index], dash=(mode == "chained"))
    draw.text((GRAPH_LEFT, 462), "0", font=fonts[16], fill=MUTED, anchor="lt")
    draw.text(((GRAPH_LEFT+GRAPH_RIGHT)//2, 462), "逆序步 k", font=fonts[16], fill=MUTED, anchor="mt")
    draw.text((GRAPH_RIGHT, 462), str(last), font=fonts[16], fill=MUTED, anchor="rt")
    draw.line((20, 493, 1067, 493), fill=RULE)
    return image


def scene_with_labels(rgb, centers, distances):
    scene = Image.fromarray(rgb).resize((480, 360), Image.Resampling.BILINEAR)
    draw = ImageDraw.Draw(scene)
    for i, ((x, y), center) in enumerate(zip(TARGETS, centers)):
        x, y = 1.5*x, 1.5*y
        if center is not None and distances[i] < 100:
            sx, sy = (v*1.5 for v in center)
            draw.line((x, y, sx, sy), fill=INK, width=4)
            draw.line((x, y, sx, sy), fill="white", width=2)
            draw.ellipse((sx-4, sy-4, sx+4, sy+4), fill="white", outline=INK, width=1)
        for line in ((x-5, y, x+5, y), (x, y-5, x, y+5)):
            draw.line(line, fill=INK, width=5)
            draw.line(line, fill=TARGET_COLORS[i], width=2)
    return scene


def annotated_frame(base, rgb, centers, values, errors, row, last, dt, fonts):
    image = base.copy()
    k, t = int(row["k"]), int(row["original_frame"])
    image.paste(scene_with_labels(rgb, centers, values["label"][k]), (20, 94))
    draw = ImageDraw.Draw(image)
    draw.text((20, 462), f"原帧 {t} / {last}     原时间 {t*dt:.2f} 秒",
              font=fonts[19], fill=INK, anchor="lt")
    for j, mode in enumerate(MODES):
        pair = values[mode][k]
        for x, value in zip((750, 850, 953, 1061), [*pair, *errors[mode][k]]):
            draw.text((x, 140+43*j), format_distance(value),
                      font=fonts[19], fill=COLORS[j], anchor="rt")
    x = plot_x(k, last)
    for shoe, top in enumerate(GRAPH_TOPS):
        draw.line((x, top-4, x, top+GRAPH_HEIGHT+4), fill="#62756b", width=1)
        for i, mode in enumerate(MODES):
            distance = values[mode][k][shoe]
            if distance is not None:
                y = plot_y(distance, shoe)
                radius = (5, 4, 2)[i]
                draw.ellipse((x-radius, y-radius, x+radius, y+radius), fill=COLORS[i])
    command = f"送入原指令 a[{row['action_index']}]" if k else "初始化"
    draw.text((20, 508), f"逆序步 {k} / {last}     回放时间 {k*dt:.2f} 秒     {command}",
              font=fonts[19], fill=INK, anchor="lt")
    return image


def export_episode(stage, source, rows, args, dt, fonts):
    episode = source["packet_id"]
    if args.source_root:
        rgb, actions = read_source(source, args.source_root)
    else:
        folder = args.test / episode
        rgb, actions = [np.load(folder / name, mmap_mode="r") for name in ("rgb.npy", "actions.npy")]
        check_arrays(source, rgb, actions, folder)
    n = len(rgb)
    if [(int(r["k"]), int(r["original_frame"])) for r in rows] != [(k, n-1-k) for k in range(n)]:
        raise ValueError(f"Unexpected frame order in episode {episode}")
    refs, centers, _ = read_labels(RUN / "test_reader" / episode / "labels.csv", n, TARGETS, 100)
    values = {m: [[number(r[f"{m}_{s}"]) for s in SIDES] for r in rows] for m in MODES}
    errors = {"label": [[None, None]]*n, **{m: [[number(r[f"{m}_abs_{s}"]) for s in SIDES]
                                                for r in rows] for m in ("observed", "chained")}}
    if values["label"] != refs[::-1]:
        raise ValueError(f"Reader mismatch in episode {episode}")
    commands = [[number(r[f"action_{j}"]) for j in range(14)] for r in rows]
    if (rows[0]["action_index"] or any(v is not None for v in commands[0])
            or [int(r["action_index"]) for r in rows[1:]] != list(range(n-2, -1, -1))):
        raise ValueError(f"Unexpected action indices in episode {episode}")
    np.testing.assert_array_equal(np.asarray(commands[1:], dtype="<f4"), actions[::-1])
    base = template(episode, source["source_seed"], values, fonts)
    filename = f"test-{episode}-reverse.mp4"
    output = stage / filename
    frame_ms = int(round(dt*1000))
    if abs(dt - frame_ms/1000) > 1e-10:
        raise ValueError("Expected a frame period expressible in milliseconds")
    command = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s",
               f"{SIZE[0]}x{SIZE[1]}", "-framerate", f"1000/{frame_ms}", "-i", "pipe:0",
               "-an", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-g", "16",
               "-video_track_timescale", "1000", "-movflags", "+faststart", str(output)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            for row in rows:
                t = int(row["original_frame"])
                frame = annotated_frame(base, rgb[t], centers[t], values, errors, row, n-1, dt, fonts)
                encoder.stdin.write(frame.tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(f"FFmpeg failed encoding {output}")
    times = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
                                     "-show_frames", "-show_entries", "frame=pts_time",
                                     "-of", "json", str(output)])
    np.testing.assert_allclose([float(f["pts_time"]) for f in json.loads(times)["frames"]],
                               np.arange(n)*dt, atol=1e-7, rtol=0)
    print(f"{filename}  {n} frames", flush=True)
    return {"seed": int(source["source_seed"]), "video": f"media/{filename}", "frames": n,
            "values": values, "actions": [None, *commands[1:]]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    inputs = parser.add_mutually_exclusive_group()
    inputs.add_argument("--test", type=Path, default=Path("/private/tmp/ed-loop-OvSFGp/test/a"),
                        help="historical external RGB/action packet directory")
    inputs.add_argument("--source-root", type=Path, help="parent of keypoint-test-rgb")
    parser.add_argument("--font", type=Path, help="optional CJK font file")
    args = parser.parse_args()
    fonts = load_fonts(args.font)
    summary = json.loads((HERE / "summary.json").read_text())
    data = {"dt": summary["time_step_seconds"], "episodes": {}, "pooled": summary["pooled"]}
    rows = read_rows(HERE / "frames.csv")
    media = HERE / "media"
    media.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=media) as temporary:
        stage = Path(temporary)
        for source in (s for s in read_table() if s["split"] == "external"):
            episode = source["packet_id"]
            subset = [r for r in rows if r["episode"] == episode]
            entry = export_episode(stage, source, subset, args, data["dt"], fonts)
            entry["scores"] = summary["episodes"][episode]["scores"]
            data["episodes"][episode] = entry
        manifest = json.dumps(data, separators=(",", ":"), allow_nan=False)
        (stage / "replay.js").write_text("window.REVERSE_REPLAY=" + manifest + ";\n", encoding="utf-8")
        for file in sorted(stage.iterdir(), key=lambda file: file.suffix == ".js"):
            file.replace(media / file.name)


if __name__ == "__main__":
    main()

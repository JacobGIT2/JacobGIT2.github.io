"""Replay the frozen shoe-distance model offline and score it against the original reader labels.

Pass --test for original RGB/action packets or --source-root for the source NPZ collection.
The CSV runs from original frame T to frame 0. Its forward baseline uses the same frame alignment.
"""

import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile

import numpy as np

HERE = Path(__file__).resolve().parent
RUN = HERE.parent
AUTHOR = RUN / "author"
sys.dont_write_bytecode = True
sys.path[:0] = [
    str(AUTHOR),
    str(RUN / "feature_review"),
    str(RUN.parents[1] / "annotated_runs" / "place_dual_shoes" / "data"),
]
from model import D, E, rollout
from packets import check_arrays, read_source, read_table
from reader_replay import read_labels

TARGETS = ((176, 206), (176, 172))
SIDES = ("left", "right")
MODES = ("observed", "chained", "forward")
ARCHIVED = ("model.py", "extractor.py", "extractor_v1.npz", "dynamics.py", "dynamics_v1.npz")


def verify_model():
    hashes = {}
    with ZipFile(RUN / "world_model_bundle.zip") as bundle:
        for name in ARCHIVED:
            data = (AUTHOR / name).read_bytes()
            if data != bundle.read(name):
                raise ValueError(f"Archive mismatch for {name}")
            hashes[name] = hashlib.sha256(data).hexdigest()
    return hashes


def reverse_rollout(initial_state, actions):
    states = [initial_state]
    for command in reversed(actions):
        states.append(D(states[-1], command))
    return np.stack(states)


def report_scores(rows, mode):
    forecast_key = "original_frame" if mode == "forward" else "k"
    forecast = [row for row in rows if row[forecast_key] > 0]
    scored = [row for row in forecast if row[mode + "_mae"] is not None]
    peak = max(scored, key=lambda row: row[mode + "_mae"])
    peak_keys = ("episode", "k", "original_frame", "label_left", "label_right",
                 mode + "_left", mode + "_right")
    scores = {
        "forecast_frames": len(forecast),
        "scored_frames": len(scored),
        "mae": float(np.mean([r[mode + "_mae"] for r in scored])),
        "frames_ge_5": sum(r[mode + "_mae"] >= 5 for r in scored),
        "peak": {**{key: peak[key] for key in peak_keys}, "mae": peak[mode + "_mae"]},
    }
    for side in SIDES:
        values = [r[mode + "_abs_" + side] for r in forecast if r["label_" + side] is not None]
        scores["scored_" + side] = len(values)
        scores["mae_" + side] = float(np.mean(values))
        scores["peak_abs_" + side] = max(values)
    return scores


def check_forward(episode, forward, observed_terminal, labels):
    path = RUN / "feature_review" / "media" / f"test-{episode}-errors.csv"
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    np.testing.assert_array_equal([int(r["frame"]) for r in rows], np.arange(len(forward)))
    archived = np.array([[float(row[f"D_{s}_px"]) for s in SIDES] for row in rows])
    archived_labels = [[float(r[f"reader_{s}_px"] or "nan") for s in SIDES] for r in rows]
    np.testing.assert_allclose(forward, archived, rtol=0, atol=1e-4)
    np.testing.assert_allclose(observed_terminal, [float(rows[-1][f"E_{s}_px"]) for s in SIDES],
                               rtol=0, atol=1e-4)
    np.testing.assert_allclose(labels, archived_labels, rtol=0, atol=1e-8, equal_nan=True)
    return float(np.max(np.abs(forward - archived)))


def make_rows(episode, labels, states, actions):
    rows = []
    for k, ref in enumerate(reversed(labels)):
        t = len(actions) - k
        row = {"episode": episode, "k": k, "original_frame": t, "action_index": t if k else None}
        for side, value in zip(SIDES, ref):
            row["label_" + side] = float(value) if np.isfinite(value) else None
        for mode in MODES:
            point = states[mode][k]
            for side, pred in zip(SIDES, point):
                row[mode + "_" + side] = float(pred)
        for mode in MODES:
            for side in SIDES:
                value = row["label_" + side]
                row[mode + "_abs_" + side] = (
                    abs(row[mode + "_" + side] - value) if value is not None else None
                )
            errors = [row[mode + "_abs_" + side] for side in SIDES]
            row[mode + "_mae"] = sum(errors) / 2 if None not in errors else None
        for i in range(actions.shape[1]):
            row[f"action_{i}"] = float(actions[t, i]) if k else None
        rows.append(row)
    return rows


def endpoint_error(a, b):
    errors = np.abs(np.asarray(a, dtype=float) - np.asarray(b, dtype=float))
    return {"absolute_left": float(errors[0]), "absolute_right": float(errors[1]),
            "mae": float(np.mean(errors))}


def value_range(path):
    return {"min": np.nanmin(path, axis=0).tolist(), "max": np.nanmax(path, axis=0).tolist(),
            "change_from_reverse_start_to_end": (path[-1] - path[0]).astype(float).tolist()}


def first_crossings(rows):
    crossings = {}
    for side in SIDES:
        result = {}
        for name in ("label", "observed", "chained"):
            column = name + "_" + side
            step = next((r["k"] for r in rows if r[column] is not None and r[column] >= 90), None)
            result[name + "_k"] = step
            if name != "label":
                reference = result["label_k"]
                result[name + "_lag_steps"] = (
                    step - reference if step is not None and reference is not None else None
                )
        crossings[side] = result
    return crossings


def evaluate_episode(source, args):
    episode = source["packet_id"]
    if args.source_root:
        rgb, actions = read_source(source, args.source_root)
    else:
        packet = args.test / episode
        rgb = np.load(packet / "rgb.npy", mmap_mode="r", allow_pickle=False)
        actions = np.load(packet / "actions.npy", mmap_mode="r", allow_pickle=False)
        check_arrays(source, rgb, actions, packet)

    # The rollout API accepts one image. Subsequent predictions see only the last state and a command.
    forward = rollout(rgb[0], actions)
    observed_terminal = E(rgb[-1])
    states = {"observed": reverse_rollout(observed_terminal, actions),
              "chained": reverse_rollout(forward[-1], actions),
              "forward": forward[::-1]}
    label_path = RUN / "test_reader" / episode / "labels.csv"
    labels, _, _ = read_labels(label_path, len(rgb), TARGETS, 100)
    labels = np.asarray(labels, dtype=float)
    if not np.isfinite(labels[[0, -1]]).all():
        raise ValueError(f"Episode {episode} needs readable endpoints for recovery scoring")
    forward_diff = check_forward(episode, forward, observed_terminal, labels)
    rows = make_rows(episode, labels, states, actions)
    endpoints = {"reader_original_start": labels[0].tolist(),
                 "reader_original_end": labels[-1].tolist(),
                 "E_original_start": forward[0].tolist()}
    for mode in ("observed", "chained"):
        start, end = states[mode][[0, -1]]
        endpoints[mode] = {"reverse_start": start.tolist(), "reverse_end": end.tolist(),
                           "initial_error_vs_reader_end": endpoint_error(start, labels[-1]),
                           "recovery_vs_reader_start": endpoint_error(end, labels[0]),
                           "recovery_vs_E_original_start": endpoint_error(end, forward[0])}
    summary = {
        "frames": len(rgb), "transitions": len(actions),
        "source_npz": source["source_npz"],
        "rgb_array_sha256": source["rgb_array_sha256"],
        "actions_array_sha256": source["actions_array_sha256"],
        "reader_file_sha256": hashlib.sha256(label_path.read_bytes()).hexdigest(),
        "max_forward_difference_vs_archive": forward_diff,
        "scores": {mode: report_scores(rows, mode) for mode in MODES},
        "endpoints": endpoints,
        "range_and_net_change": {name: value_range(path) for name, path in
                                 {"reader": labels[::-1], **states}.items()},
        "first_reverse_90px_crossing": first_crossings(rows),
    }
    return rows, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--test", type=Path, default=Path("/private/tmp/ed-loop-OvSFGp/test/a"))
    sources.add_argument("--source-root", type=Path)
    parser.add_argument("--output", type=Path, default=HERE)
    args = parser.parse_args()
    summary = {
        "model_sha256_verified_against_bundle": verify_model(),
        "feature": "Ordered [left, right] projected target distances in source pixels, capped at 100",
        "reverse_step": "k=0 seeds original frame T; k=1..T uses unchanged action[T-k] and scores original frame T-k",
        "observed": "Initialized at E(original final RGB); recursive frozen D with reversed commands",
        "chained": "Initialized at the forward rollout endpoint; recursive frozen D with reversed commands",
        "forward": "Initialized at E(original first RGB); recursive frozen D with chronological commands",
        "scoring": "Frame-weighted mean of the two absolute component errors. Exclude the seed of each rollout. Count frame means >=5 px. Per-component MAE uses available individual labels.",
        "time_step_seconds": 0.06,
        "first_crossing_definition": "Descriptive timing: first reverse step with each shoe distance >=90 px, including k=0. Lag equals model step minus reader step.",
        "episodes": {},
    }
    all_rows = []
    for source in read_table():
        if source["split"] == "external":
            rows, scores = evaluate_episode(source, args)
            summary["episodes"][source["packet_id"]] = scores
            all_rows.extend(rows)
    summary["pooled"] = {mode: report_scores(all_rows, mode) for mode in MODES}
    args.output.mkdir(parents=True, exist_ok=True)
    fields = ["episode", "k", "original_frame", "action_index", "label_left", "label_right"]
    fields += [mode + "_" + side for mode in MODES for side in SIDES]
    fields += [mode + "_mae" for mode in MODES]
    fields += [mode + "_abs_" + side for mode in MODES for side in SIDES]
    fields += [f"action_{i}" for i in range(14)]
    with (args.output / "frames.csv").open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(all_rows)
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n")
    for mode, scores in summary["pooled"].items():
        print(f"{mode}: {scores['scored_frames']} scored frames, MAE {scores['mae']:.4f} px, "
              f"{scores['frames_ge_5']} frames >=5 px")


if __name__ == "__main__":
    main()

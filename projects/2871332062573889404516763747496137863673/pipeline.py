"""Fit D to fixed-E adjacent pairs and evaluate task effects in open loop."""
from pathlib import Path

import numpy as np


def episodes(root="train"):
    paths = sorted(p for p in Path(root).iterdir() if p.is_dir())
    if [p.name for p in paths] != [f"{i:03d}" for i in range(50)]:
        raise ValueError("Expected exactly 50 numbered demonstrations")
    fit_set, dev_set = [], []
    for path in paths:
        ep = {k: np.load(path / (k + ".npy"), mmap_mode="r", allow_pickle=False)
              for k in ("rgb", "actions")}
        ep["id"] = path.name
        rgb, actions = ep["rgb"], ep["actions"]
        if (rgb.ndim != 4 or rgb.shape[-1] != 3 or rgb.dtype != np.uint8
                or actions.ndim != 2 or len(actions) != len(rgb) - 1
                or len(actions) < 1 or not np.isfinite(actions).all()):
            raise ValueError(f"Invalid frames or commands in {path.name}")
        (dev_set if path.name.endswith("9") else fit_set).append(ep)
    return fit_set, dev_set


def vector(value, size=None):
    x = np.asarray(value)
    if (x.ndim != 1 or not x.size or (size is not None and x.size != size)
            or not np.issubdtype(x.dtype, np.floating) or not np.isfinite(x).all()):
        raise ValueError(f"Invalid state of shape {x.shape} and dtype {x.dtype}")
    return x.copy()


def fit(module, episodes, version):
    encoder = module.build_encoder([e["rgb"] for e in episodes], version)
    inputs, actions, targets = [], [], []
    for ep in episodes:
        rgb, commands = ep["rgb"], ep["actions"]
        starts = np.rint(np.linspace(0, len(commands)-1, min(64, len(commands)))).astype(int)
        times = np.unique(np.concatenate((starts, starts+1)))
        measured = {t: vector(encoder.encode(rgb[t])) for t in times}
        inputs.extend(measured[t] for t in starts)
        targets.extend(measured[t+1] for t in starts)
        actions.extend(commands[starts])
    dyn = module.fit_transition(np.stack(inputs), np.stack(actions), np.stack(targets))
    return encoder, dyn


def rollout(dyn, start, commands, horizons):
    requested = [int(h) for h in horizons]
    if not requested or min(requested) < 1 or max(requested) > len(commands):
        raise ValueError("Horizon outside supplied command prefix")
    needed, found = set(requested), {}
    state = vector(start)
    for h in range(1, max(requested)+1):
        state = vector(dyn.step(state, commands[h-1]), len(start))
        if h in needed:
            found[h] = state.copy()
    return np.stack([found[h] for h in requested])


def cases(episodes):
    rows = []
    for ep in episodes:
        n = len(ep["actions"])
        ends = np.unique(np.rint(np.linspace(min(20, n), n, 12)).astype(int))
        for end in ends:
            for h in (1, 5, 20):
                if end >= h:
                    rows.append((ep["id"], int(end)-h, int(end), str(h)))
            rows.append((ep["id"], 0, int(end), "from_start"))
    return rows


def forecast(dyn, starts, commands, shifted, lengths):
    result = {}
    for name, seq in (("D", commands), ("shifted", shifted)):
        result[name] = np.stack([rollout(dyn, s, a[:h], [h])[0]
                                 for s, a, h in zip(starts, seq, lengths)])
    return result


def command_batch(episodes, rows):
    by_id = {ep["id"]: ep["actions"] for ep in episodes}
    lengths = np.array([b-a for _, a, b, _ in rows])
    sample = next(iter(by_id.values()))
    commands = np.zeros((len(rows), max(lengths), sample.shape[1]), dtype=sample.dtype)
    shifted = np.zeros_like(commands)
    for i, (key, a, b, _) in enumerate(rows):
        seq = by_id[key]
        commands[i, :b-a] = seq[a:b]
        shifted[i, :b-a] = seq[(np.arange(a, b)+len(seq)//2) % len(seq)]
    return dict(commands=commands, shifted=shifted, lengths=lengths)


def effects(model, states, version):
    values = np.asarray([model.readout(s.copy(), version) for s in states], dtype=float)
    if values.shape != (len(states), len(model.EFFECTS)) or np.isinf(values).any():
        raise ValueError("Invalid task readout")
    return values


def summarize(rows, traces):
    report = {}
    for group in dict.fromkeys(r[3] for r in rows):
        idx = np.array([r[3] == group for r in rows])
        data = {k: v[idx] for k, v in traces.items()}
        valid = np.logical_and.reduce([np.isfinite(v) for v in data.values()])
        count = valid.sum(axis=0)
        metrics = {"n": count.tolist(), "possible": int(idx.sum())}
        for key in ("hold", "D", "shifted"):
            err = np.where(valid, abs(data[key] - data["fresh"]), 0).sum(axis=0)
            metrics[key] = [float(e/n) if n else None for e, n in zip(err, count)]
        report[group] = metrics
    return report


def validate(model, dev_episodes, version, encoder, dyn):
    rows = cases(dev_episodes)
    videos = {e["id"]: e["rgb"] for e in dev_episodes}
    keys = {(ep, t) for ep, a, b, _ in rows for t in (a, b)}
    obs = {(ep, t): vector(encoder.encode(videos[ep][t])) for ep, t in sorted(keys)}
    states = {key: np.stack([obs[ep, pair[i]] for ep, *pair in rows])
              for i, key in enumerate(("hold", "fresh"))}
    states.update(forecast(dyn, states["hold"], **command_batch(dev_episodes, rows)))
    traces = {key: effects(model, x, version) for key, x in states.items()}
    return summarize(rows, traces), dict(rows=rows, **traces)

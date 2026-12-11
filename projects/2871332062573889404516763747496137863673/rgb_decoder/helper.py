"""Fit an RGB decoder from individual states and frames; no action or clock enters the fit."""
import numpy as np

import model
import pipeline


def episodes(root="train"):
    return pipeline.episodes(root)


def samples(episodes, count=48):
    videos = [ep["rgb"] for ep in episodes]
    encoder = model.build_encoder(videos, model.SELECTED)
    return sample_encoder(episodes, encoder, count)


def sample_encoder(episodes, encoder, count):
    states, frames = [], []
    for ep in episodes:
        video = ep["rgb"]
        times = np.rint(np.linspace(0, len(video)-1, min(count, len(video)))).astype(int)
        for time in times:
            frame = video[time]
            states.append(pipeline.vector(encoder.encode(frame)))
            frames.append(frame)
    return np.stack(states), np.stack(frames)


def rendered(value, shape):
    out = np.asarray(value)
    if out.dtype != np.uint8 or out.shape != tuple(shape):
        raise ValueError(f"Expected RGB uint8 {shape}, got {out.shape} {out.dtype}")
    return out

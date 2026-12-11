"""Validate each recording and summarize the alignment declared in schema.txt."""
import json
from pathlib import Path
import numpy as np
import pipeline

def audit():
    fit,dev = pipeline.episodes()
    rows = []
    for role, episodes in (("fit", fit), ("development", dev)):
        for ep in episodes:
            video = ep["rgb"]
            actions = ep["actions"]
            assert video.shape == (len(actions)+1, 84, 84, 3)
            assert actions.shape[1] == 7 and np.isfinite(actions).all()
            rows.append(dict(split=role, episode=ep["id"], frames=list(video.shape),
                             commands=list(actions.shape), duration_s=round(len(actions)*0.05, 2)))
    return dict(meaning="Issued command i spans frames i and i+1, 50 ms per command by schema",
                rgb="uint8", episodes=rows,
                frames=sum(r["frames"][0] for r in rows),
                commands=sum(r["commands"][0] for r in rows),
                fit_pairs=sum(len(ep["actions"]) for ep in fit))

if __name__ == "__main__":
    Path("audit.json").write_text(json.dumps(audit(), indent=2))

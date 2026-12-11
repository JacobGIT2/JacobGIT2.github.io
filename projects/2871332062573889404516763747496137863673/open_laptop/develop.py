"""Run a fresh fit and the fixed development comparisons."""
import json
from pathlib import Path
import sys

import numpy as np

import model
import pipeline


def compare(version):
    fit, dev = pipeline.episodes()
    encoder, dynamics = pipeline.fit(model, fit, version)
    report, traces = pipeline.validate(model, dev, version, encoder, dynamics)
    readings = json.loads(Path("references.json").read_text())["readings"]
    results = []
    keys = ["fresh", "D", "hold", "shifted"]
    for index, (episode, start, end, group) in enumerate(traces["rows"]):
        row = dict(episode=episode, start=start, end=end, group=group,
                   reference=readings[episode][str(end)])
        for name in keys:
            row[name] = float(traces[name][index, 0])
        results.append(row)
    independent = {}
    for group in ("1", "5", "20", "from_start", "final", "initial"):
        if group == "initial":
            rows = [dict(fresh=float(model.readout(encoder.encode(ep["rgb"][0]), version)[0]),
                         reference=readings[ep["id"]]["0"]) for ep in dev]
        elif group == "final":
            rows = [r for r in results if r["group"] == "from_start" and
                    r["end"] == max(map(int, readings[r["episode"]]))]
        else:
            rows = [r for r in results if r["group"] == group]
        valid = [r for r in rows if r["reference"] is not None]
        reference = np.array([r["reference"] for r in valid])
        stats = dict(n=len(valid), possible=len(rows))
        for key in keys:
            if key in valid[0]:
                stats[key] = float(np.mean(abs(reference - [r[key] for r in valid])))
        independent[group] = stats
    data = dict(version=version, effects=model.EFFECTS, against_encoder=report,
                against_RGB=independent, cases=results)
    Path(version+"_metrics.json").write_text(json.dumps(data, indent=2, allow_nan=False))
    print(json.dumps(report, indent=1))
    print(json.dumps(independent, indent=1))
    for ep in dev:
        print(ep["id"])
        for row in results:
            if row["episode"] == ep["id"] and row["group"] == "from_start":
                print(row["end"], row["reference"], *(round(row[k], 1) for k in keys))


if __name__ == "__main__":
    compare(sys.argv[1])

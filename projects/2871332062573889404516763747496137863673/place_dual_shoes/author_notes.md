# Two destination rows for packing shoes

I selected **revised** on the five development demonstrations. The far-row extraction error against visible evidence fell from 3.84 to 1.02 pixels and its open-loop error fell from 8.87 to 8.10 pixels. The near-row extraction error rose from 0.45 to 0.77 pixels. Near-row open-loop error rose from 3.99 to 4.07 pixels. The far row is particularly important because the first shoe and the tool can pass over it before the second shoe arrives. Self-prediction alone would have favored the first pair.

## Evidence and conventions

The pipeline and audit checked all 50 demonstrations. There are 14,939 RGB frames of size 240 by 320 with three uint8 channels, and 14,889 finite float32 commands with 14 channels. Each demonstration has 273 to 329 commands and one additional image. Each command at t spans the following 0.060 seconds, up to image t+1. Each side supplies six absolute joint targets in radians followed by an opening target. The 45 fit demonstrations have 13,430 commands. The five development demonstrations have 1,459. See audit.json for individual lengths, shapes and durations.

In fit.jpg and fit2.png, two shoes often start at different orientations beside a stationary orange box. Both tools approach, close and lift. The left tool carries a shoe across the rear lip, turns it toe-left and lowers it into the near row. The right tool waits to the side before filling the far row. At 002 frames 165, 190 and 207 the left tool moves away while a shoe stays in the near row. At 015 frames 190 to 220 a second shoe projects over the box before it settles. Box coverage tests visible effects that tool position or opening alone cannot establish.

The fixed questions in questions.md measure the inclusive visible shoe span in each row, in pixels. Within x 115–239, the near row covers y 198–219 and the far row y 164–187. A column needs at least four visible shoe pixels. Gaps count inside the extremes. The row design avoids swapping identical shoes when their paths overlap. A crossing can activate the far answer before placement. A tongue in the near row can extend into the far band. The answers describe projected occupancy. Physical contact, seating, individual shoe identity, toe direction and grasp success require more evidence. Success with these answers alone does not establish those properties.

I read the magnified ruler strips at all 60 validation endpoints independently of either model output. In each panel the upper strip is far and the lower strip near, and ruler labels are offsets from x 115. independent.json records the readings and reasons. There are 60 near readings and 58 far readings. A thin sliver in 009 frame 118 and an obscured edge in 029 frame 140 made the far measurement uncertain. Null excludes the same reading for both versions. Manual estimates have several pixels of uncertainty. No reference enters training. The complete visual checks and predictions for every case are in the ruler images and the two cases files.

## Encoders and learning

The crop is fixed by the box walls in fit RGB. The first encoder selects bright low red-to-blue contrast pixels and red or teal material against brown cardboard. In order, the near, far and upper approach bands each contribute a span, midpoint offset from x 177, supported column count and dark pixel fraction. Widths, offsets and counts are pixels. Empty support maps to three zeros. The upper approach band covers y 140–163. Midpoint and supported count distinguish some shifts and partial occlusions with similar spans. The dark fraction exposes wrist intrusion but also responds to dark fabric. The readout takes indices 0 and 4.

After the first full run I recorded case_note.md. The revised encoder looks in a larger region for vertically coherent, low-chroma mid-gray components. In fit_paddles.png the tool's side piece often spans roughly 15 by 45 pixels. Fit 000 at x 135 and 001 at x 221 show nearly neutral values around 105–135 on it. An opening and size filter plus a small boundary expansion remove this part before computing support. Its fraction per band extends the 12-vector to 15. Model outputs are estimates throughout, including zero where the detector finds no support. Dark and paddle fractions provide occlusion context. Neither encoder can reliably detect every missed shoe. No frame history, IDs, command or timing information enter E.

Both rounds use pipeline.fit from scratch, with 64 adjacent pairs per fit demonstration, or 2,880 total. Every endpoint uses that round's fixed single-image encoder. The local learner stores training states, commands and targets. It retrieves 14 nearest state-command neighbors. State distances are range-normalized with a 0.01 floor and scaled by 0.10 divided by the square root of feature count. Absolute commands use weights 1, 1, 1, 0.8, 0.5, 0.075, 0.4 per arm. Wrist turns vary widely with initial shoe orientation, so they get less weight. A Gaussian kernel uses bandwidth 0.55 times the last neighbor distance with a 0.015 floor. In each coordinate it minimizes weighted squared error for a local affine transition with fixed state slope 0.8. The intercept is the weighted mean of next state minus 0.8 times current training state. Clipping to observed coordinate ranges limits runaway drift. State persistence helps in quiet periods and the fitted intercept pulls forecasts toward observed configurations as targets change. The commands describe intent, with achieved motion learned only through image pairs.

## Development results

All table entries are mean absolute errors in pixels, near / far. Each horizon uses the same 60 destinations. Each rollout starts once and then feeds predictions back for every issued command. The shifted control rotates each command sequence by half its demonstration length at the same starts. From zero includes intermediate and last frames.

| Pair and horizon | D vs manual | Hold vs manual | Shifted vs manual | D vs fresh E |
|---|---:|---:|---:|---:|
| First 1 | 1.21 / 4.49 | 0.50 / 4.02 | 17.10 / 10.93 | 0.94 / 2.50 |
| First 5 | 2.83 / 7.81 | 1.10 / 6.91 | 57.72 / 30.13 | 2.54 / 6.15 |
| First 20 | 4.00 / 8.87 | 10.22 / 20.50 | 85.90 / 44.28 | 3.69 / 7.17 |
| First from zero | 3.99 / 8.87 | 62.33 / 40.52 | 86.83 / 44.84 | 3.68 / 7.17 |
| Revised 1 | 1.42 / 3.15 | 0.75 / 2.48 | 17.29 / 10.09 | 1.01 / 3.18 |
| Revised 5 | 2.92 / 6.66 | 1.23 / 4.60 | 57.98 / 30.37 | 2.64 / 6.98 |
| Revised 20 | 4.07 / 8.07 | 10.15 / 16.91 | 85.95 / 45.16 | 3.75 / 8.44 |
| Revised from zero | 4.07 / 8.10 | 62.33 / 40.52 | 86.87 / 45.60 | 3.77 / 8.46 |

Fresh E has 60 finite answers per row at each horizon. The metrics files include full fresh baselines and independent final-frame scores. At the five final images the first and revised forecasts from zero have manual errors of 0.84 / 1.84 and 0.83 / 1.88 px respectively. Holding the starting state gives 106 / 99 px. Final poses are highly repetitive. As an additional diagnostic, restricting to the 25 destinations at frames 100 through 229, with 23 readable far answers, changes first and revised forecast errors to 9.07 / 20.79 and 9.24 / 18.83. The revised errors there are substantially larger than at the end. Holding wins at one and five commands, when many observations barely change. Command substitution shows sensitivity under recorded behavior. It cannot validate interventions or novel failed grasps.

## Disagreements and scope

* At 039 frame 142 revised E matches the manual 114 / 42. Its forecast is 108.7 / 85.4. At frame 167 the gray tool persists, but revised E and manual both give 106 / 0 while the forecast gives 106.1 / 8.5. Removing tool contamination improves extraction while leaving a motion-timing error.
* At 019 frame 149 the mask removes some genuine near shoe edge beside the paddle. E falls from 109 to 91 against a manual estimate of 111. Revised E reads 119 in the far row, yet D gives 60.9. At 009 frame 142 revised D gives 58.5 in the near row despite E at 112 and manual at 114. Neighbor averaging cannot reliably time fast band crossings.
* All five initial states coincide even though the outside shoes differ. At 009 frames 20 and 93 the tools have moved, yet the state and the empty readings agree. The crop intentionally discards source locations, so a failed approach outside the box would also look empty. With no velocity or depth, identical projected overlap may correspond to a moving shoe or one at rest.
* The light shoes in the five development videos give limited coverage of appearance. In a fit-only check of the 45 last images, both methods give at least 80 pixels in both rows for 44 cases. In 031 the packed dark brown shoes blend with cardboard and both answers are zero. See fit_end.png. This is a known collision in the diagnostic readout. Neither method reliably generalizes to that appearance.

## Reproduction

Use the packet's Python launcher with the following input. The first script regenerates the audit and inspection images. The saved manual readings are fixed evidence. The other calls separately refit and validate both pairs. Selection is frozen in model.py.

```python
import runpy
runpy.run_path("inspect_rgb.py", run_name="__main__")
import develop
develop.run("first")
develop.run("revised")
```

# Representative photograph decoder

Frozen decoder.py SHA-256 is `a9007b60c514763b0f1e8440ae8ac4e972c930033c22fe56052b6db63c3091b4`. Run develop.py from this packet to reproduce the 45/5 fit and development comparison. The fit uses 2,160 state/frame pairs and the evaluation uses 240 pairs. Each episode contributes 48 uniformly sampled frames. All development states come from their individual held-out RGB observations through the frozen encoder. These measurements evaluate inversion of an observed state. Dynamics rollouts can incur additional state prediction error.

## Mapping

The decoder renders one complete, native-resolution training photograph using all 15 state values. Its distance accounts for support width, support midpoint, number of occupied columns, dark pixel fraction, and paddle fraction in the three measured bands. It attenuates the midpoint of very narrow supports to reduce sensitivity to a few pixels near the box edge. Fit uses farthest-point sampling to cover the observed configurations with up to 600 cells. Each cell contributes one real photograph, chosen to be central in both image appearance and state. The image descriptor used during fitting includes a thumbnail of the full image and of the box. At inference the nearest exemplar supplies the complete RGB frame, stored with high-quality 4:4:4 JPEG compression. Rendering has no memory or command input. The fitted parameters are pickleable.

## Development results

| Mapping | Full RGB MAE | Box RGB MAE | Changing-pixel RGB MAE | Near span MAE, px | Far span MAE, px | Frame-difference MAE on changing pixels |
|---|---:|---:|---:|---:|---:|---:|
| Static fit mean | 33.95 | 26.14 | 43.72 | 57.56 | 39.08 | 18.88 |
| Full nearest example | 18.17 | 13.68 | 22.92 | 0.91 | 1.24 | 19.77 |
| Local weighted average | 19.34 | 14.00 | 24.46 | 2.89 | 5.83 | 18.32 |
| Frozen compact examples | 18.87 | 14.65 | 23.80 | 1.04 | 1.88 | 19.77 |

RGB errors use channel units on a 0–255 scale. The box crop uses rows 140–219 and columns 115–239. Changing pixels have within-episode temporal standard deviation above 18 in at least one channel in the actual 48 held-out images. The last column compares signed RGB differences between adjacent sampled frames. The two span columns compare the input state's visible shoe span with the span remeasured from the reconstructed photograph. The full nearest baseline retains every uncompressed fit photograph. The reduced pool loses some spatial accuracy but reduces the retained photograph bytes from about 475 MiB to about 21 MiB. Full details appear in metrics.json and fit_details.json.

## Visual inspection and uncertainty

The contact sheets pair truth on the left with the corresponding rendering on the right for samples 0, 18, 23, 32, and 45 from each held-out clip. The strips beneath each pair magnify the box relative to the full-frame thumbnails. In all five episodes the empty box, arrival of the near shoe, and eventual two-shoe configuration are recognizable in the exemplar sheet. In 039 an intermediate light shoe is reconstructed as a red one. In 029 the second shoe near sample 32 differs in orientation and gripper position. The locally averaged images have translucent grippers, particularly early in each clip. A complete photograph eliminates this form of ghosting.

Many early frames share almost identical states while the unmeasured arms and shoes outside the box move. The renderer can therefore hold a single empty-box view through much of that interval. Shoe color, identity, orientation, arm pose and exact occlusions are only shown to the extent they correlate with these box measurements in the training demonstrations. A small change in a predicted state can switch exemplars and create an abrupt apparent movement, and the frame-difference metric reflects this limitation. Fractional and out-of-range predicted states map to nearby observed configurations. The image is a representative visualization of the state, with no guarantee of matching the actual future camera frame.

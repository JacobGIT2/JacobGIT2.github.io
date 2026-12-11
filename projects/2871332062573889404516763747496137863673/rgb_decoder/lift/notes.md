# Frozen state-to-RGB renderer

The output is a representative synthesis assembled from the fit demonstrations. The frozen state contains the lateral midpoint and bottom of the visible red outline, the lower row of a broad gripper band, and a visibility flag. Camera projection and object size follow the 84 × 84 fit footage.

## Fit and render

Fit measures gripper center, tilt and jaw spacing from individual images. A regular grid in the three image-space coordinates retains a representative RGB exemplar in each occupied cell. The renderer uses local regression over fit poses to estimate gripper geometry for a requested state. It aligns several nearby hands to that geometry and uses local optical flow to register their textures before mixing them. A matte removes the old cube from each source. A single sharp block sprite, selected near the median of registered unobstructed fit patches, is shifted to the encoded midpoint and bottom. The local gripper shade partially occludes the sprite. Visibility below or equal to 0.5 suppresses the cube. Color, orientation, and shading of this sprite stay representative as the position changes.

The decoder is deterministic and uses one state per call, including fractional positions. It limits hand-height extrapolation to the sampled range. The development script checks a pickle round trip and repeat renders for fractional coordinates, an invisible block and extreme finite coordinates. All sampled states had a visible block, so the hidden-block branch has no observed validation cases.

## Development comparison

Run `./py dev.py` in the supplied packet. The fixed split yielded 2,105 fit pairs from 45 demonstrations and 226 held-out pairs from clips 009, 019, 029, 039 and 049. Each clip contributed at most 48 uniformly spaced observations. No commands, episode order or timing entered decoder fitting or rendering.

| Development metric | Static fit median | Nearest fit frame | Frozen synthesis |
|---|---:|---:|---:|
| Whole-frame RGB MAE | 10.071 | 7.676 | 5.708 |
| Changing-pixel RGB MAE | 74.458 | 38.676 | 28.412 |
| Upper hand region RGB MAE | 33.652 | 24.848 | 18.208 |
| Local block region RGB MAE | 50.506 | 28.485 | 22.369 |
| Mean red-mask intersection over union | 0.353 | 0.710 | 0.726 |
| Encoded x / bottom / bar MAE, pixels | 2.396 / 1.584 / 8.372 | 0.396 / 0.283 / 0.080 | 0.007 / 0.000 / 0.133 |
| Mean adjacent-frame change in working region | 0.000 | 11.868 | 6.797 |

RGB errors use the 0–255 intensity scale. Changing pixels differ from the fit median by over 28 in at least one target channel. The local block box extends seven pixels horizontally around the observed midpoint and six pixels vertically around a point four pixels above its bottom. The upper hand region covers rows 0–47 and columns 22–63. Mean adjacent-frame change measures brightness change across consecutive sampled pictures in each clip. Observed footage scored 9.373 on that measure. Every held-out image produced a visible encoded block for all three methods. The frozen model occupied approximately 1.8 MB and took approximately 4 milliseconds per frame on one CPU thread in this packet.

## Visual check

The comparison sheet shows observed, nearest-frame and decoded sequences for all five held-out clips. It shows the approach, the closing distance between the arm and cube, and the subsequent upward motion. The synthesized block remains distinct as it moves. Nearest-frame retrieval can flip the apparent wrist angle between poses. The synthesis makes those changes smaller and occasionally softens the wrist and fingertips. Clips 029 and 039 have strong wrist rotation that the representative hand understates. The compact state cannot distinguish underlying wrist rotation, jaw actuation or cube yaw when they produce the same projected measurements. Contact and closure in a rendered picture are therefore approximate. A lifted block can appear separated from the fingers by a narrow gap. The withheld-clip metrics evaluate reconstructions from measured states and leave dynamics forecast errors to the separate rollout evaluation.

Frozen SHA-256 for `decoder.py` is `e91fe77a428f7e7e4d1618135a0ec24b671d876c37e9599273db83f31a58d0c3`. The development results and image sheet use the 45-episode fit.

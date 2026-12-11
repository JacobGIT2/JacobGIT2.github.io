# Frozen representative laptop renderer

The decoder synthesizes one consistent laptop. The signed lid projection controls which side of the panel is visible and its projected area. The estimated hinge coordinates and angle place both surfaces. The rectangular dimensions and camera foreshortening are approximations chosen by inspecting the supplied fit images. Detector confidence selects training surface patches.

The fit reconstructs a table background from a high pixelwise quantile of low-occlusion training views and a photographed edge strip. It rectifies a keyboard and outer lid from selected fit frames, then takes a clean swatch from a representative photographed display. At inference it projects these surfaces into the state-dependent quadrilaterals with anti-aliased edges and adds a synthetic contact shadow. Keyboard, lid and screen may originate in different demonstrations. Robot pose, laptop identity, detailed screen content and episode-specific shadows are absent from the supplied state. The moving robot is omitted from the frozen reconstruction. An exploratory cutout produced visibly disconnected robot parts.

Run ./py development.py to sample 48 frames per episode through the supplied helper, fit the decoder on 45 episodes and evaluate on the five held-out episodes. The script writes metrics.json and dev-inspection.jpg. Only states and corresponding RGB enter the decoder. The two reference methods are a single mean fit RGB image and one nearest fit frame under a fixed scaled Euclidean distance in all five coordinates.

| Held-out measurement | Textured geometry | Static mean | Nearest fit frame |
|---|---:|---:|---:|
| Full-frame RGB MAE | 23.94 | 32.65 | 27.42 |
| Task-box RGB MAE | 34.01 | 48.85 | 36.80 |
| Changing task pixels RGB MAE | 57.61 | 64.30 | 56.57 |
| Temporally centered changing task pixels MAE | 52.92 | 49.00 | 55.80 |
| Signed-lid MAE after re-encoding, pixels | 15.28 | 31.62 | 1.46 |
| Sign agreement for observed projections above 10 px in magnitude | 83.2% | 38.5% | 99.3% |
| Mean RGB step along observed states | 2.51 | 0.00 | 11.75 |
| Largest RGB step in a fractional lid sweep | 0.42 | 0.00 | 54.10 |

All image errors use 0–255 RGB. The task box spans x=80…254, y=64…204. A changing pixel has a within-episode 90th-to-10th percentile RGB range averaging over 20 levels. The temporally centered score subtracts each video's own mean image before the comparison. Results are equal-weight averages of episode metrics. The sweep holds the other four coordinates at each development episode's median and interpolates 64 equally spaced projections between its 10th and 90th percentiles. Geometry changed on every consecutive sweep pair. Retrieval changed on 24.1% of the pairs.

The photographic nearest frame matched the encoder's signed projection more accurately. Its visual appearance changed abruptly as neighbors switched. Geometry kept appearance consistent and showed fractional projection changes while lowering full-frame and task-box RGB error. In the contact sheet, episode 019 shows the representative screen rising at a similar location to the yellow laptop. In 039, several measured zero projections produce an edge-on strip even while the observed lid still has substantial visible area. Oblique shots such as 009 and 049 show hinge-placement, foreshortening, and surface-color discrepancies. The synthetic output moves less than the observed video on average. Robot motion dominates some centered pixel errors, for which the static mean scored better.

The frozen inference file has SHA-256 a860776a71dcf9d5ca80ba809a23e500f4dc347532bcf5479007adb4108964e2. The fit-45 pickle occupied 312,609 bytes. Pickle round-trip and deterministic native uint8 RGB output were checked on a fractional state. No all-50 refit was used for method selection.

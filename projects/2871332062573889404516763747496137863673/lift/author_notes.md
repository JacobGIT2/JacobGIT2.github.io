# Projected block motion

I selected **revised** on the five development demonstrations. On 60 frame-zero rollout endpoints its mean absolute error against independent visual readings was 0.245 px horizontally and 0.568 px at the bottom, down from 0.320 and 1.266 px. The main evidence is for vertical displacement. Horizontal displacements are small and the model sometimes predicts too much drift.

## Evidence and task questions

The 50 recordings contain 2,476 uint8 RGB images at 84 by 84 and 2,426 finite seven-channel commands. Each has 38–58 commands (1.90–2.90 s). The supplied 50 ms cadence aligns action i with image i to i+1. Counts and array shapes agree in every episode. Alignment beyond that convention cannot be measured from command issuance alone. The 45 fit demonstrations provide 2,199 adjacent pairs, below the per-episode sampling cap throughout. The five held-out development recordings are 009, 019, 029, 039 and 049. See audit.json for each length, shape and duration.

The fit montage in look.jpg shows a single small red cube initially isolated on a pale surface. A silver two-finger hand rotates, descends, flanks the cube and closes. The cube then rises with the hand. Its lower tip often settles downward by a pixel early on. In fit 000 the arm crosses much of the view while the cube stays on the table. The close command begins at 44 but the clear rise comes several frames later. In development 019 the close command begins at 38, yet the underside is still around row 45 at frame 45. The open hand's projected position and the close command alone are poor outcome labels. The relevant effects are lateral movement during contact and projected lift. The background, most arm joints and exact face shading can be ignored for those questions.

I fixed two readings before fitting, using zero-based pixel centers in the native image.

1. Where is the block horizontally? Average the leftmost and rightmost visible block columns, increasing right.
2. How high is its underside? Read the last occupied block row, increasing down. Decreases measure upward image motion.

Include solid maroon facets and dark vertices. Exclude detached gray fingers, pale pink bleed and gray fringes. One view confounds height, depth, rotation and partial occlusion. The bottom is usually exposed when the top is obscured. These readings do not establish contact force, physical height or successful retention after recording ends.

Before fitting I read five sets of enlarged RGB crops using coordinate ticks on even pixels. manual.txt records both edges and the bottom for 65 fixed images, including the initial views. The side at 019/45 and 049/40 blends into a dark finger, so I marked horizontal position unknown. The small grid and compressed boundaries give roughly pixel-level precision. No reference reading enters parameter estimation. Each horizon uses the same 60 endpoints with 58 horizontal and 60 vertical references. Both encoders returned a detection on 232/232 development frames and all 60 endpoints per horizon. A single red object is visible in each checked crop, with no observed identity swap.

## Observation and transition

State is [horizontal midpoint, underside, crossbar row, visibility flag] for both versions. The first two scalars are the readout. The crossbar proxy is the last row with a broad neutral gray strip across the image center. It can be biased by tilt. Fewer than six high-chroma pixels gives flag zero with placeholder coordinates and missing readout. Both feature sets use fixed thresholds chosen from the fit images. Each call sees only one RGB array.

The first outline bounds pixels with R−G > 40, R−B > 22 and G < 135. The shaded underside can be much less saturated. In fit 000 at frame 5, for example, its lowest dark pixel has G near 86 and R−G near 10. The revised detector uses the original seed to choose an eight-connected region including dark low-chroma neighboring pixels. Each accepted horizontal edge requires support in two pixels of its column. A bottom vertex can occupy one pixel if supported by two or more pixels immediately above it. This allows a thin tip while rejecting lateral specks. case_note.md records the original discrepancy and intended change before implementation.

Each round separately calls pipeline.fit, re-encoding the endpoints and fitting a common linear model of pixel increments in two feature sets. For each response, the objective is the sum of squared adjacent residuals plus the squared coefficient norm. Solve the regularized normal equations with penalty one, excluding pairs with missing endpoints. The detected flag persists in rollout. The crossbar fit uses normalized commands, scaled rotations, centered bar row, approach and proximity terms. The block fit uses a high-bar indicator (row no greater than 11) to capture early settling and a soft contact factor rising from zero to one as the crossbar-to-bottom gap narrows from 18 to 12 pixels. Multiply contact by positive grip sign to gate commanded translations, scaled rotations and a quadratic hinge in positive vertical command. Rotation factors are 2–4, and the centered bar row is divided by 20. Commands predict achieved image increments statistically. Bound each predicted coordinate to observed fit extrema expanded by two pixels. Step at every command, using only predicted state thereafter. The model has no velocity measurement, grasp offset, compliance or slip state. Image overlap and closing can occur without capture.

## Development comparisons

Each cell below is horizontal / underside MAE in pixels. D uses recorded commands. Shift rotates the commands by half the recording on identical starts. Hold preserves the encoded start. Frame-zero rows include all intermediate and terminal endpoints, each predicted without a refresh.

### Against fresh encodings

| Version | Horizon | D | Hold | Shift |
|---|---|---|---|---|
| First | 1 | .161 / .389 | .117 / .417 | .150 / .591 |
| First | 5 | .368 / .674 | .325 / 1.383 | .449 / 1.918 |
| First | 20 | .348 / .723 | .375 / 1.517 | .468 / 1.671 |
| First | Frame zero | .430 / .884 | .442 / 1.850 | .452 / 1.717 |
| Revised | 1 | .148 / .174 | .142 / .317 | .177 / .459 |
| Revised | 5 | .264 / .206 | .325 / .967 | .447 / 1.513 |
| Revised | 20 | .310 / .464 | .342 / 1.217 | .442 / 1.549 |
| Revised | Frame zero | .297 / .732 | .367 / 1.400 | .378 / 1.570 |

### Against manual readings

Fresh extraction on the 60 endpoints scores .293 / .850 for first and .164 / .167 for revised. The five initial observations score .100 / 1.600 and .100 / .200 respectively.

| Version | Horizon | D | Hold | Shift |
|---|---|---|---|---|
| First | 1 | .335 / .932 | .276 / .733 | .314 / .907 |
| First | 5 | .323 / .770 | .216 / 1.233 | .347 / 1.834 |
| First | 20 | .301 / .666 | .259 / 1.300 | .324 / 1.620 |
| First | Frame zero | .320 / 1.266 | .233 / 2.300 | .252 / 1.815 |
| First | Final from zero | .879 / 1.139 | .700 / 4.600 | .659 / 5.421 |
| Revised | 1 | .197 / .237 | .155 / .350 | .191 / .508 |
| Revised | 5 | .216 / .303 | .250 / 1.033 | .376 / 1.579 |
| Revised | 20 | .283 / .428 | .241 / 1.183 | .321 / 1.523 |
| Revised | Frame zero | .245 / .568 | .241 / 1.467 | .255 / 1.451 |
| Revised | Final from zero | .635 / .545 | .700 / 6.000 | .700 / 6.855 |

At the 41 endpoints with underside unchanged from the manual frame-20 reading, first and revised frame-zero predictions score .181 / 1.312 and .144 / .596. At the 19 higher endpoints they score .627 / 1.167 and .470 / .505. From frame 20 to the end the visually measured rises are 6, 6, 8, 8 and 7 pixels. Differences within the revised frame-zero trajectories give rises of 4.67, 6.62, 7.06, 7.24 and 6.98 pixels. The revised change MAE is .707 / .733 against .732 / .642 for first and .600 / 7.000 for a constant position. The first model has a slight advantage on this vertical difference, where initial offsets cancel. Revised wins on both independent extraction errors, on absolute forecast errors in every horizon and on both quiet and rising subsets. Holding remains competitive horizontally, especially for quiet frames. Shift sensitivity supports timing dependence under recorded commands. These demonstrations cannot establish responses to interventions or missed grasps.

### Remaining discrepancies

* At 009/28 revised measures (40.5, 48) and predicts (40.48, 47.62), resolving most of the original error. In 049 the revised underside stays at 47 for frames 20–35 against visual 48. Its horizontal midpoint wanders from 41 to 40 as the hand moves despite a nearly fixed silhouette.
* Across all 65 readings, three first and two revised pairs share exactly the same full state despite differing readable references. First merges 009/47 and 049/45 despite a two-row difference. Revised merges 009/45 with 009/47 and 049/35 with 049/37, each separated by one manual row. These are at the edge of reading precision.
* At 019/20 revised starts with and remeasures row 45, matching inspection. Rollout reaches 46.20, consistent with excessive modeled settling. At 049/47 revised predicts x 41.78 and measures 41.5 against visual 40.5. Finger overlap and learned lateral drift are both plausible. An apparent shift of one pixel can reflect how a partly occluded corner is read.

## Reproduction

Run audit.py, inspect_rgb.py, develop.py first, develop.py revised and evidence.py in this directory using the provided Python launcher. The sheets reproduce the visual evidence for manual.txt. The two metrics files include both scoring conventions and per-effect counts. The checks files contain all 240 forecasts per version with individual reference values. evidence.json contains state collisions, readings and within-rollout changes. SELECTED in model.py freezes the development choice. No test data entered the work.

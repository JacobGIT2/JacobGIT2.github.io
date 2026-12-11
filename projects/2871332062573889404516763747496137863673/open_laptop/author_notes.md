# Opening a laptop from one RGB view

**Frozen choice — revised.** With 59 readable development targets, visual MAE fell from 15.82 to 8.85 px and open-loop MAE from the initial image fell from 13.09 to 6.90 px. Holding the revised start gave 23.76 px. The revised estimate can still confuse an oblique silver cover with an edge-on lid.

## Evidence and question

The 45 fit videos show one arm approaching an already partly open laptop, closing its fingers around the lid, then raising the lid while the base remains roughly fixed. The active side varies. In fit_inspection.jpg, 008 shows the dark cover giving way to the keyboard and then a blue display. In 017, the logo remains visible during early approach, the keyboard emerges, and only a thin band of display is apparent at the end. In 026 the hand covers much of the device. A gripper reaching the laptop or closing on it does not establish that the lid has opened. Small image changes near an edge-on configuration can reverse which face is visible. Arm housing, shadows and changing highlights have little independent task value.

The fixed question asks for the **signed projected distance of the lid's free edge from the hinge**, measured normal to the hinge at the less occluded side. Units are native image pixels. The outside cover is negative, the display face positive and edge-on zero. For example, a 30 px strip of cover gives −30. The readout selects state element zero in both versions. This one scalar distinguishes partial opening, edge crossing and continued opening. It depends on view, tilt and device scale. It cannot uniquely recover hinge angle, depth, contact, force, motion direction or whether the gripper has a stable grasp. The screen and cover are opposite faces of one moving panel. The base provides a reference, and I saw no consistent separate manipulation of the keyboard.

I used the supplied single-camera frames and command arrays. The 50 episodes have 10,986 RGB images, uint8 240 × 320 × 3, and 10,936 finite float32 commands with 14 channels. Each has exactly one fewer command than images, spanning 164–338 intervals per demonstration and 656.16 seconds total. Commands specify absolute six-joint targets in radians and gripper opening for each arm. Index t governs the interval from image t to image t+1, 0.060 seconds, per the supplied schema. This checks counts and declared alignment. Achieved joint angles and physical latency are unobserved. The fit split contains 9,861 intervals. Development uses the five prescribed episodes and all 12 fixed endpoints per episode.

## Encoders

All numerical image rules were chosen by inspecting fit imagery. No development readings enter parameter estimation. Both encoders work on one image, with no access to commands or sequence information. A grayscale conversion and left-to-right reflection when the dark arm mass dominates on the left put the exposed end toward the left. An anchor near the left edge of the device is found by counting dark pixels in the central region. Very pale shadows and the moving arm can displace the anchor.

- First uses [signed lid estimate in px, anchor x in px, local bottom y in px, fraction of valid scan columns]. It takes the median dark extent along 12 columns just inside the anchor, scales by 1.06, subtracts a 54 px base allowance and clips. This silhouette proxy mixes the cover, base and arm.
- Revised uses [signed lid estimate in px, anchor x in px, estimated hinge y in px, estimated hinge line direction in radians, heuristic confidence]. OpenCV line segments are filtered by position, orientation and contrast on both sides. For a shallowly sloped hinge it extrapolates the front edge to an approximate hinge intercept, then finds parallel boundaries. In an oblique view it uses a base edge to estimate hinge direction and projects the near lid side on the normal, or matches two parallel edges. When one boundary is ambiguous, it uses a neutral estimate or falls back to a profile, with lower confidence. Confidence is a rule indicator from 0.25 to 0.90, not a calibrated probability. Every frame yields a finite estimate, including uncertain cases. These estimates count in the evaluation.

## Numerical transition

Both runs use the same learner and 2,880 adjacent pairs. pipeline.fit fixes the encoder, measures sampled endpoints independently, then passes only current state, current command and next state to fit_transition. A k-d tree indexes commands divided by fit standard deviations floored at 0.25 (opening scale 0.65), concatenated with 0.18 times the state divided by its fit standard deviations floored at 0.1. Quality is an ordinary coordinate, so observations with similar confidence tend to be neighbors. Low-confidence targets still contribute.

At a query the 36 closest pairs receive normalized weights proportional to 1/(0.025 + squared distance). Two weighted least-squares constant fits give the mean next state and mean per-step change, with changes first capped at ±0.065 state standard deviations to reduce edge-detector jumps. Starting from the current state, add 0.70 times the fitted change and a correction toward the fitted next-state level. The correction is limited to ±0.52 state standard deviations before multiplying by 0.16 times the larger commanded closure. This lets the model largely hold during approach and limits accumulated drift under grasp. These gains are common design choices. The model can follow a command-associated trajectory even when the visible state is ambiguous. It has no way to know whether a grip actually succeeded after the starting frame.

## Development comparison

I inspected the same unscaled RGB crops before comparison. The check images have 20 px tick marks. I estimated the exposed pivot, long edge direction and free corner by eye, projecting perpendicular to the long edge or extrapolating when partly occluded. These are approximate visual readings with several pixels of uncertainty. references.json records all five initial readings and 60 endpoint readings. I left 049 frame 173 unknown because the reflective faces blend together. Each horizon uses the same 59 readable endpoints and 60 fresh-encoder endpoints. pipeline.validate uses pipeline.rollout for uninterrupted command sequences and for same-start half-episode cyclic command shifts. From-start rows include intermediate and final images. The final subset contains five endpoints.

Mean absolute error in px against independent RGB, with separate runs fitted from scratch.

| Version | Horizon | Fresh E | D | Hold | Shifted |
|---|---|---:|---:|---:|---:|
| First | 1 | 15.82 | 15.23 | 15.94 | 16.12 |
| First | 5 | 15.82 | 13.54 | 15.35 | 18.82 |
| First | 20 | 15.82 | 13.35 | 15.32 | 28.23 |
| First | From zero | 15.82 | 13.09 | 25.17 | 31.16 |
| First | Final | 11.99 | 11.27 | 52.91 | 40.16 |
| Revised | 1 | 8.85 | 8.12 | 8.57 | 9.17 |
| Revised | 5 | 8.85 | 7.55 | 8.94 | 14.83 |
| Revised | 20 | 8.85 | 6.72 | 11.43 | 29.66 |
| Revised | From zero | 8.85 | 6.90 | 23.76 | 35.60 |
| Revised | Final | 3.47 | 5.68 | 54.49 | 55.29 |

Mean absolute error in px against fresh E on all 60 endpoints per horizon.

| Version | Horizon | D | Hold | Shifted |
|---|---|---:|---:|---:|
| First | 1 | 1.89 | 1.06 | 2.20 |
| First | 5 | 5.78 | 1.73 | 7.41 |
| First | 20 | 10.18 | 6.54 | 19.50 |
| First | From zero | 10.78 | 23.92 | 24.29 |
| Revised | 1 | 3.30 | 2.80 | 3.64 |
| Revised | 5 | 4.74 | 3.28 | 9.39 |
| Revised | 20 | 8.60 | 6.49 | 23.81 |
| Revised | From zero | 8.85 | 22.43 | 30.20 |

Holding beats D against fresh E at short horizons. The first encoder's smoother output has the smaller one-step self-prediction error. I chose revised because both the observed and forecast lid projection better match independent evidence across horizons. Shifted errors show dependence on the issued sequence under these demonstrations. They provide no evidence of causal accuracy for novel commands or failed grasps.

## Failure analysis

- 009 frames 20–82 show a white cover near −34 px despite large arm motion. Revised E stays between −36.1 and −32.8. At 113 E is −22.6 and RGB about −21, while D from zero is −35.9. This suggests lag in the dynamics. At the end both E (0) and D (−3.3) miss the thin positive purple sliver (+7).
- 019 frame 57 shows the cover at −21 but revised E jumps to +4.3 as the arm enters, with confidence 0.25. D from zero stays near −21.4. At 112 first E was +40.3, revised E −10.9 and revised D −5.0 against about −3. The geometric revision partly resolves the occlusion described in case_note.md.
- 029 frames 104 and 171 have different cover projections (−32 and −9). Revised states are approximately [0,151,173.31,−0.50,0.50] and [0,151,173.33,−0.50,0.50]. A lower keyboard edge appears to substitute for the hinge. The input state has lost the distinction. D from zero predicts −37.2 and −15.2 from the recorded commands. At 204 E and D both recover the positive display sign.
- 039 remains difficult. Revised E maps frames 20 through 152 to zero although RGB changes from −36 to about +3. The initial bias persists in D through frame 58. At 96 D overshoots to −39.8 against about −21. Revised E's episode MAE is 17.93 px versus 16.25 for first. Agreement with the encoder can conceal large errors on this oblique device.
- 049 frame 231 shows about +23. Revised E gives +24.8 while D gives +33.7. This suggests a dynamics overestimate even when extraction succeeds. At 193 the thin display is close to the uncertainty of the visual reference. I saw no evidence of a second moving object exchanging roles, though the base, panel and arm edges are sometimes interchanged by the detector.

## Reproduction

Run `./py inspect_cases.py` for audit.json and inspection sheets. Run `./py develop.py first` and `./py develop.py revised` for each fresh fit and its complete JSON traces. The independent readings are fixed inputs to scoring only. model.py exports both versions and the frozen selection for refitting. I used no outside evaluation data.

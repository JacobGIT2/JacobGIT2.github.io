# First round discrepancy, recorded before revision

At 039 frame 142 (8.52 s), the first model from frame zero forecasts near/far spans of 108.4 / 111.0 px. A fresh measurement gives 114 / 109 px. In rulers_039.png, the second row right panel has a shoe heel on the right of the far strip around relative x 77–118. The dark wrist and flat gray paddle to its left are robot parts. The tiny light sliver beside the paddle spans fewer than four vertical pixels. The manual spans are 114 / 42 px. An apparent agreement within two pixels in the far band hides an error of about 69 px against the image.

At frame 167 (10.02 s) of the same demonstration the gray paddle is still present while the upper strip otherwise shows wrist and wood. Manual 106 / 0, first E 106 / 15, first forecast 106.1 / 47.6. Extraction and rollout both contribute. The near row remains easy here. In contrast at 009 frame 142 the 59.7 px near forecast falls far below both E at 112 and manual at 114. That discrepancy persists even with a good target measurement.

Proposed change: remove flat, mid-gray regions consistent with the robot paddle from shoe support. Use fit RGB to inspect their chromaticity, texture and shape, and explicitly model the amount of tool intrusion as context. Retain saturated and shadowed shoe material and rerun the same transition procedure from scratch. These manual readings will stay fixed.

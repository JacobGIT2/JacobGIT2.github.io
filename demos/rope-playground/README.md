# UF850 + rope playground

A virtual robot and learned rope model, rendered locally with Gaussian splats.
This page never controls real hardware.

- Mouse drag + WASD move the camera. Q/E ascend/descend; Shift accelerates.
- Joint and Cartesian controls run new virtual physics, including mesh contact.
- Saved prediction playback is a separate, immutable151-frame result.
- Static viewing and saved playback work without the live compute server.
- Live physics requires an available lab compute service. The current public
  preview uses a temporary HTTPS tunnel; it is not a guaranteed uptime service.
- One visitor controls the public simulator at a time. The control lease is
  released after60seconds without control or after10minutes; other visitors
  can continue viewing and playing the saved result.

Preview resolution is capped only in this website. Native simulator RGB-D,
scientific model, contact substeps and source Gaussian assets are unchanged.
Environment/robot use validated gain_v2 exactly once; the rope retains its own
scan appearance and does not inherit environment gains.

The current live backend uses native Kaifeng collision/integration with the
author's 44-face finger proxies and native PhysTwin incremental Gaussian
centres/quaternions. Material SH directions are retained for this native path.
The 30 Hz target transmits actual successive states; it does not insert
interpolated frames. The historical151-frame saved playback remains separate.
The gripper-mesh toggle shows native44 collision proxies in native GS mode;
URDF rendering and historical playback retain the original complete CAD.

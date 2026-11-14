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

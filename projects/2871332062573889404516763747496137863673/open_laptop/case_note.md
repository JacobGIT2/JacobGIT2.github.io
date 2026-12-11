# First-round development discrepancy

The first complete fit and rollout are in first_metrics.json. On 039 at frame 20 (1.20 s), prediction from zero was −1.5 px and fresh E was −1.5 px. The RGB panel in check_039.png shows a large unbroken silver outer cover. The near hinge is roughly (106,114) in the crop, the near free corner roughly (139,139), and the long edges rise about 36 per 74 px to the right. Projection gives about −36 px. At frame 133 the cover actually is nearly edge-on (−4 px), yet fresh E is −2.1 px. These visibly different lids have almost the same estimated extent. Robot motion alone cannot explain the difference.

On 019 frame 112 (6.72 s), the robot straddles the top of the gold laptop. The visible sliver of yellow above the black trim suggests −3 px, while fresh E is +40.3 and prediction +20.2. At frame 130 fresh E saturates at +48 even though purple is visible for only about 15 px above the trim. The narrow vertical strip conflates arm, base and lid and depends on lighting.

For the revision, estimate hinge and lid edge geometry from oriented image segments on the less occluded side. Separate a sloping lid side on an oblique laptop from the near-parallel lines of a front-facing machine. Check visible face changes and reject dark arm runs. Fit the common transition procedure again with new observations.

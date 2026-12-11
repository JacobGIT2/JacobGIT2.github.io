# Fixed RGB questions

How many pixels wide is the visible shoe span across the near destination row? Across the far row? These two row roles test whether both parts of the box are filled and when, including the transient crossing of the far row on the way to the near one.

Coordinates are zero-based. Restrict x to 115 through 239 inclusive. The near band is y 198 through 219, the far band y 164 through 187. Count the inclusive span from first to last column with at least four visible shoe pixels in the band. Include gaps inside that span and exclude the robot from the support. Count any shoe material including sole and lining. Absence gives zero. Evaluate projected overlap even if airborne. Mark ambiguous manual readings unknown. A partially hidden shoe counts only as far as its visible edges. Estimates from a hand-read ruler have several pixels of uncertainty.

For independent evaluation, read every pipeline validation destination from the original RGB using a ruler. Use these same references in both rounds. Score E and predicted readouts in pixels against them. They have no role in fitting. We will prioritize per-row agreement with these observations and open-loop prediction from the start, checking shorter horizons and fresh measurements too.

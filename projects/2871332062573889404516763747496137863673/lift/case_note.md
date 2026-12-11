# Recorded after the first complete development run

On demonstration 009 at frame 28 (1.40 s), the frame-zero rollout predicts (40.57, 45.62) pixels. A fresh first encoding gives (39.5, 45). The independently read outline spans columns 37–44 and reaches row 48, hence (40.5, 48). See the first crop of the second row of read_009.png, compared with frame 25 above it at right. The hand has moved closer to the cube but the dark lower point remains visible. The first encoder reports (40.5, 47) at 25, then a sudden leftward and upward displacement at 28. It misses the low-saturation maroon edge. The rollout begins with row 45 against a visual reading of 47, so part of its bias predates any command.

In that same demonstration the first readout at 39 and 45 is (40.5, 45) both times even though the lower edge has moved from row 48 to 46. The gripper position alone cannot restore this lost measurement. In 049 at 47 the first forecast is (42.52, 39.00) against fresh and visual (40.5, 41). This horizontal error also implicates dynamics or an unobserved grasp offset.

## Planned observation change

Use the high-chroma core only to locate the block. Recover contiguous shaded facets by growing the region into locally dark reddish pixels, keeping neutral metal out and ignoring pale compression halos. Derive the outline from spatially supported edges of that region. Choose all thresholds by looking at fit RGB. Keep the questions, manual readings, transition features, loss and rollout cases fixed.

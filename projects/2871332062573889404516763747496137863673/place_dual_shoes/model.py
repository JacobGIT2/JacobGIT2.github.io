"""Single-view estimates of two destination spans and local forward dynamics."""
import cv2
import numpy as np
from scipy.spatial import cKDTree


EFFECTS = ("Near row visible shoe span (px)", "Far row visible shoe span (px)")
SELECTED = "revised"
BANDS = ((198, 220), (164, 188), (140, 164))


def support(mask):
    """Width, signed midpoint relative to the box center and supported columns."""
    columns = np.flatnonzero(mask.sum(axis=0) >= 4)
    if not columns.size:
        return 0., 0., 0.
    return columns[-1] - columns[0] + 1, (columns[-1] + columns[0]) / 2 - 62, len(columns)


class ColorEncoder:
    def encode(self, frame):
        crop = frame[140:220, 115:240].astype(np.int16)
        red, green, blue = crop.transpose(2, 0, 1)
        neutral = (red - blue < 30) & (green > 85)
        color = (red - green > 42) | (green - red > 10)
        material = neutral | color
        dark = (green < 55) & (red < 60)
        paddle = self.paddle_mask(frame)
        if paddle is not None:
            material &= ~paddle
        result = []
        for top, bottom in BANDS:
            rows = slice(top - 140, bottom - 140)
            result.extend(support(material[rows]))
            result.append(dark[rows].mean())
        if paddle is not None:
            for top, bottom in BANDS:
                result.append(paddle[top-140:bottom-140].mean())
        return np.asarray(result, dtype=float)

    def paddle_mask(self, frame):
        return None


class ShapeEncoder(ColorEncoder):
    def paddle_mask(self, frame):
        # Use context above and beside the rows to recognize partial intrusions.
        crop = frame[90:225, 85:270]
        chroma = crop.max(axis=2) - crop.min(axis=2)
        green = crop[:, :, 1]
        mid_gray = (chroma <= 9) & (green >= 70) & (green <= 150)
        opened = cv2.morphologyEx(mid_gray.astype(np.uint8), cv2.MORPH_OPEN,
                                  np.ones((9, 4), np.uint8), anchor=(1,4))
        count, labels, stats, _ = cv2.connectedComponentsWithStats(opened)
        is_tool = np.zeros(count, dtype=bool)
        for i in range(1, count):
            x, y, w, h, area = stats[i]
            is_tool[i] = h >= 16 and w <= 45 and area >= 80
        tool = is_tool[labels].astype(np.uint8)
        # Include the boundary where wood and gripper colors are blended.
        tool = cv2.dilate(tool, np.ones((5, 7), np.uint8))
        return tool[50:130, 30:155].astype(bool)


def build_encoder(videos, version):
    if version == "first":
        return ColorEncoder()
    if version == "revised":
        return ShapeEncoder()
    raise ValueError(version)


def readout(state, version):
    return np.asarray(state)[[0, 4]].astype(float)


class LocalTransition:
    """Action-local weighted least squares with a persistence prior."""
    def __init__(self, states, actions, targets):
        self.states = states
        self.targets = targets
        self.low = np.minimum(states.min(0), targets.min(0))
        self.high = np.maximum(states.max(0), targets.max(0))
        self.state_weight = .10 / np.sqrt(states.shape[1]) / np.maximum(self.high-self.low, .01)
        # Joint angles in radians. Downweight wrist rotation and opening.
        self.action_weight = np.tile([1., 1., 1., .8, .5, .075, .4], 2)
        features = np.column_stack([states*self.state_weight, actions*self.action_weight])
        self.tree = cKDTree(features)
        self.k = min(14, len(states))

    def step(self, state, action):
        query = np.concatenate((state*self.state_weight, action*self.action_weight))
        distances, index = self.tree.query(query, k=self.k)
        distances, index = np.atleast_1d(distances, index)
        bandwidth = max(.015, .55 * distances[-1])
        weight = np.exp(-.5*(distances/bandwidth)**2)
        weight /= weight.sum()
        # Regress next state with slope 0.8 fixed around the query. The
        # remaining 0.2 pulls the rollout back toward nearby demonstrated states.
        estimated = weight @ (self.targets[index] + .8*(state-self.states[index]))
        return np.clip(estimated, self.low, self.high)


def fit_transition(states, actions, targets):
    return LocalTransition(states, actions, targets)

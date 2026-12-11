"""Block outline and gripper projection, followed by gated ridge dynamics."""
import cv2
import numpy as np

EFFECTS = ("Red block horizontal span midpoint (px right)",
           "Red block lowest visible row (px down)")
SELECTED = "revised"


def shaded_outline(r, g, seed):
    # Partial-pixel chroma in the compressed images can be shared across
    # a 2x2 tile. Luminance resolves which pixels belong to the dark facet.
    excess = r - g
    face = ((excess > 22) & (g < 118)) | ((excess >= 10) & (g < 92))
    _, labels = cv2.connectedComponents((face | seed).astype(np.uint8), connectivity=8)
    region = labels == np.bincount(labels[seed]).argmax()
    # Reject isolated lateral flecks, but keep a single dark bottom vertex
    # with at least two connected neighbors in the row above.
    columns = np.flatnonzero((region & (excess > 17)).sum(axis=0) >= 2)
    if not len(columns):
        return np.where(seed)
    above = cv2.filter2D(region.astype(np.uint8), -1, np.ones((1,3),np.uint8),
                         borderType=cv2.BORDER_CONSTANT)
    support = np.zeros_like(region)
    support[1:] = above[:-1] >= 2
    rows = np.flatnonzero((region & support).any(axis=1))
    if not len(rows):
        return np.where(seed)
    return rows, columns


class Encoder:
    def __init__(self, version):
        self.version = version

    def encode(self, frame):
        r, g, b = frame.astype(float).transpose(2, 0, 1)
        # Lower edge of the broad neutral crossbar. Thin fingertips are excluded.
        band = (g > 98) & (g < 195) & (abs(r - g) < 18)
        rows = np.flatnonzero(band[:, 31:53].sum(axis=1) >= 14)
        bar = rows.max(initial=0)
        seed = (r - g > 40) & (r - b > 22) & (g < 135)
        y, x = np.where(seed)
        if len(x) < 6:
            return np.array([0., 0., bar, 0.])
        if self.version == "revised":
            y, x = shaded_outline(r, g, seed)
        return np.array([(x.min() + x.max()) / 2, y.max(), bar, 1.])


def build_encoder(videos, version):
    if version not in ("first", "revised"):
        raise ValueError(version)
    return Encoder(version)


def readout(state, version):
    return state[:2].copy() if state[3] > 0.5 else np.full(2, np.nan)


def features(state, action):
    x, y, bar, visible = state
    dx, dy, dz, rx, ry, rz, grip = action
    # Contact is only plausible when the crossbar projects near the block.
    near = min(1., max(0., (bar - y + 18.) / 6.))
    grasp = near * float(grip > 0)
    up = max(0., dz)
    far = float(bar <= 11)
    block = np.array([far, near - grasp, grasp, grasp * up, grasp * up**2,
                      grasp * dx, grasp * dy, grasp * 3 * ry, grasp * 2 * rz])
    # Model the projected motion of the crossbar during approach and grasp.
    hand = np.array([1., dx, dy, dz, 4*rx, 3*ry, 2*rz, grip,
                     (bar - 30.) / 20., near, near*dx, near*dz, far])
    return block, hand


def ridge(design, response):
    gram = design.T @ design
    return np.linalg.solve(gram + np.eye(len(gram)), design.T @ response)


class Transition:
    def __init__(self, states, actions, targets):
        valid = (states[:, 3] > .5) & (targets[:, 3] > .5)
        states, actions, targets = states[valid], actions[valid], targets[valid]
        basis = [features(s, a) for s, a in zip(states, actions)]
        block, hand = map(np.stack, zip(*basis))
        change = targets - states
        self.block = ridge(block, change[:, :2])
        self.hand = ridge(hand, change[:, 2])
        observed = np.vstack([states, targets])[:, :3]
        self.lower = observed.min(axis=0) - 2.
        self.upper = observed.max(axis=0) + 2.

    def step(self, state, action):
        block, hand = features(state, action)
        out = state.copy()
        out[:2] += block @ self.block
        out[2] += hand @ self.hand
        out[:3] = np.clip(out[:3], self.lower, self.upper)
        return out


def fit_transition(states, actions, targets):
    return Transition(states, actions, targets)

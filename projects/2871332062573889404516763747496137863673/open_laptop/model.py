"""Single-view laptop lid observations and nonparametric transition."""
import cv2
import numpy as np
from scipy.spatial import cKDTree

EFFECTS = ("Signed lid projection normal to hinge (px, display positive)",)
SELECTED = "revised"


def readout(state, version):
    return np.array([state[0]], dtype=float)


def canonical_gray(frame):
    gray = cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY)
    # Mask out the fixed vertical support at the extreme left.
    left = np.count_nonzero(gray[:190, 24:86] < 55)
    right = np.count_nonzero(gray[:190, 234:296] < 55)
    if left > max(500, right):
        return cv2.flip(gray, 1)
    return gray


def trace_silhouette(gray):
    mask = gray[47:208, 65:230] < 201
    counts = mask[24:151].sum(axis=0)
    x = min(114, int((counts.cumsum() < 6).sum()))
    profile = mask[:, x + 12:x + 24]
    low = 207 - profile[::-1].argmax(axis=0)
    high = 47 + profile.argmax(axis=0)
    valid = profile.any(axis=0)
    extent = np.where(valid, low - high, 0)
    span = np.median(extent)
    bottom = np.median(np.where(valid, low, 150))
    return 65 + x, span, bottom, valid.mean()


class First:
    def encode(self, frame):
        gray = canonical_gray(frame)
        x, span, bottom, quality = trace_silhouette(gray)
        # Projected dark extent in a strip just inside the exposed corner.
        lid = np.clip(1.06 * span - 54., -52., 48.)
        return np.array([lid, x, bottom, quality], dtype=float)


class Revised:
    """Measure projections at the exposed end of the hinge."""
    def __init__(self):
        self.detector = cv2.createLineSegmentDetector(0, 1.0, 0.6, 1., 22.5)

    def lines(self, gray, anchor):
        segments = self.detector.detect(gray)[0]
        if segments is None:
            return np.empty((0, 8))
        endpoints = segments.reshape(-1, 4)
        reverse = endpoints[:, 0] > endpoints[:, 2]
        endpoints[reverse] = endpoints[reverse][:, [2, 3, 0, 1]]
        x, y, x1, y1 = endpoints.T
        length = np.hypot(x1-x, y1-y)
        near = ((x > anchor-16) & (x < anchor+44) & (y > 36) &
                (y < 221) & (y1 < 228) & (length >= 12))
        x, y, x1, y1 = endpoints[near].T
        dx, dy = x1-x, y1-y
        size = length[near]
        along = np.array([.25, .46, .70])
        xx = x[:, None] + dx[:, None] * along
        yy = y[:, None] + dy[:, None] * along

        def sample(offset):
            sx = np.rint(xx - (offset*dy/size)[:, None]).astype(int)
            sy = np.rint(yy + (offset*dx/size)[:, None]).astype(int)
            return np.median(gray[sy.clip(0, 239), sx.clip(0, 319)], axis=1)

        return np.column_stack((x, y, dx, dy, size, np.arctan2(dy, dx),
                                sample(-3), sample(3)))

    def frontal(self, lines, anchor, gray):
        x, y, dx, dy, length, angle, above, below = lines.T
        # Locate the long front edge of the keyboard base and extrapolate to hinge.
        yy = y + (anchor - x)*np.tan(angle)
        base = ((angle < -.05) & (angle > -.38) & (dx > 25) &
                (yy > 141) & (yy < 222) & (below > 163) &
                (above < 197) & (below > above + 9))
        if not base.any():
            return None
        index = np.argmax(np.where(base, yy + .20*dx, -np.inf))
        theta = angle[index]
        intercept = y + (anchor - x)*np.tan(theta)
        hinge = .62 * intercept[index] + 4.
        parallel = ((abs(angle - theta) < .085) & (dx >= 16) &
                    (x < anchor+19) & (intercept > hinge-58))
        top = parallel & (above > 206) & (below < 236) & (intercept < hinge + 12)
        if not top.any():
            return None
        surface = np.min(intercept[top])
        if surface < hinge-7:
            return (hinge-surface)*np.cos(theta), hinge, theta, .9
        free = (parallel & (intercept > hinge+4) & (intercept < hinge+37) &
                (above-below > 9) & (above > 68) & (intercept > surface+3))
        if free.any():
            idx = np.argmax(np.where(free, above-below+.35*length, -np.inf))
            return (surface-intercept[idx])*np.cos(theta), hinge, theta, .86
        patch = gray[int(surface)+2:int(surface)+9, anchor+7:anchor+19]
        if np.std(patch) < 8 and np.median(patch) < 200:
            return -22., hinge, theta, .58
        return hinge-surface-5, hinge, theta, .52

    def oblique(self, lines, gray, anchor, span, bottom):
        x, y, dx, dy, length, angle, above, below = lines.T
        corners = np.nonzero(gray[75:201, anchor-1:anchor+4] < 201)[0]
        y0 = 75 + np.percentile(corners, 82) if corners.size else bottom-15
        # The upper limit of dark pixels moves when an opened panel overhangs.
        base = ((x < anchor+12) & (abs(y-y0) < 21) & (angle > .27) &
                (angle < 1.35) & (length > 23) & (below > 150))
        if base.any():
            idx = np.argmax(np.where(base, length-.6*abs(y-y0), -np.inf))
            theta = -np.arctan(.60/np.tan(angle[idx]))
        else:
            theta = -.73
        # Seek a line running from the projected hinge to the outer corner.
        side = ((y > y0-17) & (y < y0+6) & (x < anchor+8) &
                (angle > -1.3) & (angle < 1.3) & (length > 17) &
                (above > 210) & (above-below > 25))
        if side.any():
            score = length - .9*abs(x-anchor) - .5*abs(y-y0) + .12*(above-below)
            idx = np.argmax(np.where(side, score, -np.inf))
            if angle[idx] > theta+.13 and angle[idx] < 1.15:
                depth = min(length[idx], 54)*np.sin(theta-angle[idx])
                return depth, y[idx], theta, .87
        # A quadrilateral including the open panel has a second long edge
        # above the hinge that runs nearly parallel to it.
        bottom_edge = ((angle < -.26) & (angle > -1.27) & (x < anchor+21) &
                       (length > 22) & (y > y0-18) & (y < y0+38))
        if bottom_edge.any():
            idx = np.argmax(np.where(bottom_edge, length - .7*abs(y-y0), -np.inf))
            theta = angle[idx]
            hinge = y[idx] + (anchor-x[idx])*np.tan(theta)
            top = ((abs(angle-theta)<.18) & (x<anchor+18) & (length>17) &
                   (above>202) & (below<224))
            depth = (hinge-y)*np.cos(theta)+(x-anchor)*np.sin(theta)
            top &= (depth > 4) & (depth < 51)
            if top.any():
                return np.max(depth[top]), hinge, theta, .86
            patch = gray[int(hinge)-4:int(hinge)+3, anchor+10:anchor+22]
            uniform = patch.size and np.percentile(abs(patch.astype(float)-np.median(patch)), 70) < 8
            if (uniform and below[idx] < 142 and above[idx] > 200 and length[idx] > 48
                    and angle[idx] < -.34 and span < 52):
                inside = ((x < anchor+14) & (abs(y-hinge) < 9) & (length > 16) &
                          (angle > theta+.15) & (angle < 1.) & (above < 160) &
                          (below > above+26))
                if inside.any():
                    j = np.argmax(np.where(inside, length, -np.inf))
                    return min(47.,length[j])*np.sin(theta-angle[j]), hinge, theta, .76
                return -32., hinge, theta, .55
            return 0., hinge, theta, .5
        return .87 * np.clip(span-48, -46, 44), y0, theta, .25

    def encode(self, frame):
        gray = canonical_gray(frame)
        x, span, bottom, _ = trace_silhouette(gray)
        lines = self.lines(gray, x)
        result = self.frontal(lines, x, gray)
        if result is None:
            result = self.oblique(lines, gray, x, span, bottom)
        lid, hinge, angle, confidence = result
        return np.array([np.clip(lid,-55,52), x, hinge, angle, confidence], dtype=float)


def build_encoder(videos, version):
    if version == "first":
        return First()
    if version == "revised":
        return Revised()
    raise ValueError(version)


class LocalDynamics:
    """Local regression in command and visual-state coordinates."""
    def __init__(self, states, actions, targets):
        self.s_scale = np.maximum(np.std(states, axis=0), 0.1)
        self.a_scale = np.maximum(np.std(actions, axis=0), 0.25)
        self.a_scale[[6, 13]] = 0.65
        self.targets = targets
        self.change = np.clip(targets - states, -0.065*self.s_scale, 0.065*self.s_scale)
        self.index = cKDTree(np.column_stack((actions / self.a_scale,
                                              0.18 * states / self.s_scale)))

    def step(self, state, action):
        query = np.r_[action / self.a_scale, 0.18 * state / self.s_scale]
        distances, ids = self.index.query(query, k=min(36, len(self.targets)))
        weights = 1. / (0.025 + distances**2)
        weights /= weights.sum()
        increment = weights @ self.change[ids]
        level = weights @ self.targets[ids]
        gain = 0.16 * np.clip(1 - min(action[6], action[13]), 0., 1.)
        correction = np.clip(level - state, -0.52*self.s_scale, 0.52*self.s_scale)
        return state + 0.70 * increment + gain * correction


def fit_transition(states, actions, targets):
    return LocalDynamics(states, actions, targets)

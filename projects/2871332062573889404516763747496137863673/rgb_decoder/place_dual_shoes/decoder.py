"""Map a frozen shoe-box observation to a representative, complete training photograph."""
import cv2
import numpy as np
from scipy.spatial.distance import cdist


def _coordinates(states):
    rows = states[:, :12].reshape(-1, 3, 4)
    width, middle, count, dark = rows.transpose(2, 0, 1)
    # Small specks at the edge of an empty band have very unstable midpoints.
    center = middle * np.minimum(width / 25, 1)
    grip = states[:, 12:15]
    blocks = (width / 95, center / 40, count / 100, dark * 3, grip * 3)
    return np.column_stack(blocks)


def _descriptor(image):
    # A small image describes the pose of both arms. A second describes the box.
    whole = cv2.resize(image, (20, 15), interpolation=cv2.INTER_AREA)
    roi = cv2.resize(image[130:226, 100:250], (16, 10), interpolation=cv2.INTER_AREA)
    return np.concatenate((whole.ravel(), roi.ravel()))


def _compact_library(features, views, limit):
    # Greedy farthest-point sampling covers intermediate poses even when they occur
    # briefly. Frames with the same measured configuration share a photograph.
    first = np.argmin(np.linalg.norm(features - np.median(features, axis=0), axis=1))
    best = np.full(len(features), np.inf)
    anchors = []
    pick = first
    for _ in range(min(limit, len(features))):
        anchors.append(pick)
        best = np.minimum(best, cdist(features[pick:pick+1], features, "sqeuclidean")[0])
        pick = int(np.argmax(best))
        if best[pick] < .0016:
            break
    assignment = np.argmin(cdist(features, features[anchors], "sqeuclidean"), axis=1)
    selected = []
    for group in range(len(anchors)):
        members = np.flatnonzero(assignment == group)
        if len(members) == 1:
            selected.append(members[0])
            continue
        # Co-occurring arm poses and color are ambiguous. Select a real frame
        # close to the median appearance and to the center of the state cell.
        appearance = views[members].astype(np.float32)
        photo_distance = np.abs(appearance - np.median(appearance, axis=0)).mean(axis=1)
        cell = features[members]
        distance = cdist(cell, np.median(cell, axis=0)[None], "sqeuclidean")[:,0]
        selected.append(members[np.argmin(photo_distance + 300*distance)])
    return np.asarray(selected)


class ExampleDecoder:
    def __init__(self, features, pictures, lower, upper):
        self.features = features
        self.pictures = pictures
        self.lower = lower
        self.upper = upper

    def render(self, state):
        raw = np.asarray(state, dtype=float)
        if raw.shape != self.lower.shape or not np.isfinite(raw).all():
            raise ValueError("Expected one finite state of the fitted dimensionality")
        # Clipping avoids overflow even for far-out finite forecasts.
        query = _coordinates(np.clip(raw, self.lower, self.upper)[None])
        idx = np.argmin(cdist(query, self.features, metric="sqeuclidean"))
        return cv2.imdecode(self.pictures[idx], cv2.IMREAD_COLOR)


def fit_decoder(states, images):
    states = np.asarray(states, dtype=np.float64)
    images = np.asarray(images)
    if states.ndim != 2 or states.shape[1] != 15 or not len(states) or not np.isfinite(states).all():
        raise ValueError("Expected a nonempty matrix of frozen 15-dimensional states")
    if images.ndim != 4 or len(images) != len(states) or images.shape[-1] != 3 or images.dtype != np.uint8:
        raise ValueError("Expected paired RGB uint8 images")
    features = _coordinates(states)
    views = np.stack([_descriptor(im) for im in images])
    selected = _compact_library(features, views, 600)
    pictures = []
    for index in selected:
        # OpenCV's encoder/decoder agree on channel order, preserving RGB order.
        options = [cv2.IMWRITE_JPEG_QUALITY, 98, cv2.IMWRITE_JPEG_SAMPLING_FACTOR,
                   cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]
        ok, data = cv2.imencode(".jpg", images[index], options)
        if not ok:
            raise ValueError("Failed to compress an exemplar")
        pictures.append(data)
    return ExampleDecoder(features[selected], pictures, states.min(0), states.max(0))

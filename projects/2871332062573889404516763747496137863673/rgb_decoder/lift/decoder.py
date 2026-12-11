"""State-conditioned interpolation of RGB hand exemplars and a translated block sprite."""
import cv2
import numpy as np


def _geometry(image, state):
    r, g, _ = image.astype(np.int16).transpose(2, 0, 1)
    h, w = g.shape
    mid = w // 2
    z = int(np.clip(state[2], 0, h-1))
    cols = np.arange(mid-13, mid+14)
    rows = np.arange(max(0, z-9), min(h, z+10))
    band = (abs(r-g) < 18) & (g > 98) & (g < 195)
    levels = np.where(band[rows[:, None], cols], rows[:, None], -100).max(0)
    valid = (levels[:-6] >= 0) & (levels[6:] >= 0)
    slope = np.median((levels[6:]-levels[:-6])[valid]) / 6 if valid.any() else 0.
    row = min(h-1, max(18, z-3))
    xs = np.flatnonzero((g[row] < 210) & (np.arange(w) > mid-30) &
                        (np.arange(w) < mid+27))
    center = xs.mean() if len(xs) > 4 else mid
    slope = np.clip(slope, -.65, .65)
    dy, dx = np.ogrid[:h, :w]
    offset = dx-center
    below = dy-z-slope*offset
    neutral = (abs(r-g)<20) & (g<201) & (below>=2) & (below<=6)
    reach = []
    for sign in (-1.,1.):
        _, xpix = np.where(neutral & (sign*offset>=1) & (sign*offset<14))
        reach.append(np.mean(sign*(xpix-center)) if len(xpix)>1 else 6.)
    return np.array([center, slope, *reach])


def _table(images):
    # The fixed tabletop is unobstructed in the sides of each row.
    ref = np.median(images[::max(1, len(images)//40)], axis=0)
    h, w = ref.shape[:2]
    left = ref[:, w//4-3:w//4+1].mean(1)
    right = ref[:, 3*w//4:3*w//4+4].mean(1)
    x = np.clip((np.arange(w)-w//4)/(w/2), 0, 1)
    return np.rint(left[:, None]*(1-x[None, :, None])+
                   right[:, None]*x[None, :, None]).astype(np.uint8)


def _remove_block(img, state, table):
    r, g, b = img.astype(np.int16).transpose(2, 0, 1)
    yy, xx = np.ogrid[:r.shape[0], :r.shape[1]]
    x, y = state[:2]
    red = ((r-g > 8) & (r-b > 6) & (g < 218) &
           (abs(xx-x) <= 9) & (abs(yy-y+4) <= 10))
    region = cv2.dilate(red.astype(np.uint8), np.ones((3,3), np.uint8))
    # A non-red section of gripper may touch the block. Keep such sections
    # when dilating would delete nearby neutral gripper pixels.
    keep = (g < 196) & (abs(r-g) < 6) & (yy <= state[2]+2)
    return np.where((region.astype(bool) & ~keep)[:, :, None], table, img)


def _sprite(states, images, table):
    # Align separate, fully visible blocks by their encoder-defined bottom row
    # and horizontal midpoint. Select a central observed sprite for sharp facets.
    possible = np.flatnonzero((states[:,3] > .5) & (states[:,1]-states[:,2] >= 21))
    if not len(possible):
        possible = np.flatnonzero(states[:,3] > .5)
    if not len(possible):
        return np.zeros((15, 17, 4), dtype=np.uint8)
    possible = possible[np.linspace(0, len(possible)-1, min(250,len(possible)), dtype=int)]
    samples = []
    for i in possible:
        x, y = states[i,:2]
        patch = cv2.getRectSubPix(images[i], (17,15), (float(x),float(y-5)))
        blank = cv2.getRectSubPix(table, (17,15), (float(x),float(y-5)))
        g = patch[:,:,1].astype(float)
        alpha = np.clip((blank[:,:,1].astype(float)-g-3)/30., 0., 1.)
        mask = (patch[:,:,0].astype(float)-g > 8) | (g < 145)
        mask = cv2.dilate(mask.astype(np.uint8), np.ones((3,3),np.uint8))
        alpha *= mask
        samples.append(np.dstack((patch, np.rint(255*alpha).astype(np.uint8))))
    samples = np.stack(samples)
    typical = np.median(samples, axis=0)
    i = np.argmin(np.mean(abs(samples-typical), axis=(1,2,3)))
    return samples[i]


def _smoothstep(x):
    x = np.clip(x, 0., 1.)
    return x*x*(3.-2.*x)


class Decoder:
    def __init__(self, states, images):
        self.h, self.w = images.shape[1:3]
        self.table = _table(images)
        self.sprite = _sprite(states, images, self.table)
        self.pose = np.stack([_geometry(im, s) for im,s in zip(images,states)])
        self.s = states[:,:3].astype(np.float32)
        self.levels = np.array([self.s[:,2].min(), self.s[:,2].max()])
        # Keep a central observed configuration in each populated state cell.
        group = np.rint(self.s / [1.6,1.7,2.3]).astype(np.int32)
        _, labels = np.unique(group, axis=0, return_inverse=True)
        chosen = []
        for j in range(int(labels.max())+1):
            ids = np.flatnonzero(labels == j)
            poses = self.pose[ids]
            scaled = (poses - np.median(poses,axis=0)) / [2.,.16,2.,2.]
            cost = (scaled**2).sum(1) + .25*(poses[:,1]/.3)**2
            chosen.append(ids[np.argmin(cost)])
        self.anchor_states = self.s[chosen]
        self.anchors = np.column_stack((self.pose[chosen],self.s[chosen,2])).astype(np.float32)
        self.atlas = [cv2.imencode(".png", _remove_block(images[i],states[i],self.table),
                                   [cv2.IMWRITE_PNG_COMPRESSION, 3])[1] for i in chosen]
        self.yy, self.xx = np.indices((self.h,self.w), dtype=np.float32)

    def _hand(self, state):
        x, y, z = state[:3]
        # Smooth local regression of the crossbar center and slope. These are
        # measurements from fit RGB, not additional input to the renderer.
        distance = np.sum(np.square((self.s-[x,y,z])/[1.4,1.7,3.2]),axis=1)
        weight = np.exp(-.5*np.minimum(distance-distance.min(), 70))
        center, slope, left, right = (weight @ self.pose) / weight.sum()
        zi = np.clip(z,self.levels[0],self.levels[-1])
        d = np.sum(np.square((self.anchor_states - [x,y,z])/[2.4,2.2,2.0]),axis=1)
        d += ((self.anchors[:,0]-center)/1.8)**2 + ((self.anchors[:,1]-slope)/.19)**2
        d += .5*((self.anchors[:,2]-left)/2)**2 + .5*((self.anchors[:,3]-right)/2)**2
        take = np.argsort(d, kind="stable")[:6]
        w = np.exp(-.7*(d[take]-d[take[0]]))
        output = np.zeros_like(self.table,dtype=np.float32)
        pairs = []
        for i, blend in zip(take,w/w.sum()):
            if blend < 1e-6:
                continue
            cx, angle, jaw_l, jaw_r, bar = self.anchors[i]
            # Local shear around the broad crossbar, preserving the horizontal
            # tabletop horizon outside the arm. Soften contributions at its edges.
            window = _smoothstep((28-abs(self.xx-center))/7)
            # Early on, the broad black pedestal directly behind the moving jaw
            # has a fixed lower edge. Suppress vertical displacement there.
            pedestal = (1.-_smoothstep((zi-16.)/3))*_smoothstep((self.yy-zi-1)/2)
            near_bar = np.exp(-np.square((self.yy-zi)/15))
            relative_x = self.xx-center
            reach_ratio = np.where(relative_x<0, jaw_l/max(3.,left), jaw_r/max(3.,right))
            jaw_area = _smoothstep((self.yy-zi-slope*relative_x+0.5)/3)
            jaw_area *= _smoothstep((17.-abs(relative_x))/5)
            mapx = self.xx-window*(center-cx) + relative_x*(reach_ratio-1)*jaw_area
            mapy = self.yy-window*(1-pedestal)*((zi-bar)+(slope-angle)*(self.xx-center)*near_bar)
            warped = cv2.remap(cv2.imdecode(self.atlas[i],cv2.IMREAD_COLOR), mapx.astype(np.float32), mapy.astype(np.float32),
                               cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            output += warped*blend
            pairs.append((warped, blend))
        # Register the individual hands to their shared mean geometry before
        # mixing material colors. Restrict flow to the upper working region.
        bottom = min(self.h,int(zi)+12)
        left, right = self.w//2-30, self.w//2+30
        area = np.s_[:bottom,left:right]
        mean_gray = np.rint(output[area][:,:,1]).astype(np.uint8)
        yy,xx = np.indices(mean_gray.shape,dtype=np.float32)
        improved = np.zeros_like(output[area])
        for warp, blend in pairs:
            reg = cv2.calcOpticalFlowFarneback(mean_gray,warp[area][:,:,1],None,
                                               .5,2,9,2,5,1.,0)
            np.clip(reg,-3.,3.,out=reg)
            sharp = cv2.remap(warp[area],xx+reg[:,:,0],yy+reg[:,:,1],
                              cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
            improved += sharp*blend
        output[area] = improved
        return output

    def render(self, state):
        state = np.asarray(state, dtype=np.float64)
        if state.shape != (4,) or not np.isfinite(state).all():
            raise ValueError("Expected four finite state coordinates")
        # Bounds restrict poorly supported extrapolation and avoid numeric
        # overflow at arbitrarily large finite inputs.
        x, y, z = np.clip(state[:3], [-10.,-10.,self.levels[0]-2],
                          [self.w+10.,self.h+10.,self.levels[-1]+2])
        hand = self._hand((x,y,z))
        if state[3] > .5:
            sprite = cv2.warpAffine(self.sprite, np.float32([[1,0,x-8],[0,1,y-12]]),
                                    (self.w,self.h), flags=cv2.INTER_LINEAR)
            opacity = sprite[:,:,3:4].astype(np.float32)/255.
            # The jaw covers part of the block when their projections meet.
            # The sprite is visible through the gap and against the table.
            show = np.clip((hand[:,:,1]-self.table[:,:,1]+67.)/45.,0.,1.)
            show = np.maximum(show, _smoothstep((self.yy-z-4)/3))
            hand += opacity*show[:,:,None]*(sprite[:,:,:3]-hand)
        return np.clip(np.rint(hand),0,255).astype(np.uint8)


def fit_decoder(states, images):
    states = np.asarray(states,dtype=float)
    images = np.asarray(images)
    if (images.ndim != 4 or images.shape[-1] != 3 or images.dtype != np.uint8
            or states.shape != (len(images),4) or not len(images)
            or not np.isfinite(states).all()):
        raise ValueError("Expected paired finite states and uint8 RGB images")
    return Decoder(states, images)

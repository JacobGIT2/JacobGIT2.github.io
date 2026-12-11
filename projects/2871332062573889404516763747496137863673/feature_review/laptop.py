"""Draw the frozen laptop encoder's evidence on its original RGB frame."""
import importlib.util
from pathlib import Path

import cv2
import numpy as np

if __package__:
    from .replay_evidence import COLORS, REPLAY_SIZE, MeasurementPanel
else:
    from replay_evidence import COLORS, REPLAY_SIZE, MeasurementPanel


source = Path(__file__).resolve().parents[1] / "open_laptop" / "model.py"
spec = importlib.util.spec_from_file_location("review_laptop_source", source)
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)

GREEN = (29, 244, 112)
ORANGE = (255, 154, 35)
OUTLINE = (23, 34, 42)


def _point(xy):
    return tuple(np.rint(xy).astype(int))


def _line(image, a, b, color, width=1):
    a, b = _point(a), _point(b)
    cv2.line(image, a, b, OUTLINE, width + 1, cv2.LINE_AA)
    cv2.line(image, a, b, color, width, cv2.LINE_AA)


def _dashes(image, a, b, color):
    delta = np.asarray(b) - a
    length = np.linalg.norm(delta)
    if length < 1:
        return
    direction = delta / length
    for start in np.arange(0, length, 7):
        _line(image, a + start * direction, a + min(length, start + 3) * direction, color)


def _profile(image, gray, anchor):
    # The same 12 columns used inside trace_silhouette. Mark only actual dark
    # samples and their first/last rows. Gaps in the silhouette stay visible.
    cols = slice(anchor + 12, anchor + 24)
    mask = gray[47:208, cols] < 201
    roi = image[47:208, cols]
    roi[mask] = np.rint(0.68 * roi[mask] + 0.32 * np.asarray(GREEN)).astype(np.uint8)
    for column in np.flatnonzero(mask.any(axis=0)):
        rows = np.flatnonzero(mask[:, column]) + 47
        image[rows[[0, -1]], anchor + 12 + column] = GREEN


def _boundary_evidence(encoder, lines, gray, x, span, bottom):
    """Identify segments that actually affect the active frozen rule's output.

    Removing an unused candidate cannot change a deterministic winning edge.
    A redundant edge with exactly the same result is deliberately left unmarked.
    This keeps the selections in model.py as the only implementation of E.
    """
    result = encoder.frontal(lines, x, gray)
    frontal = result is not None
    if frontal:
        def evaluate(remaining):
            return encoder.frontal(remaining, x, gray)
    else:
        def evaluate(remaining):
            return encoder.oblique(remaining, gray, x, span, bottom)
        result = evaluate(lines)
    lid, hinge_y, theta, quality = result
    edges = []
    for i, row in enumerate(lines):
        if np.array_equal(evaluate(np.delete(lines, i, axis=0)), result):
            continue
        sx, sy, dx, dy, length, angle, _, _ = row
        intercept = sy + (x - sx) * np.tan(theta)
        # In the oblique path, removing a *rejected* early candidate can expose
        # a different winner. Draw only edges that supply the returned values.
        if frontal:
            base = np.isclose(angle, theta) and np.isclose(0.62 * intercept + 4, hinge_y)
        elif quality in (0.25, 0.87):
            base = angle > 0.27 and np.isclose(-np.arctan(0.60 / np.tan(angle)), theta)
            side = (quality == 0.87 and np.isclose(sy, hinge_y)
                    and np.isclose(min(length, 54) * np.sin(theta - angle), lid))
            if not base and not side:
                continue
        else:
            base = np.isclose(angle, theta) and np.isclose(intercept, hinge_y)
            depth = (hinge_y - sy) * np.cos(theta) + (sx - x) * np.sin(theta)
            top = quality == 0.86 and np.isclose(depth, lid)
            inner = quality == 0.76 and np.isclose(min(length, 47) * np.sin(theta - angle), lid)
            if not base and not top and not inner:
                continue
        edges.append(((sx, sy), (sx + dx, sy + dy), ORANGE if base else GREEN))
    return result, edges


def draw(frame, encoder, state):
    """Annotate a measured First or Revised state, in the original camera view."""
    image = np.array(frame, copy=True, order="C")
    if image.shape != (240, 320, 3) or image.dtype != np.uint8:
        raise ValueError("The historical laptop encoder requires 240x320 uint8 RGB.")
    s = np.asarray(state, dtype=float)
    if s.shape not in ((4,), (5,)) or not np.all(np.isfinite(s)):
        return image
    gray = model.canonical_gray(frame)
    flipped = not np.array_equal(gray, cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY))
    if flipped:
        image = cv2.flip(image, 1)
    x, span, bottom, valid_fraction = model.trace_silhouette(gray)
    if not np.ptp(gray):
        return frame.copy()
    if s.size == 4:
        _profile(image, gray, x)
        if valid_fraction:
            _line(image, (x, bottom - 3), (x, bottom + 3), ORANGE)
            _dashes(image, np.array([x + 12, bottom]), np.array([x + 24, bottom]), ORANGE)
    else:
        result, edges = _boundary_evidence(encoder, encoder.lines(gray, x), gray, x, span, bottom)
        lid, hinge_y, theta, quality = result
        observed = np.array([np.clip(lid, -55, 52), x, hinge_y, theta, quality])
        if not np.allclose(s, observed, rtol=1e-7, atol=1e-6):
            raise ValueError("Laptop overlay requires the measured state from this frame and encoder.")
        for a, b, color in edges:
            _line(image, a, b, color, 2)
        if quality == 0.25:
            _profile(image, gray, x)
        if valid_fraction or edges:
            hinge = np.array([x, hinge_y])
            tangent = np.array([np.cos(theta), np.sin(theta)])
            outward = np.array([np.sin(theta), -np.cos(theta)])
            end = hinge + s[0] * outward
            _dashes(image, hinge - 8 * tangent, hinge + 28 * tangent, ORANGE)
            _dashes(image, hinge, end, GREEN)
            cv2.circle(image, _point(hinge), 3, OUTLINE, 2, cv2.LINE_AA)
            cv2.circle(image, _point(hinge), 3, ORANGE, 1, cv2.LINE_AA)
            cv2.circle(image, _point(end), 2, OUTLINE, 2, cv2.LINE_AA)
            cv2.circle(image, _point(end), 2, GREEN, 1, cv2.LINE_AA)
    return cv2.flip(image, 1) if flipped else image


def values(state):
    """Canonical camera coordinates as stored by E."""
    s = np.asarray(state, dtype=float)
    if s.shape == (4,):
        return [f"Lid proxy d    {s[0]:+7.2f} px", f"Anchor x       {s[1]:7.2f} px",
                f"Strip bottom y {s[2]:7.2f} px", f"Valid columns  {s[3]:7.2f} (fraction)"]
    if s.shape != (5,):
        raise ValueError("Expected a 4-D first or 5-D revised laptop state.")
    return [f"Lid width d    {s[0]:+7.2f} px", f"Anchor x       {s[1]:7.2f} px",
            f"Hinge y        {s[2]:7.2f} px", f"Hinge theta    {s[3]:+7.3f} rad",
            f"Rule score     {s[4]:7.2f} (unitless)"]


def replay_panel(frame, encoder, state):
    """Render all five measurements in camera orientation with actual rule evidence."""
    gray = model.canonical_gray(frame)
    mirrored = not np.array_equal(gray, cv2.cvtColor(frame,cv2.COLOR_RGB2GRAY))
    x, span, bottom, _ = model.trace_silhouette(gray)
    lines = encoder.lines(gray,x)
    frontal = encoder.frontal(lines,x,gray) is not None
    result, edges = _boundary_evidence(encoder,lines,gray,x,span,bottom)
    raw_width, y, theta, q = result
    d = np.clip(raw_width,-55,52)
    np.testing.assert_allclose(state,[d,x,y,theta,q],rtol=1e-7,atol=1e-6)
    hinge = np.array([x,y])
    tangent = np.array([np.cos(theta),np.sin(theta)])
    normal = np.array([tangent[1],-tangent[0]])
    # Fixed canonical window keeps a roll-out stable. Expand for long source segments.
    end_points = [np.asarray(pt) for a,b,_ in edges for pt in (a,b)]
    guide_points = end_points+[hinge,hinge+d*normal,hinge+62*tangent]
    crop = (max(0,min(51,int(min(pt[0] for pt in guide_points))-7)),
            max(0,min(31,int(min(pt[1] for pt in guide_points))-9)),
            min(320,max(255,int(max(pt[0] for pt in guide_points))+9)),
            min(240,max(230,int(max(pt[1] for pt in guide_points))+7)))
    p = MeasurementPanel(frame,crop,mirrored=mirrored)

    # q is supplied by the branch. Mark its selected evidence on the RGB, including
    # the actual narrow silhouette or patch for the rules that inspect those pixels.
    rule_target = None
    for a,b,_ in edges:
        p.line([a,b],COLORS[4])
        for pt in (a,b):
            p.dot(pt,COLORS[4],2)
        rule_target = .28*np.asarray(a)+.72*np.asarray(b)
    surface = None
    if frontal:
        sx,sy,dx,dy,length,angle,above,below = lines.T
        cross = sy+(x-sx)*np.tan(theta)
        matching = (abs(angle-theta)<.085)&(dx>=16)&(sx<x+19)&(cross>y-58)
        top = matching & (above>206)&(below<236)&(cross<y+12)
        surface = float(np.min(cross[top]))
    if q == .25:
        profile = gray[47:208,x+12:x+24] < 201
        py,px = np.nonzero(profile)
        for yy,xx in zip(py,px):
            p.pixel((x+12+xx,47+yy),COLORS[4],110)
        if len(px):
            j = len(px)//2
            rule_target = (x+12+px[j],47+py[j])
    elif q in (.55,.58):
        pa,pb = ((x+7,int(surface)+2),(x+19,int(surface)+9)) if frontal else (
            (x+10,int(y)-4),(x+22,int(y)+3))
        p.line([pa,(pb[0],pa[1]),pb,(pa[0],pb[1]),pa],COLORS[4])
        rule_target = pb

    notes = {
        .90:"底座前沿推算转轴，配到盖板上沿",
        .87:"斜视，使用转轴端附近的盖板侧边",
        .86:"正视，配到表面边和外盖自由边" if frontal else "斜视，配到转轴候选边和屏幕上沿",
        .76:"斜视，改用底边旁的内部斜边",
        .58:"正视，均匀暗块触发固定宽度",
        .55:"斜视，局部外观触发固定宽度",
        .52:"正视，借转轴和表面边行差估宽",
        .50:"仅底边通过，未取得盖宽",
        .25:"线段规则未量出宽度，使用暗轮廓",
    }

    # x: trace_silhouette scans dark pixels cumulatively with a capped column.
    ay,ax = np.nonzero(gray[71:198,65:x+1] < 201)
    ax,ay = ax+65,ay+71
    for xx,yy in zip(ax,ay):
        p.pixel((xx,yy),COLORS[1],240)
    col_y = ay[ax==x]
    if len(col_y):
        p.dashes((x,col_y[0]-8),(x,col_y[0]),COLORS[1])
        p.dashes((x,col_y[-1]),(x,col_y[-1]+8),COLORS[1])
        anchor_target = (x,col_y[len(col_y)//2])
    else:
        anchor_target = None
    anchor_note = "从左累计至第 6 个暗像素的列" if len(ax)>=6 else "暗像素不足，锚点取右限"

    # y: mark the inferred pivot; in the paired oblique branch its base segment
    # intersects the anchor column exactly. Direct side-edge rules use the side y.
    p.dashes((crop[0]+8,y),hinge,COLORS[2])
    if not frontal and q not in (.25,.87):
        for a,b,color in edges:
            if color == ORANGE:
                p.line([hinge,a],COLORS[2])
                break
    p.dot(hinge,COLORS[2],4)
    hinge_note = ("由底座前沿外推至锚点列" if frontal else
                  "由窄带附近暗轮廓估计" if q == .25 else
                  "取中选盖板侧边的起点行" if q == .87 else
                  "转轴候选边延长至锚点列")

    # theta: the signed image-plane direction, shown against canonical horizontal.
    origin = hinge+18*tangent
    p.line([origin,origin+44*tangent],COLORS[3])
    p.dashes(origin,origin+(23,0),COLORS[3])
    arc = [origin+16*np.array([np.cos(a),np.sin(a)]) for a in np.linspace(0,theta,18)]
    p.line(arc,COLORS[3])
    angle_note = ("未检出定向底边，取默认方向" if q in (.25,.87) and theta == -.73
                  else "由斜底座方向换算转轴方向" if q in (.25,.87)
                  else "标出转轴方向及水平参考线")

    # d: for direct geometry attach the normal ruler to the very edge that gave
    # the width. Heuristics have no pair of physical endpoints; use a dashed estimate.
    top = [np.asarray(a) for a,b,c in edges if c == GREEN]
    start = hinge.copy()
    end = start+d*normal
    width_target = None
    width_note = "沿转轴法向量边缘间距"
    if q == .86 and not frontal and top:
        end = max(top,key=lambda pt:(pt-hinge)@normal)
        start = end-d*normal
    elif q == .86 and frontal:
        start = np.array([x,surface])
        end = start+d*normal
    elif q in (.76,.87) and top:
        start = top[0]
        end = start+d*normal
        width_note = "盖板边长在转轴法向的投影"
    if q in (.50,.55,.58):
        width_note = f"此分支直接填 {d:g} px"
    elif q in (.25,.52):
        width_note = "虚线表示由暗轮廓估宽" if q==.25 else "虚线表示由行差估宽"
        p.dashes(start,end,COLORS[0])
        width_target = (start+end)/2
    else:
        p.line([start,end],COLORS[0],3)
        for pt in (start,end):
            p.line([pt-3*tangent,pt+3*tangent],COLORS[0])
        width_target = (start+end)/2
    return p.finish([
        ("盖板投影宽度 d",f"{d:+.2f} px",width_note,width_target),
        ("锚点横坐标 x",f"{x:.0f} px",anchor_note,anchor_target),
        ("转轴纵坐标 y",f"{y:.2f} px",hinge_note,hinge),
        ("转轴方向 θ",f"{theta:+.3f} rad",angle_note,arc[len(arc)//2]),
        ("预设置信档位 q",f"{q:.2f}",notes[q],rule_target),
    ],"画面保持相机视角，本帧坐标按 E 水平翻转后计算。" if mirrored
       else "坐标沿用原图方向，角度以向右的水平线为参考。")

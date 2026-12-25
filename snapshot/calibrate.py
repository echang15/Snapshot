"""Teaches the software where each camera is looking. Needs a screen for the preview window."""
import cv2
import numpy as np

from .capture import open_camera, to_gray
from .config import FT, image_corners_m, save_calibration

DICT = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
PATTERN = (1280, 720)
MARKER = 150
SPOTS = [(60, 60), (565, 60), (1070, 60), (60, 510), (565, 510), (1070, 510)]  # top-left pixel of each marker


def pattern_image():
    """The picture the projector shows for automatic tarp calibration."""
    img = np.full(PATTERN[::-1], 255, np.uint8)
    for i, (x, y) in enumerate(SPOTS):
        img[y:y + MARKER, x:x + MARKER] = cv2.aruco.generateImageMarker(DICT, i, MARKER)
    return img


def solve_pattern(gray, cfg):
    """Homography from camera pixels to tarp metres, with its error in metres. None if too few markers."""
    corners, ids, _ = cv2.aruco.ArucoDetector(DICT).detectMarkers(gray)
    if ids is None:
        return None
    (left, top), (right, _), (_, bottom), _ = image_corners_m(cfg)
    src, dst = [], []
    for quad, i in zip(corners, ids.ravel()):
        if i >= len(SPOTS):
            continue
        x, y = SPOTS[i]
        for (u, v), (px, py) in zip(quad.reshape(4, 2), [(x, y), (x + MARKER, y), (x + MARKER, y + MARKER), (x, y + MARKER)]):
            src.append((u, v))
            dst.append((left + (right - left) * px / PATTERN[0], top + (bottom - top) * py / PATTERN[1]))
    if len(src) < 16:
        return None
    src, dst = np.array(src, np.float64), np.array(dst, np.float64)
    H, _ = cv2.findHomography(src, dst, cv2.RANSAC, 0.02)
    if H is None:
        return None
    err = np.linalg.norm(cv2.perspectiveTransform(src[:, None], H)[:, 0] - dst, axis=1)
    return H, float(err.mean())


def calibrate_tarp_auto(cfg):
    cap = open_camera({**cfg["cameras"]["tarp"], "exposure": None})
    print("Show http://localhost:8000/calibration.html full screen on the projector. Esc cancels.")
    grays = None
    while True:
        ok, frame = cap.read()
        if ok:
            gray = to_gray(frame)
            # A DLP projector draws its colours one after another, so average several frames.
            grays = gray.astype(np.float32) if grays is None else cv2.addWeighted(grays, 0.9, gray.astype(np.float32), 0.1, 0)
            solved = solve_pattern(grays.astype(np.uint8), cfg)
            if solved:
                break
            cv2.imshow("tarp camera - looking for the pattern", gray)
        if cv2.waitKey(1) == 27:
            raise SystemExit("Cancelled. If the pattern is never found, use: python -m snapshot calibrate tarp --click")
    cap.release()
    cv2.destroyAllWindows()
    H, err = solved
    save_calibration(tarp=H.tolist())
    print(f"Tarp camera calibrated. Average error {err * 100:.1f} cm (under 1 cm is good).")


def calibrate_by_clicking(cfg, name, points, labels):
    cap = open_camera(cfg["cameras"][name])
    title, clicks = f"{name} camera", []
    cv2.namedWindow(title)
    cv2.setMouseCallback(title, lambda e, x, y, *_: e == cv2.EVENT_LBUTTONDOWN and len(clicks) < 4 and clicks.append((x, y)))
    while True:
        ok, frame = cap.read()
        if ok:
            view = cv2.cvtColor(to_gray(frame), cv2.COLOR_GRAY2BGR)
            text = f"Click: {labels[len(clicks)]}" if len(clicks) < 4 else "Enter = save"
            cv2.putText(view, text + "   (U = undo, Esc = cancel)", (20, 40), 0, 0.9, (0, 220, 255), 2)
            for i, c in enumerate(clicks):
                cv2.drawMarker(view, c, (0, 220, 255), cv2.MARKER_CROSS, 24, 2)
                cv2.putText(view, str(i + 1), (c[0] + 10, c[1] - 10), 0, 0.8, (0, 220, 255), 2)
            cv2.imshow(title, view)
        key = cv2.waitKey(1)
        if key == 27:
            raise SystemExit("Cancelled.")
        if key in (ord("u"), ord("U")) and clicks:
            clicks.pop()
        if key == 13 and len(clicks) == 4:
            break
    cap.release()
    cv2.destroyAllWindows()
    H, _ = cv2.findHomography(np.array(clicks, np.float64), np.array(points, np.float64))
    if H is None:
        raise SystemExit("Those four points don't form a usable rectangle. Try again.")
    save_calibration(**{name: H.tolist()})
    print(f"{name.capitalize()} camera calibrated.")


def calibrate_tarp_click(cfg):
    calibrate_by_clicking(cfg, "tarp", image_corners_m(cfg),
                          [f"{c} corner of the projected image" for c in ("top-left", "top-right", "bottom-right", "bottom-left")])


def calibrate_side(cfg):
    marks = cfg["side_marks_ft"]
    calibrate_by_clicking(cfg, "side", [[d * FT, h * FT] for d, h in marks],
                          [f"{d:g} ft from the tarp, {h:g} ft up" for d, h in marks])

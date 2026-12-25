"""Teaches the software where each camera is looking. Needs a screen for the preview window."""
import cv2
import numpy as np

from .capture import open_camera, to_gray
from .config import FT, image_corners_m, load_calibration, save_calibration
from .geometry import fit_plane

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


def solve_pattern(gray, cfg, lens=None):
    """Tarp calibration entry and its error in metres. None if too few markers are visible."""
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
    return fit_plane(src, dst, lens, ransac=0.02)


# ---- Lens. Shown on a laptop or tablet screen; it only has to be flat, its size doesn't matter.
BOARD = cv2.aruco.CharucoBoard((11, 7), 1.0, 0.75, cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100))
VIEWS = 20


def board_image():
    return BOARD.generateImage((1650, 1050), marginSize=30)


def find_board(gray):
    """(board points, image points) for the visible corners, or None."""
    corners, ids, _, _ = cv2.aruco.CharucoDetector(BOARD).detectBoard(gray)
    if ids is None or len(ids) < 12:
        return None
    grid = np.asarray(BOARD.getChessboardCorners(), np.float32)[np.asarray(ids).ravel()]
    if np.linalg.matrix_rank(grid[:, :2] - grid[0, :2]) < 2:  # all on one line tells us nothing
        return None
    return grid, np.asarray(corners, np.float32).reshape(-1, 2)


def solve_lens(views, size):
    """Lens entry and its error in pixels, from several (board points, image points) views."""
    err, K, dist, *_ = cv2.calibrateCamera([v[0] for v in views], [v[1][:, None] for v in views], size, None, None,
                                           flags=cv2.CALIB_FIX_K3)
    return {"K": K.tolist(), "dist": dist.ravel()[:5].tolist(), "size": list(size)}, float(err)


def lens_for(name):
    return load_calibration().get(f"lens_{name}")


def calibrate_lens(cfg, name):
    print("Take the IR filter off and open http://localhost:8000/lens.html full screen on a laptop.\n"
          "Slowly move the camera: near and far, tilted each way, with the pattern in every corner of the view.")
    cap, views = open_camera({**cfg["cameras"][name], "exposure": None}), []
    while len(views) < VIEWS:
        ok, frame = cap.read()
        if ok:
            gray = to_gray(frame)
            found = find_board(gray)
            if found:
                spot = np.array([*found[1].mean(0), *found[1].std(0) * 2])
                if all(np.linalg.norm(spot - other) > 60 for *_, other in views):  # only clearly new views
                    views.append((*found, spot))
            shown = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
            for p in found[1] if found else []:
                cv2.circle(shown, tuple(int(v) for v in p), 5, (0, 220, 255), 2)
            cv2.putText(shown, f"{len(views)} of {VIEWS} views   (Esc = cancel)", (20, 40), 0, 0.9, (0, 220, 255), 2)
            cv2.imshow(f"{name} camera lens", shown)
        if cv2.waitKey(1) == 27:
            raise SystemExit("Cancelled.")
    cap.release()
    cv2.destroyAllWindows()
    lens, err = solve_lens(views, gray.shape[::-1])
    if err > 1.5:
        raise SystemExit(f"Not saved: the error is {err:.2f} pixels. Move more slowly and try again.")
    save_calibration(**{f"lens_{name}": lens})
    print(f"Lens calibrated, error {err:.2f} pixels (under 0.5 is good). Don't change the focus or resolution now.\n"
          f"Next: mount the camera and run `python -m snapshot calibrate {name}`.")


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
            solved = solve_pattern(grays.astype(np.uint8), cfg, lens_for("tarp"))
            if solved:
                break
            cv2.imshow("tarp camera - looking for the pattern", gray)
        if cv2.waitKey(1) == 27:
            raise SystemExit("Cancelled. If the pattern is never found, use: python -m snapshot calibrate tarp --click")
    cap.release()
    cv2.destroyAllWindows()
    entry, err = solved
    save_calibration(tarp=entry)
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
    solved = fit_plane(clicks, points, lens_for(name))
    if solved is None:
        raise SystemExit("Those four points don't form a usable rectangle. Try again.")
    save_calibration(**{name: solved[0]})
    print(f"{name.capitalize()} camera calibrated.")


def calibrate_tarp_click(cfg):
    calibrate_by_clicking(cfg, "tarp", image_corners_m(cfg),
                          [f"{c} corner of the projected image" for c in ("top-left", "top-right", "bottom-right", "bottom-left")])


def calibrate_side(cfg):
    marks = cfg["side_marks_ft"]
    calibrate_by_clicking(cfg, "side", [[d * FT, h * FT] for d, h in marks],
                          [f"{d:g} ft from the tarp, {h:g} ft up" for d, h in marks])

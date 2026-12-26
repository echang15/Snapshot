"""Camera pixels <-> the real world: lens correction, plane mapping and camera position."""
import cv2
import numpy as np


def normalise(pixels, lens):
    """Straightens lens curvature. Without a lens calibration the pixels are used as they are."""
    pts = np.asarray(pixels, np.float64).reshape(-1, 1, 2)
    if lens:
        pts = cv2.undistortPoints(pts, np.array(lens["K"], np.float64), np.array(lens["dist"], np.float64))
    return pts.reshape(-1, 2)


def fit_plane(pixels, metres, lens=None, ransac=None):
    """Calibration entry for a camera looking at a flat surface, plus the mean error in metres."""
    src, dst = normalise(pixels, lens), np.asarray(metres, np.float64)
    H, _ = cv2.findHomography(src, dst, *((cv2.RANSAC, ransac) if ransac else ()))
    if H is None:
        return None
    entry = {"H": H.tolist(), "lens": lens}
    return entry, float(np.linalg.norm(PlaneMap(entry)(pixels) - dst, axis=1).mean())


class PlaneMap:
    def __init__(self, entry):
        self.H, self.lens = np.array(entry["H"], np.float64), entry["lens"]

    def __call__(self, pixels):
        return cv2.perspectiveTransform(normalise(pixels, self.lens)[:, None], self.H)[:, 0]

    def pixels(self, metres):
        """The reverse: where points of the plane appear in the picture."""
        n = cv2.perspectiveTransform(np.asarray(metres, np.float64).reshape(-1, 1, 2), np.linalg.inv(self.H))
        if self.lens:
            rays = np.concatenate([n, np.ones((len(n), 1, 1))], 2)
            n = cv2.projectPoints(rays, np.zeros(3), np.zeros(3), np.array(self.lens["K"], np.float64), np.array(self.lens["dist"], np.float64))[0]
        return n.reshape(-1, 2)

    def camera_position(self):
        """Where the camera is, in metres, worked out from how the plane looks to it. Needs the lens."""
        if not self.lens:
            return None
        G = np.linalg.inv(self.H)  # plane -> image: columns are r1, r2 and t, up to scale
        G = G / ((np.linalg.norm(G[:, 0]) + np.linalg.norm(G[:, 1])) / 2)
        if G[2, 2] < 0:
            G = -G
        U, _, Vt = np.linalg.svd(np.stack([G[:, 0], G[:, 1], np.cross(G[:, 0], G[:, 1])], 1))
        return -(U @ Vt).T @ G[:, 2]

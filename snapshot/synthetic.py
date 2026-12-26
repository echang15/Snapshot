"""Renders what the cameras would see, so the tracker can be tested without hardware."""
from math import hypot

import cv2
import numpy as np

from .config import MPH, pad_corners
from .geometry import fit_plane

G = 9.81
SIZE = (1280, 720)


class Camera:
    def __init__(self, eye, target, hfov_deg, k1=0.0):
        eye, target = np.array(eye, float), np.array(target, float)
        f = target - eye
        f /= np.linalg.norm(f)
        r = np.cross(f, [0, 1, 0])
        r /= np.linalg.norm(r)
        self.R, self.eye = np.stack([r, -np.cross(r, f), f]), eye
        self.f, self.k1 = SIZE[0] / 2 / np.tan(np.radians(hfov_deg) / 2), k1
        self.lens = {"K": [[self.f, 0, SIZE[0] / 2], [0, self.f, SIZE[1] / 2], [0, 0, 1]], "dist": [k1, 0, 0, 0, 0]}

    def project(self, pts):
        c = (np.atleast_2d(pts) - self.eye) @ self.R.T
        z = np.maximum(c[:, 2:], 0.05)
        n = c[:, :2] / z
        n = n * (1 + self.k1 * np.minimum((n ** 2).sum(1, keepdims=True), 1.0))  # barrel distortion
        return n * self.f + np.array(SIZE) / 2, c[:, 2]


class SyntheticVenue:
    def __init__(self, venue, seed=0):
        self.venue = venue
        D = venue["puck_to_tarp"]
        c = venue["side_camera"]
        self.cams = {
            "side": Camera((venue["puck_x"] + c["right_of_shooting_line"], c["height"], c["from_tarp"]),
                           (venue["puck_x"], 0.7, c["from_tarp"]), 72),
            "tarp": Camera((1.3, 2.3, 3.4), (0, 0.7, 0), 60, k1=-0.12),
            "stick": Camera((venue["puck_x"] + 0.6, 2.7, D + 0.5), (venue["puck_x"], 0, D - 0.1), 72, k1=-0.05),
        }
        self.rng = np.random.default_rng(seed)
        self.noise = [np.clip(self.rng.normal(0, 4, SIZE[::-1]), -20, 20).astype(np.int8) for _ in range(5)]
        ramp = np.linspace(-25, 25, SIZE[0])[None, :]
        self.base = np.clip(170 + ramp + np.zeros(SIZE[::-1]), 0, 255).astype(np.uint8)
        a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
        ring = np.stack([0.0381 * np.cos(a), 0 * a, 0.0381 * np.sin(a)], 1)
        self.disc = np.concatenate([ring + [0, 0.0127, 0], ring - [0, 0.0127, 0]])

    def calibration(self, names=("side", "tarp"), lens=True):
        D = self.venue["puck_to_tarp"]
        tarp = np.array([[-1.2, 1.4], [1.2, 1.4], [1.2, 0], [-1.2, 0]], float)
        side = np.array([[1, 0], [D - 1, 0], [D - 1, 1.2], [1, 1.2]], float)
        x0 = self.venue["puck_x"]
        pad = pad_corners(self.venue["pad"])
        p3 = {"stick": [(x, 0, z) for x, z in pad], "tarp": [(x, y, 0) for x, y in tarp], "side": [(x0, h, d) for d, h in side]}
        plane = {"stick": pad, "tarp": tarp, "side": side}
        return {k: fit_plane(self.cams[k].project(p3[k])[0], plane[k], self.cams[k].lens if lens else None)[0] for k in names}

    def stickhandling(self):
        """Somebody moving the puck about on the pad: (x, distance from the tarp) at time t."""
        x0, D, (a, b, c) = self.venue["puck_x"], self.venue["puck_to_tarp"], self.rng.uniform(0, 6.28, 3)
        return lambda t: (x0 + 0.27 * np.sin(5.2 * t + a) + 0.12 * np.sin(2.1 * t + b), D + 0.16 * np.sin(2.9 * t + c))

    def shot(self, x, y, mph, t0, hands=None):
        """Puck path: position at time t. Average speed to the tarp is `mph`. hands: how it is handled until the shot."""
        x0, D = hands(t0) if hands else (self.venue["puck_x"], self.venue["puck_to_tarp"])
        T = hypot(D, x - x0, y - 0.0127) / (mph * MPH)
        v = np.array([(x - x0) / T, (y - 0.0127) / T + G * T / 2, -D / T])
        hit = np.array([x, y, 0.0])

        def at(t):
            s = t - t0
            if s < 0 and hands:
                px, pz = hands(t)
                return np.array([px, 0.0127, pz])
            if s < 0:
                return np.array([x0, 0.0127, D + 0.02])
            if s < T:
                return np.array([x0, 0.0127, D]) + v * s - [0, G * s * s / 2, 0]
            s -= T  # the tarp soaks up most of the energy and the puck drops
            p = hit + np.array([v[0] * 0.05, -0.4, 0.9]) * s - [0, G * s * s / 2, 0]
            return np.array([p[0], max(p[1], 0.0127), p[2] if p[1] > 0.0127 else 0.35])

        at.start = x0, D
        at.impact = t0 + T
        at.launch_speed = float(np.linalg.norm(v))
        return at

    def frame(self, name, t, puck=None, t0=None, exposure=0.0006):
        cam, img = self.cams[name], self.base.copy()
        if puck and name == "stick" and (t0 is None or t < t0 + 0.02):  # the blade against the puck, the shaft, and two shoes
            x, _, z = puck(t)
            for quad in ([(x - 0.16, 0, z + 0.045), (x + 0.12, 0, z + 0.045), (x + 0.12, 0, z + 0.07), (x - 0.16, 0, z + 0.07)],
                         [(x + 0.11, 0.05, z + 0.05), (x + 0.14, 0.05, z + 0.05), (x + 0.5, 1.0, z + 0.9), (x + 0.47, 1.0, z + 0.9)],
                         *([(a, 0, z + 0.75), (a + 0.11, 0, z + 0.75), (a + 0.11, 0, z + 1.05), (a, 0, z + 1.05)] for a in (0.1, 0.45))):
                cv2.fillConvexPoly(img, cam.project(quad)[0].astype(np.int32), 45)
        if puck:
            pts = np.concatenate([self.disc + puck(t + e) for e in (0, exposure / 2, exposure)])
            uv, z = cam.project(pts)
            if (z > 0.1).all():
                cv2.fillConvexPoly(img, cv2.convexHull((uv * 16).astype(np.int32)), 28, cv2.LINE_AA, 4)
        if t0 is not None and name == "side" and abs(t - t0) < 0.25:
            # The stick swings through: dark, fast and close to the puck at release.
            D, a = self.venue["puck_to_tarp"], (t - t0) * 9
            tip = np.array([0, 0.05 + 0.35 * min(abs(a), 2) ** 2, D + 0.05 - 0.8 * np.sin(np.clip(a, -1.5, 1.5))])
            grip = np.array([0, 1.1, D + 0.6])
            quad = [tip + [0, 0.05, 0], tip - [0, 0.04, 0], grip, grip + [0, 0.04, 0]]
            cv2.fillConvexPoly(img, cam.project(quad)[0].astype(np.int32), 40)
        noise = self.noise[self.rng.integers(5)]
        return cv2.add(img, noise, dtype=cv2.CV_8U)


def frames(scene, shot=None, t0=None, start=0.0, end=1.0, fps=120, jitter=0.0, names=("side", "tarp")):
    """Yields (camera, image, true time, arrival time) in order. The cameras are not synchronised."""
    offsets = {k: v for k, v in {"side": 0.0, "tarp": 0.37 / fps, "stick": 0.7 / fps}.items() if k in names}
    for i in range(int((end - start) * fps)):
        for name, off in offsets.items():
            t = start + i / fps + off
            yield name, scene.frame(name, t, shot, t0), t, t + abs(scene.rng.normal(0, jitter))

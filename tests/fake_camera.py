"""Stands in for the real cameras, so the setup screen can be tested without any. What it sees is set by `scene`."""
import time

import cv2
import numpy as np

from snapshot import calibrate, config
from snapshot.synthetic import SyntheticVenue


class FakeCameras:
    def __init__(self, cfg, fps=120):
        self.cfg, self.fps, self.scene, self.broken, self.open_now, self.exposures = cfg, fps, "tarp", False, 0, []
        self.world = SyntheticVenue(config.venue_m(cfg))
        self.world.cams["tarp"].k1 = 0.0
        self.shot, self.boards, self.unplugged = None, None, set()
        cam = self.world.cams["tarp"]
        self.corners = cam.project([(x, y, 0) for x, y in config.image_corners_m(cfg)])[0]
        w, h = calibrate.PATTERN
        M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), self.corners.astype(np.float32))
        self.pattern = cv2.warpPerspective(calibrate.pattern_image(), M, (1280, 720), borderValue=90)
        self.projected = self.pattern

    def project(self, corners):
        """Moves the projector: its whole screen, showing the pattern, now reaches these four places on the tarp (metres)."""
        w, h = calibrate.PATTERN
        at = self.world.cams["tarp"].project([(x, y, 0) for x, y in corners])[0].astype(np.float32)
        M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), at)
        self.projected = cv2.warpPerspective(calibrate.pattern_image(), M, (1280, 720), borderValue=90)

    def open(self, spec):
        name = next((k for k, s in self.cfg["cameras"].items() if s["index"] == spec["index"]), "tarp")
        if self.broken or name in self.unplugged:
            raise SystemExit(f"Camera {spec['index']} did not open.")
        self.open_now += 1
        self.exposures.append(spec.get("exposure"))
        return _Capture(self, name)

    def find(self, limit=8):
        return [(0, cv2.cvtColor(self.pattern, cv2.COLOR_GRAY2BGR)), (2, np.full((480, 640, 3), 80, np.uint8))]

    def lens_views(self, n=60):
        """The board held at many angles, seen through the simulated camera's lens."""
        rng, board, cam = np.random.default_rng(1), calibrate.board_image(), self.world.cams["tarp"]
        K, (h, w), out = np.array(cam.lens["K"]), board.shape, []
        for _ in range(n):
            R, _ = cv2.Rodrigues(rng.uniform(-0.5, 0.5, 3) * [1, 1, 0.4])
            t = np.array([rng.uniform(-0.3, 0.3), rng.uniform(-0.15, 0.15), rng.uniform(1.3, 2.2)])
            H = K @ np.column_stack([R[:, 0], R[:, 1], t]) @ np.array([[1 / w, 0, -0.5], [0, 1 / w, -h / w / 2], [0, 0, 1]])
            out.append(cv2.warpPerspective(board, H, (1280, 720), borderValue=128))
        return out


class _Capture:
    def __init__(self, cams, name):
        self.name, self.cams, self.n, self.next, self.released = name, cams, 0, time.perf_counter(), False

    def read(self):
        c = self.cams
        if self.name in c.unplugged:
            time.sleep(0.01)
            return False, None
        self.next = max(self.next + 1 / c.fps, time.perf_counter() - 0.05)
        time.sleep(max(0, self.next - time.perf_counter()))
        self.n += 1
        if self.name != "tarp":
            return True, c.world.frame(self.name, time.perf_counter(), c.shot)
        if c.scene == "pattern":
            return True, c.pattern
        if c.scene == "projected":
            return True, c.projected
        if c.scene == "lens":
            c.boards = c.boards or c.lens_views()
            return True, c.boards[self.n // 3 % len(c.boards)]
        return True, c.world.frame("tarp", time.perf_counter(), c.shot)

    def release(self):
        self.cams.open_now -= not self.released
        self.released = True

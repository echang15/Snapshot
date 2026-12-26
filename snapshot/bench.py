"""The setup screen's side of the server: camera previews, calibration and settings.

One camera is on the bench at a time. Its thread reads frames and works on a task:
  view   just look (automatic exposure), e.g. to aim the camera or mark points by hand
  play   look with the exposure used for play
  lens   collect views of the board in lens.html, then work out the lens
  auto   find the projected pattern, then calibrate the tarp camera
  align  find the pattern filling the projector's screen, then fit the picture to the tarp. The camera must not have moved
"""
import threading
import time

import cv2
import numpy as np

from . import calibrate, capture, config
from .players import Invalid

TASKS = {"view", "play", "lens", "auto", "align", "lag"}
IDLE = 12  # seconds without the page asking for anything before the camera is let go


def measure_lag_ms(samples):
    """Median measured display lag in integer ms, clamped to valid config bounds."""
    if not samples:
        return None
    return int(round(max(0.0, min(500.0, float(np.median(samples))))))


class Bench:
    def __init__(self, cfg, on_end=lambda: None, on_show=lambda what: None):
        self.cfg, self.on_end, self.on_show = cfg, on_end, on_show  # on_end runs, in the camera's thread, when a task finishes or is abandoned
        self.thread, self.quit = None, threading.Event()
        self._reset(None, None)

    def _reset(self, camera, task):
        self.camera, self.task, self.state = camera, task, "opening" if camera else "off"
        self.gray, self.fps, self.message, self.views, self.found, self.averaged = None, 0.0, "", [], [], 0
        self._lag_phase, self._lag_since, self._lag_base, self._lag_samples = "dark", 0.0, None, []
        self.asked = time.monotonic()

    def start(self, camera, task, size=None):
        """size: for align, the width and height of the window showing the pattern."""
        if camera not in self.cfg["cameras"] or task not in TASKS or (task in ("auto", "align", "lag") and camera != "tarp"):
            raise Invalid("Bad camera or task")
        if task == "align":
            cal, size = config.load_calibration(), window(size)
            if "tarp" not in cal or calibrate.stale(self.cfg, "tarp", cal):
                raise Invalid("The tarp camera has to be calibrated first. Line the picture up by hand, then set the camera from it.")
            self.plane = cal["tarp"]
        self.stop()
        self._reset(camera, task)
        self.size = size
        self.quit = threading.Event()
        self.thread = threading.Thread(target=self._run, args=(self.quit,), daemon=True, name="bench")
        self.thread.start()

    def stop(self):
        self.quit.set()
        if self.thread and self.thread is not threading.current_thread():
            self.thread.join(5)
        self.thread = None
        if self.state != "off":
            self._reset(None, None)

    def _run(self, quit_):
        spec, cap = self.cfg["cameras"][self.camera], None
        try:
            cap = capture.open_camera(spec if self.task == "play" else {**spec, "exposure": None})
            self.state = "running"
            self._read(cap, quit_)
        except (SystemExit, cv2.error, OSError) as e:
            self.state, self.message = "failed", str(e)
        finally:
            if cap:
                cap.release()
            if not quit_.is_set():
                self.on_end()

    def _read(self, cap, quit_):
        mean, since, n, failures = None, time.perf_counter(), 0, 0
        while not quit_.is_set():
            if time.monotonic() - self.asked > IDLE:
                self._reset(None, None)
                return
            ok, frame = cap.read()
            if not ok:
                failures += 1
                if failures > 100:
                    raise SystemExit("The camera stopped sending pictures. Check its cable.")
                time.sleep(0.02)
                continue
            failures, n, now = 0, n + 1, time.perf_counter()
            self.gray = gray = capture.to_gray(frame)
            if now - since > 1:
                self.fps, since, n = n / (now - since), now, 0
            if self.task == "lens" and self._lens(gray):
                return
            if self.task == "lag" and self._lag(gray, now):
                return
            if self.task in ("auto", "align"):
                # A DLP projector draws its colours one after another, so average several frames.
                g = gray.astype(np.float32)
                mean = g if mean is None else cv2.addWeighted(mean, 0.9, g, 0.1, 0)
                if self.task == "align":
                    if self._align(mean.astype(np.uint8)):
                        return
                    continue
                solved = calibrate.solve_pattern(mean.astype(np.uint8), self.cfg, calibrate.lens_for("tarp"))
                if solved:
                    calibrate.save_plane(self.cfg, "tarp", solved[0])
                    self.state, self.message = "done", f"Calibrated. Average error {solved[1] * 100:.1f} cm (under 1 cm is good)."
                    return

    def _lag(self, gray, now):
        """Flashes the game window black -> white 3 times and measures median ms until the tarp brightens."""
        light = float(gray[::8, ::8].mean())
        if self._lag_since == 0.0:
            self._lag_since, self._lag_base = now, light
            self.message = f"Measuring picture delay ({len(self._lag_samples) + 1} of 3)..."
            return False
        if self._lag_phase == "dark":
            self._lag_base = 0.8 * self._lag_base + 0.2 * light
            if now - self._lag_since >= 0.45:
                self._lag_phase, self._lag_since = "white", time.perf_counter()
                self.on_show("flash_white")
            return False
        if light >= self._lag_base + 20.0:
            self._lag_samples.append((now - self._lag_since) * 1000.0)
            if len(self._lag_samples) >= 3:
                ms = measure_lag_ms(self._lag_samples)
                change_settings(self.cfg, {"display_lag_ms": ms})
                self.state, self.message = "done", f"Measured picture delay: {ms} ms (saved)."
                return True
            self._lag_phase, self._lag_since = "dark", now
            self.on_show("flash_dark")
            self.message = f"Measuring picture delay ({len(self._lag_samples) + 1} of 3)..."
            return False
        if now - self._lag_since > 1.2:
            raise SystemExit("Couldn't see the flash on the tarp. Make sure the game window is visible on the projector with the IR filter off.")
        return False

    def _align(self, gray):
        self.averaged += 1
        quad = calibrate.solve_screen(gray, self.cfg, self.plane) if self.averaged > 20 else None
        if quad is None:
            return False
        out = calibrate.out_of_reach(quad)
        if out:
            self.message = f"The projector's light doesn't reach the {' or '.join(out)} mark. Move it back or turn it a little."
            return False
        calibrate.save_screen(self.cfg, quad, self.size)
        self.state, self.message = "done", "The picture is lined up."
        return True

    def _lens(self, gray):
        found = calibrate.find_board(gray)
        self.found = [] if not found else (found[1] / gray.shape[::-1]).round(4).tolist()
        if found and calibrate.new_view(found, self.views):
            self.views.append(found)
        if len(self.views) < calibrate.VIEWS:
            return False
        self.state = "working"
        lens, err = calibrate.solve_lens(self.views, gray.shape[::-1])
        if err > 1.5:
            raise SystemExit(f"Not saved: the error is {err:.1f} pixels. Try again, moving more slowly.")
        config.save_calibration(**{f"lens_{self.camera}": lens})
        self.state, self.message = "done", f"Lens measured, error {err:.2f} pixels (under 0.5 is good). Don't touch the focus now."
        return True

    def points(self, camera, points):
        """Calibrates from four points marked by hand, given as fractions of the picture."""
        gray = self.gray
        if camera != self.camera or gray is None:
            raise Invalid("The camera isn't on")
        try:
            uv = np.array(points, np.float32).reshape(4, 2)
        except (TypeError, ValueError):
            raise Invalid("Four points are needed") from None
        if not (np.isfinite(uv).all() and (uv >= 0).all() and (uv <= 1).all()) or not cv2.isContourConvex(uv) or cv2.contourArea(uv) < 0.005:
            raise Invalid("Those four points don't form a usable shape. Mark them again, in the order shown.")
        solved = calibrate.fit_plane(uv * gray.shape[::-1], calibrate.click_targets(self.cfg, camera)[0], calibrate.lens_for(camera))
        if not solved:
            raise Invalid("Those four points don't form a usable shape. Mark them again, in the order shown.")
        calibrate.save_plane(self.cfg, camera, solved[0])

    def jpeg(self):
        self.asked = time.monotonic()
        gray = self.gray
        if gray is None:
            return None
        if gray.shape[1] > 960:
            gray = cv2.resize(gray, (960, round(gray.shape[0] * 960 / gray.shape[1])), interpolation=cv2.INTER_AREA)
        return cv2.imencode(".jpg", gray, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()

    def status(self):
        self.asked = time.monotonic()
        gray = self.gray
        return {"camera": self.camera, "task": self.task, "state": self.state, "message": self.message, "fps": round(self.fps),
                "size": None if gray is None else gray.shape[::-1], "light": None if gray is None else round(float(gray[::8, ::8].mean())),
                "views": len(self.views), "needed": calibrate.VIEWS, "found": self.found}


def window(size):
    if not isinstance(size, list) or len(size) != 2 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not 100 <= v <= 20000 for v in size):
        raise Invalid("Bad window size")
    return size


def set_screen(cfg, quad, size):
    """Fits the picture to four corners placed by hand. quad None: back to plain."""
    if quad is not None:
        size = window(size)
        try:
            quad = np.array(quad, np.float32).reshape(4, 2)
        except (TypeError, ValueError):
            raise Invalid("Four corners are needed") from None
        if not (np.isfinite(quad).all() and (quad >= 0).all() and (quad <= 1).all()) or not cv2.isContourConvex(quad) or cv2.contourArea(quad, True) < 0.05:
            raise Invalid("Those corners don't form a usable picture")
    calibrate.save_screen(cfg, quad, size)


# ---- Settings. path in config.json: (lowest, highest, label)
LIMITS = {
    ("venue", "puck_to_tarp_ft"): (6, 40, "Puck to tarp"), ("venue", "puck_x_ft"): (-6, 6, "Puck off centre"),
    ("venue", "view_height_ft"): (0.5, 7, "Viewpoint height"), ("venue", "image_width_ft"): (3, 20, "Picture width"),
    ("venue", "image_height_ft"): (2, 12, "Picture height"), ("venue", "image_bottom_ft"): (-1, 6, "Picture's bottom edge"),
    ("side_camera_ft", "from_tarp"): (0, 40, "Side camera from tarp"), ("side_camera_ft", "height"): (0, 15, "Side camera height"),
    ("side_camera_ft", "right_of_shooting_line"): (-40, 40, "Side camera from the shooting line"), ("display_lag_ms",): (0, 500, "Picture delay"),
    ("pad_ft", "far"): (0, 40, "Pad's far edge"), ("pad_ft", "near"): (1, 45, "Pad's near edge"),
    ("pad_ft", "width"): (1, 20, "Pad width"), ("pad_ft", "centre"): (-10, 10, "Pad off centre"),
    ("tracking", "threshold"): (5, 200, "Puck darkness"),
    **{("cameras", c, k): v for c in ("tarp", "side", "stick") for k, v in {"index": (0, 31, "Camera number"), "exposure": (-14, 10000, "Exposure")}.items()},
}


def change_settings(cfg, changes):
    """Checks {"a.b": value} changes, then applies all of them and saves config.json. Returns the names changed."""
    todo = []
    for name, value in changes.items():
        path = tuple(name.split("."))
        if path in (("cameras", "side", "enabled"), ("cameras", "stick", "enabled")):
            if not isinstance(value, bool):
                raise Invalid("Bad camera setting")
        elif path == ("side_marks_ft",):
            value = _marks(value)
        else:
            if path not in LIMITS:
                raise Invalid(f"Unknown setting: {name}")
            low, high, label = LIMITS[path]
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
                raise Invalid(f"{label} must be between {low} and {high}")
            if path[-1] in ("index", "exposure"):
                value = int(value)
            if path[-1] == "right_of_shooting_line" and abs(value) < 2:
                raise Invalid("The side camera must be at least 2 ft from the shooting line")
        todo.append((path, value))
    pad = {**cfg["pad_ft"], **{path[1]: v for path, v in todo if path[0] == "pad_ft"}}
    if pad["near"] < pad["far"] + 1:
        raise Invalid("The pad's near edge must be at least 1 ft further from the tarp than its far edge")
    changed = []
    for path, value in todo:
        at = cfg
        for k in path[:-1]:
            at = at[k]
        if at[path[-1]] != value:
            at[path[-1]] = value
            changed.append(".".join(path))
    if changed:
        config.save(cfg)
    return changed


def _marks(v):
    """The four side marks from [near, far, height]: near and far from the tarp, on the floor and `height` up."""
    if not isinstance(v, list) or len(v) != 3 or any(isinstance(x, bool) or not isinstance(x, (int, float)) for x in v):
        raise Invalid("Bad side marks")
    near, far, up = v
    if not (0 <= near and near + 2 <= far <= 40 and 1 <= up <= 8):
        raise Invalid("Side marks: the far one must be at least 2 ft beyond the near one, and the height 1 to 8 ft")
    return [[near, 0], [far, 0], [far, up], [near, up]]


def settings(cfg):
    marks, cal = cfg["side_marks_ft"], config.load_calibration()
    cams = {}
    for name, spec in cfg["cameras"].items():
        plane = cal.get(name)
        cams[name] = {**{k: spec[k] for k in ("index", "fps", "exposure")}, "enabled": name == "tarp" or spec.get("enabled", True),
                      "lens": f"lens_{name}" in cal, "calibrated": "no" if not plane else "stale" if calibrate.stale(cfg, name, cal) else "yes",
                      "clicks": calibrate.click_targets(cfg, name)[1]}
    return {"venue": cfg["venue"], "screen": calibrate.screen(cfg), "side_camera_ft": cfg["side_camera_ft"], "pad_ft": cfg["pad_ft"], "display_lag_ms": cfg.get("display_lag_ms", 60),
            "threshold": cfg["tracking"]["threshold"], "marks": [marks[0][0], marks[1][0], marks[2][1]], "cameras": cams}

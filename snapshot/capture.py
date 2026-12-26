"""Camera capture, recording and replay."""
import json
import sys
import threading
import time

import cv2
import numpy as np

from .config import ROOT, cameras
from .tracking import FrameClock

CLIPS = ROOT / "clips"


def open_camera(spec):
    api = {"win32": cv2.CAP_DSHOW, "linux": cv2.CAP_V4L2}.get(sys.platform, cv2.CAP_ANY)
    cap = cv2.VideoCapture(spec["index"], api)
    if not cap.isOpened():
        raise SystemExit(f"Camera {spec['index']} did not open. Run `python -m snapshot cameras` to list them.")
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))  # needed for full frame rate over USB
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, spec["width"])
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, spec["height"])
    cap.set(cv2.CAP_PROP_FPS, spec["fps"])
    if spec.get("exposure") is not None:
        cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 0.25 if sys.platform == "win32" else 1)
        cap.set(cv2.CAP_PROP_EXPOSURE, spec["exposure"])
    return cap


def to_gray(frame):
    return frame if frame.ndim == 2 else cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)


def find_cameras(limit=8):
    """[(index, a picture from it)] for every camera that works."""
    api = {"win32": cv2.CAP_DSHOW, "linux": cv2.CAP_V4L2}.get(sys.platform, cv2.CAP_ANY)
    found = []
    for i in range(limit):
        cap, picture = cv2.VideoCapture(i, api), None
        for _ in range(8 if cap.isOpened() else 0):  # the first few are often black
            ok, frame = cap.read()
            picture = frame if ok else picture
        cap.release()
        if picture is not None:
            found.append((i, picture))
    return found


def list_cameras():
    found = find_cameras()
    for i, frame in found:
        print(f"camera {i}: {frame.shape[1]}x{frame.shape[0]}")
    if not found:
        print("No cameras found.")


def glance(gray):
    """A tiny copy of the picture, to tell later whether the camera still sees the same thing."""
    return cv2.resize(gray, (32, 18), interpolation=cv2.INTER_AREA).astype(np.float32)


def same_view(a, b):
    """Whether two glances show the same scene. Pictures with nothing in them can't be told apart, so they count as the same."""
    a, b = a - a.mean(), b - b.mean()
    if min(a.std(), b.std()) < 2:
        return True
    return float((a * b).mean() / (a.std() * b.std())) > 0.5


class CameraThread(threading.Thread):
    """Reads one camera and hands each grayscale frame to `on_frame(name, gray, time)`. If the camera goes away it keeps
    trying to open it again; `on_back(name)` is called when it returns, before its first frame."""

    GONE, RETRY = 1.0, 2.0  # s without a frame before the camera counts as gone, and between tries to open it again

    def __init__(self, name, spec, on_frame, on_back=lambda name: None):
        super().__init__(daemon=True, name=f"camera-{name}")
        self.camera, self.spec, self.on_frame, self.on_back = name, spec, on_frame, on_back
        self.cap = open_camera(spec)
        self.stop = threading.Event()
        self.fps, self.slow, self.moved = 0.0, False, False  # moved: it came back seeing something else
        self.seen = time.perf_counter()  # when the last frame came

    def health(self):
        """How the camera is doing, for the game to show. text: what to tell the players, if anything."""
        name, want = f"The {self.camera} camera", self.spec["fps"]
        if time.perf_counter() - self.seen > self.GONE + (2 if not self.fps else 0):  # some take a while to start
            state, text = "lost", f"{name} has stopped. Check its cable. It reconnects by itself"
        elif self.moved:
            state, text = "moved", f"{name} is back but sees something different. Take a test shot, and calibrate it again if that is off"
        elif self.slow:
            state, text = "slow", f"{name} is slow: {self.fps:.0f} frames a second, not {want}. Speeds will be less accurate"
        else:
            state, text = "ok" if self.fps else "starting", None
        return {"state": state, "fps": round(self.fps), "want": want, "text": text}

    def _reopen(self):
        """Tries until the camera gives a picture again. Returns whether it did; False means we were asked to stop."""
        self.cap.release()
        while not self.stop.wait(self.RETRY):
            try:
                self.cap = open_camera(self.spec)
            except SystemExit:
                continue
            for _ in range(20):
                if self.stop.is_set():
                    return False
                if self.cap.read()[0]:
                    return True
                time.sleep(0.05)
            self.cap.release()
        return False

    def run(self):
        try:
            self._read()
        finally:
            self.cap.release()

    def _read(self):
        clock, warned = FrameClock(self.spec["fps"]), False
        since, n, view, check = time.perf_counter(), 0, None, 0  # check: frames until a returned camera's view is compared
        while not self.stop.is_set():
            ok, frame = self.cap.read()
            now = time.perf_counter()
            if not ok:
                if now - self.seen > self.GONE:
                    print(f"\n*** The {self.camera} camera stopped sending frames. Check its cable. Trying to reconnect...")
                    if not self._reopen():
                        return
                    print(f"\n*** The {self.camera} camera is back.")
                    clock, check = FrameClock(self.spec["fps"]), 15  # the first pictures can be dark
                    since, n = time.perf_counter(), 0
                    self.seen = since
                    self.on_back(self.camera)
                else:
                    time.sleep(0.02)
                continue
            self.seen = now
            if check:
                check -= 1
                if not check and view is not None:
                    self.moved = not same_view(view, glance(to_gray(frame)))
            self.on_frame(self.camera, to_gray(frame), clock.stamp(now))
            n += 1
            if now - since > 3:
                self.fps, since, n = n / (now - since), now, 0
                self.slow = self.fps < (0.9 if self.slow else 0.85) * self.spec["fps"]
                if not check and not self.moved:
                    view = glance(to_gray(frame))
                if self.fps < 0.85 * self.spec["fps"] and not warned:
                    warned = True
                    print(f"\n*** The {self.camera} camera is running at {self.fps:.0f} fps, not {self.spec['fps']}. "
                          "Speeds will be less accurate. Use a USB 3 port per camera and a shorter exposure.")


def record(cfg, name, seconds):
    """Saves every camera in use to clips/<name>/ for tuning and replay."""
    folder = CLIPS / name
    if folder.exists():
        raise SystemExit(f"{folder} already exists. Pick another name.")
    folder.mkdir(parents=True)
    writers, times = {}, {k: [] for k in cameras(cfg)}

    def save(cam, gray, t):
        if cam not in writers:
            size = gray.shape[1], gray.shape[0]
            writers[cam] = cv2.VideoWriter(str(folder / f"{cam}.avi"), cv2.VideoWriter_fourcc(*"MJPG"),
                                           cfg["cameras"][cam]["fps"], size, False)
        writers[cam].write(gray)
        times[cam].append(t)

    threads = [CameraThread(k, spec, save) for k, spec in cameras(cfg).items()]
    for th in threads:
        th.start()
    print(f"Recording {seconds} s. Take your shots...")
    time.sleep(seconds)
    for th in threads:
        th.stop.set()
    for th in threads:
        th.join()
    for w in writers.values():
        w.release()
    (folder / "times.json").write_text(json.dumps(times))
    print(f"Saved {folder} ({', '.join(f'{k}: {len(v)} frames' for k, v in times.items())})")


def replay_frames(name):
    """Yields (camera, gray, time) from a recorded clip, both cameras merged in time order."""
    folder = CLIPS / name
    times = json.loads((folder / "times.json").read_text())
    caps = {k: cv2.VideoCapture(str(folder / f"{k}.avi")) for k in times if times[k]}
    for t, cam in sorted((t, cam) for cam, ts in times.items() for t in ts):
        ok, frame = caps[cam].read()
        if ok:
            yield cam, to_gray(frame), t

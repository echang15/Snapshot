"""Camera capture, recording and replay."""
import json
import sys
import threading
import time

import cv2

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


class CameraThread(threading.Thread):
    """Reads one camera and hands each grayscale frame to `on_frame(name, gray, time)`."""

    def __init__(self, name, spec, on_frame):
        super().__init__(daemon=True, name=f"camera-{name}")
        self.camera, self.spec, self.on_frame = name, spec, on_frame
        self.cap = open_camera(spec)
        self.stop = threading.Event()
        self.fps = 0.0

    def run(self):
        clock, warned = FrameClock(self.spec["fps"]), False
        since, n, failures = time.perf_counter(), 0, 0
        while not self.stop.is_set():
            ok, frame = self.cap.read()
            now = time.perf_counter()
            if not ok:
                failures += 1
                if failures == 30:
                    print(f"\n*** The {self.camera} camera stopped sending frames. Check its cable, then restart.")
                time.sleep(0.02)
                continue
            failures = 0
            self.on_frame(self.camera, to_gray(frame), clock.stamp(now))
            n += 1
            if now - since > 3:
                self.fps, since, n = n / (now - since), now, 0
                if self.fps < 0.85 * self.spec["fps"] and not warned:
                    warned = True
                    print(f"\n*** The {self.camera} camera is running at {self.fps:.0f} fps, not {self.spec['fps']}. "
                          "Speeds will be less accurate. Use a USB 3 port per camera and a shorter exposure.")
        self.cap.release()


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

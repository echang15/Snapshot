"""Finds the puck in camera frames and turns two camera views into a shot.

Side camera: views the flight path from the side -> release time, speed, launch angle.
Tarp camera: views the tarp                      -> where and when the puck hit it.

All positions are metres. Tarp plane: (x right of centre, y above floor).
Side plane: (d distance from the tarp, h above floor).
"""
from collections import deque
from dataclasses import dataclass, field
from math import atan2, degrees, hypot

import cv2
import numpy as np

from .config import FT, MPH


class FrameClock:
    """Removes USB delivery jitter from frame times, and notices dropped frames."""

    def __init__(self, fps):
        self.period, self.t = 1 / fps, None

    def stamp(self, arrival):
        if self.t is None or arrival - self.t > 0.5:
            self.t = arrival
            return self.t
        steps = max(1, round((arrival - self.t) / self.period))
        predicted = self.t + steps * self.period
        error = arrival - predicted
        self.period += 0.002 * error / steps  # learns the camera's true rate
        self.t = predicted + 0.05 * error
        return self.t


class PuckDetector:
    """Dark blobs that were not there a moment ago, in calibrated plane coordinates."""

    def __init__(self, homography, cfg):
        self.H = np.array(homography, np.float64)
        self.threshold = cfg["threshold"]
        self.areas = cfg["min_area_px"], cfg["max_area_px"]
        self.background = None
        self.n = 0

    def __call__(self, gray):
        if self.background is None or self.background.shape != gray.shape:
            self.background = gray.astype(np.float32)
            self.bg8 = gray.copy()
            return []
        darker = cv2.subtract(self.bg8, gray)
        self.n += 1
        if self.n % 4 == 0:
            cv2.accumulateWeighted(gray, self.background, 0.04)
            self.bg8 = cv2.convertScaleAbs(self.background)
        _, mask = cv2.threshold(darker, self.threshold, 255, cv2.THRESH_BINARY)
        if not cv2.countNonZero(mask):
            return []
        count, _, stats, centers = cv2.connectedComponentsWithStats(mask, connectivity=8)
        keep = [i for i in range(1, count) if self.areas[0] <= stats[i, cv2.CC_STAT_AREA] <= self.areas[1]]
        if not keep or len(keep) > 40:  # 40+ blobs at once is a lighting change, not a puck
            return []
        pts = cv2.perspectiveTransform(centers[keep].reshape(-1, 1, 2), self.H)
        return [tuple(map(float, p)) for p in pts.reshape(-1, 2)]


def line_fit(t, p):
    """Least-squares p = a + b*t for each column. Returns (value at t=0, slope, rms residual)."""
    A = np.stack([np.ones_like(t), t], 1)
    coef, *_ = np.linalg.lstsq(A, p, rcond=None)
    return coef[0], coef[1], float(np.sqrt(np.mean((A @ coef - p) ** 2)))


@dataclass
class Release:
    t: float          # when the puck left the shooting spot
    speed: float      # m/s
    angle: float      # degrees above the ice
    track: "Track" = None


def fit_release(track, venue, impact_x=None):
    """Speed and release time from a side-camera track.

    The side camera is calibrated for the straight-ahead shooting line. A shot to a
    corner drifts toward or away from the camera, which makes it look faster or slower.
    Once the impact point is known, that drift is known too and is removed here.
    """
    start, cam, x0 = venue["puck_to_tarp"], venue["side_camera"], venue["puck_x"]
    lateral = 0.0 if impact_x is None else impact_x - x0
    seen = np.array(track.p)
    p = seen.copy()
    eye = np.array([cam["from_tarp"], cam["height"]])
    for _ in range(4):
        drift = lateral * (1 - p[:, 0] / start)
        p = eye + (seen - eye) * (1 - drift / cam["right_of_shooting_line"])[:, None]
    t = np.array(track.t) - track.t[0]
    p[:, 1] += 4.905 * t ** 2  # take gravity out so the path is a straight line
    (d0, h0), (vd, vh), rms = line_fit(t, p)
    dt = (start - d0) / vd  # negative: before the first sighting
    up = vh - 9.81 * dt
    forward = -vd * hypot(1, lateral / start)
    return Release(track.t[0] + dt, hypot(forward, up), degrees(atan2(up, forward)), track), rms


@dataclass
class Impact:
    t: float
    x: float
    y: float


@dataclass
class Track:
    t: list = field(default_factory=list)
    p: list = field(default_factory=list)

    def add(self, t, p):
        self.t.append(t)
        self.p.append(p)

    @property
    def velocity(self):
        dt = self.t[-1] - self.t[-2]
        return (self.p[-1][0] - self.p[-2][0]) / dt, (self.p[-1][1] - self.p[-2][1]) / dt


class SideTracker:
    def __init__(self, homography, venue, cfg):
        self.detect = PuckDetector(homography, cfg)
        self.venue = venue
        self.far = venue["puck_to_tarp"] - cfg["stick_zone_ft"] * FT  # ignore the stick's swing
        self.vmin, self.vmax = cfg["min_speed_mph"] * MPH, cfg["max_speed_mph"] * MPH
        self.tracks = []

    def process(self, gray, t):
        blobs = [(d, h) for d, h in self.detect(gray) if 0 < d < self.far and -0.3 < h < 3]
        used, done = set(), []
        for track in self.tracks:
            dt = t - track.t[-1]
            best = None
            for i, (d, h) in enumerate(blobs):
                v, up = (track.p[-1][0] - d) / dt, (h - track.p[-1][1]) / dt
                if i in used or not self.vmin <= v <= self.vmax or abs(up) > max(v, 4):
                    continue
                change = 0.0
                if len(track.t) > 1:
                    old = -track.velocity[0]
                    change = abs(v - old) / old
                    if change > 0.35:
                        continue
                if best is None or change < best[0]:
                    best = change, i
            if best:
                used.add(best[1])
                track.add(t, blobs[best[1]])
            elif dt > 0.03:
                done.append(track)
        self.tracks = [k for k in self.tracks if k not in done][-20:]
        self.tracks += [Track([t], [b]) for i, b in enumerate(blobs) if i not in used]
        shots = [r for r in map(self._release, done) if r]
        return max(shots, key=lambda r: r.speed) if shots else None

    def _release(self, track):
        if len(track.t) < 4:
            return None
        if track.p[0][0] - track.p[-1][0] < 0.4:
            return None
        release, rms = fit_release(track, self.venue)
        return release if rms < 0.05 and release.speed > self.vmin else None


SLOW = 3.5  # m/s; a puck moving slower than this across the tarp has already hit it


class TarpTracker:
    """The puck's path across the tarp image kinks where it hits. That kink is the impact."""

    LOCKOUT = 0.8

    def __init__(self, homography, venue, cfg):
        self.detect = PuckDetector(homography, cfg)
        w = venue["image_width"] / 2 + 0.6
        self.box = -w, w, venue["image_bottom"] - 0.3, venue["image_bottom"] + venue["image_height"] + 0.6
        self.tracks = []
        self.quiet_until = -1e9

    def process(self, gray, t):
        x0, x1, y0, y1 = self.box
        blobs = [b for b in self.detect(gray) if x0 < b[0] < x1 and y0 < b[1] < y1]
        if t < self.quiet_until:
            self.tracks = []
            return None
        used, lost = set(), []
        for track in self.tracks:
            dt = t - track.t[-1]
            near = sorted((hypot(b[0] - track.p[-1][0], b[1] - track.p[-1][1]), i)
                          for i, b in enumerate(blobs) if i not in used)
            if near and near[0][0] < 60 * dt:
                used.add(near[0][1])
                track.add(t, blobs[near[0][1]])
            elif dt > 0.045:
                lost.append(track)
        self.tracks = [k for k in self.tracks if k not in lost][-20:]
        self.tracks += [Track([t], [b]) for i, b in enumerate(blobs) if i not in used]
        for track in self.tracks:
            hit = self._kink(track)
            if hit:
                return self._emit(hit, t)
        for track in lost:
            hit = self._vanished(track)
            if hit:
                return self._emit(hit, t)
        return None

    def _emit(self, hit, t):
        self.tracks = []
        self.quiet_until = t + self.LOCKOUT
        return hit

    @staticmethod
    def _kink(track):
        n = len(track.t)
        if n < 5:
            return None
        t = np.array(track.t[-14:])
        p = np.array(track.p[-14:])
        t0 = t[0]
        t = t - t0
        step = np.hypot(*np.diff(p, axis=0).T) / np.diff(t)
        # Once it has hit, the puck is on the tarp and slow. In flight, perspective makes it look
        # fast. So the impact lies just before the trailing run of slow steps.
        k = len(t) - 1
        while k > 0 and step[k - 1] < SLOW:
            k -= 1
        if k < 2 or len(t) - k < 3:
            return None
        i = max(0, k - 3)
        a1, b1, _ = line_fit(t[i:k], p[i:k])
        a2, b2, r2 = line_fit(t[k:], p[k:])
        if np.hypot(*b1) < 1.6 * np.hypot(*b2) or r2 > 0.03:
            return None
        dv = b1 - b2
        th = float(np.clip(np.dot(a2 - a1, dv) / np.dot(dv, dv), t[k - 1], t[k]))
        x, y = a2 + b2 * th  # the slow side of the kink pins the position precisely
        return Impact(t0 + th, float(x), float(y))

    @staticmethod
    def _vanished(track):
        """Fallback: a fast puck that disappeared, e.g. it slipped behind or under the tarp."""
        if len(track.t) < 4 or np.hypot(*track.velocity) < 5:
            return None
        return Impact(track.t[-1], *track.p[-1])


class ShotFuser:
    """Pairs a release with an impact and produces the message the game receives."""

    WAIT = 0.12  # how long an impact waits for the side camera's result

    def __init__(self, venue):
        self.venue = venue
        self.releases = deque(maxlen=8)
        self.impact = None
        self.count = 0

    def release(self, r):
        self.releases.append(r)

    def hit(self, impact):
        self.impact = impact

    def poll(self, now):
        i = self.impact
        if i:
            path = hypot(self.venue["puck_to_tarp"], i.x - self.venue["puck_x"], i.y)
            match = [r for r in self.releases if 0.5 < (i.t - r.t) * r.speed / path < 2]
            if not match and now - i.t < self.WAIT:
                return None
            self.impact = None
            r = fit_release(match[-1].track, self.venue, i.x)[0] if match else None
            self.releases.clear()
            return self._message("shot", x=i.x, y=i.y, speed=r and r.speed, angle=r and r.angle,
                                 flight=r and i.t - r.t,
                                 flight_speed=r and path / (i.t - r.t))
        # A release with no impact: the puck missed the tarp or the tarp camera missed the puck.
        if self.releases and now - self.releases[0].t > 1.6:
            r = self.releases.popleft()
            return self._message("unseen", speed=r.speed)
        return None

    def _message(self, kind, **values):
        self.count += 1
        return {"type": kind, "id": self.count, **{k: v and round(v, 4) for k, v in values.items()}}


class ShotPipeline:
    """Both trackers and the fuser. Feed frames in time order; returns a message or None."""

    def __init__(self, cfg, venue, calibration):
        self.trackers = {
            "side": SideTracker(calibration["side"], venue, cfg["tracking"]),
            "tarp": TarpTracker(calibration["tarp"], venue, cfg["tracking"]),
        }
        self.fuser = ShotFuser(venue)

    def process(self, name, gray, t):
        """Safe to call from one thread per camera."""
        return self.trackers[name].process(gray, t)

    def fuse(self, found, now):
        if isinstance(found, Release):
            self.fuser.release(found)
        elif isinstance(found, Impact):
            self.fuser.hit(found)
        return self.fuser.poll(now)

"""Finds the puck in camera frames and turns the camera views into a shot.

Tarp camera: views the tarp -> where and when the puck hit it, and a speed estimate.
Side camera: views the flight path from the side -> release time, speed, launch angle. Optional;
             it sees much more of the flight, so its speed is used when there is one.
Stick camera: looks down at the shooting pad -> where the puck is while you handle it, and where it left from. Optional.

All positions are metres. Tarp plane: (x right of centre, y above floor).
Side plane: (d distance from the tarp, h above floor). Floor: (x right of centre, z distance from the tarp).
"""
from collections import deque
from dataclasses import dataclass, field
from math import atan2, degrees, hypot

import cv2
import numpy as np

from .config import FT, MPH
from .geometry import PlaneMap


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

    def __init__(self, calibration, cfg, roi=None):
        self.to_plane = PlaneMap(calibration)
        self.threshold = cfg["threshold"]
        self.areas = cfg["min_area_px"], cfg["max_area_px"]
        self.roi = tuple(int(v) for v in roi) if roi else None
        self.background = None
        self.n = 0
        self.last_area = 0
        self.last_ignored = None

    def __call__(self, gray):
        ox, oy = 0, 0
        if self.roi is not None:
            rx, ry, rw, rh = self.roi
            ox, oy = max(0, rx), max(0, ry)
            x1, y1 = min(gray.shape[1], ox + rw), min(gray.shape[0], oy + rh)
            if x1 > ox and y1 > oy:
                gray = gray[oy:y1, ox:x1]
            else:
                ox, oy = 0, 0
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
        if not keep:
            if count > 1:
                biggest = max(int(stats[i, cv2.CC_STAT_AREA]) for i in range(1, count))
                self.last_area = biggest
                self.last_ignored = "too small" if biggest < self.areas[0] else "too big"
            return []
        if len(keep) > 40:  # 40+ blobs at once is a lighting change, not a puck
            self.last_ignored = f"lighting change ({len(keep)} blobs)"
            return []
        self.last_area = max(int(stats[i, cv2.CC_STAT_AREA]) for i in keep)
        pts = centers[keep] + (ox, oy) if (ox or oy) else centers[keep]
        return [tuple(map(float, p)) for p in self.to_plane(pts)]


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


def fit_release(track, venue, impact_x=None, start=None):
    """Speed and release time from a side-camera track.

    The side camera is calibrated for the straight-ahead shooting line. A shot to a
    corner drifts toward or away from the camera, which makes it look faster or slower.
    Once the impact point is known, that drift is known too and is removed here.
    start: where the puck left from, (x, distance from the tarp), if the stick camera saw it.
    """
    cam, x0 = venue["side_camera"], venue["puck_x"]
    from_x, start = start or (x0, venue["puck_to_tarp"])
    lateral = 0.0 if impact_x is None else impact_x - from_x
    seen = np.array(track.p)
    p = seen.copy()
    eye = np.array([cam["from_tarp"], cam["height"]])
    for _ in range(4):
        drift = from_x - x0 + lateral * (1 - p[:, 0] / start)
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
    speed: float = None         # launch speed estimated by the tarp camera, m/s
    flight_speed: float = None  # average speed over the flight, m/s
    start: tuple = None         # where the puck left from, if the stick camera saw it: (x, distance from the tarp)


@dataclass
class Handled:
    """Where the puck is on the pad. x is None when it has just gone."""
    t: float
    x: float = None
    z: float = None


def speed_from_tarp_camera(t, seen, eye, impact, venue):
    """Speed from one camera. Returns (launch speed, average speed) or None.

    The puck goes from a known spot to a known impact point, so its path is known. Each sighting is
    a line from the camera; where that line meets the path says how far from the tarp the puck was.
    A puck that arrives at floor level either flew in an arc or slid. Whichever path passes closer
    to the sightings is the one it took.
    """
    if eye is None or len(t) < 4:
        return None
    seen, t = np.asarray(seen), np.asarray(t) - t[-1]
    fits = [_fit_path(t, seen, eye, impact, venue, 9.81)]
    if impact.y < 0.06:
        fits.append(_fit_path(t, seen, eye, impact, venue, 0.0))
    fits = [f for f in fits if f]
    if not fits:
        return None
    miss, launch, average = min(fits)
    return (launch, average) if miss < MAX_MISS else None  # it bounced or was deflected: no honest answer


MAX_MISS = 0.12  # m between the sightings and the path


def _fit_path(t, seen, eye, impact, venue, g):
    """Fits the flight time for a path under gravity g (0: sliding). Returns (miss, launch speed, average speed)."""
    start = np.array([venue["puck_x"], 0.0127, venue["puck_to_tarp"]])
    end = np.array([impact.x, impact.y, 0.0])
    path, D = start - end, venue["puck_to_tarp"]
    rays = np.column_stack([seen, np.zeros(len(seen))]) - eye
    rays /= np.linalg.norm(rays, axis=1)[:, None]
    T, u = 0.2, np.zeros(len(t))  # flight time; u: fraction of the way back from the tarp
    for _ in range(12):
        sag = g / 2 * T ** 2 * u * (1 - u)  # how far gravity's arc rises above the straight line
        w = end + np.column_stack([0 * u, sag, 0 * u]) - eye
        # Closest point on the path to each ray: remove the along-ray part, then least squares.
        pp = path - (rays @ path)[:, None] * rays
        ww = w - np.sum(w * rays, axis=1)[:, None] * rays
        u = -np.sum(pp * ww, axis=1) / np.sum(pp * pp, axis=1)
        ok = (u > 0.01) & (u < 0.9)
        if ok.sum() < 4:
            return None
        _, b, rms = line_fit(t[ok], u[ok])
        if b >= 0:
            return None
        T = float(np.clip(-1 / b, 0.05, 1.5))
    if np.ptp(u[ok]) * D < 0.35 or rms * D > 0.05:
        return None
    miss = float(np.sqrt(np.mean(np.sum((pp * u[:, None] + ww)[ok] ** 2, axis=1))))
    launch = hypot(path[0] / T, D / T, (end[1] - start[1]) / T + g / 2 * T)
    return miss, launch, float(np.linalg.norm(path)) / T


@dataclass(eq=False)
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
    def __init__(self, calibration, venue, cfg, roi=None):
        self.detect = PuckDetector(calibration, cfg, roi=roi)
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


MIN_TRAVEL = 0.04  # m across the tarp image in the last few frames before an impact
SLOW = 3.5  # m/s; a puck moving slower than this across the tarp has already hit it


class TarpTracker:
    """The puck's path across the tarp image kinks where it hits. That kink is the impact."""

    LOCKOUT = 0.8

    def __init__(self, calibration, venue, cfg, roi=None):
        self.detect = PuckDetector(calibration, cfg, roi=roi)
        self.venue, self.eye = venue, self.detect.to_plane.camera_position()
        self.vmin, self.vmax = cfg["min_speed_mph"] * MPH, cfg["max_speed_mph"] * MPH
        w = venue["image_width"] / 2 + 0.6
        self.box = -w, w, venue["image_bottom"] - 0.3, venue["image_bottom"] + venue["image_height"] + 0.6
        self.start_of = lambda t: None  # where the shot that landed at time t left from
        self.tracks = []
        self.quiet_until = -1e9

    def process(self, gray, t):
        x0, x1, y0, y1 = self.box
        # In flight the puck appears projected past the edges of the image, so follow it out there too.
        blobs = [b for b in self.detect(gray) if x0 - 2 < b[0] < x1 + 2 and y0 - 3 < b[1] < y1 + 2]
        if t < self.quiet_until:
            self.tracks = []
            return None
        used, lost = set(), []
        for track in self.tracks:
            dt = t - track.t[-1]
            near = sorted((hypot(b[0] - track.p[-1][0], b[1] - track.p[-1][1]), i)
                          for i, b in enumerate(blobs) if i not in used)
            if near and near[0][0] < 110 * dt:
                used.add(near[0][1])
                track.add(t, blobs[near[0][1]])
            elif dt > 0.045:
                lost.append(track)
        self.tracks = [k for k in self.tracks if k not in lost][-20:]
        self.tracks += [Track([t], [b]) for i, b in enumerate(blobs) if i not in used]
        for track in self.tracks:
            hit = self._kink(track)
            if hit and self._on_tarp(hit):
                return self._emit(hit, t, track)
        for track in lost:
            hit = self._vanished(track)
            if hit and self._on_tarp(hit):
                return self._emit(hit, t, track)
        return None

    def _on_tarp(self, hit):
        x0, x1, y0, y1 = self.box
        return x0 < hit.x < x1 and y0 < hit.y < y1

    def _emit(self, hit, t, track):
        flying = [i for i, seen in enumerate(track.t) if seen <= hit.t]
        hit.start = self.start_of(hit.t)
        venue = {**self.venue, "puck_x": hit.start[0], "puck_to_tarp": hit.start[1]} if hit.start else self.venue
        found = speed_from_tarp_camera([track.t[i] for i in flying], np.array([track.p[i] for i in flying]).reshape(-1, 2),
                                       self.eye, hit, venue)
        if found and self.vmin <= found[1] <= self.vmax:
            hit.speed, hit.flight_speed = found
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
        # A gentle shot looks slow even in flight, so for those "slow" is relative.
        slow = min(SLOW, 0.6 * np.percentile(step, 75))
        k = len(t) - 1
        while k > 0 and step[k - 1] < slow:
            k -= 1
        if k < 2 or len(t) - k < 3:
            return None
        if np.hypot(*(p[k - 1] - p[max(0, k - 6)])) < MIN_TRAVEL:
            return None  # a puck lying at the foot of the tarp, jittering in the picture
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


class StickTracker:
    """Follows the puck on the shooting pad, seen from above. The pad is redrawn as a flat map, and the puck is the dark
    disc of the right size with light around it. That rules out the blade and shaft (too thin) and skates or shoes (too big).
    Several pucks may lie on the pad. The one in play stays in play until it is gone, or lies still while another moves."""

    CELL = 0.005  # m per pixel of the map
    REPORT = 1 / 70  # s between reports, at least
    LOST = 0.12  # s without a sighting before the puck counts as gone

    def __init__(self, calibration, venue, cfg, roi=None):
        pad, c = venue["pad"], self.CELL
        self.x0, self.z0 = pad["centre"] - pad["width"] / 2, pad["far"]
        w, h = round(pad["width"] / c), round((pad["near"] - pad["far"]) / c)
        xs, zs = np.meshgrid(self.x0 + (np.arange(w) + 0.5) * c, self.z0 + (np.arange(h) + 0.5) * c)
        uv = PlaneMap(calibration).pixels(np.stack([xs, zs], -1)).reshape(h, w, 2).astype(np.float32)
        self.map = cv2.convertMaps(uv[..., 0], uv[..., 1], cv2.CV_16SC2)
        self.threshold, self.vmin = cfg["threshold"], cfg["min_speed_mph"] * MPH
        r = np.hypot(*np.mgrid[-16:17, -16:17]) * c
        disc, ring = r < 0.034, (r > 0.048) & (r < 0.072)
        self.kernel = (disc / disc.sum() - ring / ring.sum()).astype(np.float32)
        self.tracks, self.old, self.told, self.told_at = [], deque(maxlen=12), False, -1e9
        self.active, self.path, self.spot = None, deque(maxlen=400), (venue["puck_x"], venue["puck_to_tarp"])

    def pucks(self, gray):
        flat = cv2.remap(gray, *self.map, cv2.INTER_LINEAR, borderValue=255)
        dark = (flat < np.median(flat[::6, ::6]) - self.threshold).astype(np.float32)
        score = cv2.filter2D(dark, -1, self.kernel, borderType=cv2.BORDER_REPLICATE)
        score[:8] = score[-8:] = score[:, :8] = score[:, -8:] = 0  # something cut off by the pad's edge can look like a disc
        count, _, stats, centers = cv2.connectedComponentsWithStats((score > 0.55).astype(np.uint8))
        return [(self.x0 + (u + 0.5) * self.CELL, self.z0 + (v + 0.5) * self.CELL, float(score[y:y + h, x:x + w].max()))
                for (u, v), (x, y, w, h, _) in zip(centers[1:13], stats[1:13])]

    def process(self, gray, t):
        found, tracks = self.pucks(gray), []
        # The puck in play chooses first, so that a waiting puck it passes can't take its place.
        for k in sorted(self.tracks, key=lambda k: (k is not self.active, -k.moved)):
            dt = t - k.t[-1]
            guess = np.add(k.p[-1], np.multiply(k.v, dt))
            near = min(found, key=lambda p: hypot(p[0] - guess[0], p[1] - guess[1]), default=None)
            if near and hypot(near[0] - guess[0], near[1] - guess[1]) < 0.06 + min(dt, 0.05) * 38:
                found.remove(near)
                *near, score = near
                k.score += 0.1 * (score - k.score)
                k.v = np.subtract(near, k.p[-1]) / dt
                k.add(t, near)
                if hypot(near[0] - k.anchor[0], near[1] - k.anchor[1]) > 0.03:
                    k.anchor, k.moved = near, t
            elif dt > self.LOST:
                self.old.append(k)
                continue
            tracks.append(k)
            del k.t[:-400], k.p[:-400]
        for *p, score in found:
            k = Track([t], [p])
            k.score = score
            k.anchor, k.moved, k.v = p, -1e9, (0.0, 0.0)
            tracks.append(k)
        self.tracks = tracks
        if not tracks:
            if not self.told:
                return None
            self.told = False
            return Handled(t)
        k = self.active
        if k not in tracks or t - k.moved > 0.3:
            k = self.active = max(tracks, key=lambda q: (t - q.moved < 0.3, q.score + 0.1 * (q is k), -hypot(q.p[-1][0] - self.spot[0], q.p[-1][1] - self.spot[1])))  # the heel of a stick scores lower than a puck
        if len(k.t) < 4 or k.t[-1] != t:
            return None
        self.path.append((t, tuple(map(float, k.p[-1]))))
        if t - self.told_at < self.REPORT:
            return None
        self.told, self.told_at = True, t
        return Handled(t, *k.p[-1])

    def start_of(self, hit):
        """Where the shot that landed at time `hit` left the stick: where the puck in play was just before something took
        off toward the tarp. In that instant the puck can jump past the heel of the stick and swap tracks with it, so the
        take-off only gives the time."""
        fastest, left = self.vmin, hit - 0.05
        for k in [*self.old, *self.tracks]:
            seen = [(t, p[1]) for t, p in zip(list(k.t), list(k.p)) if hit - 1.6 < t < hit - 0.02]
            if len(seen) < 2:
                continue
            t, z = np.array(seen).T
            v = -np.diff(z) / np.diff(t)
            i = int(np.argmax(v))
            if v[i] > fastest:
                fastest = v[i]
                while i and v[i - 1] > 0.45 * fastest:  # seen from above, a rising puck seems to speed up
                    i -= 1
                left = t[i]
        path = [(t, p) for t, p in list(self.path) if hit - 1.6 < t <= left]
        for (t0, a), (t1, b) in zip(path[-10:], path[-9:]):
            if t1 > left - 0.07 and hypot(b[0] - a[0], b[1] - a[1]) > self.vmin * (t1 - t0):
                return a  # the first sudden jump: the take-off, or the swap
        return path[-1][1] if path else None


class ShotFuser:
    """Pairs a release with an impact and produces the message the game receives."""

    WAIT = 0.12  # how long an impact waits for the side camera's result

    def __init__(self, venue, has_side):
        self.venue, self.has_side = venue, has_side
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
            x0, z0 = i.start or (self.venue["puck_x"], self.venue["puck_to_tarp"])
            path = hypot(z0, i.x - x0, i.y)
            start = {"from": [round(x0, 3), round(z0, 3)]} if i.start else {}
            match = [r for r in self.releases if 0.5 < (i.t - r.t) * r.speed / path < 2]
            if self.has_side and not match and now - i.t < self.WAIT:
                return None
            self.impact = None
            r = fit_release(match[-1].track, self.venue, i.x, i.start)[0] if match else None
            self.releases.clear()
            if r:
                return self._message("shot", x=i.x, y=i.y, speed=r.speed, flight_speed=path / (i.t - r.t), speed_from="side", age=now - i.t, **start)
            return self._message("shot", x=i.x, y=i.y, speed=i.speed, flight_speed=i.flight_speed, speed_from=i.speed and "tarp", age=now - i.t, **start)
        # A release with no impact: the puck missed the tarp or the tarp camera missed the puck.
        if self.releases and now - self.releases[0].t > 1.6:
            r = self.releases.popleft()
            return self._message("unseen", speed=r.speed)
        return None

    def _message(self, kind, **values):
        self.count += 1
        return {"type": kind, "id": self.count, **{k: round(v, 4) if isinstance(v, float) else v for k, v in values.items()}}


class ShotPipeline:
    """The trackers and the fuser. `calibration` has an entry per camera in use. Feed frames in time order; returns a message or None."""

    def __init__(self, cfg, venue, calibration):
        kinds = {"side": SideTracker, "tarp": TarpTracker, "stick": StickTracker}
        self.trackers = {k: kinds[k](entry, venue, cfg["tracking"], roi=cfg["cameras"][k].get("roi")) for k, entry in calibration.items()}
        self.fuser = ShotFuser(venue, "side" in self.trackers)
        if "stick" in self.trackers:
            self.trackers["tarp"].start_of = self.trackers["stick"].start_of
        self._fps = {k: 0.0 for k in self.trackers}
        self._since = {k: None for k in self.trackers}
        self._frames = {k: 0 for k in self.trackers}
        self.last_ignored = None

    def process(self, name, gray, t):
        """Safe to call from one thread per camera."""
        since = self._since.get(name)
        if since is None:
            self._since[name], self._frames[name] = t, 1
        else:
            self._frames[name] = self._frames.get(name, 0) + 1
            if t - since >= 0.5:
                self._fps[name] = self._frames[name] / (t - since)
                self._since[name], self._frames[name] = t, 0
        return self.trackers[name].process(gray, t)

    def restart(self, name):
        """The camera was away: forget what it saw before. Call from that camera's thread."""
        tracker = self.trackers[name]
        tracker.tracks = []
        if hasattr(tracker, "detect"):
            tracker.detect.background = None

    def fuse(self, found, now):
        if isinstance(found, Release):
            self.fuser.release(found)
        elif isinstance(found, Impact):
            self.fuser.hit(found)
        message = self.fuser.poll(now)
        if message and message["type"] == "unseen":
            self.last_ignored = "release seen on side camera, no impact on tarp"
        if message is None and isinstance(found, Handled):
            at = {"x": None} if found.x is None else {"x": round(found.x, 3), "z": round(found.z, 3)}
            return {"type": "puck", **at, "age": round(max(0, now - found.t), 4)}
        return message

    def diagnostics(self):
        cams = {}
        for name, tr in self.trackers.items():
            det = getattr(tr, "detect", None)
            cams[name] = {
                "fps": round(self._fps.get(name, 0.0), 1),
                "threshold": getattr(det, "threshold", getattr(tr, "threshold", None)),
                "last_area": getattr(det, "last_area", 0),
                "last_ignored": getattr(det, "last_ignored", None),
            }
        return {"cameras": cams, "shots": self.fuser.count, "last_ignored": self.last_ignored}

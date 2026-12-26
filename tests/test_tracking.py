import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from snapshot import config
from snapshot.config import MPH
from snapshot.synthetic import SyntheticVenue, frames
from snapshot.tracking import FrameClock, ShotPipeline

CFG = config.load()
VENUE = config.venue_m(CFG)


BOTH = ("side", "tarp")


def run(x, y, mph, seed=0, jitter=0.001, drop=(), names=BOTH, lens=True):
    scene = SyntheticVenue(VENUE, seed)
    t0 = 0.3 + scene.rng.random() / 120
    shot = scene.shot(x, y, mph, t0)
    pipe = ShotPipeline(CFG, VENUE, scene.calibration(names, lens))
    clocks = {k: FrameClock(120) for k in ("side", "tarp")}
    out, latency = [], None
    for i, (name, img, t, arrival) in enumerate(frames(scene, shot, t0, end=2.4 if "side" in drop or "tarp" in drop else 1.3, jitter=jitter, names=names)):
        if name in drop:
            img = scene.base
        stamp = clocks[name].stamp(arrival)
        msg = pipe.fuse(pipe.process(name, img, stamp), stamp)
        if msg:
            out.append(msg)
            latency = latency or t - shot.impact
    return out, latency, shot


@pytest.mark.parametrize("mph", [20, 40, 60, 80])
@pytest.mark.parametrize("x,y", [(0, 0.4), (-0.7, 1.05), (0.72, 1.0), (0.6, 0.1), (-0.65, 0.08)])
def test_shot_is_located_and_timed(x, y, mph):
    out, latency, shot = run(x, y, mph)
    assert [m["type"] for m in out] == ["shot"]
    m = out[0]
    err = np.hypot(m["x"] - x, m["y"] - y)
    print(f"{mph} mph ({x:+.2f},{y:.2f}): off by {err * 100:.1f} cm, "
          f"speed {m['speed'] / MPH:.1f}, by flight time {m['flight_speed'] / MPH:.1f}, latency {latency * 1000:.0f} ms")
    assert err < 0.03
    assert 0 <= m["age"] < 0.1
    assert abs(m["speed"] / shot.launch_speed - 1) < 0.03   # launch speed: what the game displays
    assert abs(m["flight_speed"] / MPH / mph - 1) < 0.03    # average speed: what the flight uses
    assert latency < 0.08


@pytest.mark.parametrize("mph", [20, 40, 60, 80])
@pytest.mark.parametrize("x,y", [(0, 0.4), (-0.7, 1.05), (0.72, 1.0), (0.6, 0.1), (-0.65, 0.08)])
def test_one_camera_gives_placement_and_speed(x, y, mph):
    out, latency, shot = run(x, y, mph, names=("tarp",))
    assert [m["type"] for m in out] == ["shot"]
    m, err = out[0], np.hypot(out[0]["x"] - x, out[0]["y"] - y)
    print(f"ONE {mph} mph ({x:+.2f},{y:.2f}): off by {err * 100:.1f} cm, launch {shot.launch_speed / MPH:.1f}, "
          f"measured {m['speed'] and round(m['speed'] / MPH, 1)}, latency {latency * 1000:.0f} ms")
    assert err < 0.03 and latency < 0.08
    assert abs(m["speed"] / shot.launch_speed - 1) < 0.07


def test_one_camera_without_lens_calibration_never_invents_a_speed():
    out, *_ = run(0, 0.5, 60, names=("tarp",), lens=False)
    assert out[0]["type"] == "shot" and out[0]["speed"] is None


def test_camera_position_is_recovered():
    from snapshot.geometry import PlaneMap
    scene = SyntheticVenue(VENUE)
    assert np.allclose(PlaneMap(scene.calibration()["tarp"]).camera_position(), scene.cams["tarp"].eye, atol=0.01)


def test_no_shots_from_an_empty_scene():
    assert run(0, 0.4, 0.01)[0] == []


def test_placement_still_works_without_the_side_camera():
    out, *_ = run(0.5, 0.8, 60, drop=("side",))
    assert out[0]["type"] == "shot" and out[0]["speed_from"] == "tarp"
    assert abs(out[0]["x"] - 0.5) < 0.03


def test_release_without_impact_is_reported_not_scored():
    out, *_ = run(0.5, 0.8, 60, drop=("tarp",))
    assert [m["type"] for m in out] == ["unseen"]


def test_projected_pattern_calibrates_the_tarp_camera():
    import cv2
    from snapshot.calibrate import PATTERN, pattern_image, solve_pattern
    from snapshot.geometry import PlaneMap
    scene = SyntheticVenue(VENUE)
    scene.cams["tarp"].k1 = 0.0  # lens curvature is covered by its own test
    corners = config.image_corners_m(CFG)
    uv = scene.cams["tarp"].project([(x, y, 0) for x, y in corners])[0]
    w, h = PATTERN
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), uv.astype(np.float32))
    view = cv2.warpPerspective(pattern_image(), M, (1280, 720), borderValue=90)
    entry, err = solve_pattern(view, CFG)
    assert err < 0.01
    x, y = PlaneMap(entry)(scene.cams["tarp"].project([(0.5, 0.8, 0)])[0])[0]
    assert np.hypot(x - 0.5, y - 0.8) < 0.01


def test_recorded_clip_replays_to_the_same_shot(tmp_path, monkeypatch):
    import json
    import cv2
    from snapshot import capture
    monkeypatch.setattr(capture, "CLIPS", tmp_path)
    (tmp_path / "a").mkdir()
    scene = SyntheticVenue(VENUE)
    shot, times = scene.shot(-0.5, 0.9, 65, 0.3), {"side": [], "tarp": []}
    out = {k: cv2.VideoWriter(str(tmp_path / "a" / f"{k}.avi"), cv2.VideoWriter_fourcc(*"MJPG"), 120, (1280, 720), False) for k in times}
    for name, img, t, _ in frames(scene, shot, 0.3, end=0.8):
        out[name].write(img)
        times[name].append(t)
    for w in out.values():
        w.release()
    (tmp_path / "a" / "times.json").write_text(json.dumps(times))
    pipe = ShotPipeline(CFG, VENUE, scene.calibration())
    found = [m for cam, gray, t in capture.replay_frames("a") if (m := pipe.fuse(pipe.process(cam, gray, t), t))]
    assert len(found) == 1 and np.hypot(found[0]["x"] + 0.5, found[0]["y"] - 0.9) < 0.03


def test_lens_calibration_recovers_a_curved_lens():
    import cv2
    from snapshot.calibrate import board_image, find_board, solve_lens
    rng, board, size, f = np.random.default_rng(1), board_image(), (1280, 720), 1100.0
    K, dist = np.array([[f, 0, 640], [0, f, 360], [0, 0, 1.0]]), np.array([-0.15, 0.02, 0, 0, 0])
    xs, ys = np.meshgrid(np.arange(1280.0), np.arange(720.0))
    straight = cv2.undistortPoints(np.stack([xs, ys], -1).reshape(-1, 1, 2), K, dist)
    views, (h, w) = [], board.shape
    for _ in range(14):
        R, _ = cv2.Rodrigues(rng.uniform(-0.5, 0.5, 3) * [1, 1, 0.4])
        t = np.array([rng.uniform(-0.25, 0.25), rng.uniform(-0.12, 0.12), rng.uniform(1.4, 2.2)])
        to_image = np.column_stack([R[:, 0], R[:, 1], t]) @ np.array([[1 / w, 0, -0.5], [0, 1 / w, -h / w / 2], [0, 0, 1]])
        m = cv2.perspectiveTransform(straight, np.linalg.inv(to_image)).reshape(720, 1280, 2).astype(np.float32)
        found = find_board(cv2.remap(board, m[..., 0], m[..., 1], cv2.INTER_LINEAR, borderValue=128))
        if found:
            views.append(found)
    lens, err = solve_lens(views, size)
    print(len(views), "views, error", err, lens)
    assert len(views) >= 8 and err < 0.5
    assert abs(lens["K"][0][0] / f - 1) < 0.01 and abs(lens["dist"][0] + 0.15) < 0.03


@pytest.mark.parametrize("mph", [12, 15, 30])
@pytest.mark.parametrize("kind", ["lofted", "sliding"])
def test_gentle_shots_are_measured_properly(kind, mph):
    """A child's shot: slow in the air, or sliding along the floor."""
    sim = SyntheticVenue(VENUE, 3)
    shot, y = sim.shot(-0.5, 0.6, mph, 0.2), 0.6
    if kind == "sliding":
        D, y = VENUE["puck_to_tarp"], 0.0127
        T = np.hypot(D, 0.5) / (mph * MPH)

        def shot(t):
            u = np.clip((t - 0.2) / T, 0, None)
            return np.array([-0.5 * min(u, 1), y, D * (1 - u) if u < 1 else min(0.35, 0.3 * (u - 1) * T)])
        shot.impact, shot.launch_speed = 0.2 + T, mph * MPH
    pipe = ShotPipeline(CFG, VENUE, sim.calibration(("tarp",)))
    got = [m for name, img, t, _ in frames(sim, shot, 0.2, end=shot.impact + 0.5, names=("tarp",)) if (m := pipe.fuse(pipe.process(name, img, t), t))]
    assert len(got) == 1 and np.hypot(got[0]["x"] + 0.5, got[0]["y"] - y) < 0.04
    assert abs(got[0]["speed"] / shot.launch_speed - 1) < 0.04


@pytest.mark.parametrize("x,y,mph", [(0.5, 0.8, 50), (-0.6, 0.2, 60), (0, 1.0, 40), (0.7, 0.1, 70), (0.2, 0.03, 30)])
def test_a_puck_lying_by_the_tarp_is_not_another_shot(x, y, mph):
    scene = SyntheticVenue(VENUE, 3)
    shot, pipe = scene.shot(x, y, mph, 0.3), ShotPipeline(CFG, VENUE, scene.calibration(("tarp",)))
    found = [m for name, img, t, _ in frames(scene, shot, 0.3, end=3.0, names=("tarp",)) if (m := pipe.fuse(pipe.process(name, img, t), t))]
    assert len(found) == 1 and np.hypot(found[0]["x"] - x, found[0]["y"] - y) < 0.05, found


@pytest.mark.parametrize("names", [("stick", "tarp"), ("side", "tarp", "stick")])
@pytest.mark.parametrize("seed,x,y,mph", [(1, 0.5, 0.8, 50), (2, -0.6, 0.2, 65), (3, 0, 1.0, 40), (4, 0.7, 0.3, 80), (5, -0.3, 0.6, 30)])
def test_the_puck_is_followed_on_the_pad_and_into_the_shot(names, seed, x, y, mph):
    scene = SyntheticVenue(VENUE, seed)
    shot, pipe = scene.shot(x, y, mph, 1.2, scene.stickhandling()), ShotPipeline(CFG, VENUE, scene.calibration(names))
    hits, off, seen, gone = [], [], 0, False
    for name, img, t, _ in frames(scene, shot, 1.2, end=2.4, names=names):
        m = pipe.fuse(pipe.process(name, img, t), t)
        if m and m["type"] == "puck" and t < 1.2:
            px, _, pz = shot(t - m["age"])
            off.append(np.hypot(m["x"] - px, m["z"] - pz))
        elif m and m["type"] == "puck":
            gone = gone or m["x"] is None
        elif m:
            hits.append(m)
    print(f"{len(off)} sightings in 1.2 s, off by {np.mean(off) * 100:.1f} cm, at most {max(off) * 100:.1f}")
    assert len(off) > 60 and max(off) < 0.04 and gone
    assert [m["type"] for m in hits] == ["shot"]
    m = hits[0]
    print("left from", m["from"], "really", shot.start, "speed", m["speed"] / shot.launch_speed)
    assert np.hypot(m["x"] - x, m["y"] - y) < 0.04
    assert abs(m["from"][0] - shot.start[0]) < 0.12 and abs(m["from"][1] - shot.start[1]) < 0.6
    assert abs(m["speed"] / shot.launch_speed - 1) < 0.08


def test_a_waiting_puck_is_not_the_one_in_play():
    import cv2
    scene = SyntheticVenue(VENUE, 1)
    pipe, D = ShotPipeline(CFG, VENUE, scene.calibration(("stick", "tarp"))), VENUE["puck_to_tarp"]
    path = scene.shot(0, 0.5, 50, 9, scene.stickhandling())
    seen = []
    for i in range(120):
        img = scene.frame("stick", i / 120, path)
        spare = scene.cams["stick"].project(scene.disc + [-0.9, 0.0127, D - 0.1])[0]
        cv2.fillConvexPoly(img, cv2.convexHull(spare.astype(np.int32)), 28)
        m = pipe.fuse(pipe.process("stick", img, i / 120), i / 120)
        if m and i > 30:
            seen.append(np.hypot(m["x"] - path(i / 120)[0], m["z"] - path(i / 120)[2]))
    assert len(seen) > 40 and max(seen) < 0.04


def test_the_stick_camera_keeps_up():
    import time
    scene = SyntheticVenue(VENUE, 1)
    pipe, img = ShotPipeline(CFG, VENUE, scene.calibration(("stick", "tarp"))), scene.frame("stick", 0, scene.shot(0, 0.5, 50, 9, scene.stickhandling()))
    took = []
    for i in range(60):
        a = time.perf_counter()
        pipe.process("stick", img, i / 120)
        took.append(time.perf_counter() - a)
    print(f"{np.median(took) * 1000:.1f} ms a frame")
    assert np.median(took) < 0.006

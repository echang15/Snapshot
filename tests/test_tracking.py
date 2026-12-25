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


def run(x, y, mph, seed=0, jitter=0.001, drop=()):
    scene = SyntheticVenue(VENUE, seed)
    t0 = 0.3 + scene.rng.random() / 120
    shot = scene.shot(x, y, mph, t0)
    pipe = ShotPipeline(CFG, VENUE, scene.calibration())
    clocks = {k: FrameClock(120) for k in ("side", "tarp")}
    out, latency = [], None
    for i, (name, img, t, arrival) in enumerate(frames(scene, shot, t0, end=2.4 if "side" in drop or "tarp" in drop else 1.3, jitter=jitter)):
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
    assert abs(m["speed"] / shot.launch_speed - 1) < 0.03   # launch speed: what the game displays
    assert abs(m["flight_speed"] / MPH / mph - 1) < 0.03    # average speed: what the flight uses
    assert latency < 0.08


def test_no_shots_from_an_empty_scene():
    assert run(0, 0.4, 0.01)[0] == []


def test_placement_still_works_without_the_side_camera():
    out, *_ = run(0.5, 0.8, 60, drop=("side",))
    assert out[0]["type"] == "shot" and out[0]["speed"] is None
    assert abs(out[0]["x"] - 0.5) < 0.03


def test_release_without_impact_is_reported_not_scored():
    out, *_ = run(0.5, 0.8, 60, drop=("tarp",))
    assert [m["type"] for m in out] == ["unseen"]


def test_projected_pattern_calibrates_the_tarp_camera():
    import cv2
    from snapshot.calibrate import PATTERN, pattern_image, solve_pattern
    scene = SyntheticVenue(VENUE)
    corners = config.image_corners_m(CFG)
    uv = scene.cams["tarp"].project([(x, y, 0) for x, y in corners])[0]
    w, h = PATTERN
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), uv.astype(np.float32))
    view = cv2.warpPerspective(pattern_image(), M, (1280, 800), borderValue=90)
    H, err = solve_pattern(view, CFG)
    assert err < 0.01
    x, y = cv2.perspectiveTransform(scene.cams["tarp"].project([(0.5, 0.8, 0)])[0][:, None], H)[0, 0]
    assert np.hypot(x - 0.5, y - 0.8) < 0.01


def test_recorded_clip_replays_to_the_same_shot(tmp_path, monkeypatch):
    import json
    import cv2
    from snapshot import capture
    monkeypatch.setattr(capture, "CLIPS", tmp_path)
    (tmp_path / "a").mkdir()
    scene = SyntheticVenue(VENUE)
    shot, times = scene.shot(-0.5, 0.9, 65, 0.3), {"side": [], "tarp": []}
    out = {k: cv2.VideoWriter(str(tmp_path / "a" / f"{k}.avi"), cv2.VideoWriter_fourcc(*"MJPG"), 120, (1280, 800), False) for k in times}
    for name, img, t, _ in frames(scene, shot, 0.3, end=0.8):
        out[name].write(img)
        times[name].append(t)
    for w in out.values():
        w.release()
    (tmp_path / "a" / "times.json").write_text(json.dumps(times))
    pipe = ShotPipeline(CFG, VENUE, scene.calibration())
    found = [m for cam, gray, t in capture.replay_frames("a") if (m := pipe.fuse(pipe.process(cam, gray, t), t))]
    assert len(found) == 1 and np.hypot(found[0]["x"] + 0.5, found[0]["y"] - 0.9) < 0.03

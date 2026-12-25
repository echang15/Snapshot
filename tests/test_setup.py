import asyncio
import copy
import json
import sys
import time
from pathlib import Path

import pytest
from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_camera import FakeCameras
from snapshot import bench, calibrate, capture, config
from snapshot.players import Invalid, Store
from snapshot.server import Hub, Tracking, make_app

CFG = json.loads((config.ROOT / "config.json").read_text())


@pytest.fixture
def rig(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "CONFIG", tmp_path / "config.json")
    monkeypatch.setattr(config, "CALIBRATION", tmp_path / "calibration.json")
    cfg = copy.deepcopy(CFG)
    cams = FakeCameras(cfg)
    monkeypatch.setattr(capture, "open_camera", cams.open)
    monkeypatch.setattr(capture, "find_cameras", cams.find)
    return cfg, cams


def drive(cfg, steps):
    """Runs `steps(call, ws, tracking)` against a real server."""
    async def main():
        hub = Hub("mouse")
        tracking = Tracking(cfg, hub)
        async with TestClient(TestServer(make_app(cfg, hub, tracking, Store(":memory:")))) as client:
            async def call(method, path, body=None, status=200):
                r = await client.request(method, "/api/setup" + path, json=body)
                assert r.status == status, await r.text()
                return await r.json() if r.content_type == "application/json" else await r.read()
            await steps(call, await client.ws_connect("/ws"), tracking)
    asyncio.run(main())


async def until(call, test, seconds=20):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        s = await call("GET", "")
        if test(s):
            return s
        await asyncio.sleep(0.03)
    raise AssertionError(s["bench"])


async def heard(ws, kind):
    while True:
        m = json.loads((await ws.receive(timeout=10)).data)
        if m["type"] == kind:
            return m


def test_from_nothing_to_a_scored_shot(rig):
    cfg, cams = rig

    async def steps(call, ws, tracking):
        assert (await heard(ws, "hello"))["source"] == "mouse"
        assert [c["index"] for c in await call("POST", "/find", {})] == [0, 2]
        assert "Not calibrated" in (await call("POST", "/source", {"source": "cameras"}, 400))["error"]
        cams.scene = "lens"
        await call("POST", "/camera", {"camera": "tarp", "task": "lens"})
        s = await until(call, lambda s: s["bench"]["state"] in ("done", "failed"), 25)
        assert s["bench"]["state"] == "done" and s["cameras"]["tarp"]["lens"], s["bench"]
        f = config.load_calibration()["lens_tarp"]["K"][0][0]
        assert abs(f / cams.world.cams["tarp"].f - 1) < 0.01
        cams.scene = "pattern"
        await call("POST", "/camera", {"camera": "tarp", "task": "auto", "show": True})
        assert (await heard(ws, "show"))["what"] == "pattern"  # the game screen is asked to show it
        s = await until(call, lambda s: s["bench"]["state"] != "opening" and s["bench"]["state"] != "running")
        assert s["cameras"]["tarp"]["calibrated"] == "yes", s["bench"]
        assert (await heard(ws, "show"))["what"] is None
        cams.scene = "tarp"
        await call("POST", "/source", {"source": "cameras"})
        assert (await heard(ws, "hello"))["source"] == "cameras"
        await asyncio.sleep(0.5)
        cams.shot = cams.world.shot(0.5, 0.8, 50, time.perf_counter() + 0.3)
        hit = await heard(ws, "shot")
        assert abs(hit["x"] - 0.5) < 0.08 and abs(hit["y"] - 0.8) < 0.08, hit
        await call("POST", "/source", {"source": "mouse"})
        assert not tracking.threads and cams.open_now == 0
    drive(cfg, steps)


def test_marking_corners_by_hand(rig):
    cfg, cams = rig

    async def steps(call, ws, tracking):
        await call("POST", "/camera", {"camera": "tarp", "task": "view"})
        await until(call, lambda s: s["bench"]["size"])
        assert (await call("GET", "/frame.jpg"))[:2] == b"\xff\xd8"
        good = (cams.corners / [1280, 720]).tolist()
        await call("POST", "/points", {"camera": "tarp", "points": [good[0], good[2], good[1], good[3]]}, 400)  # crossed
        await call("POST", "/points", {"camera": "tarp", "points": "no"}, 400)
        s = await call("POST", "/points", {"camera": "tarp", "points": good})
        assert s["cameras"]["tarp"]["calibrated"] == "yes"
        s = await call("PATCH", "", {"venue.image_width_ft": 7.5})  # the picture is a different size now
        assert s["cameras"]["tarp"]["calibrated"] == "stale"
        assert json.loads(config.CONFIG.read_text())["venue"]["image_width_ft"] == 7.5
        assert (await heard(ws, "venue"))
    drive(cfg, steps)


def test_a_camera_that_will_not_open_is_reported(rig):
    cfg, cams = rig
    cams.broken = True

    async def steps(call, ws, tracking):
        await call("POST", "/camera", {"camera": "tarp", "task": "view"})
        s = await until(call, lambda s: s["bench"]["state"] == "failed")
        assert "did not open" in s["bench"]["message"]
        await call("POST", "/camera", {"camera": "roof", "task": "view"}, 400)
    drive(cfg, steps)


def test_play_resumes_when_the_setup_page_goes_away(rig, monkeypatch):
    cfg, cams = rig
    monkeypatch.setattr(bench, "IDLE", 0.3)
    calibrate.save_plane(cfg, "tarp", cams.world.calibration(("tarp",))["tarp"])

    async def steps(call, ws, tracking):
        await call("POST", "/source", {"source": "cameras"})
        await call("POST", "/camera", {"camera": "tarp", "task": "play"})
        assert not tracking.threads and cams.exposures[-1] == cfg["cameras"]["tarp"]["exposure"]
        await asyncio.sleep(1.2)
        assert tracking.threads and cams.open_now == 1
    drive(cfg, steps)


@pytest.mark.parametrize("change", [{"venue.puck_to_tarp_ft": 0}, {"venue.puck_to_tarp_ft": True}, {"port": 1}, {"cameras.side.enabled": 1},
                                    {"side_marks_ft": [5, 6, 4]}, {"side_camera_ft.right_of_shooting_line": 0.5}, {"venue.puck_x_ft": float("nan")}])
def test_bad_settings_change_nothing(rig, change):
    cfg, _ = rig
    before = copy.deepcopy(cfg)
    with pytest.raises(Invalid):
        bench.change_settings(cfg, {"venue.image_height_ft": 5, **change})
    assert cfg == before and not config.CONFIG.exists()


def test_other_web_sites_cannot_reach_it(rig):
    cfg, _ = rig

    async def main():
        hub = Hub("mouse")
        async with TestClient(TestServer(make_app(cfg, hub, Tracking(cfg, hub), Store(":memory:")))) as c:
            assert (await c.get("/api/setup", headers={"Host": "evil.example"})).status == 403
            assert (await c.post("/api/setup/find", data="{}", headers={"Content-Type": "text/plain"})).status == 415
    asyncio.run(main())

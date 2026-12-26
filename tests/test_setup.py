import asyncio
import copy
import json
import sys
import time
from pathlib import Path

import numpy as np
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
    cfg["cameras"]["side"]["enabled"] = False  # whatever this computer's own setup is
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
                                    {"side_marks_ft": [5, 6, 4]}, {"pad_ft.near": 12}, {"cameras.stick.enabled": "yes"}, {"side_camera_ft.right_of_shooting_line": 0.5}, {"venue.puck_x_ft": float("nan")}])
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


def test_the_picture_goes_back_on_its_marks_after_the_projector_moves(rig):
    import cv2
    import numpy as np
    cfg, cams = rig
    marks = np.float32(config.image_corners_m(cfg))
    moved = marks * [1.12, 1.10] + [0.04, -0.03] + np.float32([[0, 0.05], [0.03, -0.02], [0, 0], [-0.05, 0.02]])  # bigger, shifted and skewed

    async def steps(call, ws, tracking):
        ask = {"camera": "tarp", "task": "align", "show": True, "size": [1920, 1080]}
        assert "calibrated first" in (await call("POST", "/camera", ask, 400))["error"]
        cams.scene = "pattern"
        await call("POST", "/camera", {"camera": "tarp", "task": "auto"})
        before = (await until(call, lambda s: s["bench"]["state"] == "done"))["cameras"]
        cams.scene = "projected"
        cams.project(moved + [0.5, 0])  # too far over: the left marks are out of its light
        await call("POST", "/camera", ask)
        s = await until(call, lambda s: s["bench"]["message"])
        assert "top-left or bottom-left" in s["bench"]["message"] and s["bench"]["state"] == "running" and s["screen"] is None
        cams.project(moved)  # the player moves it while the camera is still looking
        s = await until(call, lambda s: s["bench"]["state"] == "done")
        screen = np.float32([[0, 0], [1, 0], [1, 1], [0, 1]])
        lands = cv2.perspectiveTransform(np.float32(s["screen"]["quad"])[None], cv2.getPerspectiveTransform(screen, moved.astype(np.float32)))[0]
        assert np.linalg.norm(lands - marks, axis=1).max() < 0.01, lands - marks
        assert (await heard(ws, "screen"))["screen"] == s["screen"] and s["cameras"] == before
        s = await call("PATCH", "", {"venue.image_width_ft": 7.5})
        assert s["screen"] is None  # made for a picture of another size
    drive(cfg, steps)


def test_lining_up_by_hand(rig):
    cfg, _ = rig

    async def steps(call, ws, tracking):
        good = {"quad": [[0.1, 0.1], [0.9, 0.05], [0.95, 0.9], [0.05, 0.95]], "size": [1920, 1080]}
        assert (await call("POST", "/screen", good))["screen"] == good
        q = good["quad"]
        for bad in ([q[0], q[2], q[1], q[3]], [q[1], q[0], q[3], q[2]], [[1.2, 0], *q[1:]], "no", [[0.1, 0.1]] * 4):
            await call("POST", "/screen", {**good, "quad": bad}, 400)
        await call("POST", "/screen", {**good, "size": [0, 5]}, 400)
        assert (await call("GET", ""))["screen"] == good
        assert (await call("POST", "/screen", {"quad": None}))["screen"] is None
    drive(cfg, steps)


def test_the_stick_camera_from_setup_to_play(rig):
    cfg, cams = rig
    calibrate.save_plane(cfg, "tarp", cams.world.calibration(("tarp",))["tarp"])

    async def steps(call, ws, tracking):
        s = await call("PATCH", "", {"cameras.stick.enabled": True, "pad_ft.width": 7})
        assert s["cameras"]["stick"]["enabled"] and "far left" in s["cameras"]["stick"]["clicks"][0]
        assert "stick" in (await call("POST", "/source", {"source": "cameras"}, 400))["error"]
        await call("POST", "/camera", {"camera": "stick", "task": "view"})
        await until(call, lambda s: s["bench"]["size"])
        cams.world = type(cams.world)(config.venue_m(cfg))
        cams.world.cams["stick"].k1 = 0.0  # its lens isn't measured here
        corners = cams.world.cams["stick"].project([(x, 0, z) for x, z in config.pad_corners(config.venue_m(cfg)["pad"])])[0]
        if (corners < 0).any() or (corners > [1280, 720]).any():
            corners = corners.clip(0, [1280, 720])
        s = await call("POST", "/points", {"camera": "stick", "points": (corners / [1280, 720]).tolist()})
        assert s["cameras"]["stick"]["calibrated"] == "yes"
        cams.shot = cams.world.shot(0, 0.5, 50, 1e12, lambda t: (0.3, 4.5))
        await call("POST", "/source", {"source": "cameras"})
        m = await heard(ws, "puck")
        assert abs(m["x"] - 0.3) < 0.05 and abs(m["z"] - 4.5) < 0.05, m
        await call("POST", "/source", {"source": "mouse"})
        s = await call("PATCH", "", {"pad_ft.width": 8})
        assert s["cameras"]["stick"]["calibrated"] == "stale"
    drive(cfg, steps)


def test_the_browser_checks_for_new_files(rig):
    cfg, _ = rig

    async def main():
        hub = Hub("mouse")
        async with TestClient(TestServer(make_app(cfg, hub, Tracking(cfg, hub), Store(":memory:")))) as c:
            for path in ("/", "/skater.js", "/assets/motion.json"):
                r = await c.get(path)
                assert r.headers["Cache-Control"] == "no-cache"
                assert (await c.get(path, headers={"If-None-Match": r.headers["ETag"]})).status == 304  # unchanged: not sent again
    asyncio.run(main())


def test_the_monitor_sees_what_the_game_shows(rig):
    cfg, _ = rig

    async def main():
        hub = Hub("mouse")
        async with TestClient(TestServer(make_app(cfg, hub, Tracking(cfg, hub), Store(":memory:")))) as c:
            here = {"Origin": f"http://localhost:{c.port}"}
            game = await c.ws_connect("/ws", headers=here)
            monitor = await c.ws_connect("/ws?page=monitor")
            await heard(game, "hello"), await heard(monitor, "hello")
            await game.send_json({"type": "onair", "state": {"mode": "timed"}})
            assert (await heard(monitor, "onair"))["state"] == {"mode": "timed"}
            late = await c.ws_connect("/ws?page=monitor")  # one opened later is told straight away
            assert (await heard(late, "onair"))["state"] == {"mode": "timed"}
            # Another web site's page, or the monitor itself, can't put things on it.
            stranger = await c.ws_connect("/ws", headers={"Origin": "http://evil.example"})
            await stranger.send_json({"type": "onair", "state": {"mode": "fake"}})
            await monitor.send_json({"type": "onair", "state": {"mode": "fake"}})
            # The monitor runs the game; nobody else can.
            boss = await c.ws_connect("/ws?page=monitor", headers=here)
            fake = await c.ws_connect("/ws?page=monitor", headers={"Origin": "http://evil.example"})
            await fake.send_json({"type": "do", "act": "end"})
            await game.send_json({"type": "do", "act": "end"})
            await boss.send_json(["do"])
            await boss.send_json({"type": "do", "act": "play", "mode": "timed"})
            assert await heard(game, "do") == {"type": "do", "act": "play", "mode": "timed"}
            await stranger.close()
            assert hub.on_air["state"] == {"mode": "timed"}
            assert (await c.get("/api/setup")).status == 200 and (await (await c.get("/api/setup")).json())["games"] == 1
            await game.close()  # the game closes: the monitor goes off the air
            assert (await heard(monitor, "onair"))["state"] is None
    asyncio.run(main())


def test_measure_lag_ms_bounds():
    from snapshot.bench import measure_lag_ms
    assert measure_lag_ms([]) is None
    assert measure_lag_ms([48.2, 52.8, 120.0]) == 53
    assert measure_lag_ms([-5.0, 0.0, 2.0]) == 0
    assert measure_lag_ms([700.0, 620.0, 580.0]) == 500



def test_a_camera_that_is_unplugged_comes_back(rig, monkeypatch):
    cfg, cams = rig
    monkeypatch.setattr(capture.CameraThread, "GONE", 0.3)
    monkeypatch.setattr(capture.CameraThread, "RETRY", 0.1)
    calibrate.save_plane(cfg, "tarp", cams.world.calibration(("tarp",))["tarp"])

    async def state(ws, want):
        while (m := await heard(ws, "cameras"))["cameras"].get("tarp", {}).get("state") != want:
            pass
        return m["cameras"]["tarp"]

    async def steps(call, ws, tracking):
        await call("POST", "/source", {"source": "cameras"})
        await state(ws, "ok")
        cams.unplugged.add("tarp")
        assert "cable" in (await state(ws, "lost"))["text"]
        assert (await call("GET", ""))["health"]["tarp"]["state"] == "lost"
        cams.unplugged.clear()
        assert (await state(ws, "ok"))["text"] is None
        await asyncio.sleep(0.5)
        cams.shot = cams.world.shot(0.5, 0.8, 50, time.perf_counter() + 0.3)
        hit = await heard(ws, "shot")
        assert abs(hit["x"] - 0.5) < 0.08 and abs(hit["y"] - 0.8) < 0.08, hit
        cams.unplugged.add("tarp")
        await state(ws, "lost")
        await call("POST", "/source", {"source": "mouse"})  # turning them off while one is away
        assert cams.open_now == 0 and tracking.health() == {}
    drive(cfg, steps)


def test_a_different_view_is_noticed():
    a = np.tile(np.linspace(0, 200, 1280, dtype=np.uint8), (720, 1))
    look = capture.glance
    assert capture.same_view(look(a), look(np.clip(a * 0.7 + 20, 0, 255).astype(np.uint8)))
    assert not capture.same_view(look(a), look(a[:, ::-1]))
    assert capture.same_view(look(a), look(np.zeros_like(a)))


def test_fixing_a_shot_over_the_web(rig):
    cfg, _ = rig

    async def main():
        hub, store = Hub("mouse"), Store(":memory:")
        async with TestClient(TestServer(make_app(cfg, hub, Tracking(cfg, hub), store))) as c:
            a, b = store.add("Ann"), store.add("Ben")
            row = {"source": "mouse", "mode": "free", "goalie": "college", "distance": 18, "spot": "front", "x": 0, "y": 1, "mph": 60, "result": "goal", "part": ""}
            saved = (await (await c.post(f"/api/players/{a}/shots", json=row)).json())["saved"]
            assert (await c.patch(f"/api/shots/{saved}", json={"player": b})).status == 200
            assert store.player(b, "mouse")["shots"] == 1 and store.player(a, "mouse")["shots"] == 0
            assert (await c.delete(f"/api/shots/{saved}")).status == 200
            assert (await c.delete(f"/api/shots/{saved}")).status == 400
    asyncio.run(main())

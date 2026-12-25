"""Serves the game and pushes detected shots to it over a WebSocket."""
import asyncio
import json
import threading
import time
import webbrowser

import cv2
from aiohttp import WSCloseCode, web

from . import calibrate, capture, config
from .config import MPH, ROOT
from .tracking import ShotPipeline


class Hub:
    def __init__(self, source):
        self.source, self.clients, self.loop = source, set(), None

    def send(self, message):
        """Callable from any thread."""
        if self.loop:
            asyncio.run_coroutine_threadsafe(self._broadcast(json.dumps(message)), self.loop)

    async def _broadcast(self, text):
        for ws in list(self.clients):
            try:
                await ws.send_str(text)
            except ConnectionError:
                self.clients.discard(ws)

    async def connect(self, request):
        ws = web.WebSocketResponse(heartbeat=10)
        await ws.prepare(request)
        self.clients.add(ws)
        await ws.send_json({"type": "hello", "source": self.source})
        async for _ in ws:  # the game never sends anything; this just waits for it to close
            pass
        self.clients.discard(ws)
        return ws


def describe(m):
    if m["type"] == "unseen":
        return f"#{m['id']}: {m['speed'] / MPH:.0f} mph release, but no impact seen on the tarp"
    text = f"#{m['id']}: x {m['x'] / config.FT:+.2f} ft, height {m['y'] / config.FT:.2f} ft"
    if m["speed"] is None:
        return text + ", no speed (the side camera missed it)"
    text += f", {m['speed'] / MPH:.0f} mph"
    if m["flight_speed"] and abs(m["speed"] / m["flight_speed"] - 1) > 0.15:
        text += f"  <- flight time says {m['flight_speed'] / MPH:.0f} mph; recheck side_camera_ft and calibration"
    return text


def needed_calibration():
    cal = config.load_calibration()
    missing = [k for k in ("tarp", "side") if k not in cal]
    if missing:
        raise SystemExit(f"Not calibrated yet: {', '.join(missing)}. Run `python -m snapshot calibrate {missing[0]}` first.")
    return cal


def run_cameras(cfg, hub):
    pipe = ShotPipeline(cfg, config.venue_m(cfg), needed_calibration())
    lock = threading.Lock()

    def on_frame(name, gray, t):
        found = pipe.process(name, gray, t)
        with lock:
            message = pipe.fuse(found, t)
        if message:
            print(describe(message))
            hub.send(message)

    for th in [capture.CameraThread(k, spec, on_frame) for k, spec in cfg["cameras"].items()]:
        th.start()


def run_replay(cfg, hub, name):
    """Plays a recorded clip through the tracker at its original pace."""
    pipe = ShotPipeline(cfg, config.venue_m(cfg), needed_calibration())

    def work():
        time.sleep(3)
        origin = None
        for cam, gray, t in capture.replay_frames(name):
            origin = origin or time.perf_counter() - t
            time.sleep(max(0, origin + t - time.perf_counter()))
            message = pipe.fuse(pipe.process(cam, gray, t), t)
            if message:
                print(describe(message))
                hub.send(message)
        print("End of clip.")

    threading.Thread(target=work, daemon=True).start()


def run_synthetic(cfg, hub):
    """Demo without hardware: rendered camera frames of random shots, through the real tracker."""
    from .synthetic import SyntheticVenue, frames
    venue = config.venue_m(cfg)
    scene = SyntheticVenue(venue, seed=int(time.time()))
    calibration = scene.calibration()

    def work():
        while True:
            x, y = scene.rng.uniform(-0.8, 0.8), scene.rng.uniform(0.02, 1.15)
            shot, pipe = scene.shot(x, y, scene.rng.uniform(35, 80), 0.2), ShotPipeline(cfg, venue, calibration)
            for name, img, t, _ in frames(scene, shot, 0.2, end=1.0):
                message = pipe.fuse(pipe.process(name, img, t), t)
                if message:
                    print(describe(message))
                    hub.send(message)
                    break
            time.sleep(4)

    threading.Thread(target=work, daemon=True).start()


def serve(cfg, source, clip=None, open_browser=True):
    hub = Hub(source)
    app = web.Application()

    async def start(_):
        hub.loop = asyncio.get_running_loop()

    async def stop(_):
        for ws in list(hub.clients):
            await ws.close(code=WSCloseCode.GOING_AWAY)

    async def venue(_):
        v = config.venue_m(cfg)
        return web.json_response({"puckToTarp": v["puck_to_tarp"], "puckX": v["puck_x"], "viewHeight": v["view_height"],
                                  "imageWidth": v["image_width"], "imageHeight": v["image_height"],
                                  "imageBottom": v["image_bottom"]})

    async def pattern(_):
        return web.Response(body=cv2.imencode(".png", calibrate.pattern_image())[1].tobytes(), content_type="image/png")

    async def index(_):
        return web.FileResponse(ROOT / "game" / "index.html")

    app.on_startup.append(start)
    app.on_shutdown.append(stop)
    app.add_routes([web.get("/", index), web.get("/ws", hub.connect), web.get("/api/venue", venue),
                    web.get("/api/pattern.png", pattern), web.static("/", ROOT / "game")])
    if source == "cameras":
        run_cameras(cfg, hub)
    elif source == "synthetic":
        run_synthetic(cfg, hub)
    elif source == "replay":
        run_replay(cfg, hub, clip)
    url = f"http://localhost:{cfg['port']}"
    print(f"Snapshot is running at {url}  (Ctrl+C to quit)")
    if open_browser:
        threading.Timer(1, webbrowser.open, [url]).start()
    web.run_app(app, host="127.0.0.1", port=cfg["port"], print=None)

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
from .players import Invalid, Store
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
        return text + ", no speed measured"
    text += f", {m['speed'] / MPH:.0f} mph"
    if m["speed_from"] == "side" and abs(m["speed"] / m["flight_speed"] - 1) > 0.15:
        text += f"  <- flight time says {m['flight_speed'] / MPH:.0f} mph; recheck side_camera_ft and calibration"
    return text


def needed_calibration(cfg):
    cal, wanted = config.load_calibration(), config.cameras(cfg)
    missing = [k for k in wanted if k not in cal]
    if missing:
        raise SystemExit(f"Not calibrated yet: {', '.join(missing)}. Run `python -m snapshot calibrate {missing[0]}` first.")
    if len(wanted) == 1 and not cal["tarp"]["lens"]:
        print("*** No lens calibration, so shots will have no speed. Run `python -m snapshot lens tarp`, then calibrate tarp again.")
    return {k: cal[k] for k in wanted}


def run_cameras(cfg, hub):
    pipe = ShotPipeline(cfg, config.venue_m(cfg), needed_calibration(cfg))
    lock = threading.Lock()

    def on_frame(name, gray, t):
        found = pipe.process(name, gray, t)
        with lock:
            message = pipe.fuse(found, t)
        if message:
            print(describe(message))
            hub.send(message)

    for th in [capture.CameraThread(k, spec, on_frame) for k, spec in config.cameras(cfg).items()]:
        th.start()


def run_replay(cfg, hub, name):
    """Plays a recorded clip through the tracker at its original pace."""
    pipe = ShotPipeline(cfg, config.venue_m(cfg), needed_calibration(cfg))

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
    names = tuple(config.cameras(cfg))
    calibration = scene.calibration(names)

    def work():
        while True:
            x, y = scene.rng.uniform(-0.8, 0.8), scene.rng.uniform(0.02, 1.15)
            shot, pipe = scene.shot(x, y, scene.rng.uniform(35, 80), 0.2), ShotPipeline(cfg, venue, calibration)
            for name, img, t, _ in frames(scene, shot, 0.2, end=1.0, names=names):
                message = pipe.fuse(pipe.process(name, img, t), t)
                if message:
                    print(describe(message))
                    hub.send(message)
                    break
            time.sleep(4)

    threading.Thread(target=work, daemon=True).start()


@web.middleware
async def errors_as_json(request, handler):
    try:
        # A JSON content type is what stops other web pages from writing here.
        if request.method in ("POST", "PATCH") and request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType
        return await handler(request)
    except (Invalid, json.JSONDecodeError) as e:
        return web.json_response({"error": str(e)}, status=400)


def player_routes(store):
    async def body(request):
        d = await request.json()
        if not isinstance(d, dict):
            raise Invalid("Expected an object")
        return d

    def pid(request):
        return int(request.match_info["id"])

    def source(request):
        return request.query.get("source", "camera")

    async def listing(request):
        return web.json_response(store.players(source(request)))

    async def add(request):
        return web.json_response(store.player(store.add((await body(request)).get("name")), "camera"))

    async def rename(request):
        store.rename(pid(request), (await body(request)).get("name"))
        return web.json_response(store.player(pid(request), "camera"))

    async def remove(request):
        store.remove(pid(request))
        return web.json_response({})

    async def shot(request):
        d = await body(request)
        store.add_shot(pid(request), d)
        return web.json_response(store.player(pid(request), d["source"]))

    async def history(request):
        return web.json_response(store.history(pid(request), source(request)))

    async def finished_round(request):
        d = await body(request)
        store.add_round(pid(request), d)
        return web.json_response(store.player(pid(request), d["source"]))

    async def export(_):
        return web.Response(text=store.export_csv(), content_type="text/csv",
                            headers={"Content-Disposition": "attachment; filename=snapshot-shots.csv"})

    one = r"/api/players/{id:\d+}"
    return [web.get("/api/players", listing), web.post("/api/players", add), web.patch(one, rename), web.delete(one, remove),
            web.post(one + "/shots", shot), web.get(one + "/shots", history), web.post(one + "/rounds", finished_round), web.get("/api/shots.csv", export)]


def serve(cfg, source, clip=None, open_browser=True, store=None):
    hub = Hub(source)
    app = web.Application(middlewares=[errors_as_json])

    async def start(_):
        hub.loop = asyncio.get_running_loop()

    async def stop(_):
        for ws in list(hub.clients):
            await ws.close(code=WSCloseCode.GOING_AWAY)

    async def venue(_):
        v = config.venue_m(cfg)
        return web.json_response({"puckToTarp": v["puck_to_tarp"], "puckX": v["puck_x"], "viewHeight": v["view_height"],
                                  "imageWidth": v["image_width"], "imageHeight": v["image_height"],
                                  "imageBottom": v["image_bottom"],
                                  "displayLag": cfg.get("display_lag_ms", 60) / 1000})

    def png(draw):
        async def handler(_):
            return web.Response(body=cv2.imencode(".png", draw())[1].tobytes(), content_type="image/png")
        return handler

    async def index(_):
        return web.FileResponse(ROOT / "game" / "index.html")

    app.on_startup.append(start)
    app.on_shutdown.append(stop)
    app.add_routes(player_routes(store or Store()))
    app.add_routes([web.get("/", index), web.get("/ws", hub.connect), web.get("/api/venue", venue),
                    web.get("/api/pattern.png", png(calibrate.pattern_image)),
                    web.get("/api/board.png", png(calibrate.board_image)), web.static("/", ROOT / "game")])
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

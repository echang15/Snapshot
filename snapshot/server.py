"""Serves the game and the setup screen, and pushes detected shots to them over a WebSocket."""
import asyncio
import base64
import json
import sqlite3
import threading
import time
import webbrowser

import cv2
from aiohttp import WSCloseCode, WSMsgType, web

from . import calibrate, capture, config, roster
from .bench import Bench, set_screen, change_settings, settings
from .config import MPH, ROOT
from .players import Invalid, Store, backup
from .tracking import ShotPipeline
from .voice import Voice


class Hub:
    def __init__(self, source):
        self.source, self.clients, self.loop = source, {}, None  # clients: {connection: which page it is}
        self.showing = None  # "pattern" while the game screen shows the calibration pattern, "whole" when it fills the screen unbent
        self.cameras = {}  # how each camera in play is doing, see CameraThread.health
        self.on_air = None  # what the game last said is happening, for the monitor page

    def send(self, message):
        """Callable from any thread."""
        if self.loop:
            asyncio.run_coroutine_threadsafe(self._broadcast(json.dumps(message)), self.loop)

    async def _broadcast(self, text, page=None):
        for ws in [w for w, p in self.clients.items() if page in (None, p)]:
            try:
                await ws.send_str(text)
            except ConnectionError:
                self.clients.pop(ws, None)

    def set_source(self, source):
        self.source = source
        self.send(self.hello())

    def show(self, what):
        if what != self.showing:
            self.showing = what
            self.send({"type": "show", "what": what})

    def set_cameras(self, health):
        """Tells the game when a camera stops, slows down or comes back."""
        old, self.cameras = self.cameras, health
        if {k: h["state"] for k, h in old.items()} != {k: h["state"] for k, h in health.items()}:
            self.send({"type": "cameras", "cameras": health})

    def hello(self):
        return {"type": "hello", "source": self.source, "show": self.showing}

    async def connect(self, request):
        ws = web.WebSocketResponse(heartbeat=10)
        await ws.prepare(request)
        page = self.clients[ws] = request.query.get("page", "game")
        await ws.send_json(self.hello())
        if self.cameras:
            await ws.send_json({"type": "cameras", "cameras": self.cameras})
        if page == "monitor" and self.on_air:
            await ws.send_json(self.on_air)
        # The game says what is on screen, for the monitor, and the monitor tells the game what to do. Another web site's page can do neither.
        ours = request.headers.get("Origin", "").split("://")[-1].rsplit(":", 1)[0] in ("localhost", "127.0.0.1")
        async for message in ws:
            if page not in ("game", "monitor") or not ours or message.type != WSMsgType.TEXT:
                continue
            try:
                m = json.loads(message.data)
            except ValueError:
                continue
            if not isinstance(m, dict):
                continue
            if page == "monitor":
                if m.get("type") == "do" and isinstance(m.get("act"), str):
                    await self._broadcast(message.data, "game")
            elif m.get("type") == "onair" and isinstance(m.get("state"), dict):
                self.on_air = m
                await self._broadcast(message.data, "monitor")
        self.clients.pop(ws, None)
        if page == "game" and "game" not in self.clients.values():  # the game was closed: the monitor goes off the air
            self.on_air = None
            await self._broadcast(json.dumps({"type": "onair", "state": None}), "monitor")
        return ws


def tell(hub, message):
    if message:
        if message["type"] != "puck":  # that one comes 60 times a second
            print(describe(message))
        hub.send(message)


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
        raise SystemExit(f"Not calibrated yet: {', '.join(missing)}. Run `python -m snapshot setup` first.")
    if "side" not in wanted and not cal["tarp"]["lens"]:
        print("*** No lens calibration, so shots will have no speed. Measure the lens in setup, then calibrate the tarp camera again.")
    return {k: cal[k] for k in wanted}


class Tracking:
    """The cameras looking for shots. Can be turned on and off while the game runs."""

    def __init__(self, cfg, hub):
        self.cfg, self.hub, self.threads, self.pipe, self.over = cfg, hub, [], None, threading.Event()

    def start(self):
        self.stop()
        pipe = ShotPipeline(self.cfg, config.venue_m(self.cfg), needed_calibration(self.cfg))
        lock = threading.Lock()

        def on_frame(name, gray, t):
            found = pipe.process(name, gray, t)
            with lock:
                message = pipe.fuse(found, t)
            tell(self.hub, message)

        threads = []
        try:
            for k, spec in config.cameras(self.cfg).items():
                threads.append(capture.CameraThread(k, spec, on_frame, pipe.restart))
        except SystemExit:
            for th in threads:
                th.cap.release()
            raise
        self.pipe = pipe
        self.threads = threads
        for th in threads:
            th.start()
        self.over = threading.Event()
        threading.Thread(target=self._watch, args=(self.over,), daemon=True).start()

    def _watch(self, over):
        """Looks from outside, because a camera's own thread can be stuck waiting for it."""
        while not over.wait(0.5):
            self.hub.set_cameras(self.health())

    def health(self):
        return {th.camera: th.health() for th in self.threads}

    def stop(self):
        self.over.set()
        for th in self.threads:
            th.stop.set()
        for th in self.threads:
            th.join(3)
        self.threads = []
        self.pipe = None
        self.hub.set_cameras({})

    def diagnostics(self):
        return self.pipe.diagnostics() if self.pipe else None


def run_replay(cfg, hub, name):
    """Plays a recorded clip through the tracker at its original pace."""
    pipe = ShotPipeline(cfg, config.venue_m(cfg), needed_calibration(cfg))

    def work():
        time.sleep(3)
        origin = None
        for cam, gray, t in capture.replay_frames(name):
            origin = origin or time.perf_counter() - t
            time.sleep(max(0, origin + t - time.perf_counter()))
            tell(hub, pipe.fuse(pipe.process(cam, gray, t), t))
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
            hands = scene.stickhandling() if "stick" in names else None
            shot, pipe = scene.shot(x, y, scene.rng.uniform(35, 80), 0.2, hands), ShotPipeline(cfg, venue, calibration)
            began = time.perf_counter()
            for name, img, t, _ in frames(scene, shot, 0.2, start=-3, end=0, fps=60, names=("stick",)) if hands else ():
                time.sleep(max(0, began + t + 3 - time.perf_counter()))
                tell(hub, pipe.fuse(pipe.process(name, img, t), t))
            for name, img, t, _ in frames(scene, shot, 0.2, end=1.0, names=names):
                message = pipe.fuse(pipe.process(name, img, t), t)
                tell(hub, message)
                if message and message["type"] != "puck":
                    break
            time.sleep(4)

    threading.Thread(target=work, daemon=True).start()


@web.middleware
async def errors_as_json(request, handler):
    try:
        # Other web pages must not reach the cameras or records by pointing their own name at this computer.
        if request.host.rsplit(":", 1)[0] not in ("localhost", "127.0.0.1"):
            raise web.HTTPForbidden
        # A JSON content type is what stops other web pages from writing here.
        if request.method in ("POST", "PATCH") and request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType
        return await handler(request)
    except (Invalid, json.JSONDecodeError) as e:
        return web.json_response({"error": str(e)}, status=400)


async def body(request):
    d = await request.json()
    if not isinstance(d, dict):
        raise Invalid("Expected an object")
    return d


def setup_routes(cfg, hub, tracking):
    lock = asyncio.Lock()  # one camera change at a time
    resume = False  # whether play was on when the setup screen borrowed the cameras

    async def slow(f, *args):
        """Runs f outside the event loop. The camera code reports problems by raising SystemExit."""
        def run():
            try:
                return f(*args)
            except SystemExit as e:
                raise Invalid(str(e)) from None
        async with lock:
            return await asyncio.to_thread(run)

    def bench_ended():
        nonlocal resume
        hub.show(None)
        if bench.task == "align" and bench.state == "done":
            hub.send({"type": "screen", "screen": calibrate.screen(cfg)})
        elif bench.task == "lag" and bench.state == "done":
            hub.send({"type": "venue"})
        if bench.state != "off" or not resume:  # finished, or nothing to go back to
            return
        resume = False
        try:  # the setup page was closed, so go back to play
            tracking.start()
            hub.set_source("cameras")
        except SystemExit as e:
            print(e)

    bench = Bench(cfg, bench_ended, hub.show)

    def borrow():
        nonlocal resume
        if tracking.threads:
            resume = True
            tracking.stop()
            hub.set_source("mouse")
        bench.stop()

    def state():
        return {**settings(cfg), "source": hub.source, "bench": bench.status(), "diagnostics": tracking.diagnostics(), "health": tracking.health(),
                "games": sum(page == "game" for page in hub.clients.values()), "showing": hub.showing}

    async def read(_):
        return web.json_response(state())

    async def change(request):
        changed = change_settings(cfg, await body(request))
        if any(c.startswith(("venue", "display_lag")) for c in changed):
            hub.send({"type": "venue"})
        if changed and tracking.threads:
            await slow(tracking.start)
        return web.json_response(state())

    async def find(_):
        def look():
            borrow()
            out = []
            for i, frame in capture.find_cameras():
                small = cv2.resize(frame, (320, round(frame.shape[0] * 320 / frame.shape[1])), interpolation=cv2.INTER_AREA)
                picture = base64.b64encode(cv2.imencode(".jpg", small)[1]).decode()
                out.append({"index": i, "size": [frame.shape[1], frame.shape[0]], "picture": "data:image/jpeg;base64," + picture})
            return out
        return web.json_response(await slow(look))

    async def camera(request):
        """{"camera", "task", "show"}: puts a camera on the bench. {"task": null} lets it go."""
        d = await body(request)

        def go():
            borrow()
            hub.show({"auto": "pattern", "align": "whole", "lag": "flash_dark"}.get(d.get("task")) if d.get("show") else None)
            if d.get("task") is not None:
                try:
                    bench.start(d.get("camera"), d["task"], d.get("size"))
                except Invalid:
                    hub.show(None)
                    raise
        await slow(go)
        return web.json_response(state())

    async def frame(_):
        jpeg = await asyncio.to_thread(bench.jpeg)
        if jpeg is None:
            raise web.HTTPNotFound
        return web.Response(body=jpeg, content_type="image/jpeg", headers={"Cache-Control": "no-store"})

    async def points(request):
        d = await body(request)
        await slow(bench.points, d.get("camera"), d.get("points"))
        return web.json_response(state())

    async def fit(request):
        d = await body(request)
        set_screen(cfg, d.get("quad"), d.get("size"))
        hub.send({"type": "screen", "screen": calibrate.screen(cfg)})
        return web.json_response(state())

    async def source(request):
        """Turns the cameras on for play, or off."""
        nonlocal resume
        want = (await body(request)).get("source")
        if want not in ("cameras", "mouse"):
            raise Invalid("Bad source")

        def go():
            borrow()
            if want == "cameras":
                tracking.start()
        await slow(go)
        resume = False
        hub.show(None)
        hub.set_source(want)
        return web.json_response(state())

    async def stop(_):
        await asyncio.to_thread(bench.stop)
        await asyncio.to_thread(tracking.stop)

    return [web.get("/api/setup", read), web.patch("/api/setup", change), web.post("/api/setup/find", find), web.post("/api/setup/camera", camera),
            web.get("/api/setup/frame.jpg", frame), web.post("/api/setup/points", points), web.post("/api/setup/source", source), web.post("/api/setup/screen", fit)], stop


def player_routes(store):
    def pid(request):
        return int(request.match_info["id"])

    def source(request):
        return request.query.get("source", "camera")

    async def listing(request):
        return web.json_response(store.players(source(request)))

    async def add(request):
        d = await body(request)
        if "roster" in d:
            same = d.get("sameAs")
            if same is not None and type(same) is not int:
                raise Invalid("Bad player")
            return web.json_response(store.player(store.join(d["roster"], same), "camera"))
        return web.json_response(store.player(store.add(d.get("name")), "camera"))

    async def change(request):
        d = await body(request)
        if "look" in d:
            store.set_look(pid(request), d["look"])
        if "name" in d or "look" not in d:
            store.rename(pid(request), d.get("name"))
        return web.json_response(store.player(pid(request), "camera"))

    async def remove(request):
        store.remove(pid(request))
        return web.json_response({})

    async def shot(request):
        d = await body(request)
        saved = store.add_shot(pid(request), d)
        return web.json_response({**store.player(pid(request), d["source"]), "saved": saved})

    async def move_shot(request):
        store.move_shot(pid(request), (await body(request)).get("player"))
        return web.json_response({})

    async def remove_shot(request):
        store.remove_shot(pid(request))
        return web.json_response({})

    async def history(request):
        return web.json_response(store.history(pid(request), source(request)))

    async def rounds(request):
        return web.json_response(store.rounds(pid(request), source(request), request.query.get("mode", "")))

    async def versus(request):
        return web.json_response(store.versus(pid(request), int(request.match_info["other"]), source(request)))

    async def finished_round(request):
        d = await body(request)
        store.add_round(pid(request), d)
        return web.json_response(store.player(pid(request), d["source"]))

    async def team(_):
        return web.json_response(roster.load())

    async def picture(request):
        path = roster.FOLDER / f"{request.match_info['key']}.jpg"
        if not path.exists():
            raise web.HTTPNotFound
        return web.FileResponse(path)

    async def export(_):
        return web.Response(text=store.export_csv(), content_type="text/csv",
                            headers={"Content-Disposition": "attachment; filename=snapshot-shots.csv"})

    one = r"/api/players/{id:\d+}"
    return [web.get("/api/players", listing), web.post("/api/players", add), web.patch(one, change), web.delete(one, remove),
            web.post(one + "/shots", shot), web.get(one + "/shots", history), web.post(one + "/rounds", finished_round), web.get(one + "/rounds", rounds),
            web.get(one + r"/versus/{other:\d+}", versus), web.get("/api/shots.csv", export),
            web.patch(r"/api/shots/{id:\d+}", move_shot), web.delete(r"/api/shots/{id:\d+}", remove_shot),
            web.get("/api/roster", team), web.get(r"/roster/{key:[a-z0-9-]+}.jpg", picture)]


def voice_routes(voice):
    async def ready(_):
        return web.json_response({"ready": voice.ready})

    async def line(request):
        d = await body(request)
        return web.FileResponse(await asyncio.to_thread(voice.line, d.get("text"), d.get("voice")), headers={"Content-Type": "audio/wav"})

    async def close(_):
        voice.close()

    return [web.get("/api/voice", ready), web.post("/api/voice", line)], close


def make_app(cfg, hub, tracking, store, voice=None):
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
                                  "imageBottom": v["image_bottom"], "screen": calibrate.screen(cfg),
                                  "displayLag": cfg.get("display_lag_ms", 60) / 1000})

    def png(draw):
        async def handler(_):
            return web.Response(body=cv2.imencode(".png", draw())[1].tobytes(), content_type="image/png")
        return handler

    async def index(_):
        return web.FileResponse(ROOT / "game" / "index.html")

    async def fresh(_, response):
        # The browser asks before using its copy of a file. Otherwise, after an update, it can mix old and new scripts.
        response.headers.setdefault("Cache-Control", "no-cache")

    app.on_response_prepare.append(fresh)
    app.on_startup.append(start)
    app.on_shutdown.append(stop)
    routes, let_go = setup_routes(cfg, hub, tracking)
    app.on_cleanup.append(let_go)
    lines, hush = voice_routes(voice or Voice())
    app.on_cleanup.append(hush)
    app.add_routes(player_routes(store) + routes + lines)
    app.add_routes([web.get("/", index), web.get("/ws", hub.connect), web.get("/api/venue", venue),
                    web.get("/api/pattern.png", png(calibrate.pattern_image)),
                    web.get("/api/board.png", png(calibrate.board_image)), web.static("/", ROOT / "game")])
    return app


def open_records():
    """The players' records, copied first. A failed copy doesn't stop the game."""
    try:
        made = backup()
        if made:
            print(f"Records backed up to {made}")
    except (OSError, sqlite3.Error) as e:
        print(f"*** The records could not be backed up: {e}")
    return Store()


def serve(cfg, source, clip=None, open_browser=True, store=None, page="/"):
    hub = Hub(source)
    tracking = Tracking(cfg, hub)
    app = make_app(cfg, hub, tracking, store or open_records())
    if source == "cameras":
        try:
            tracking.start()
        except SystemExit as e:
            print(f"*** {e}\n*** Opening setup instead. Turn the cameras on from its last step.")
            hub.source, page = "mouse", "/setup.html"
    elif source == "synthetic":
        run_synthetic(cfg, hub)
    elif source == "replay":
        run_replay(cfg, hub, clip)
    url = f"http://localhost:{cfg['port']}"
    print(f"Snapshot is running at {url}  (Ctrl+C to quit). Setup: {url}/setup.html")
    if open_browser:
        threading.Timer(1, webbrowser.open, [url + page]).start()
    web.run_app(app, host="127.0.0.1", port=cfg["port"], print=None)

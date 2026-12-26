import argparse
from pathlib import Path

from . import config


def main():
    ap = argparse.ArgumentParser(prog="python -m snapshot", description="Hockey shooting trainer")
    ap.add_argument("--no-browser", action="store_true", help="don't open the game automatically")
    sub = ap.add_subparsers(dest="cmd")
    sub.add_parser("mouse", help="play with the mouse, no cameras (default)")
    sub.add_parser("play", help="play with the cameras")
    sub.add_parser("synthetic", help="demo: simulated camera footage through the real tracker")
    sub.add_parser("setup", help="set up the room and cameras on screen, step by step")
    sub.add_parser("cameras", help="list connected cameras")
    c = sub.add_parser("calibrate", help="calibrate a camera")
    c.add_argument("camera", choices=["tarp", "side", "stick"])
    c.add_argument("--click", action="store_true", help="tarp: click the image corners instead of using the pattern")
    n = sub.add_parser("lens", help="measure a camera's lens; do this once, before mounting it")
    n.add_argument("camera", choices=["tarp", "side", "stick"])
    r = sub.add_parser("record", help="record the cameras to clips/<name>")
    r.add_argument("name")
    r.add_argument("--seconds", type=float, default=20)
    p = sub.add_parser("replay", help="run a recorded clip through the tracker and game")
    p.add_argument("name")
    t = sub.add_parser("roster", help="get the team's roster from its site, with pictures from a folder")
    t.add_argument("folder", type=Path, help="pictures named like jane-doe.png")
    sub.add_parser("voice", help="install the announcer's voice (about 550 MB, in data/voice)")
    a = ap.parse_args()
    cfg = config.load()

    if a.cmd == "cameras":
        from .capture import list_cameras
        list_cameras()
    elif a.cmd == "voice":
        from .voice import install
        install()
    elif a.cmd == "roster":
        from .roster import update
        update(a.folder)
    elif a.cmd == "record":
        from .capture import record
        record(cfg, a.name, a.seconds)
    elif a.cmd == "lens":
        from .calibrate import calibrate_lens
        calibrate_lens(cfg, a.camera)
    elif a.cmd == "calibrate":
        from . import calibrate
        if a.camera != "tarp" or a.click:
            calibrate.calibrate_by_clicking(cfg, a.camera)
        else:
            calibrate.calibrate_tarp_auto(cfg)
    else:
        from .server import serve
        source = {None: "mouse", "play": "cameras"}.get(a.cmd, a.cmd)
        serve(cfg, "mouse" if source == "setup" else source, getattr(a, "name", None), not a.no_browser, page="/setup.html" if source == "setup" else "/")


if __name__ == "__main__":
    main()

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FT = 0.3048
MPH = 0.44704
CONFIG = ROOT / "config.json"
CALIBRATION = ROOT / "calibration.json"


def load():
    return json.loads(CONFIG.read_text())


def _write(path, data):
    """Replaces the file in one go, so a crash can't leave half of it."""
    new = path.with_suffix(".tmp")
    new.write_text(json.dumps(data, indent=2) + "\n")
    new.replace(path)


def save(cfg):
    _write(CONFIG, cfg)


def cameras(cfg):
    """The cameras in use. The tarp camera is required; the side and stick cameras are optional."""
    return {k: spec for k, spec in cfg["cameras"].items() if k == "tarp" or spec.get("enabled", True)}


def venue_m(cfg):
    """Venue measurements in metres."""
    v = {k.removesuffix("_ft"): v * FT for k, v in cfg["venue"].items()}
    v["side_camera"] = {k: x * FT for k, x in cfg["side_camera_ft"].items()}
    v["pad"] = {k: x * FT for k, x in cfg["pad_ft"].items()}
    return v


def pad_corners(pad):
    """The shooting pad's corners as (right of the picture's middle, distance from the tarp): far left, far right, near right, near left."""
    l, r = pad["centre"] - pad["width"] / 2, pad["centre"] + pad["width"] / 2
    return [[l, pad["far"]], [r, pad["far"]], [r, pad["near"]], [l, pad["near"]]]


def image_corners_m(cfg):
    """Projected image corners on the tarp: top-left, top-right, bottom-right, bottom-left."""
    v = venue_m(cfg)
    w, b, t = v["image_width"] / 2, v["image_bottom"], v["image_bottom"] + v["image_height"]
    return [[-w, t], [w, t], [w, b], [-w, b]]


def load_calibration():
    return json.loads(CALIBRATION.read_text()) if CALIBRATION.exists() else {}


def save_calibration(**entries):
    data = load_calibration()
    data.update(entries)
    _write(CALIBRATION, data)

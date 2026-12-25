import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FT = 0.3048
MPH = 0.44704
CALIBRATION = ROOT / "calibration.json"


def load():
    return json.loads((ROOT / "config.json").read_text())


def cameras(cfg):
    """The cameras in use. The tarp camera is required; the side camera is optional."""
    return {k: spec for k, spec in cfg["cameras"].items() if k == "tarp" or spec.get("enabled", True)}


def venue_m(cfg):
    """Venue measurements in metres."""
    v = {k.removesuffix("_ft"): v * FT for k, v in cfg["venue"].items()}
    v["side_camera"] = {k: x * FT for k, x in cfg["side_camera_ft"].items()}
    return v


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
    CALIBRATION.write_text(json.dumps(data, indent=2))

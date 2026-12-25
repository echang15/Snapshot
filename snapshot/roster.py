"""The team's roster, for picking who is shooting. Kept in data/roster, which git ignores: it is people's names and faces.

    python -m snapshot roster <folder of pictures>      # named like jane-doe.png
"""
import json
import re
import unicodedata
import urllib.request

import cv2
import numpy as np

from .config import ROOT

FOLDER = ROOT / "data" / "roster"
SITE = "https://deknightshockey.com"


def slug(name):
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def load():
    """[{slug, name, number, position, picture}], by number. Empty if there is no roster."""
    try:
        people = json.loads((FOLDER / "roster.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    return [{**p, "picture": f"/roster/{p['slug']}.jpg" if (FOLDER / f"{p['slug']}.jpg").exists() else None} for p in people]


def find(key):
    return next((p for p in load() if p["slug"] == key), None)


def build(site_players, folder):
    """Saves the active players, and anyone else there is a picture of. Returns (people, pictures that match nobody)."""
    pictures = {slug(f.stem): f for f in sorted(folder.iterdir()) if f.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")}
    people = {}
    for p in sorted(site_players, key=lambda p: bool(p.get("retired"))):  # someone listed twice counts as active
        key = slug(p["name"])
        if key and key not in people and (not p.get("retired") or key in pictures):
            people[key] = {"slug": key, "name": " ".join(p["name"].split())[:20], "number": int(p["number"]) % 100, "position": p.get("position", "")}
    FOLDER.mkdir(parents=True, exist_ok=True)
    for key in people.keys() & pictures.keys():
        img = cv2.imdecode(np.frombuffer(pictures[key].read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise SystemExit(f"{pictures[key]} isn't a picture that can be read.")
        k = 1024 / max(img.shape[:2])
        if k < 1:
            img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
        (FOLDER / f"{key}.jpg").write_bytes(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes())
    out = sorted(people.values(), key=lambda p: (p["number"], p["name"]))
    (FOLDER / "roster.json").write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return out, sorted(pictures.keys() - people.keys())


def update(folder, site=SITE):
    if not folder.is_dir():
        raise SystemExit(f"There is no folder {folder}")
    with urllib.request.urlopen(urllib.request.Request(site + "/api/players", headers={"User-Agent": "Mozilla/5.0"}), timeout=20) as r:
        people, unknown = build(json.load(r), folder)
    for p in load():
        print(f"{p['number']:>3}  {p['name']}{'' if p['picture'] else '   (no picture)'}")
    if unknown:
        print("Not on the team's site, so left out:", ", ".join(unknown))

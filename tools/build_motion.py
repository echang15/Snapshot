"""Builds game/assets/motion.json: how real people shift, glance around and react, for the goalie. Needs numpy.

    python tools/build_motion.py <folder for the downloaded originals>

The recordings are from the Carnegie Mellon motion capture database (mocap.cs.cmu.edu, free for any use; created with
funding from NSF EIA-0196217), in Bruce Hahne's BVH conversion: https://github.com/meshula/cmu-mocap
"""
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np

RAW, OUT = Path(sys.argv[1]), Path(__file__).resolve().parents[1] / "game" / "assets" / "motion.json"
FPS = 30
CLIPS = {  # recording, from, to (s)
    "idle": ("140_06", 13.5, 28.5),      # waiting in an athletic crouch, shifting his weight
    "glanceLeft": ("140_06", 9.0, 11.3), "glanceRight": ("140_06", 19.9, 22.3),
    "loosen": ("042_01", 0.35, 2.9),     # rolls his head round
    "sad": ("079_71", 0.7, 5.2), "joy": ("079_69", 1.0, 5.8),
}
# Per frame: movement of his hips (x, y), neck (x, y, z), left and right hand (x, y), in mm for a goalie-sized body;
# then the turn of his chest, and his head's turn, nod and tilt relative to it, in thousandths of a radian.
# x is his left, y up, z forward. A positive nod looks down.


def read(name):
    path = RAW / f"{name}.bvh"
    if not path.exists():
        a, n = name.split("_")
        url = f"https://raw.githubusercontent.com/meshula/cmu-mocap/HEAD/data/{a}/{int(a):02d}_{n}.bvh"
        with urllib.request.urlopen(url) as r:
            path.write_bytes(r.read())
    return path.read_text().splitlines()


def turns(axis, deg):
    a, (i, j) = np.radians(deg), [(1, 2), (2, 0), (0, 1)][axis]
    m = np.tile(np.eye(3), (len(a), 1, 1))
    m[:, i, i] = m[:, j, j] = np.cos(a)
    m[:, i, j], m[:, j, i] = -np.sin(a), np.sin(a)
    return m


def load(name):
    """Every joint's orientation and position over time, and the time between frames."""
    lines, joints, stack, i = read(name), [], [], 0
    while not lines[i].startswith("MOTION"):
        w = lines[i].split()
        if w and w[0] in ("ROOT", "JOINT"):
            new = {"name": w[1], "parent": next((s for s in reversed(stack) if s), None)}
            joints.append(new)
        elif w and w[0] == "End":
            new = None
        elif w and w[0] == "{":
            stack.append(new)
        elif w and w[0] == "}":
            stack.pop()
        elif w and w[0] == "OFFSET" and new:
            new["offset"] = np.array(w[1:], float)
        elif w and w[0] == "CHANNELS":
            new["channels"] = w[2:]
        i += 1
    step, data, k = float(lines[i + 2].split()[2]), np.array([l.split() for l in lines[i + 3:] if l.strip()], float), 0
    turn, place = {}, {}
    for j in joints:
        m, p = np.tile(np.eye(3), (len(data), 1, 1)), np.tile(j["offset"], (len(data), 1))
        for c in j["channels"]:
            axis = "XYZ".index(c[0])
            if c.endswith("position"):
                p[:, axis] += data[:, k]
            else:
                m = m @ turns(axis, data[:, k])
            k += 1
        up = j["parent"] and j["parent"]["name"]
        turn[j["name"]] = turn[up] @ m if up else m
        place[j["name"]] = place[up] + np.einsum("nij,nj->ni", turn[up], p) if up else p
    return turn, place, step


def angles(m):
    """Turn, nod and tilt."""
    return np.stack([np.unwrap(np.arctan2(m[:, 0, 2], m[:, 2, 2])), np.arcsin(np.clip(-m[:, 1, 2], -1, 1)), np.unwrap(np.arctan2(m[:, 1, 0], m[:, 1, 1]))], 1)


def smooth(a, n):
    k = np.hanning(n + 2)[1:-1]
    return np.stack([np.convolve(np.pad(c, n // 2, mode="edge"), k / k.sum(), "valid") for c in a.T], 1)


def clip(kind, name, start, end):
    turn, place, step = load(name)
    tall = np.median(np.linalg.norm(place["Head"] - place["Hips"], axis=1))
    size = 0.50 / tall * 1000  # hips to head is 0.50 m on the goalie
    a, b = round(start / step), round(end / step)
    facing = turns(1, -np.degrees(np.full(1, np.median(angles(turn["Hips"][a:b])[:, 0]))))[0]  # squares him up to the shooter
    at = lambda j: (place[j] @ facing.T) * size
    chest = np.unwrap(angles(facing @ turn["Spine1"])[:, 0])
    head = angles(np.swapaxes(turn["Spine1"], 1, 2) @ turn["Head"])
    all_ = np.concatenate([at("Hips")[:, :2], at("Neck1"), at("LeftHand")[:, :2], at("RightHand")[:, :2], chest[:, None] * 1000, head * 1000], 1)
    every = max(1, round(1 / FPS / step))
    v = smooth(all_, 2 * every + 1)
    if kind == "idle":  # only the movement around where he stands, not where he wanders; and joined end to start
        v = v - smooth(v, round(5 / step) | 1)
        v, over = v[a:b:every], FPS
        u = np.linspace(0, 1, over)[:, None]
        v = np.concatenate([v[-over:] * (1 - u) + v[:over] * u, v[over:-over]])
    else:
        v = v[a:b:every] - v[a]
    return v.round().astype(int).tolist()


RAW.mkdir(parents=True, exist_ok=True)
made = {k: clip(k, *c) for k, c in CLIPS.items()}
OUT.write_text(json.dumps({"fps": FPS, "clips": made}, separators=(",", ":")))
for k, v in made.items():
    print(k, len(v), "frames, ranges", np.ptp(np.array(v), 0).tolist())
print(OUT.stat().st_size, "bytes")

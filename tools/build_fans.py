"""Builds game/assets/fans.*, the detailed people in the front rows. Only needed to change them.

Dresses MakeHuman's public-domain (CC0) people in its clothes and hair, poses each one sitting and
cheering, and thins them out so a few hundred can be drawn. Needs bpy, numpy, opencv and pillow.

    python tools/build_fans.py <folder with base.obj, and targets, rig and weights in t/> <system assets .zip>

https://github.com/makehumancommunity/makehuman and its "system assets" pack. They depict nobody in particular.
"""
import io
import json
import sys
import zipfile
from pathlib import Path

import bpy
import cv2
import numpy as np
from PIL import Image

SRC, PACK = Path(sys.argv[1]), zipfile.ZipFile(sys.argv[2])
OUT = Path(__file__).resolve().parents[1] / "game" / "assets"
CELL_W, CELL_H, ACROSS = 1280, 512, 2
SHIRT, SKIN, HAIR, PANTS = 0, 1, 2, 3
# build: {target: weight}, skin, clothes, hair, eyebrows, cheering pose
PEOPLE = [
    ({"caucasian-male-young": .7, "caucasian-male-old": .3, "universal-male-young-averagemuscle-maxweight": .5}, "middleage_caucasian_male", "male_casualsuit02", "short02", "001", "up"),
    ({"caucasian-female-young": 1}, "young_caucasian_female", "female_casualsuit01", "long01", "010", "clap"),
    ({"african-male-young": .8, "african-male-old": .2}, "young_african_male", "male_casualsuit04", "short03", "001", "fist"),
    ({"caucasian-male-old": .8, "caucasian-male-young": .2, "universal-male-old-averagemuscle-maxweight": .6}, "old_caucasian_male", "male_casualsuit05", "short04", "010", "clap"),
    ({"asian-female-young": 1}, "young_asian_female", "female_casualsuit02", "bob01", "010", "up"),
    ({"asian-male-young": 1}, "young_asian_male", "male_casualsuit03", "short01", "001", "up"),
    ({"african-female-young": .8, "african-female-old": .2, "universal-female-young-averagemuscle-maxweight": .4}, "young_african_female", "female_sportsuit01", "afro01", "010", "fist"),
    ({"caucasian-female-old": .6, "caucasian-female-young": .4, "universal-female-old-averagemuscle-maxweight": .4}, "middleage_caucasian_female", "female_casualsuit01", "bob02", "010", "up"),
    ({"caucasian-male-young": 1}, "young_caucasian_male2", "male_casualsuit06", "short04", "001", "fist"),
    ({"caucasian-female-young": .8, "asian-female-young": .2}, "young_caucasian_female2", "female_sportsuit01", "ponytail01", "010", "up"),
]


def read_obj(text, group=None):
    v, vt, faces, g = [], [], [], None
    for p in map(str.split, text.splitlines()):
        if not p:
            continue
        if p[0] == "v":
            v.append(p[1:4])
        elif p[0] == "vt":
            vt.append(p[1:3])
        elif p[0] == "g":
            g = p[1]
        elif p[0] == "f" and (group is None or g == group):
            q = [[int(i) - 1 for i in c.split("/")[:2]] for c in p[1:]]
            faces += [[q[0], q[k], q[k + 1]] for k in range(1, len(q) - 1)]
    return np.array(v, float), np.array(vt, float), np.array(faces)


def fitted(text, v):
    """A piece that is fitted to the body: per point, three body points and weights; where it lies; body points it hides."""
    scale, rows, hidden, part = np.ones(3), [], set(), None
    for p in map(str.split, text.splitlines()):
        if not p or p[0].startswith("#"):
            continue
        if len(p) == 4 and p[0][1:] == "_scale":
            k = "xyz".index(p[0][0])
            scale[k] = abs(v[int(p[1]), k] - v[int(p[2]), k]) / float(p[3])
        elif p[0] in ("verts", "delete_verts"):
            part = p[0]
        elif part == "verts" and len(p) == 9:
            rows.append([float(x) for x in p])
        elif part == "verts" and len(p) == 1 and p[0].isdigit():
            rows.append([int(p[0])] * 3 + [1, 0, 0, 0, 0, 0])
        elif part == "delete_verts" and p[0].isdigit():
            i = 0
            while i < len(p):
                if i + 2 < len(p) and p[i + 1] == "-":
                    hidden.update(range(int(p[i]), int(p[i + 2]) + 1))
                    i += 3
                else:
                    hidden.add(int(p[i]))
                    i += 1
        elif rows:  # some files have a stray header line before the points
            part = None
    r = np.array(rows)
    idx, w = r[:, :3].astype(int), r[:, 3:6]
    return idx, w, (v[idx] * w[..., None]).sum(1) + r[:, 6:] * scale, hidden


def asset(folder, ending):
    names = [n for n in PACK.namelist() if n.startswith(folder + "/") and n.endswith(ending)]
    return min(names, key=len)


text = lambda n: PACK.read(n).decode(errors="ignore")
picture = lambda n: np.array(Image.open(io.BytesIO(PACK.read(n))).convert("RGBA"))

rig = json.loads((SRC / "t" / "default.mhskel").read_text())
weights = json.loads((SRC / "t" / "default_weights.mhw").read_text())["weights"]
base, base_uv, body_faces = read_obj((SRC / "base.obj").read_text(), "body")
# Only the joints that move here; every other bone follows the nearest of these above it.
MOVES = ["root", "spine03", "neck01"] + [b + s for b in ("upperleg01", "lowerleg01", "upperarm01", "lowerarm01") for s in (".L", ".R")]


def mover(bone):
    while bone not in MOVES:
        bone = rig["bones"][bone]["parent"]
    return MOVES.index(bone)


W = np.zeros((len(base), len(MOVES)))
for bone, pairs in weights.items():
    for i, w in pairs:
        W[i, mover(bone)] += w
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)


def turn(a, b):
    """The rotation that takes direction a to direction b."""
    a, b = a / np.linalg.norm(a), np.array(b, float) / np.linalg.norm(b)
    v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


def pose(joints, aims):
    """Moves each joint so its limb points along aims[joint]. Returns a 3x4 matrix per joint."""
    done = {}
    for b in MOVES:
        up = rig["bones"][b]["parent"]
        M, t = done[MOVES[mover(up)]] if up else (np.eye(3), np.zeros(3))
        if b in aims:
            R = turn(M @ (joints[b][1] - joints[b][0]), aims[b])
            at = M @ joints[b][0] + t
            M, t = R @ M, at - R @ (at - t)
        done[b] = M, t
    return np.stack([np.c_[done[b]] for b in MOVES])


def both(aims, mirror=True):
    out = {}
    for b, d in aims.items():
        out[b + ".L"], out[b + ".R"] = d, (-d[0], d[1], d[2])
    return out


SIT = {"spine03": (0, 1, 0.02), **both({"upperleg01": (.16, -.12, 1), "lowerleg01": (.02, -1, .02), "upperarm01": (.30, -.92, .26), "lowerarm01": (-.42, -.25, .87)})}
STAND = both({"upperleg01": (.10, -1, .02), "lowerleg01": (.06, -1, -.04)})
CHEER = {
    "up": {**STAND, **both({"upperarm01": (.62, .78, .12), "lowerarm01": (.10, 1, .10)})},
    "clap": {**STAND, **both({"upperarm01": (.55, -.55, .62), "lowerarm01": (-.62, .55, .56)})},
    "fist": {**STAND, **both({"upperarm01": (.45, -.80, .40), "lowerarm01": (-.25, .35, .90)}), "upperarm01.R": (-.40, .90, .16), "lowerarm01.R": (.08, 1, .14)},
}


def thin(v, f, uv, w, tris):
    """Fewer triangles, keeping texture positions and joint weights."""
    me = bpy.data.meshes.new("part")
    used, new = np.unique(f, return_inverse=True)
    me.from_pydata(v[used].tolist(), [], new.reshape(-1, 3).tolist())
    me.uv_layers.new().data.foreach_set("uv", uv.reshape(-1))
    ob = bpy.data.objects.new("part", me)
    bpy.context.collection.objects.link(ob)
    for j in range(w.shape[1]):
        g = ob.vertex_groups.new(name=str(j))
        for i in np.nonzero(w[used, j] > 1e-3)[0]:
            g.add([int(i)], float(w[used[i], j]), "REPLACE")
    if len(f) > tris:
        m = ob.modifiers.new("thin", "DECIMATE")
        m.ratio = tris / len(f)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier="thin")
    me = ob.data
    me.calc_loop_triangles()
    loops = np.array([t.loops[:] for t in me.loop_triangles])
    at = np.array([l.vertex_index for l in me.loops])
    luv = np.array([d.uv[:] for d in me.uv_layers[0].data])
    vv = np.array([p.co[:] for p in me.vertices])
    ww = np.zeros((len(vv), w.shape[1]))
    for p in me.vertices:
        for g in p.groups:
            ww[p.index, g.group] = g.weight
    # One point per position and texture place.
    key, first, back = np.unique(np.c_[at, (luv * 4096).round()].astype(int), axis=0, return_index=True, return_inverse=True)
    bpy.data.objects.remove(ob)
    return vv[at[first]], back.reshape(-1)[loops], luv[first], ww[at[first]] / np.maximum(ww[at[first]].sum(1, keepdims=True), 1e-9)


def person(k, build, skin, wear, hair, brow, cheer):
    v = base.copy()
    for t, w in build.items():
        for line in (SRC / "t" / f"{t}.target").read_text().splitlines():
            if line.strip() and not line.startswith("#"):
                i, *d = line.split()
                v[int(i)] += w * np.array(d, float)
    joint = lambda n: v[rig["joints"][n]].mean(0)
    # A limb is aimed from its first joint to the start of the next one down.
    end = {"upperleg01": "lowerleg01", "lowerleg01": "foot", "upperarm01": "lowerarm01", "lowerarm01": "wrist"}
    joints = {}
    for b in MOVES:
        n, s = (b.split(".") + [""])[:2]
        joints[b] = joint(b + "____head"), joint(f"{end[n]}.{s}____head" if n in end else b + "____tail")

    cell = np.zeros((CELL_H, CELL_W, 4), np.uint8)
    parts, hidden = [], set()

    def put(img, x, y, w, h):
        a = img.astype(np.float32)
        a[..., :3] *= a[..., 3:] / 255
        a = cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA)
        a[..., :3] /= np.maximum(a[..., 3:] / 255, 1e-3)
        cell[y:y + h, x:x + w] = a.clip(0, 255)
        return lambda uv: np.c_[(x + 1 + np.clip(uv[:, 0], 0, 1) * (w - 2)) / CELL_W, (y + 1 + (1 - np.clip(uv[:, 1], 0, 1)) * (h - 2)) / CELL_H]

    def fit(folder, tris, kind, box, img=None):
        nonlocal hidden
        idx, w, at, hides = fitted(text(asset(folder, ".mhclo")), v)
        _, vt, f = read_obj(text(asset(folder, ".obj")))
        ww = (W[idx] * np.clip(w, 0, None)[..., None]).sum(1)
        ww /= np.maximum(ww.sum(1, keepdims=True), 1e-9)
        if kind == HAIR:  # hair and eyes ride on the head as one piece
            ww[:] = np.eye(len(MOVES))[MOVES.index("neck01")]
        hidden |= hides
        if img is None:
            img = picture(asset(folder, "_diffuse.png"))
            ao = [n for n in PACK.namelist() if n.startswith(folder + "/") and n.endswith("_ao.png")]
            if ao:
                img = img.copy()
                shade = cv2.resize(picture(ao[0])[..., :1], img.shape[1::-1]).astype(np.float32) / 255
                img[..., :3] = (img[..., :3] * (0.35 + 0.65 * shade[..., None])).astype(np.uint8)
        where = put(img, *box)
        if kind != SHIRT:
            parts.append((*thin(at, f[..., 0], vt[f[..., 1]], ww, tris), kind, where))
            return
        # An outfit is one file. Its separate pieces are the shirt, and the trousers and shoes.
        piece = np.arange(len(at))
        while True:
            low = np.minimum.reduceat(np.r_[piece[f[..., 0]].min(1).repeat(3), piece][(o := np.argsort(np.r_[f[..., 0].reshape(-1), np.arange(len(at))], kind="stable"))],
                                      np.searchsorted(np.r_[f[..., 0].reshape(-1), np.arange(len(at))][o], np.arange(len(at))))
            if (low == piece).all():
                break
            piece = low
        legs = ww[:, [MOVES.index(b) for b in MOVES if "leg" in b]].sum(1)
        of = piece[f[:, 0, 0]]
        lower = np.isin(of, [c for c in np.unique(of) if legs[piece == c].mean() > 0.4])
        print("   ", wear, "pieces", len(np.unique(of)), "shirt", (~lower).sum(), "trousers", lower.sum())
        for part, which in ((~lower, SHIRT), (lower, PANTS)):
            if part.any():
                parts.append((*thin(at, f[part][..., 0], vt[f[part][..., 1]], ww, tris * part.mean()), which, where))

    fit(f"clothes/{wear}", 1500, SHIRT, (512, 0, 512, 512))
    fit(f"hair/{hair}", 900, HAIR, (1024, 0, 256, 384))
    b = f"eyebrows/eyebrow{brow}"
    fit(b, 60, HAIR, (1024, 384, 128, 64), picture(f"{b}/eyebrow{brow}.png"))
    fit("eyes/low-poly", 90, SKIN, (1152, 384, 128, 128), picture("eyes/materials/brown_eye.png")[:, :, [0, 1, 2, 3]])
    # What the clothes leave showing: head, neck and arms. Nothing else of the body is stored.
    f = body_faces
    keep = ~np.isin(f[..., 0], list(hidden)).any(1)
    mid, low = v[f[..., 0]].mean(1), joints["upperleg01.L"][0][1]
    arm = W[f[:, 0, 0]][:, [MOVES.index(b) for b in MOVES if "arm" in b]].sum(1) > 0.6
    keep &= (mid[:, 1] > joints["neck01"][0][1] - 1.2) | arm
    keep &= (mid[:, 1] > low) | arm
    f = f[keep]
    head = v[f[..., 0]].mean(1)[:, 1] > joints["neck01"][0][1]
    img = picture(asset(f"skins/{skin}", ".png"))
    img[..., 3] = 255
    small = cv2.resize(img, (512, 512), interpolation=cv2.INTER_AREA)
    shown = np.zeros((512, 512), np.uint8)
    for t in base_uv[f[..., 1]]:
        cv2.fillConvexPoly(shown, np.int32(np.c_[t[:, 0] * 512, (1 - t[:, 1]) * 512].round()), 1)
    shown = cv2.dilate(shown, np.ones((7, 7), np.uint8))
    small[shown == 0] = (*small[shown > 0][:, :3].mean(0).astype(int), 255)
    where = put(small, 0, 0, 512, 512)
    for g, tris in ((f[head], 1500), (f[~head], 700)):
        parts.append((*thin(v, g[..., 0], base_uv[g[..., 1]], W, tris), SKIN, where))

    P, N, I, UV, K, n = [], [], [], [], [], 0
    sit, up = pose(joints, SIT), pose(joints, CHEER[cheer])
    low = v[body_faces[..., 0].reshape(-1), 1].min()
    seat = (sit[0] @ np.r_[joints["upperleg01.L"][0], 1])[1]
    for vv, ff, uv, ww, kind, place in parts:
        T = [np.einsum("ij,jkl,il->ik", ww, m, np.c_[vv, np.ones(len(vv))]) for m in (sit, up)]
        T[0][:, 1] += 5.2 - seat  # hips 52 cm above the floor
        T[1][:, 1] -= low
        for t in T:
            t[:, 2] -= joints["neck01"][0][2]
        nn = []
        for t in T:
            c = np.zeros_like(t)
            fn = np.cross(t[ff[:, 1]] - t[ff[:, 0]], t[ff[:, 2]] - t[ff[:, 0]])
            for q in range(3):
                np.add.at(c, ff[:, q], fn)
            # Points split along texture seams must still share a normal.
            _, back = np.unique(vv.round(3), axis=0, return_inverse=True)
            s = np.zeros((back.max() + 1, 3))
            np.add.at(s, back.reshape(-1), c)
            c = s[back.reshape(-1)]
            nn.append(c / np.maximum(np.linalg.norm(c, axis=1, keepdims=True), 1e-9))
        kinds = np.full(len(vv), kind)
        P.append(np.c_[T[0], T[1]] * 0.1)
        N.append(np.c_[nn[0], nn[1]])
        UV.append((place(uv) * [CELL_W, CELL_H] + [k % ACROSS * CELL_W, k // ACROSS * CELL_H]) / [CELL_W * ACROSS, CELL_H * -(-len(PEOPLE) // ACROSS)])
        K.append(kinds)
        I.append(ff + n)
        n += len(vv)
    return np.concatenate(P), np.concatenate(N), np.concatenate(UV), np.concatenate(K), np.concatenate(I), cell


blob, info = b"", []
sheet = np.zeros((CELL_H * -(-len(PEOPLE) // ACROSS), CELL_W * ACROSS, 4), np.uint8)
for k, who in enumerate(PEOPLE):
    p, n, uv, kind, idx, cell = person(k, *who)
    sheet[k // ACROSS * CELL_H:][:CELL_H, k % ACROSS * CELL_W:][:, :CELL_W] = cell
    assert len(p) < 65536 and np.abs(p).max() < 2.6
    part = [np.c_[p[:, :3], np.zeros(len(p))] * 12000, np.c_[p[:, 3:], np.zeros(len(p))] * 12000]
    points, tris = np.hstack(part).round().astype("<i2").tobytes(), idx.astype("<u2").tobytes()
    looks = np.hstack([np.c_[n[:, :3], kind / 127] * 127, np.c_[n[:, 3:], np.zeros(len(n))] * 127]).round().astype("i1").tobytes()
    uvs = (uv * 65535).round().astype("<u2").tobytes()
    info.append({"points": len(p), "index": idx.size, "at": len(blob)})
    blob += points + looks + uvs + tris
    blob += b"\0" * (-len(blob) % 4)
    print(who[1], len(p), "points", len(idx), "triangles; sitting", p[:, 1].min().round(2), p[:, 1].max().round(2), "standing", p[:, 4].min().round(2), p[:, 4].max().round(2))
(OUT / "fans.bin").write_bytes(blob)
(OUT / "fans.json").write_text(json.dumps({"scale": 1 / 12000, "people": info}))
Image.fromarray(sheet).save(OUT / "fans.webp", quality=82, method=6)
print("fans.bin", len(blob) // 1024, "KB, fans.webp", (OUT / "fans.webp").stat().st_size // 1024, "KB")

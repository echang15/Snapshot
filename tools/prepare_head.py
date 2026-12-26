"""Makes tools/head/, the realistic heads build_goalie.py puts in the mask and the helmet.

Only needed to change their features. The source is MakeHuman's public-domain (CC0) model, not a scan of a
particular person: https://github.com/makehumancommunity/makehuman and its "system assets" pack, unzipped.

    python tools/prepare_head.py <folder with base.obj, high-poly.obj/.mhclo and targets in t/> <system assets .zip> [names, or all of them]
"""
import io
import sys
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

SRC, PACK = Path(sys.argv[1]), zipfile.ZipFile(sys.argv[2])
OUT = Path(__file__).resolve().parent / "head"
CROP = (0.636, 0.144, 1.0, 0.824)  # the part of the skin texture that is the head: u0, v0, u1, v1
FOCUS = {"eyebrows-left-down": 0.55, "eyebrows-right-down": 0.55, "eye-left-slit": 0.25, "eye-right-slit": 0.25, "mouth-compression": 0.25}
HEADS = {  # features, skin, eyebrows, eyes
    "goalie": ({"caucasian-male-young": 0.65, "caucasian-male-old": 0.35, "head-square": 0.45, "chin-width-incr": 0.35, "nose-hump-incr": 0.35, **FOCUS},
               "skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png", "eyebrow001", "blue"),
    "teammate": ({"caucasian-male-young": 0.85, "caucasian-male-old": 0.15, "head-oval": 0.4, "chin-prominent-incr": 0.4, "nose-width2-incr": 0.35, **FOCUS},
                 "skins/young_caucasian_male2/young_lightskinned_male_diffuse2.png", "eyebrow010", "brown"),
    "captain": ({"caucasian-male-young": 0.35, "caucasian-male-old": 0.65, "head-rectangular": 0.6, "chin-width-incr": 0.6, "chin-cleft-incr": 0.5, "nose-scale-vert-incr": 0.5, "nose-hump-incr": 0.6, **FOCUS},
                "skins/young_caucasian_male/young_lightskinned_male_diffuse.png", "eyebrow006", "green"),
    "rookie": ({"african-male-young": 1.0, "head-oval": 0.5, "chin-prominent-incr": 0.2, "eyebrows-left-down": 0.3, "eyebrows-right-down": 0.3},
               "skins/young_african_male/young_darkskinned_male_diffuse.png", "eyebrow003", "brown"),
    "veteran": ({"asian-male-young": 0.55, "asian-male-old": 0.45, "head-square": 0.5, "chin-width-incr": 0.3, "eyebrows-left-down": 0.4, "eyebrows-right-down": 0.4, "mouth-compression": 0.2},
                "skins/middleage_asian_male/middleage_lightskinned_male_diffuse2.png", "eyebrow009", "brownlight"),
}


def read_obj(text, group=None):
    v, vt, faces, g = [], [], [], None
    for line in text.splitlines():
        p = line.split()
        if not p:
            continue
        if p[0] == "v":
            v.append(p[1:4])
        elif p[0] == "vt":
            vt.append(p[1:3])
        elif p[0] == "g":
            g = p[1]
        elif p[0] == "f" and (group is None or g == group):
            faces.append([[int(i) - 1 for i in q.split("/")[:2]] for q in p[1:]])
    return np.array(v, float), np.array(vt, float), faces


def fitted(text, v):
    """Where a fitted piece (eyes, eyebrows) lies on the head: per point, three head points, weights and an offset."""
    scale, rows, on = np.ones(3), [], False
    for line in text.splitlines():
        p = line.split()
        if len(p) == 4 and p[0][1:] == "_scale":
            k = "xyz".index(p[0][0])
            scale[k] = abs(v[int(p[1]), k] - v[int(p[2]), k]) / float(p[3])
        elif p[:1] == ["verts"]:
            on = True
        elif on and len(p) == 9:
            rows.append([float(x) for x in p])
        elif on and len(p) == 1 and p[0].isdigit():
            rows.append([int(p[0])] * 3 + [1, 0, 0, 0, 0, 0])
        elif on and rows:
            break
    r = np.array(rows)
    idx, w = r[:, :3].astype(int), r[:, 3:6]
    return idx, w, (v[idx] * w[..., None]).sum(1) + r[:, 6:] * scale


OUT.mkdir(exist_ok=True)
base, vt, faces = read_obj((SRC / "base.obj").read_text(), "body")
faces = [f for f in faces if all(CROP[0] < vt[t][0] and CROP[1] < vt[t][1] < CROP[3] and abs(base[i][0]) < 1 and base[i][1] > base[:, 1].max() - 2.4 for i, t in f)]
crop_uv = lambda uv: (uv - np.array(CROP[:2])) / (np.array(CROP[2:]) - np.array(CROP[:2]))
uv_of = np.zeros((len(base), 2))
for f in faces:
    for i, t in f:
        uv_of[i] = vt[t]
_, eye_uv, eye_faces = read_obj((SRC / "high-poly.obj").read_text())
eye_faces = [f for f in eye_faces if not (np.mean([eye_uv[t] for _, t in f], 0) * [1, -1] + [0, 0.16] > [0.84, 0]).all()]  # not the clear outer layer

for name, (features, skin, brow, eye) in HEADS.items():
    if sys.argv[3:] and name not in sys.argv[3:]:
        continue
    v = base.copy()
    for target, weight in features.items():
        for line in (SRC / "t" / f"{target}.target").read_text().splitlines():
            if line.strip() and not line.startswith("#"):
                i, *d = line.split()
                v[int(i)] += weight * np.array(d, float)
    _, _, eyes = fitted((SRC / "high-poly.mhclo").read_text(errors="ignore"), v)
    centre = np.array([0, eyes[:, 1].mean(), v[[i for f in faces for i, _ in f], 2].max()])  # eye height, tip of the nose
    _, bt, bf = read_obj(PACK.read(f"eyebrows/{brow}/{brow}.obj").decode(errors="ignore"))
    idx, w, _ = fitted(PACK.read(f"eyebrows/{brow}/{brow}.mhclo").decode(errors="ignore"), v)
    tris = lambda fs: np.array([[f[0], f[k], f[k + 1]] for f in fs for k in range(1, len(f) - 1)])
    t, et, bw = tris(faces), tris(eye_faces), tris(bf)
    keep, new = np.unique(t[..., 0], return_inverse=True)
    np.savez_compressed(OUT / f"{name}.npz", v=((v[keep] - centre) * 0.1).astype(np.float32), f=new.reshape(-1, 3), uv=crop_uv(vt[t[..., 1]]).astype(np.float32),
                        eyes=((eyes - centre) * 0.1).astype(np.float32), eye_f=et[..., 0], eye_uv=eye_uv[et[..., 1]].astype(np.float32),
                        brow_from=bt[bw[..., 1]].astype(np.float32), brow_to=crop_uv((uv_of[idx] * w[..., None]).sum(1))[bw[..., 0]].astype(np.float32))
    im = Image.open(io.BytesIO(PACK.read(skin))).convert("RGB")
    W, H = im.size
    im.crop((round(CROP[0] * W), round((1 - CROP[3]) * H), W, round((1 - CROP[1]) * H))).save(OUT / f"{name}_skin.jpg", quality=95)
    Image.open(io.BytesIO(PACK.read(f"eyebrows/{brow}/{brow}.png"))).save(OUT / f"{name}_brow.png")
    Image.open(io.BytesIO(PACK.read(f"eyes/materials/{eye}_eye.png"))).convert("RGB").save(OUT / f"{name}_eye.jpg", quality=92)
    print(name, len(keep), "points, head from", ((v[keep] - centre) * 0.1).min(0).round(3), "to", ((v[keep] - centre) * 0.1).max(0).round(3), "eyes", ((eyes - centre) * 0.1).min(0).round(3), ((eyes - centre) * 0.1).max(0).round(3))
(OUT / "README.txt").write_text("Made by tools/prepare_head.py from MakeHuman's CC0 (public domain) model, skins, eyes and eyebrows.\nhttps://github.com/makehumancommunity/makehuman\nThe faces do not depict a particular person.\n")

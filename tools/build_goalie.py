"""Builds game/assets/goalie.glb: sculpted gear, a cloth-simulated jersey and painted materials.

    pip install bpy scikit-image opencv-python-headless pillow
    python tools/build_goalie.py [part ...]      # no parts = everything

Each piece is a signed distance field (negative inside) turned into a mesh. Axes match the game:
x = shooter's right, y = up, z = toward the shooter. Units are metres.
"""
import json
import subprocess
import sys
from pathlib import Path

import bpy
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from skimage.measure import marching_cubes

ROOT = Path(__file__).resolve().parent.parent
RIG = json.loads(subprocess.run(["node", "--input-type=module", "-e", """
import { poseAt } from './game/sim.js'; import { skeleton, SEWN } from './game/rig.js';
console.log(JSON.stringify(skeleton({ ...poseAt(null, { x: 0, gloveY: 0, blockerY: 0 }, 0), ...SEWN })));"""],
    cwd=ROOT, capture_output=True, text=True, check=True).stdout)
RNG = np.random.default_rng(4)
GREEN, WHITE, GOLD, BLACK = (4, 100, 52), (250, 250, 249), (254, 184, 28), (22, 23, 25)  # the Delaware Knights' colours


# ---- Distance fields. Points are arrays (..., 3).
def V(*a):
    return np.array(a, np.float32)


def length(p):
    return np.sqrt((p ** 2).sum(-1))


def ball(p, c, r):
    """Ellipsoid (approximate distance)."""
    q, r = p - V(*c), V(*np.broadcast_to(r, 3))
    k0, k1 = length(q / r), length(q / r ** 2)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def box(p, c, half, r=0.01):
    q = np.abs(p - V(*c)) - (V(*half) - r)
    return length(np.maximum(q, 0)) + np.minimum(q.max(-1), 0) - r


def tube(p, a, b, r1, r2=None):
    a, b = V(*a), V(*b)
    d = b - a
    u = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    return length(p - a - u[..., None] * d) - (r1 + ((r1 if r2 is None else r2) - r1) * u)


def path(p, pts, r):
    return np.min([tube(p, a, b, r) for a, b in zip(pts, pts[1:])], 0)


def join(a, b, k=0.02):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def cut(a, b, k=0.006):
    return -join(-a, b, k)


def turn(p, c, axis, deg):
    """Rotates space around c, so shapes drawn afterwards appear rotated by deg."""
    a, c = np.radians(-deg), V(*c)
    i, j = {"x": (1, 2), "y": (2, 0), "z": (0, 1)}[axis]
    q = p - c
    out = q.copy()
    out[..., i] = np.cos(a) * q[..., i] - np.sin(a) * q[..., j]
    out[..., j] = np.sin(a) * q[..., i] + np.cos(a) * q[..., j]
    return out + c


# ---- Painting. Lettering uses the first of these fonts the computer has.
FONTS = ["ariblk.ttf", "Arial Black.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"]


def load_font(name):
    try:
        return ImageFont.truetype(name, 200)
    except OSError:
        return None


# A Sheet is a front-projected canvas: colour, height (mm) and roughness.
def noise(shape, cell, octaves=3):
    out, amp = np.zeros(shape, np.float32), 1.0
    for _ in range(octaves):
        g = RNG.normal(0, 1, (max(2, int(shape[0] / cell) + 2), max(2, int(shape[1] / cell) + 2))).astype(np.float32)
        out += amp * cv2.resize(g, shape[::-1], interpolation=cv2.INTER_CUBIC)
        cell, amp = max(cell / 2, 1.5), amp / 2
    return out / 1.75


class Sheet:
    def __init__(self, x0, x1, y0, y1, px=1024, color=WHITE, rough=0.6):
        self.x0, self.x1, self.y0, self.y1 = x0, x1, y0, y1
        self.k = px / max(x1 - x0, y1 - y0)
        self.shape = round((y1 - y0) * self.k), round((x1 - x0) * self.k)
        self.color = np.ones((*self.shape, 3), np.float32) * color
        self.height, self.rough = np.zeros(self.shape, np.float32), np.full(self.shape, rough, np.float32)
        self.detail = np.zeros((*self.shape, 2), np.float32)  # surface tilt from scanned materials
        self.X, self.Y = np.meshgrid(np.linspace(x0, x1, self.shape[1]), np.linspace(y1, y0, self.shape[0]))

    def pts(self, pts):
        return np.array([[(x - self.x0) * self.k, (self.y1 - y) * self.k] for x, y in pts], np.float32)

    def mask(self, poly):
        m = np.zeros((self.shape[0] * 2, self.shape[1] * 2), np.uint8)
        cv2.fillPoly(m, [np.int32(self.pts(poly) * 2 * 16)], 255, cv2.LINE_AA, 4)
        return cv2.resize(m, self.shape[::-1], interpolation=cv2.INTER_AREA).astype(np.float32) / 255

    def fill(self, where, color, raised=0.0, rough=None):
        m = self.mask(where) if not isinstance(where, np.ndarray) else where.astype(np.float32)
        self.color = self.color * (1 - m[..., None]) + np.array(color, np.float32) * m[..., None]
        self.height += raised * m
        if rough is not None:
            self.rough = self.rough * (1 - m) + rough * m
        return m

    def line(self, pts, width, depth=0.0, color=None, alpha=1.0):
        m = np.zeros(self.shape, np.uint8)
        cv2.polylines(m, [np.int32(self.pts(pts) * 16)], False, 255, max(1, round(width * self.k)), cv2.LINE_AA, 4)
        m = m.astype(np.float32) / 255
        self.height += depth * cv2.GaussianBlur(m, (0, 0), max(0.6, width * self.k * 0.35))
        if color is not None:
            self.color = self.color * (1 - alpha * m[..., None]) + np.array(color, np.float32) * alpha * m[..., None]

    def text(self, words, at, height, color, turn=0, slant=0.2, raised=0.4, rough=None, outline=None):
        """Bold lettering centred on `at`, `height` metres tall, turned by `turn` degrees."""
        size = 200
        f = next((f for f in map(load_font, FONTS) if f), None)
        if f is None:
            return
        x0, y0, x1, y1 = f.getbbox(words)
        img = Image.new("L", (x1 - x0 + 80, y1 - y0 + 80))
        ImageDraw.Draw(img).text((40 - x0, 40 - y0), words, 255, f)
        a, (h, w), k = np.array(img), (y1 - y0 + 80, x1 - x0 + 80), height * self.k / (y1 - y0)
        c, n = self.pts([at])[0], np.radians(-turn)
        m = np.array([[np.cos(n), -np.sin(n)], [np.sin(n), np.cos(n)]]) @ np.array([[1, -slant], [0, 1]]) * k
        m = np.concatenate([m, (c - m @ [w / 2, h / 2])[:, None]], 1)
        if outline is not None:
            grown = cv2.dilate(a, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (33, 33)))
            self.fill(cv2.warpAffine(grown, m, self.shape[::-1], flags=cv2.INTER_AREA) / 255.0, outline, raised, rough)
        self.fill(cv2.warpAffine(a, m, self.shape[::-1], flags=cv2.INTER_AREA) / 255.0, color, raised, rough)

    def decal(self, at, height, raised=0.5):
        """The team logo, centred on `at`."""
        a = cv2.imread(str(ROOT / "game" / "assets" / "knights.png"), cv2.IMREAD_UNCHANGED).astype(np.float32)
        k = height * self.k / a.shape[0]
        a[..., :3] *= a[..., 3:] / 255
        a = cv2.resize(a, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
        c = self.pts([at])[0]
        a = cv2.warpAffine(a, np.float32([[1, 0, c[0] - a.shape[1] / 2], [0, 1, c[1] - a.shape[0] / 2]]), self.shape[::-1])
        m = a[..., 3:] / 255
        self.color = self.color * (1 - m) + a[..., 2::-1]
        self.height += raised * m[..., 0]
        self.rough = self.rough * (1 - m[..., 0]) + 0.55 * m[..., 0]

    def seam(self, pts):
        """A sewn joint: a groove with a row of stitches."""
        self.line(pts, 0.003, -1.6, (0, 0, 0), 0.35)
        q = np.array(pts, float)
        for a, b in zip(q, q[1:]):
            n = int(np.hypot(*(b - a)) / 0.007)
            nx, ny = np.array([-(b - a)[1], (b - a)[0]]) / max(np.hypot(*(b - a)), 1e-6) * 0.005
            for i in range(n):
                s = a + (b - a) * (i + 0.2) / n + [nx, ny]
                self.line([s, s + (b - a) / n * 0.6], 0.0012, 0.35)

    def leather(self, grain=0.05, creases=0.5):
        self.height += grain * noise(self.shape, 0.003 * self.k, 2) + creases * noise(self.shape, 0.05 * self.k, 3)
        self.rough += 0.07 * noise(self.shape, 0.03 * self.k)

    def scan(self, name, tile, strength, where=1.0):
        """Adds the surface of a real scanned material (tools/scans), repeating every `tile` metres."""
        img = cv2.imread(str(ROOT / "tools" / "scans" / f"{name}.jpg"))
        n = max(8, round(tile * self.k))
        img = cv2.resize(img, (n, n), interpolation=cv2.INTER_AREA).astype(np.float32) / 127.5 - 1
        reps = [int(np.ceil(v / n)) for v in self.shape]
        img = np.tile(img, (*reps, 1))[:self.shape[0], :self.shape[1]]
        tilt = img[..., [2, 1]] / np.maximum(img[..., :1], 0.2)  # OpenCV order is z, y, x
        tilt -= tilt.mean((0, 1))
        self.detail += tilt * strength * (where[..., None] if isinstance(where, np.ndarray) else where)
        self.rough += np.clip(np.hypot(*np.moveaxis(tilt, -1, 0)) * 0.15 * strength, 0, 0.12)

    def wear(self, marks=60, dirt=0.10):
        """Black puck marks, scuffs and grey grime in the low spots."""
        g = np.clip(noise(self.shape, 0.09 * self.k, 4) * 0.5 + 0.25, 0, 1) * dirt
        self.color = self.color * (1 - g[..., None]) + np.array((92, 88, 82), np.float32) * g[..., None]
        m = np.zeros(self.shape, np.float32)
        for _ in range(marks):
            x, y = RNG.uniform(self.x0, self.x1), RNG.uniform(self.y0, self.y1)
            a, n = RNG.uniform(-0.5, 0.5), RNG.uniform(0.006, 0.030)
            one = np.zeros(self.shape, np.uint8)
            c = self.pts([(x, y)])[0]
            cv2.ellipse(one, (int(c[0]), int(c[1])), (int(n * self.k), max(1, int(RNG.uniform(0.0012, 0.005) * self.k))), np.degrees(a), 0, 360, 255, -1, cv2.LINE_AA)
            m = np.maximum(m, cv2.GaussianBlur(one, (0, 0), 0.0016 * self.k).astype(np.float32) / 255 * RNG.uniform(0.10, 0.5))
        m *= np.clip(noise(self.shape, 0.006 * self.k, 2) * 0.45 + 0.65, 0, 1)  # broken up, as rubber smears are
        self.color = self.color * (1 - m[..., None]) + np.array((34, 34, 38), np.float32) * m[..., None]

    def images(self, name):
        """Blender images: colour, normal and roughness."""
        h = cv2.GaussianBlur(self.height, (0, 0), 0.7) * 0.001 * self.k  # mm -> pixels
        gy, gx = np.gradient(h)
        n = np.stack([-gx + self.detail[..., 0], gy + self.detail[..., 1], np.ones_like(h)], -1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        cavity = np.clip(1 + 0.10 * (self.height - cv2.GaussianBlur(self.height, (0, 0), 0.006 * self.k)), 0.55, 1.12)
        rough = np.clip(self.rough, 0.05, 1)
        orm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
        out = []
        for suffix, a, space in (("color", self.color * cavity[..., None] / 255, "sRGB"), ("normal", n * 0.5 + 0.5, "Non-Color"),
                                 ("rough", orm, "Non-Color")):
            img = bpy.data.images.new(f"{name}_{suffix}", self.shape[1], self.shape[0], alpha=False)
            img.colorspace_settings.name = space
            rgba = np.ones((*self.shape, 4), np.float32)
            rgba[..., :3] = np.clip(a, 0, 1)
            img.pixels.foreach_set(rgba[::-1].ravel())
            img.pack()
            out.append(img)
        return out


def material(name, sheet=None, color=WHITE, rough=0.5, metal=0.0, coat=0.0, shine=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.08
    b.inputs["Specular IOR Level"].default_value = shine  # cloth reflects far less than leather or paint
    if sheet is None:
        b.inputs["Base Color"].default_value = (*((np.array(color) / 255) ** 2.2), 1)
        b.inputs["Roughness"].default_value = rough
        return m
    col, nrm, orm = (t.nodes.new("ShaderNodeTexImage") for _ in range(3))
    col.image, nrm.image, orm.image = sheet.images(name)
    bump, sep = t.nodes.new("ShaderNodeNormalMap"), t.nodes.new("ShaderNodeSeparateColor")
    for a, b_ in ((col.outputs[0], b.inputs["Base Color"]), (nrm.outputs[0], bump.inputs["Color"]), (bump.outputs[0], b.inputs["Normal"]),
                  (orm.outputs[0], sep.inputs[0]), (sep.outputs["Green"], b.inputs["Roughness"])):
        t.links.new(a, b_)
    return m


# ---- Meshes
def to_blender(v):
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def from_blender(v):
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)


def coords(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", a)
    return from_blender(a.reshape(-1, 3))


def surface(name, field, lo, hi, step, mat, sheet=None, tris=None, occlusion=0.05):
    """Meshes a distance field, adds front-projected UVs and soft self-shadowing in the creases."""
    axes = [np.arange(a, b + step, step, dtype=np.float32) for a, b in zip(lo, hi)]
    d = field(np.stack(np.meshgrid(*axes, indexing="ij"), -1))
    v, f, *_ = marching_cubes(d, 0, spacing=(step,) * 3, gradient_direction="ascent")
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(v + V(*lo)).tolist(), [], f.tolist())
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if tris and len(f) > tris:
        apply(ob, "DECIMATE", ratio=tris / len(f))
    finish(ob, mat, sheet, field, occlusion)
    return ob


def apply(ob, kind, **settings):
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new(kind.title(), kind)
    for k, val in settings.items():
        setattr(m, k, val)
    bpy.ops.object.modifier_apply(modifier=m.name)


def finish(ob, mat, sheet=None, field=None, occlusion=0.05, shade=None):
    me, p = ob.data, coords(ob)
    me.shade_smooth()
    me.materials.clear()
    me.materials.append(mat)
    if sheet:
        uv = np.stack([(p[:, 0] - sheet.x0) / (sheet.x1 - sheet.x0), (p[:, 1] - sheet.y0) / (sheet.y1 - sheet.y0)], 1)
        idx = np.empty(len(me.loops), np.int32)
        me.loops.foreach_get("vertex_index", idx)
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", uv[idx].astype(np.float32).ravel())
    if field is not None:
        n = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("normal", n)
        n, occ = from_blender(n.reshape(-1, 3)), 0
        for i, w in ((1, 0.5), (2, 0.3), (3, 0.2)):
            h = occlusion * i / 3
            occ = occ + w * np.clip((h - field(p + n * h)) / h, 0, 1)
        shade = 1 - 0.65 * occ
    if shade is not None:
        rgba = np.ones((len(p), 4), np.float32)
        rgba[:, :3] = shade[:, None]
        layer = me.color_attributes.new("AO", "FLOAT_COLOR", "POINT")
        layer.data.foreach_set("color", rgba.ravel())
        me.color_attributes.active_color = layer


def combine(name, objects):
    """Groups pieces under one named node for the game to move."""
    root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(root)
    for o in objects:
        o.parent = root
    return root


# ---- Gear
def pad(side):
    """Leg pad for the shooter's left (-1) or right (+1). Origin mid-length; toe at -y."""
    s = side  # the outer edge is on this side

    def field(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        bend = -0.35 * np.maximum(y - 0.10, 0) ** 2 + 1.1 * np.maximum(-0.24 - y, 0) ** 2 + 0.018 * np.exp(-((y - 0.14) / 0.09) ** 2)
        q = np.stack([x, y, z - bend], -1)
        q[..., 0] = x * (1 + 0.10 * np.clip(-(y + 0.24) / 0.17, 0, 1) + 0.07 * np.clip((y - 0.2) / 0.2, 0, 1))
        d = box(q, (0, 0, 0), (0.140, 0.408, 0.047), 0.032)
        d = join(d, tube(q, (s * 0.112, -0.36, 0.034), (s * 0.108, 0.355, 0.034), 0.027), 0.012)  # outer roll
        d = join(d, tube(q, (-s * 0.122, -0.33, 0.028), (-s * 0.118, 0.33, 0.028), 0.016), 0.010)  # inner edge
        front = np.clip((q[..., 2]) / 0.03, 0, 1)
        for y0, deep, wide in ((0.115, 0.004, 0.006), (0.175, 0.004, 0.006), (0.235, 0.004, 0.006), (-0.265, 0.005, 0.007)):
            d = d + deep * front * np.exp(-((y - y0 - 0.12 * np.abs(x)) / wide) ** 2)
        calf = tube(p, (0, -0.33, -0.075), (0, 0.27, -0.10), 0.052, 0.075)
        return join(d, calf, 0.03)

    c = Sheet(-0.18, 0.18, -0.45, 0.45, 2048, WHITE, 0.40)
    X = lambda pts: [(s * x, y) for x, y in pts]
    c.fill(X([(0.075, -0.5), (0.2, -0.5), (0.2, 0.5), (0.075, 0.5)]), GREEN, 0, 0.36)
    # A swept panel up the shin with a gold edge, and a green toe.
    c.fill(X([(-0.2, 0.085), (0.08, -0.02), (0.08, -0.30), (0.02, -0.20), (-0.06, -0.07), (-0.2, 0.015)]), GREEN, 0.6, 0.36)
    c.fill(X([(-0.2, 0.002), (-0.066, -0.083), (0.014, -0.213), (0.08, -0.325), (0.08, -0.355), (0.0, -0.225), (-0.078, -0.103), (-0.2, -0.026)]), GOLD, 0.6, 0.36)
    c.fill(X([(-0.2, -0.315), (0.08, -0.365), (0.08, -0.5), (-0.2, -0.5)]), GREEN, 0.6, 0.36)
    c.fill(X([(-0.2, -0.290), (0.08, -0.340), (0.08, -0.352), (-0.2, -0.302)]), GOLD, 0.4, 0.36)
    c.fill(X([(-0.2, 0.345), (0.08, 0.345), (0.08, 0.357), (-0.2, 0.357)]), GOLD, 0.4, 0.36)
    c.text("KNIGHTS", (s * 0.108, 0.02), 0.026, WHITE, 90, 0.15, 0.4, 0.36)
    c.decal((-s * 0.015, 0.292), 0.078)
    for line in ([(-0.2, 0.085), (0.08, -0.02)], [(-0.2, -0.026), (-0.078, -0.103), (0.0, -0.225), (0.08, -0.355)], [(-0.2, -0.290), (0.08, -0.340)],
                 [(0.075, -0.45), (0.075, 0.45)], [(-0.104, -0.45), (-0.104, 0.45)], [(-0.2, 0.345), (0.08, 0.345)]):
        c.seam(X(line))
    for y0 in (0.115, 0.175, 0.235, -0.265):  # shade the breaks between the rolls
        g = np.exp(-((c.Y - y0 - 0.12 * np.abs(c.X)) / 0.006) ** 2)
        c.color *= (1 - 0.30 * g)[..., None]
    c.leather(0.02, 0.35)
    c.scan("leather_white", 0.24, 0.55)
    c.wear(26, 0.012)
    name = "padLeft" if s < 0 else "padRight"
    face = surface(name + "Face", field, (-0.18, -0.45, -0.19), (0.18, 0.45, 0.10), 0.0035, material(name, c, coat=0.12), c, 32000, 0.06)

    straps = lambda p: np.min([box(turn(p, (0, y0, -0.05), "x", 0), (0, y0, -0.085), (0.105, 0.014, 0.075), 0.012) for y0 in (-0.18, 0.02, 0.18)], 0)
    st = surface(name + "Straps", straps, (-0.12, -0.21, -0.18), (0.12, 0.21, 0.0), 0.006, material(name + "Strap", color=BLACK, rough=0.7), None, 3000)
    return combine(name, [face, st])


def skate(side):
    boot = lambda p: join(join(ball(p, (0, 0.062, 0.03), (0.052, 0.045, 0.10)), ball(p, (0, 0.085, -0.10), (0.046, 0.07, 0.07)), 0.05),
                          tube(p, (0, 0.09, -0.11), (0, 0.19, -0.12), 0.048), 0.04)
    cowl = lambda p: cut(box(p, (0, 0.040, -0.02), (0.050, 0.022, 0.145), 0.016), box(p, (0, 0.012, -0.02), (0.2, 0.012, 0.055), 0.01), 0.008)
    blade = lambda p: box(p, (0, 0.012, -0.02), (0.0035, 0.013, 0.150), 0.002)
    n = "skateLeft" if side < 0 else "skateRight"
    lo, hi = (-0.07, -0.01, -0.21), (0.07, 0.25, 0.16)
    return combine(n, [surface(n + "Boot", boot, lo, hi, 0.005, material(n + "Boot", color=(18, 19, 22), rough=0.42), None, 6000),
                       surface(n + "Cowl", cowl, lo, hi, 0.004, material(n + "Cowl", color=(214, 215, 212), rough=0.35, coat=0.3), None, 5000),
                       surface(n + "Steel", blade, lo, hi, 0.0025, material(n + "Steel", color=(205, 208, 212), rough=0.22, metal=1.0), None, 4000)])


def curve(pts, n=12):
    """A smooth closed outline through the points."""
    p = np.array(pts, float)
    a, b, c, d = np.roll(p, 1, 0), p, np.roll(p, -1, 0), np.roll(p, -2, 0)
    t = (np.arange(n) / n)[:, None, None]
    return (0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)).transpose(1, 0, 2).reshape(-1, 2)


def flat(outline, half=0.26, px=1040):
    """Signed distance (negative inside) to a flat outline, as a function of x and y."""
    k = px / (2 * half)
    m = np.zeros((px, px), np.uint8)
    cv2.fillPoly(m, [np.int32((np.array(outline) + half) * k * 16)], 1, cv2.LINE_8, 4)
    far = [cv2.distanceTransform(v, cv2.DIST_L2, 5) for v in (m, 1 - m)]
    d = cv2.GaussianBlur((far[1] - far[0]) / k, (0, 0), 1.5)
    def at(x, y):
        i, j = (np.clip((np.asarray(v, np.float32) + half) * k - 0.5, 0, px - 1) for v in (x, y))
        shape = i.shape
        return cv2.remap(d, i.reshape(shape[0], -1), j.reshape(shape[0], -1), cv2.INTER_LINEAR).reshape(shape)
    return at


def glove():
    """Catching glove, palm to the shooter: thumb on the shooter's left, fingers on the right, a laced web
    between them and a wide cuff over the wrist. Origin at the pocket; q is the glove before it is tilted."""
    TILT = -18
    fingers = curve([(-0.070, -0.090), (0.020, -0.100), (0.098, -0.090), (0.140, -0.048), (0.163, 0.015), (0.160, 0.080), (0.132, 0.132), (0.088, 0.164),
                     (0.040, 0.172), (0.016, 0.160), (0.006, 0.105), (-0.006, 0.050), (-0.030, 0.012), (-0.066, -0.020)])
    thumb = curve([(-0.050, -0.092), (-0.104, -0.088), (-0.140, -0.040), (-0.155, 0.020), (-0.152, 0.078), (-0.128, 0.122), (-0.098, 0.134),
                   (-0.076, 0.116), (-0.066, 0.070), (-0.048, 0.026), (-0.030, -0.020)])
    web = curve([(-0.086, 0.122), (-0.040, 0.150), (0.024, 0.164), (0.020, 0.100), (0.004, 0.030), (-0.030, -0.010), (-0.060, 0.030), (-0.078, 0.080)])
    whole = curve([(-0.050, -0.100), (-0.104, -0.092), (-0.140, -0.040), (-0.155, 0.020), (-0.152, 0.078), (-0.128, 0.122), (-0.090, 0.140), (-0.030, 0.156), (0.036, 0.172),
                   (0.088, 0.164), (0.132, 0.132), (0.160, 0.080), (0.163, 0.015), (0.140, -0.048), (0.098, -0.092), (0.020, -0.104)])
    in_fingers, in_thumb, in_web = flat(fingers), flat(thumb), flat(web)
    cuff = flat([(-0.112, -0.088), (0.092, -0.088), (0.106, -0.182), (0.086, -0.192), (-0.108, -0.192), (-0.124, -0.182)])

    def depth(x, y):
        """How far forward the catching face is: a deep pocket below the web, rising to the rim."""
        far = np.sqrt(((x + 0.012) / 0.150) ** 2 + ((y - 0.052) / 0.150) ** 2)
        return -0.082 + 0.112 * np.clip(far, 0, 1.25) ** 1.8

    def slab(side, z, thick, r):
        """A padded sheet with rounded edges."""
        a, b = side + r, np.abs(z) - (thick - r)
        return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - r

    # The bends across the fingers, and the lines between them, all running out from the pocket.
    between = [((0.046, 0.118), (0.092, 0.176)), ((0.078, 0.070), (0.156, 0.106)), ((0.082, 0.018), (0.172, 0.016))]
    hinge = [(-0.034, -0.012), (0.016, -0.030), (0.070, -0.058), (0.118, -0.086)]  # where it folds shut

    def shell(p):
        q = turn(p, (0, 0, 0), "z", TILT)
        x, y = q[..., 0], q[..., 1]
        z = q[..., 2] - depth(x, y)
        groove = sum(np.exp(-(np.maximum(tube(q * V(1, 1, 0), (*a, 0), (*b, 0), 0), 0) / 0.0055) ** 2) for a, b in between)
        groove = 0.007 * groove + 0.005 * np.exp(-(path(q * V(1, 1, 0), [(*a, 0) for a in hinge], 0) / 0.006) ** 2)
        f = slab(in_fingers(x, y), z, 0.020, 0.017) + groove * (z > 0)
        t = slab(in_thumb(x, y), z - 0.006, 0.023, 0.020)
        d = np.minimum(join(f, t, 0.004), slab(in_web(x, y) - 0.006, z + 0.002, 0.007, 0.005))  # the web, set back a little
        wrist = slab(cuff(x, y), q[..., 2] - 0.012 + 1.5 * x ** 2, 0.017, 0.014)
        d = join(d, wrist, 0.006)
        # The back of the hand and the sleeve's end.
        d = join(d, ball(q, (0.030, -0.020, -0.075), (0.085, 0.105, 0.042)), 0.02)
        return join(d, tube(q, (-0.008, -0.060, -0.060), (-0.012, -0.105, -0.055), 0.060, 0.062), 0.02)

    rim = whole[(whole[:, 1] > -0.078)]
    start = int(np.argmax(np.hypot(*np.diff(rim, axis=0, append=rim[:1]).T)))  # open at the cuff
    rim = np.roll(rim, -start - 1, 0)
    face = lambda xy, up=0.0: np.array([[x, y, depth(x, y) + up] for x, y in np.atleast_2d(xy)])

    def binding(p):
        q = turn(p, (0, 0, 0), "z", TILT)
        return path(q, face(rim * 0.985, 0.012), 0.0075)

    def laces(p):
        q = turn(p, (0, 0, 0), "z", TILT)
        out, mix = [], lambda a, b, u: np.array(a) * (1 - u) + np.array(b) * u
        left, mid, right = ((-0.080, 0.112), (-0.050, 0.022)), ((-0.034, 0.140), (-0.028, 0.012)), ((0.014, 0.150), (-0.006, 0.036))
        for i in range(6):  # zigzags from the strap to the thumb and to the fingers
            u, v = i / 6 + 0.04, (i + 0.5) / 6 + 0.04
            for edge, out_by in ((left, -0.012), (right, 0.012)):
                a, b, c = mix(*edge, u) + [out_by, 0], mix(*mid, v), mix(*edge, u + 1 / 6) + [out_by, 0]
                out += [path(q, face([a, (a + b) / 2, b], 0.014), 0.0032), path(q, face([b, (b + c) / 2, c], 0.014), 0.0032)]
        step = np.r_[0, np.cumsum(np.hypot(*np.diff(rim, axis=0).T))]
        for s in np.arange(0.03, step[-1] - 0.025, 0.026):  # stitched over the binding all the way round
            c = np.array([np.interp(s, step, rim[:, k]) for k in (0, 1)])
            n = c - [0.0, 0.03]
            n /= np.hypot(*n)
            a, b = face([c * 0.985 - n * 0.013, c * 0.985 + n * 0.002], 0.0215)
            b[2] -= 0.004
            out.append(tube(q, a, b, 0.0030))
        return np.min(out, 0)

    c = Sheet(-0.22, 0.22, -0.24, 0.20, 1536, WHITE, 0.45)
    r = np.radians(-TILT)
    qx, qy = np.cos(r) * c.X - np.sin(r) * c.Y, np.sin(r) * c.X + np.cos(r) * c.Y
    back = lambda pts: [(np.cos(r) * x + np.sin(r) * y, -np.sin(r) * x + np.cos(r) * y) for x, y in pts]
    soft = lambda d: np.clip(0.5 - d * c.k, 0, 1).astype(np.float32)
    f, t, w = in_fingers(qx, qy), in_thumb(qx, qy), in_web(qx, qy)
    pocket = np.hypot((qx + 0.012) / 0.092, (qy - 0.036) / 0.100) - 1
    c.fill(soft(f), WHITE, 0.4, 0.45)
    c.fill(soft(np.maximum(f - 0.012, -pocket * 0.095)) * (qy > -0.088), GREEN, 0.5, 0.42)  # finger panels
    c.fill(soft(np.maximum(f, np.abs(pocket * 0.095 - 0.004) - 0.004)), GOLD, 0.4, 0.42)
    c.fill(soft(t), WHITE, 0.5, 0.45)
    c.fill(soft(np.maximum(t - 0.012, qx + 0.098 - 0.18 * np.maximum(-qy, 0))), GREEN, 0.5, 0.42)
    c.fill(soft(np.maximum(t, np.abs(qx + 0.094 - 0.18 * np.maximum(-qy, 0)) - 0.004)), GOLD, 0.4, 0.42)
    c.fill(soft(np.maximum(w - 0.008, np.maximum(-f, -t))), (34, 36, 38), 0.3, 0.5)
    c.fill((qy < -0.089).astype(np.float32), WHITE, 0.4, 0.42)
    c.fill(((qy < -0.112) & (qy > -0.160)).astype(np.float32), GREEN, 0.4, 0.42)
    for y0 in (-0.107, -0.165):
        c.fill((np.abs(qy - y0) < 0.0045).astype(np.float32), GOLD, 0.3, 0.42)
    c.text("KNIGHTS", back([(-0.010, -0.136)])[0], 0.027, WHITE, TILT, 0.15, 0.4, 0.4)
    for l in [hinge, [(-0.2, -0.112), (0.2, -0.112)], [(-0.2, -0.160), (0.2, -0.160)], *[list(b) for b in between]]:
        c.seam(back(l))
    palm = np.exp(-(((qx - 0.004) / 0.062) ** 2 + ((qy - 0.02) / 0.066) ** 2) ** 1.5)  # rubber-stained where pucks land
    c.color *= (1 - (0.30 * palm * np.clip(0.8 + 0.25 * noise(c.shape, 0.02 * c.k, 3), 0, 1.3))[..., None])
    c.leather(0.02, 0.8)
    c.scan("fabric_leather_01", 0.16, 0.5)
    c.wear(16, 0.015)
    lo, hi = (-0.22, -0.24, -0.15), (0.22, 0.20, 0.09)
    return combine("glove", [surface("gloveShell", shell, lo, hi, 0.0028, material("gloveShell", c, shine=0.35), c, 40000, 0.06),
                             surface("gloveBinding", binding, lo, hi, 0.003, material("gloveBinding", color=BLACK, rough=0.42), None, 9000),
                             surface("gloveLaces", laces, lo, hi, 0.0022, material("gloveLaces", color=(238, 238, 234), rough=0.75), None, 16000)])


def blocker():
    """Blocker board with the hand behind it. Origin at the hand."""
    def board(p):
        q = p.copy()
        q[..., 2] = p[..., 2] - 0.035 + 1.6 * np.maximum(p[..., 1] - 0.11, 0) ** 2 + 0.9 * p[..., 0] ** 2
        d = box(q, (0, 0, 0), (0.101, 0.198, 0.021), 0.018)
        return d + 0.004 * np.clip(q[..., 2] / 0.01, 0, 1) * np.exp(-((q[..., 1] + 0.105) / 0.006) ** 2)

    def hand(p):
        d = box(p, (0, -0.005, -0.035), (0.052, 0.065, 0.040), 0.028)
        for i in range(4):
            y = 0.036 - 0.027 * i
            d = join(d, path(p, [(0.045, y, -0.045), (0.066, y - 0.004, -0.010), (0.045, y - 0.006, 0.010)], 0.0135), 0.006)
        return join(d, tube(p, (0, 0.05, -0.045), (0.015, 0.17, -0.055), 0.050, 0.064), 0.03)

    c = Sheet(-0.12, 0.12, -0.21, 0.21, 1536, WHITE, 0.40)
    c.fill([(-0.2, 0.21), (0.2, 0.21), (0.2, 0.06), (-0.2, 0.135)], GREEN, 0.5, 0.42)
    c.fill([(-0.2, 0.125), (0.2, 0.05), (0.2, 0.034), (-0.2, 0.109)], GOLD, 0.5, 0.42)
    c.fill([(-0.2, -0.108), (0.2, -0.108), (0.2, -0.3), (-0.2, -0.3)], GREEN, 0.5, 0.42)
    for l in ([(-0.2, 0.135), (0.2, 0.06)], [(-0.2, 0.109), (0.2, 0.034)], [(-0.2, -0.106), (0.2, -0.106)], [(-0.088, -0.2), (-0.088, 0.2)], [(0.088, -0.2), (0.088, 0.2)]):
        c.seam(l)
    c.text("KNIGHTS", (0, -0.150), 0.021, WHITE, 0, 0.15, 0.4, 0.36)
    c.decal((0, -0.026), 0.120)
    c.leather(0.02, 0.35)
    c.scan("leather_white", 0.24, 0.55)
    c.wear(16, 0.012)
    return combine("blocker", [surface("blockerBoard", board, (-0.12, -0.21, -0.03), (0.12, 0.21, 0.07), 0.003, material("blockerBoard", c, coat=0.12), c, 22000),
                               surface("blockerHand", hand, (-0.09, -0.09, -0.14), (0.10, 0.25, 0.04), 0.004, material("blockerHand", color=(24, 27, 36), rough=0.6), None, 9000)])


def stick():
    """Goalie stick. Origin at the heel on the ice; shaft rises along +y, blade runs along +x before the lie angle."""
    def shaft(p):
        d = box(p, (0, 0.36, 0), (0.0445, 0.32, 0.0125), 0.007)  # paddle
        d = join(d, box(p, (0, 0.70, 0), (0.024, 0.10, 0.0125), 0.007), 0.05)
        return join(d, box(p, (0, 1.05, 0), (0.0155, 0.33, 0.0115), 0.005), 0.012)

    c = Sheet(-0.08, 0.08, 0.0, 1.42, 2048, (244, 244, 241), 0.30)
    c.fill([(-0.1, 0.17), (0.1, 0.25), (0.1, 0.42), (-0.1, 0.34)], GREEN, 0, 0.32)
    c.fill([(-0.1, 0.355), (0.1, 0.435), (0.1, 0.46), (-0.1, 0.38)], GOLD, 0, 0.32)
    c.text("KNIGHTS", (0, 0.545), 0.034, GREEN, 90, 0.15, 0.0, 0.3)
    c.fill([(-0.1, 0.66), (0.1, 0.66), (0.1, 0.80), (-0.1, 0.80)], (28, 28, 30), 0.4, 0.85)
    for i in range(16):
        c.line([(-0.1, 1.24 + i * 0.011), (0.1, 1.25 + i * 0.011)], 0.0025, -0.5)
    c.fill([(-0.1, 1.24), (0.1, 1.25), (0.1, 1.5), (-0.1, 1.5)], (224, 223, 218), 0.3, 0.85)
    c.wear(26, 0.015)
    return combine("stick", [surface("stickShaft", shaft, (-0.06, 0.02, -0.03), (0.06, 1.41, 0.03), 0.003, material("stickShaft", c, coat=0.3), c, 12000)])


def blade():
    """Taped blade. Origin at the heel end, running along +x with a curve toward the shooter."""
    def field(p):
        q = p.copy()
        q[..., 2] = p[..., 2] - 0.30 * np.maximum(p[..., 0] - 0.10, 0) ** 2
        d = box(q, (0.180, 0.041, 0), (0.200, 0.041, 0.0125), 0.010)
        toe = length((q[..., :2] - np.array([0.315, 0.022], np.float32)) * np.array([1, 1.0], np.float32)) - 0.064
        d = np.maximum(d, np.where(q[..., 0] > 0.315, toe, -1))  # rounded toe
        d = np.maximum(d, np.where(q[..., 0] < 0.03, (0.006 - q[..., 1]) + 0.25 * (0.03 - q[..., 0]), -1))  # rockered heel
        return d - 0.0009 * np.sin((q[..., 0] - q[..., 1] * 0.18) * 2 * np.pi / 0.024)  # overlapping tape

    c = Sheet(-0.04, 0.42, -0.02, 0.11, 1024, (44, 44, 47), 0.82)
    for i in range(16):
        x = 0.0 + i * 0.026
        c.line([(x, -0.02), (x + 0.012, 0.11)], 0.0020, 0.8, (92, 92, 96), 0.55)
    c.height += 0.12 * noise(c.shape, 3, 2)
    snow = np.clip(1.2 - (c.Y / 0.022), 0, 1) * np.clip(noise(c.shape, 14, 3) * 0.5 + 0.45, 0, 1)
    c.color = c.color * (1 - snow[..., None] * 0.7) + 205 * 0.7 * snow[..., None]
    return combine("blade", [surface("bladeTape", field, (-0.04, -0.01, -0.03), (0.41, 0.10, 0.07), 0.003, material("bladeTape", c), c, 12000)])


def person(name, at, hair, stubble, seed, beard=0.0, temples=False, flow=False):
    """A realistic head (tools/head, made by prepare_head.py) with the middle of its eyes at `at`.
    beard: 0 to 1, how full. temples: short hair at the sides and nape. flow: long hair out of the back of the helmet."""
    d, folder, rng = np.load(ROOT / "tools" / "head" / f"{name}.npz"), ROOT / "tools" / "head", np.random.default_rng(seed)
    at = np.array(at, np.float32) + [0, 0, 0.088]  # stored relative to the tip of the nose
    skin = cv2.resize(cv2.imread(str(folder / f"{name}_skin.jpg")), None, fx=2, fy=2, interpolation=cv2.INTER_LANCZOS4)[..., ::-1].astype(np.float32)
    H, W = skin.shape[:2]
    pix = lambda uv: np.stack([uv[..., 0] * W, (1 - uv[..., 1]) * H], -1).astype(np.float32)
    c = Sheet(0, W / 7000, 0, H / 7000, max(W, H), rough=0.5)  # about 7 pixels per millimetre
    c.shape, c.k, c.color = (H, W), 7000, skin
    c.height, c.rough, c.detail = np.zeros((H, W), np.float32), np.full((H, W), 0.47, np.float32), np.zeros((H, W, 2), np.float32)

    # Where on the face each pixel lies, so that things can be painted by position.
    place, corners = np.zeros((H, W, 3), np.float32), pix(d["uv"])
    for tri, q in zip(d["v"][d["f"]], corners):
        cv2.fillConvexPoly(place, np.int32(q.round()), tri.mean(0).tolist())
    x, y, z = np.moveaxis(cv2.GaussianBlur(place, (0, 0), 9), -1, 0)
    step = lambda a, lo, hi: np.clip((a - lo) / (hi - lo), 0, 1)
    side = np.abs(x)

    # Eyebrows, carried over from their own texture.
    brow = cv2.cvtColor(cv2.imread(str(folder / f"{name}_brow.png"), cv2.IMREAD_UNCHANGED), cv2.COLOR_BGRA2RGBA).astype(np.float32)
    hairs, bh, bw = np.zeros((H, W), np.float32), *brow.shape[:2]
    for q0, q1 in zip(d["brow_from"], d["brow_to"]):
        q0, q1 = np.stack([q0[:, 0] * bw, (1 - q0[:, 1]) * bh], -1).astype(np.float32), pix(q1)
        lo, hi = np.floor(q1.min(0)).astype(int) - 1, np.ceil(q1.max(0)).astype(int) + 2
        lo, hi = np.maximum(lo, 0), np.minimum(hi, (W, H))
        if (hi <= lo).any() or abs(np.linalg.det(np.c_[q0, np.ones(3)])) < 1e-3:
            continue
        size, hole = tuple(int(n) for n in hi - lo), np.zeros((hi - lo)[::-1], np.uint8)
        cv2.fillConvexPoly(hole, np.int32((q1 - lo).round()), 1)
        part = cv2.warpAffine(brow[..., 3], cv2.getAffineTransform(q0, np.float32(q1 - lo)), size)
        view = hairs[lo[1]:hi[1], lo[0]:hi[0]]
        view[hole > 0] = part[hole > 0]
    m = np.clip(hairs / 255 * 1.1, 0, 0.92)[..., None]
    c.color = c.color * (1 - m) + np.array(hair, np.float32) * m
    c.height += 0.25 * m[..., 0]

    # Stubble: a blue-grey shadow under the skin, then thousands of short hairs. Not on the lips.
    r, g, b = np.moveaxis(cv2.GaussianBlur(skin, (0, 0), 5), -1, 0)
    lips = np.clip((r - g - 62) / 25, 0, 1) * (side < 0.034) * (z > -0.045)
    jaw = step(y, -0.040 - 0.004, -0.053) * step(side, 0.0, 0.001)
    cheek = step(y, -0.012 - 0.75 * np.maximum(0.066 - side, 0), -0.030 - 0.75 * np.maximum(0.066 - side, 0))
    grows = np.maximum(jaw * step(y, -0.034, -0.046), cheek) * step(z, -0.108, -0.088) * step(y, -0.150, -0.118) * (1 - lips) * (place[..., 2] != 0)
    grows = cv2.GaussianBlur(np.float32(grows), (0, 0), 7) * stubble
    c.color = c.color * (1 - 0.30 * grows[..., None]) + np.array((62, 62, 66), np.float32) * 0.30 * grows[..., None]
    ink = np.zeros((H, W), np.uint8)
    pts = rng.uniform((0, 0), (W, H), (420000, 2))
    for px, py in pts[rng.random(len(pts)) < grows[pts[:, 1].astype(int), pts[:, 0].astype(int)]]:
        t, n = rng.normal(0.0, 0.35), rng.uniform(1.5, 4.5)  # the texture lies on its side: down the face is to the right
        cv2.line(ink, (int(px), int(py)), (int(px + np.cos(t) * n), int(py + np.sin(t) * n)), int(rng.uniform(50, 150)), 1, cv2.LINE_AA)
    m = ink.astype(np.float32)[..., None] / 255
    c.color = c.color * (1 - m) + np.array(hair, np.float32) * 0.8 * m
    c.height += 0.10 * m[..., 0]

    # A beard, and the hair that shows below a helmet: many more and longer hairs, over darkened skin.
    top = -0.036 - 0.62 * np.maximum(0.062 - side, 0) * (side > 0.026) + 0.004 * noise((H, W), 60, 3)  # the line across the cheek, never quite straight
    lip = step(y, -0.036, -0.044) * step(side, 0.034, 0.026)  # moustache
    chops = step(y, top + 0.004, top - 0.016) * step(side, 0.018, 0.032)
    chin = step(y, -0.066, -0.076)
    full = np.clip(np.maximum.reduce([lip, chops, chin, step(side, 0.060, 0.068) * step(y, 0.0, -0.02)]), 0, 1)
    full = cv2.GaussianBlur(np.float32(full * step(z, -0.112, -0.096) * step(y, -0.150, -0.125) * (1 - lips)), (0, 0), 14) * beard * np.clip(0.85 + 0.18 * noise((H, W), 26, 2), 0.3, 1)
    if temples:
        shorn = step(y, -0.030, -0.018) * step(z, -0.082, -0.094) + step(z, -0.150, -0.165) * step(y, -0.110, -0.090)
        full = np.maximum(full, cv2.GaussianBlur(np.float32(np.clip(shorn, 0, 1) * (place[..., 2] != 0)), (0, 0), 7) * 0.9)
    if full.max() > 0:
        c.color = c.color * (1 - 0.45 * full[..., None]) + np.array(hair, np.float32) * 0.8 * 0.45 * full[..., None]
        for shade in (0.55, 0.9, 1.25, 1.7):
            ink = np.zeros((H, W), np.uint8)
            pts = rng.uniform((0, 0), (W, H), (260000, 2))
            for px, py in pts[rng.random(len(pts)) < full[pts[:, 1].astype(int), pts[:, 0].astype(int)] * 0.8]:
                t, n = rng.normal(0.0, 0.38), rng.uniform(9, 24)
                cv2.line(ink, (int(px), int(py)), (int(px + np.cos(t) * n), int(py + np.sin(t) * n)), int(rng.uniform(90, 230)), 1, cv2.LINE_AA)
            m = ink.astype(np.float32)[..., None] / 255 * np.minimum(1, full[..., None] * 2)
            c.color = c.color * (1 - m) + np.minimum(np.array(hair, np.float32) * shade, 255) * m
            c.height += 0.22 * m[..., 0]
        c.rough += 0.20 * full

    # Skin relief: wrinkles and pores from the photograph, finer pores than it holds, and a shinier nose and brow.
    light = skin.mean(-1)
    c.height += np.clip(cv2.GaussianBlur(light, (0, 0), 1.5) - cv2.GaussianBlur(light, (0, 0), 9), -14, 14) * 0.010
    c.height -= 0.035 * np.clip(noise((H, W), 5, 2), 0, 2)
    c.color *= (1 + 0.022 * noise((H, W), 60, 3))[..., None]
    c.rough -= 0.10 * np.exp(-(side / 0.016) ** 2) * step(y, -0.045, -0.03) + 0.14 * lips
    c.rough += 0.12 * grows

    def mesh(part, v, f, uv, mat, field=None):
        me = bpy.data.meshes.new(part)
        me.from_pydata(to_blender(v + at).tolist(), [], f.tolist())
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.reshape(-1))
        ob = bpy.data.objects.new(part, me)
        bpy.context.collection.objects.link(ob)
        finish(ob, mat, shade=field)
        return ob

    v = d["v"]
    head = mesh(name + "Head", v, d["f"], d["uv"], material(name + "HeadSkin", c, shine=0.45))
    apply(head, "SUBSURF", levels=1, render_levels=1)
    e = Sheet(0, 1, 0, 1, 1024, rough=0.06)
    e.color = cv2.resize(cv2.imread(str(folder / f"{name}_eye.jpg")), (1024, 1024))[..., ::-1].astype(np.float32) * 0.86
    e.color = (e.color * 0.5 + e.color.mean(-1, keepdims=True) * 0.5) * np.array((1.0, 0.97, 0.93), np.float32)  # eyes are greyer than the texture
    # The lids shade the top of the eyeball.
    ey = d["eyes"]
    mid = (ey[:, 1].min() + ey[:, 1].max()) / 2
    eyes = mesh(name + "Eyes", ey, d["eye_f"], d["eye_uv"], material(name + "Eyes", e, coat=1.0, shine=0.5), 1 - 0.55 * np.clip((ey[:, 1] - mid) / 0.007, 0, 1))
    tone = skin[int(H * 0.45):int(H * 0.55), int(W * 0.80):int(W * 0.95)].mean((0, 1))
    low = at + [0, -0.075, -0.125]
    neck = surface(name + "Neck", lambda p: tube(p, low, low + np.array([0, -0.10, -0.02]), 0.054, 0.060), tuple(low - [0.08, 0.17, 0.09]), tuple(low + [0.08, 0.07, 0.08]), 0.006, material(name + "NeckSkin", color=tone, rough=0.5), None, 3000)
    parts = [head, eyes, neck]
    if flow:
        locks = []
        for a in np.linspace(-1.15, 1.15, 26):
            r0, drop, kick = rng.uniform(0.076, 0.090), rng.uniform(0.050, 0.085), rng.uniform(0.012, 0.034)
            o = at + [np.sin(a) * r0, -0.040, -0.112 - np.cos(a) * r0 * 0.85]
            out = np.array([np.sin(a), 0, -np.cos(a)])
            locks.append([tuple(o + out * kick * u ** 2 + [0.006 * np.sin(5 * u + a * 9), -drop * u, 0]) for u in np.linspace(0, 1, 6)])
        strand = lambda p: np.min([path(p, k, 0.0072) for k in locks], 0) + 0.0012 * np.sin(p[..., 0] * 1900 + 40 * p[..., 1])
        parts.append(surface(name + "Hair", strand, tuple(at + [-0.14, -0.16, -0.27]), tuple(at + [0.14, 0.0, -0.09]), 0.0028, material(name + "Hair", color=hair, rough=0.42, shine=0.5), None, 16000))
    return parts


def faces():
    """More heads for the skater, to swap for the teammate's. game/avatar.js picks one by name."""
    at = (0, 1.614, 0.030)
    return combine("faces", [*person("captain", at, (84, 55, 36), 0.5, 3, beard=1.0, temples=True, flow=True),
                             *person("rookie", at, (18, 14, 13), 0.35, 4, beard=0.10, temples=True),
                             *person("veteran", at, (24, 20, 20), 0.9, 5, beard=0.30, temples=True)])


def mask():
    """Mask, cage and the face behind it. Origin at the head joint."""
    front = lambda x, y, lift=0.0: np.sqrt(np.maximum(1 - (x / (0.113 + lift)) ** 2 - ((y - 0.004) / (0.150 + lift)) ** 2, 0.02)) * (0.128 + lift)

    def solid(p, grow=0.0):
        d = ball(p, (0, 0.012, -0.018), np.array([0.112, 0.142, 0.140]) + grow)
        d = join(d, ball(p, (0, -0.082, 0.030), np.array([0.072, 0.062, 0.088]) + grow), 0.06)  # chin
        return join(d, ball(p, (0, 0.075, 0.035), np.array([0.075, 0.060, 0.080]) + grow), 0.05)

    def shell(p):
        x, y = p[..., 0], p[..., 1]
        d = np.maximum(solid(p), -solid(p, -0.007))
        eye = box(np.stack([x * (1 - 1.0 * (y - 0.012)), y - 0.012, 0 * x], -1), (0, 0, 0), (0.079, 0.052, 1), 0.030)
        d = cut(d, np.maximum(eye, -p[..., 2] + 0.02), 0.004)
        d = np.maximum(d, -(p[..., 1] + 0.125 + 0.25 * np.maximum(-p[..., 2], 0)))
        lip = np.abs(eye) - 0.007  # raised rim around the opening
        d = np.where((p[..., 2] > 0.02), d - 0.0035 * np.exp(-(lip / 0.004) ** 2), d)
        for s in (-1, 1):  # vents and sculpted ridges
            d = d - 0.0035 * np.exp(-((x - s * (0.030 + 0.35 * np.maximum(y - 0.07, 0))) / 0.006) ** 2) * (y > 0.072) * (p[..., 2] > 0)
            for i in range(3):
                d = cut(d, tube(p, (s * 0.030, -0.088 - i * 0.012, 0.05), (s * 0.050, -0.080 - i * 0.012, 0.2), 0.0038), 0.002)
        return d

    def cage(p):
        bars = []
        for y in (-0.036, -0.012, 0.010, 0.050):  # cat-eye: nothing crosses his eyes
            w = 0.082 - 0.9 * max(0, abs(y - 0.005) - 0.02) ** 1.2
            xs = np.linspace(-w, w, 12)
            bars.append(path(p, np.stack([xs, y + 0.18 * xs ** 2 * (-1 if y > 0 else 1), front(xs, np.full(12, y)) + 0.010], 1), 0.0026))
        for x in (-0.062, -0.009, 0.009, 0.062):
            ys = np.linspace(-0.044, 0.066, 9)
            bars.append(path(p, np.stack([x * (1 - 1.2 * (ys - 0.012)), ys, front(np.full(9, x), ys) + 0.013], 1), 0.0026))
        t = np.linspace(0, 2 * np.pi, 40)
        ex, ey = 0.083 * np.sign(np.cos(t)) * np.abs(np.cos(t)) ** 0.6, 0.012 + 0.056 * np.sign(np.sin(t)) * np.abs(np.sin(t)) ** 0.6
        bars.append(path(p, np.stack([ex, ey, front(ex, ey) + 0.006], 1), 0.0034))
        return np.min(bars, 0)

    c = Sheet(-0.14, 0.14, -0.17, 0.18, 1024, GREEN, 0.30)
    for s in (-1, 1):
        X = lambda pts: [(s * x, y) for x, y in pts]
        c.fill(X([(0.012, 0.2), (0.034, 0.2), (0.030, 0.075), (0.098, 0.030), (0.105, 0.052), (0.052, 0.090), (0.055, 0.2)]), WHITE, 0.1)
        c.fill(X([(0.060, 0.2), (0.058, 0.095), (0.112, 0.060), (0.116, 0.074), (0.070, 0.104), (0.072, 0.2)]), GOLD, 0.1)
        c.fill(X([(0.0, -0.060), (0.06, -0.050), (0.108, 0.0), (0.112, -0.028), (0.066, -0.078), (0.0, -0.088)]), WHITE, 0.1)
        c.fill(X([(0.0, -0.094), (0.064, -0.084), (0.112, -0.036), (0.112, -0.050), (0.066, -0.098), (0.0, -0.108)]), GOLD, 0.1)
    # Airbrushed: the green lightens toward the brow, with metal flake and gold pinstripes.
    base = np.clip(1 - np.abs(c.color - np.array(GREEN)).sum(-1) / 60, 0, 1)
    glow = np.exp(-((c.Y - 0.10) / 0.06) ** 2) + 0.7 * np.exp(-((np.abs(c.X) - 0.10) / 0.03) ** 2) * np.exp(-((c.Y + 0.01) / 0.05) ** 2)
    c.color = c.color + (base * glow)[..., None] * np.array((26, 84, 30), np.float32)
    c.color = c.color + (base * 16 * np.clip(noise(c.shape, 2, 1), 0, 2))[..., None] * np.array((0.8, 1.1, 0.6), np.float32)
    c.text("29", (0, 0.128), 0.026, WHITE, 0, 0.1, 0.0, 0.3)
    c.wear(12, 0.0)

    lo, hi = (-0.135, -0.165, -0.175), (0.135, 0.175, 0.165)
    padding = lambda p: np.maximum(np.maximum(solid(p, -0.0075), -solid(p, -0.022)), p[..., 2] - 0.045)
    return combine("mask", [surface("maskShell", shell, lo, hi, 0.0027, material("maskShell", c, coat=1.0), c, 36000, 0.03),
                            surface("maskCage", cage, (-0.1, -0.06, 0.02), (0.1, 0.09, 0.165), 0.0016, material("maskCage", color=(214, 217, 220), rough=0.18, metal=1.0), None, 17000),
                            surface("maskPadding", padding, lo, hi, 0.005, material("maskPadding", color=(16, 17, 20), rough=0.95), None, 9000),
                            *person("goalie", (0, 0.029, 0.012), (46, 33, 25), 0.75, 1)])


def pants():
    """A waist and two thighs, so the legs can fold into the butterfly. Built along y."""
    c = Sheet(-0.3, 0.3, -0.3, 0.3, 1024, BLACK, 0.55)
    c.height += 1.6 * noise(c.shape, 0.035 * c.k, 4) + 0.1 * noise(c.shape, 2, 1)
    m = material("pantsNylon", c, shine=0.25)

    def rumple(p):
        return 0.006 * np.sin(p[..., 1] * 60 + 9 * np.sin(p[..., 0] * 22 + 2) + 5 * np.sin(p[..., 2] * 17))

    thigh = lambda p: tube(p, (0, -0.10, 0), (0, 0.11, 0), 0.110, 0.114) + rumple(p) * 0.7
    waist = lambda p: join(ball(p, (0, 0.0, -0.040), (0.235, 0.140, 0.125)), ball(p, (0, 0.10, -0.040), (0.205, 0.10, 0.105)), 0.05) + rumple(p)
    out = [combine("waist", [surface("waistNylon", waist, (-0.32, -0.19, -0.23), (0.32, 0.24, 0.20), 0.007, m, c, 14000)])]
    for n in ("thighLeft", "thighRight"):
        out.append(combine(n, [surface(n + "Nylon", thigh, (-0.17, -0.25, -0.17), (0.17, 0.28, 0.17), 0.007, m, c, 9000)]))
    return out


# ---- Sweaters: hung on a padded body and simulated as cloth
def hang(name, body, gone, held, lo, hi):
    """A sweater: cloth a little larger than `body`, open where `gone`, fixed where `held`, and settled under gravity."""
    import bmesh
    p, quads = quad_surface(lambda q: body(q, 0.017), lo, hi, 0.0115)
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(p).tolist(), [], quads.tolist())
    cloth = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(cloth)
    bm = bmesh.new()
    bm.from_mesh(cloth.data)
    cut_away = gone(coords(cloth))
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.flatnonzero(cut_away)], context="VERTS")
    loose = max((c for c in components(bm)), key=len)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in loose], context="VERTS")
    bm.to_mesh(cloth.data)
    bm.free()
    rest = coords(cloth)
    draped = drape(cloth, rest, held(rest), lambda p: body(p.astype(np.float32), 0.004))
    cloth.data.vertices.foreach_set("co", to_blender(draped).astype(np.float32).ravel())
    cloth.data.update()
    moved = np.linalg.norm(draped - rest, axis=1)
    print(f"{name}: {len(rest)} points, settled {moved.mean() * 100:.1f} cm on average, {moved.max() * 100:.1f} cm at most")
    if not np.isfinite(moved).all() or moved.max() > 0.2:
        raise SystemExit("The cloth simulation blew up")
    apply(cloth, "SUBSURF", levels=1, render_levels=1)
    return cloth


def jersey():
    neck, hip = np.array(RIG["neck"]), np.array(RIG["hip"])
    arms = [(RIG[h], s) for h, s in (("blocker", -1), ("glove", 1))]
    mid, HEM = (neck + hip) / 2, 0.225

    def body(p, grow=0.0):
        # Broad athletic chest protector tapering into a trim goalie waist (not wider at the hem than the chest).
        d = join(ball(p, mid + [0, 0.095, 0.015], (0.228, 0.205, 0.135)), ball(p, mid + [0, -0.130, -0.055], (0.242, 0.225, 0.145)), 0.06)
        for a, s in arms:
            d = join(d, ball(p, np.array(a["shoulder"]) + [s * 0.0, 0.012, 0.005], (0.092, 0.080, 0.090)), 0.05)
            d = join(d, tube(p, a["shoulder"], a["elbow"], 0.070, 0.062), 0.03)
            e, w = np.array(a["elbow"]), np.array(a["wrist"])
            d = join(d, tube(p, e, e + (w - e) * 0.80, 0.060, 0.050), 0.02)
        return join(d, tube(p, neck - [0, 0.03, 0.02], neck + [0, 0.10, 0.02], 0.062), 0.04) - grow

    lo, hi = (-0.74, 0.44, -0.42), (0.78, 1.32, 0.28)
    def gone(p):
        out = (p[:, 1] < mid[1] - HEM) | ((p[:, 1] > neck[1] + 0.052 + 0.10 * (-p[:, 2])) & (np.abs(p[:, 0]) < 0.17))
        for a, s in arms:
            e, w = np.array(a["elbow"]), np.array(a["wrist"])
            out |= ((p - e) @ (w - e) / ((w - e) @ (w - e)) > 0.76) & (np.linalg.norm(p - w, axis=1) < 0.17)
        return out

    def held(p):
        out = np.clip(1 - (neck[1] + 0.05 - p[:, 1]) / 0.03, 0, 1) * (np.abs(p[:, 0]) < 0.17)
        for a, s in arms:  # the cuffs tuck into the gloves
            e, w = np.array(a["elbow"]), np.array(a["wrist"])
            u = (p - e) @ (w - e) / ((w - e) @ (w - e))
            out = np.maximum(out, np.clip((u - 0.70) / 0.04, 0, 1) * (np.linalg.norm(p - w, axis=1) < 0.18))
        return out

    cloth = hang("jersey", body, gone, held, lo, hi)
    c = Sheet(-0.79, 0.79, 0.44, 1.29, 3072, GREEN, 0.80)
    hem = mid[1] - HEM
    curve = c.Y - 0.25 * c.X ** 2 - hem  # the stripes round the hem dip in the middle
    trunk = np.abs(c.X) < 0.32
    for lo_, hi_, col in ((-1, 0.030, BLACK), (0.030, 0.056, WHITE), (0.056, 0.082, GOLD), (0.082, 0.120, BLACK)):
        c.fill((curve > lo_) & (curve <= hi_) & trunk, col, 0.3)
    for s in (-1, 1):  # black shoulder yoke with a gold edge
        top = neck[1] - 0.005
        yoke = lambda d: [(s * 0.02, top + 0.2), (s * 0.075, top - 0.010 - d), (s * 0.16, top - 0.050 - d), (s * 0.262 + s * d, top - 0.088 - d), (s * 0.40, top + 0.2)]
        c.fill(yoke(0.014), GOLD, 0.3)
        c.fill(yoke(0.0), BLACK, 0.3)
        c.seam(yoke(0.014)[1:4])
    for a, s in arms:  # the number on each upper arm, then forearm stripes
        sh, el, w = (np.array(a[k])[:2] for k in ("shoulder", "elbow", "wrist"))
        d = (el - sh) / np.linalg.norm(el - sh)
        c.text("29", sh + (el - sh) * 0.80, 0.062, WHITE, np.degrees(np.arctan2(d[1], d[0])) + 90, 0, 0.6, 0.6, BLACK)
        d = (w - el) / np.linalg.norm(w - el)
        q = np.array([-d[1], d[0]]) * 0.14
        for u, h, col in ((0.075, 0.034, BLACK), (0.109, 0.022, GOLD), (0.131, 0.030, WHITE)):
            o = el + d * u
            c.fill([o - q, o + q, o + q + d * h, o - q + d * h], col, 0.3)
    c.decal((0.008, mid[1] + 0.040), 0.275, 0.9)
    c.scan("waffle_pique_cotton", 0.14, 0.8)
    c.color *= (1 + 0.035 * noise(c.shape, 0.06 * c.k, 3))[..., None]

    p = coords(cloth)
    shade = creases(cloth, p)
    finish(cloth, material("jerseyKnit", c, shine=0.22), c, shade=shade)
    cloth.vertex_groups.clear()
    skin(cloth, p, arms, neck, hip)
    return cloth


def quad_surface(field, lo, hi, step):
    """An even grid of quads over a distance field (surface nets): one point per cell the surface crosses."""
    axes = [np.arange(a, b + step, step, dtype=np.float32) for a, b in zip(lo, hi)]
    d = field(np.stack(np.meshgrid(*axes, indexing="ij"), -1))
    n = np.array(d.shape) - 1
    corners = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    val = np.stack([d[i:n[0] + i, j:n[1] + j, k:n[2] + k] for i, j, k in corners], -1)
    crossed = (val.min(-1) < 0) & (val.max(-1) >= 0)
    index = np.full(crossed.shape, -1)
    index[crossed] = np.arange(crossed.sum())
    cells = np.argwhere(crossed)
    v = np.array(lo) + (cells + 0.5) * step
    for _ in range(4):  # slide the points onto the surface
        q, h = v.astype(np.float32), 0.002
        g = np.stack([field(q + np.float32(h * np.eye(3)[k])) - field(q - np.float32(h * np.eye(3)[k])) for k in range(3)], 1) / (2 * h)
        v = v - g * (field(q) / np.maximum((g ** 2).sum(1), 0.2))[:, None]
    quads = []
    for ax in range(3):  # each grid edge that changes sign makes one quad from the four cells around it
        u, w = [(1, 2), (2, 0), (0, 1)][ax]
        a, b = np.take(d, range(n[ax]), ax) < 0, np.take(d, range(1, n[ax] + 1), ax) < 0
        for e, flip in ((np.argwhere(a & ~b), False), (np.argwhere(~a & b), True)):
            e = e[(e[:, u] > 0) & (e[:, w] > 0) & (e[:, u] < n[u]) & (e[:, w] < n[w])]
            du, dw = np.eye(3, dtype=int)[u], np.eye(3, dtype=int)[w]
            ring = [e - du - dw, e - dw, e, e - du]
            f = np.stack([index[tuple(c.T)] for c in ring], 1)
            quads.append(f[:, ::-1] if flip else f)
    return v, np.concatenate(quads)


def collar():
    """Knit collar and neck guard. Built around the neck joint; moves with the chest."""
    ring = [(0.128 * np.cos(t), 0.040 + 0.012 * np.cos(2 * t) - 0.030 * max(0, np.sin(t)) , -0.012 + 0.098 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 40)]
    knit = lambda p: path(p, ring, 0.0105)
    guard = lambda p: join(ball(p, (0, 0.032, -0.015), (0.108, 0.055, 0.085)), tube(p, (0, 0.03, -0.02), (0, 0.105, 0.0), 0.068, 0.060), 0.02)
    lo, hi = (-0.16, -0.05, -0.14), (0.16, 0.21, 0.12)
    c = Sheet(-0.16, 0.16, -0.05, 0.21, 512, (18, 19, 23), 0.8)
    for i in range(9):  # quilted neck guard
        c.line([(-0.16, -0.02 + i * 0.022), (0.16, -0.02 + i * 0.022)], 0.003, -1.0)
    return combine("collar", [surface("collarKnit", knit, lo, hi, 0.004, material("collarKnit", color=BLACK, rough=0.9, shine=0.2), None, 7000),
                              surface("collarGuard", guard, lo, hi, 0.005, material("collarGuard", c), c, 7000)])


def skater():
    """Net-front teammate, seen from the front, in the black sweater. game/avatar.js adds his
    number and recolours him for other players. Origin between his feet; matches SKATER in sim.js."""
    arms = [(np.array(sh), np.array(el), np.array(wr)) for sh, el, wr in
            (((-0.21, 1.36, 0), (-0.38, 1.10, 0.05), (-0.20, 0.90, 0.24)), ((0.21, 1.36, 0), (0.38, 1.12, 0.05), (0.22, 0.98, 0.24)))]

    # ---- Sweater
    def body(p, grow=0.0):
        d = join(ball(p, (0, 1.24, 0.0), (0.212, 0.21, 0.150)), ball(p, (0, 1.05, -0.02), (0.205, 0.17, 0.155)), 0.06)
        for sh, el, wr in arms:
            d = join(d, ball(p, sh, (0.082, 0.084, 0.09)), 0.045)
            d = join(d, tube(p, sh, el, 0.060, 0.052), 0.03)
            d = join(d, tube(p, el, el + (wr - el) * 0.86, 0.051, 0.044), 0.015)
        return join(d, tube(p, (0, 1.38, -0.02), (0, 1.56, 0.0), 0.064), 0.04) - grow

    along = lambda p, el, wr: (p - el) @ (wr - el) / ((wr - el) @ (wr - el))

    def gone(p):
        out = (p[:, 1] < 0.915) | ((p[:, 1] > 1.462 - 0.12 * p[:, 2]) & (np.abs(p[:, 0]) < 0.12))
        for _, el, wr in arms:
            out |= (along(p, el, wr) > 0.80) & (np.linalg.norm(p - wr, axis=1) < 0.15)
        return out

    def held(p):
        out = np.clip((p[:, 1] - 1.435) / 0.02, 0, 1) * (np.abs(p[:, 0]) < 0.13)
        for _, el, wr in arms:
            out = np.maximum(out, np.clip((along(p, el, wr) - 0.72) / 0.05, 0, 1) * (np.linalg.norm(p - wr, axis=1) < 0.16))
        return out

    c = Sheet(-0.55, 0.55, 0.86, 1.56, 2560, BLACK, 0.8)
    curve, trunk = c.Y - 0.35 * c.X ** 2 - 0.928, np.abs(c.X) < 0.255
    for lo_, hi_, col in ((-1, 0.040, WHITE), (0.040, 0.066, GOLD), (0.066, 0.112, GREEN)):
        c.fill((curve > lo_) & (curve <= hi_) & trunk, col, 0.3)
    for (sh, el, wr), s in zip(arms, (-1, 1)):
        d = (el - sh)[:2] / np.linalg.norm((el - sh)[:2])
        q = np.array([-d[1], d[0]]) * 0.13
        for u, h, col in ((0.72, 0.030, GREEN), (0.82, 0.022, GOLD), (0.895, 0.20, WHITE)):  # bands above the elbow, white below
            o = sh[:2] + (el - sh)[:2] * u
            c.fill([o - q, o + q, o + q + d * h, o - q + d * h], col, 0.3)
        c.fill([(s * 0.262, 1.02), (s * 0.60, 1.02), (s * 0.60, 0.80), (s * 0.262, 0.80)], WHITE, 0)
    c.decal((0.012, 1.240), 0.315, 0.9)
    c.scan("waffle_pique_cotton", 0.14, 0.7)
    c.color *= (1 + 0.03 * noise(c.shape, 0.06 * c.k, 3))[..., None]
    sweater = hang("skaterJersey", body, gone, held, (-0.55, 0.86, -0.30), (0.55, 1.62, 0.38))
    finish(sweater, material("skaterJersey", c, shine=0.25), c, shade=creases(sweater, coords(sweater)))
    ring = [(0.100 * np.cos(t), 1.462 - 0.030 * max(0, np.sin(t)), -0.012 + 0.088 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 40)]
    collar_ = lambda p: path(p, ring, 0.0105)

    # ---- Pants and socks
    def rumple(p):
        return 0.005 * np.sin(p[..., 1] * 34 + 5 * np.sin(p[..., 0] * 13) + 3 * np.sin(p[..., 2] * 19))

    def pants_(p):
        d = tube(p, (0, 0.90, -0.03), (0, 0.95, -0.03), 0.150)
        for s in (-1, 1):
            d = join(d, tube(p, (s * 0.105, 0.86, -0.02), (s * 0.212, 0.635, 0.06), 0.132, 0.120), 0.03)
        return np.maximum(d + rumple(p), 0.575 - p[..., 1] + 0.25 * np.abs(p[..., 2] - 0.06))  # an open hem above the knee

    def socks(p):
        d = np.full(p.shape[:-1], 9.0, np.float32)
        for s in (-1, 1):  # a hard shin pad under the knit: kneecap, ridge, calf
            leg = join(tube(p, (s * 0.215, 0.64, 0.05), (s * 0.285, 0.16, -0.02), 0.088, 0.060), ball(p, (s * 0.225, 0.535, 0.092), (0.070, 0.080, 0.058)), 0.03)
            leg = join(leg, tube(p, (s * 0.238, 0.44, 0.095), (s * 0.280, 0.20, 0.040), 0.024, 0.018), 0.035)
            d = np.minimum(d, join(leg, ball(p, (s * 0.245, 0.40, -0.02), (0.074, 0.12, 0.075)), 0.03))
        return d + 0.0012 * np.sin(p[..., 1] * 240) * 0.5

    n = Sheet(-0.42, 0.42, 0.05, 1.20, 1536, BLACK, 0.55)
    for s in (-1, 1):
        n.fill([(s * 0.262, 1.2), (s * 0.42, 1.2), (s * 0.42, 0.5), (s * 0.312, 0.5)], GREEN, 0.4, 0.5)
        n.line([(s * 0.260, 1.2), (s * 0.310, 0.5)], 0.010, 0.3, GOLD)
        n.seam([(s * 0.13, 0.95), (s * 0.20, 0.55)])
        n.decal((s * 0.175, 0.665), 0.060, 0.4)
    n.height += 1.3 * noise(n.shape, 0.04 * n.k, 4)
    k = Sheet(-0.42, 0.42, 0.05, 0.75, 1536, BLACK, 0.9)
    for lo_, hi_, col in ((0.235, 0.275, GREEN), (0.275, 0.300, GOLD), (0.300, 0.345, WHITE), (0.345, 0.370, GOLD), (0.370, 0.410, GREEN)):
        k.fill((k.Y > lo_) & (k.Y < hi_), col, 0.3, 0.9)
    k.scan("waffle_pique_cotton", 0.10, 0.6)

    # ---- Skates
    each = lambda f: lambda p: np.min([f(p, s) for s in (-1, 1)], 0)
    boot = each(lambda p, s: join(join(tube(p, (s * 0.29, 0.105, -0.07), (s * 0.288, 0.215, -0.055), 0.050, 0.054), ball(p, (s * 0.31, 0.092, 0.05), (0.047, 0.040, 0.108)), 0.045), tube(p, (s * 0.297, 0.20, 0.0), (s * 0.306, 0.135, 0.07), 0.022, 0.018), 0.02))
    lace = each(lambda p, s: np.min([tube(p, (s * 0.303 - 0.026, 0.128 + i * 0.017, 0.094 - i * 0.021), (s * 0.303 + 0.026, 0.132 + i * 0.017, 0.094 - i * 0.021), 0.0042) for i in range(5)], 0))
    holder = each(lambda p, s: cut(box(p, (s * 0.31, 0.046, 0.0), (0.017, 0.018, 0.140), 0.010), box(p, (s * 0.31, 0.036, 0.0), (0.05, 0.012, 0.050), 0.008), 0.006))
    steel = each(lambda p, s: box(p, (s * 0.31, 0.018, 0.0), (0.0032, 0.019, 0.142), 0.002))

    # ---- Gloves: padded rolls over the fingers, a thumb and a flared cuff
    def gloves(p):
        d = np.full(p.shape[:-1], 9.0, np.float32)
        for c0, (_, el, wr), s in (((-0.19, 0.89, 0.27), arms[0], -1), ((0.21, 0.97, 0.27), arms[1], 1)):
            x, y, z = c0
            hand = box(p, (x, y, z - 0.012), (0.050, 0.064, 0.040), 0.028)
            for i in range(4):
                v = y + 0.050 - i * 0.031
                hand = join(hand, path(p, [(x - 0.040, v, z + 0.012), (x, v - 0.002, z + 0.034), (x + 0.040, v, z + 0.012)], 0.0158), 0.004)
            hand = join(hand, tube(p, (x - s * 0.046, y + 0.010, z + 0.012), (x - s * 0.030, y + 0.062, z + 0.030), 0.017, 0.015), 0.006)
            back = (el - wr) / np.linalg.norm(el - wr)
            d = np.minimum(d, join(hand, tube(p, np.array(c0) + back * 0.045, np.array(c0) + back * 0.125, 0.052, 0.070), 0.012))
        return d

    g = Sheet(-0.36, 0.38, 0.76, 1.16, 1536, BLACK, 0.5)
    for (x, y), (_, el, wr) in (((-0.19, 0.89), arms[0]), ((0.21, 0.97), arms[1])):
        d = (el - wr)[:2] / np.linalg.norm((el - wr)[:2])
        o, q = np.array((x, y)) + d * 0.062, np.array([-d[1], d[0]]) * 0.12
        g.fill([o - q, o + q, o + q + d * 0.2, o - q + d * 0.2], GREEN, 0.4, 0.5)
        g.fill([o - q, o + q, o + q + d * 0.010, o - q + d * 0.010], GOLD, 0.4, 0.5)
    g.leather(0.03, 0.4)
    g.scan("leather_white", 0.16, 0.6)

    # ---- Head: he leans forward, so it sits low between the shoulders
    def helmet(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        d = join(ball(p, (0, 1.645, -0.015), (0.106, 0.123, 0.138)), box(p, (0, 1.672, -0.02), (0.086, 0.075, 0.110), 0.06), 0.03)
        for s in (-1, 1):  # raised ridges with vents between them
            d = d - 0.005 * np.exp(-((np.abs(x) - 0.036) / 0.011) ** 2) * (y > 1.70)
            for i in range(3):
                d = cut(d, tube(p, (s * 0.017, 1.752 - i * 0.019, 0.110 - i * -0.006), (s * 0.017, 1.758 - i * 0.017, 0.2), 0.0058), 0.003)
            d = join(d, ball(p, (s * 0.098, 1.600, -0.005), (0.013, 0.040, 0.034)), 0.012)  # ear guard
        d = np.maximum(d, -(ball(p, (0, 1.600, -0.01), (0.092, 0.150, 0.112))))
        opening = box(p, (0, 1.545, 0.12), (0.088, 0.112, 0.115), 0.035)
        return np.maximum(cut(d, opening, 0.008), 1.545 - y)

    strap = lambda p: np.minimum(path(p, [(-0.094, 1.575, 0.0), (-0.076, 1.520, 0.030), (-0.030, 1.483, 0.062), (0.030, 1.483, 0.062), (0.076, 1.520, 0.030), (0.094, 1.575, 0.0)], 0.0052), ball(p, (0, 1.484, 0.066), (0.030, 0.013, 0.012)))
    shield = lambda grow: lambda p: ball(p, (0, 1.632, -0.012), (0.112 + grow, 0.150 + grow, 0.150 + grow))
    visor = lambda p: np.maximum(np.maximum(shield(0)(p), -shield(-0.0035)(p)), np.maximum(np.abs(p[..., 1] - 1.618) - 0.042, 0.022 - p[..., 2]))
    h = Sheet(-0.13, 0.13, 1.45, 1.80, 1024, BLACK, 0.28)
    h.wear(6, 0.0)

    # ---- Stick
    top, heel = (0.24, 1.06, 0.29), (-0.42, 0.06, 0.42)

    def blade_(p):
        q = p.copy()
        q[..., 2] = p[..., 2] - 0.9 * np.maximum(-0.44 - p[..., 0], 0) ** 2  # curve
        d = box(q, (-0.55, 0.040, 0.42), (0.145, 0.034, 0.0075), 0.006)
        return np.maximum(d, length((q[..., :2] - np.array([-0.655, 0.034], np.float32)) * np.array([1, 1.15], np.float32)) - 0.046 - 9 * (q[..., 0] > -0.655))

    shaft = lambda p: np.minimum(join(tube(p, top, heel, 0.0135), blade_(p), 0.012), tube(p, top, np.array(top) * 0.97 + np.array(heel) * 0.03, 0.0185))
    t = Sheet(-0.75, 0.30, -0.01, 1.12, 2048, (26, 27, 29), 0.35)
    line = np.degrees(np.arctan2(top[1] - heel[1], top[0] - heel[0]))
    on = lambda u: (heel[0] + (top[0] - heel[0]) * u, heel[1] + (top[1] - heel[1]) * u)
    t.line([on(0.20), on(0.50)], 0.05, 0, GREEN)
    t.line([on(0.50), on(0.52)], 0.05, 0, GOLD)
    t.line([on(0.18), on(0.20)], 0.05, 0, GOLD)
    t.text("KNIGHTS", on(0.35), 0.015, WHITE, line, 0.1, 0.0)
    t.line([on(0.90), on(1.05)], 0.08, 0.5, (236, 236, 232))
    for i in range(12):  # tape on the blade
        x = -0.70 + i * 0.024
        t.line([(x, -0.01), (x + 0.014, 0.10)], 0.0022, 0.8, (80, 80, 84), 0.6)
    snow = np.clip(1.2 - t.Y / 0.018, 0, 1) * np.clip(noise(t.shape, 14, 3) * 0.5 + 0.4, 0, 1)
    t.color = t.color * (1 - 0.7 * snow[..., None]) + 205 * 0.7 * snow[..., None]

    plain = lambda n_, col, rough, **k_: material("skater" + n_, color=col, rough=rough, **k_)
    glass = plain("Visor", (190, 205, 215), 0.05, coat=1.0)
    glass.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = 0.14
    if hasattr(glass, "surface_render_method"):
        glass.surface_render_method = "BLENDED"
    else:
        glass.blend_method = "BLEND"
    feet = (-0.40, -0.01, -0.17), (0.40, 0.30, 0.19)
    return combine("skater", [
        sweater,
        surface("skaterCollar", collar_, (-0.13, 1.40, -0.13), (0.13, 1.49, 0.11), 0.004, plain("Collar", GREEN, 0.9, shine=0.2), None, 5000),
        surface("skaterPants", pants_, (-0.40, 0.48, -0.26), (0.40, 1.18, 0.26), 0.006, material("skaterPants", n, shine=0.35), n, 22000),
        surface("skaterSocks", socks, (-0.42, 0.06, -0.16), (0.42, 0.75, 0.20), 0.005, material("skaterSocks", k, shine=0.2), k, 20000),
        surface("skaterBoots", boot, *feet, 0.0045, plain("Boots", (26, 27, 30), 0.38), None, 12000),
        surface("skaterLaces", lace, *feet, 0.003, plain("Laces", (225, 225, 220), 0.8), None, 9000),
        surface("skaterHolders", holder, *feet, 0.004, plain("Holders", (232, 233, 230), 0.35, coat=0.3), None, 9000),
        surface("skaterSteel", steel, *feet, 0.003, plain("Steel", (205, 208, 212), 0.22, metal=1.0), None, 6000),
        surface("skaterGloves", gloves, (-0.36, 0.77, 0.10), (0.38, 1.14, 0.36), 0.0035, material("skaterGloves", g), g, 26000),
        surface("skaterHelmet", helmet, (-0.13, 1.49, -0.18), (0.13, 1.80, 0.15), 0.003, material("skaterHelmet", h, coat=0.7), h, 26000),
        *person("teammate", (0, 1.614, 0.030), (38, 26, 19), 1.0, 2),
        surface("skaterStrap", strap, (-0.12, 1.45, -0.03), (0.12, 1.60, 0.10), 0.003, plain("Strap", BLACK, 0.7), None, 5000),
        surface("skaterVisor", visor, (-0.13, 1.55, 0.0), (0.13, 1.68, 0.16), 0.003, glass, None, 6000),
        surface("skaterStick", shaft, (-0.75, -0.01, 0.24), (0.30, 1.12, 0.56), 0.004, material("skaterStick", t, coat=0.2), t, 16000)])


def components(bm):
    seen = set()
    for v in bm.verts:
        if v in seen:
            continue
        part, stack = set(), [v]
        while stack:
            q = stack.pop()
            if q not in part:
                part.add(q)
                stack += [e.other_vert(q) for e in q.link_edges]
        seen |= part
        yield part


def drape(ob, rest, held, body, slack=1.12, steps=110, passes=24):
    """Hangs an oversized garment on a body. Position-based cloth: every edge keeps its length, a softer
    set of longer links resists sharp bending, and the body's distance field pushes the cloth out."""
    me = ob.data
    edges = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    near = [[] for _ in rest]
    for a, b in edges:
        near[a].append(b)
        near[b].append(a)
    # Bending links join points two edges apart in a straight line.
    bend = []
    for v, ns in enumerate(near):
        for i, a in enumerate(ns):
            for b in ns[i + 1:]:
                u, w = rest[a] - rest[v], rest[b] - rest[v]
                if u @ w < -0.7 * np.linalg.norm(u) * np.linalg.norm(w):
                    bend.append((a, b))
    links = np.concatenate([edges, np.array(bend)])
    size = np.linalg.norm(rest[links[:, 0]] - rest[links[:, 1]], axis=1) * slack
    soft = np.concatenate([np.ones(len(edges)), np.full(len(bend), 0.22)])
    free = np.clip(1 - held, 0, 1)
    wa, wb = free[links[:, 0]], free[links[:, 1]]
    share = np.bincount(links.ravel(), np.repeat(soft, 2), len(rest))[:, None]
    p, dt = rest + RNG.normal(0, 0.0015, rest.shape) * free[:, None], 1 / 90
    vel = np.zeros_like(p)
    # The yoke: seams across the shoulders and the tops of the sleeves keep the jersey from sliding off.
    up = np.stack([body(rest + 0.004 * np.eye(3)[k]) - body(rest - 0.004 * np.eye(3)[k]) for k in range(3)], 1)
    up /= np.linalg.norm(up, axis=1, keepdims=True)
    yoke = 0.012 + 0.20 * np.clip((up[:, 1:2] - 0.55) / 0.35, 0, 1)
    for step in range(steps):
        old = p.copy()
        vel[:, 1] -= 2.0 * dt  # gentle: only the settled folds matter, and stiff cloth needs small steps
        p = p + vel * dt * free[:, None]
        p += (rest - p) * yoke
        for i in range(passes):
            d = p[links[:, 0]] - p[links[:, 1]]
            n = np.linalg.norm(d, axis=1)
            fix = (d / np.maximum(n, 1e-9)[:, None]) * ((n - size) * soft / np.maximum(wa + wb, 1e-6))[:, None]
            push = np.zeros_like(p)
            for k in range(3):
                push[:, k] = np.bincount(links[:, 1], fix[:, k] * wb, len(p)) - np.bincount(links[:, 0], fix[:, k] * wa, len(p))
            p = p + 1.5 * push / share
            if i % 3 == 2 or i == passes - 1:
                gap = body(p)
                inside = np.flatnonzero(gap < 0)
                if len(inside):
                    q, h = p[inside], 0.002
                    g = np.stack([body(q + h * np.eye(3)[k]) - body(q - h * np.eye(3)[k]) for k in range(3)], 1)
                    g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-6)
                    p[inside] -= g * gap[inside, None] * np.minimum(free[inside], 1)[:, None]
        vel = (p - old) / dt * 0.90
        touching = body(p) < 0.002
        vel[touching] *= 0.6  # friction against the padding
    return p


def creases(ob, p):
    """Darkens the valleys between folds: how far a point sits below its smoothed surroundings."""
    e = np.empty(len(ob.data.edges) * 2, np.int64)
    ob.data.edges.foreach_get("vertices", e)
    a, b = e.reshape(-1, 2).T
    n = np.empty(len(p) * 3, np.float32)
    ob.data.vertices.foreach_get("normal", n)
    n, count = from_blender(n.reshape(-1, 3)), np.bincount(e, minlength=len(p))[:, None]
    q, shade = p.copy(), np.ones(len(p))
    for i in range(1, 33):
        q = np.stack([np.bincount(a, q[b, k], len(p)) + np.bincount(b, q[a, k], len(p)) for k in range(3)], 1) / count
        if i in (6, 16, 32):
            shade -= np.clip(((q - p) * n).sum(1) / 0.012, 0, 1) * 0.26
    return shade


def skin(ob, p, arms, neck, hip):
    def dist(a, b):
        d = b - a
        u = np.clip((p - a) @ d / (d @ d), 0, 1)
        return np.linalg.norm(p - a - u[:, None] * d, axis=1), (p - a) @ d / (d @ d)

    n = len(p)
    weights = {}
    arm_total = np.zeros(n)
    for (a, s), side in zip(arms, ("Blocker", "Glove")):
        sh, el, wr = (np.array(a[k]) for k in ("shoulder", "elbow", "wrist"))
        d1, u1 = dist(sh, el)
        _, u2 = dist(el, wr)
        inside = np.clip((p[:, 0] * s - abs(sh[0]) + 0.045) / 0.115, 0, 1)  # blends across the shoulder seam
        arm = inside * inside * (3 - 2 * inside) * (p[:, 0] * s > 0)
        # Which side of the elbow: compare the projections onto each bone.
        k = np.clip(0.5 + ((u1 - 1) * 0.34 + u2 * 0.31) / 0.10, 0, 1)
        fore = k * k * (3 - 2 * k)
        weights["upper" + side], weights["fore" + side] = arm * (1 - fore), arm * fore
        arm_total += arm
    weights["torso"] = 1 - arm_total

    bpy.ops.object.select_all(action="DESELECT")
    arm_data = bpy.data.armatures.new("jerseyRig")
    rig = bpy.data.objects.new("jerseyRig", arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    joints = {"torso": (hip, neck)}
    for (a, s), side in zip(arms, ("Blocker", "Glove")):
        joints["upper" + side] = np.array(a["shoulder"]), np.array(a["elbow"])
        joints["fore" + side] = np.array(a["elbow"]), np.array(a["wrist"])
    for name, (a, b) in joints.items():
        bone = arm_data.edit_bones.new(name)
        bone.head, bone.tail = to_blender(np.array([a]))[0], to_blender(np.array([b]))[0]
    bpy.ops.object.mode_set(mode="OBJECT")
    for name, w in weights.items():
        g = ob.vertex_groups.new(name=name)
        for i in np.flatnonzero(w > 0.004):
            g.add([int(i)], float(w[i]), "REPLACE")
    ob.parent = rig
    ob.modifiers.new("Armature", "ARMATURE").object = rig


PARTS = {"padLeft": lambda: pad(-1), "padRight": lambda: pad(1), "skateLeft": lambda: skate(-1), "skateRight": lambda: skate(1),
         "glove": glove, "blocker": blocker, "stick": stick, "blade": blade, "mask": mask, "pants": pants, "collar": collar, "jersey": jersey, "skater": skater, "faces": faces}

if __name__ == "__main__":
    import time
    for name in sys.argv[1:] or PARTS:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        t = time.time()
        PARTS[name]()
        out = ROOT / "game" / "assets" / f"{name}.glb"
        colors = {"export_vertex_color": "ACTIVE"} if bpy.app.version >= (4, 2) else {"export_colors": True}
        bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_yup=True, **colors,
                                  export_image_format="JPEG", export_jpeg_quality=88, export_animations=False, export_apply=False)
        print(f"{name}: {out.stat().st_size / 1e6:.1f} MB in {time.time() - t:.0f} s")

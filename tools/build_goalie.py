"""Builds game/assets/goalie.glb: sculpted gear, a cloth-simulated jersey and painted materials.

    pip install bpy scikit-image opencv-python-headless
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
from skimage.measure import marching_cubes

ROOT = Path(__file__).resolve().parent.parent
RIG = json.loads(subprocess.run(["node", "--input-type=module", "-e", """
import { poseAt } from './game/sim.js'; import { skeleton } from './game/rig.js';
console.log(JSON.stringify(skeleton(poseAt(null, { x: 0, gloveY: 0, blockerY: 0 }, 0))));"""],
    cwd=ROOT, capture_output=True, text=True, check=True).stdout)
RNG = np.random.default_rng(4)
NAVY, WHITE, RED, BLACK = (20, 38, 80), (240, 240, 237), (150, 20, 32), (20, 21, 24)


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


# ---- Painting. A Sheet is a front-projected canvas: colour, height (mm) and roughness.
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

    c = Sheet(-0.18, 0.18, -0.45, 0.45, 1536, WHITE, 0.46)
    X = lambda pts: [(s * x, y) for x, y in pts]
    c.fill(X([(0.075, -0.5), (0.2, -0.5), (0.2, 0.5), (0.075, 0.5)]), NAVY, 0, 0.42)
    c.fill(X([(-0.2, 0.20), (0.08, 0.06), (0.08, -0.05), (-0.2, 0.09)]), NAVY, 0.5, 0.42)
    c.fill(X([(-0.2, 0.075), (0.08, -0.065), (0.08, -0.09), (-0.2, 0.05)]), RED, 0.5, 0.42)
    c.fill(X([(-0.2, -0.22), (0.08, -0.30), (0.08, -0.5), (-0.2, -0.5)]), NAVY, 0.5, 0.42)
    c.fill(X([(-0.2, -0.195), (0.08, -0.275), (0.08, -0.29), (-0.2, -0.21)]), RED, 0.5, 0.42)
    for line in ([(-0.2, 0.20), (0.08, 0.06)], [(-0.2, 0.05), (0.08, -0.09)], [(-0.2, -0.195), (0.08, -0.275)],
                 [(0.075, -0.45), (0.075, 0.45)], [(-0.104, -0.45), (-0.104, 0.45)], [(-0.2, 0.33), (0.2, 0.33)]):
        c.seam(X(line))
    for y0 in (0.115, 0.175, 0.235, -0.265):  # shade the breaks between the rolls
        g = np.exp(-((c.Y - y0 - 0.12 * np.abs(c.X)) / 0.006) ** 2)
        c.color *= (1 - 0.22 * g)[..., None]
    c.leather(0.02, 0.9)
    c.scan("leather_white", 0.30, 0.8)
    c.wear(55, 0.06)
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


def glove():
    """Catching glove, open to the shooter. Origin at the pocket centre."""
    def shell(p):
        q = turn(p, (0, 0, 0), "z", -18)
        outer = ball(q, (0, 0.004, -0.028), (0.158, 0.168, 0.105))
        outer = np.maximum(outer, q[..., 2] - 0.032 - 0.10 * np.abs(q[..., 0]) + 0.05 * q[..., 1])
        inner = ball(q, (0.004, 0.018, 0.045), (0.131, 0.140, 0.125))
        d = cut(outer, inner, 0.014)
        d = join(d, box(turn(q, (-0.03, -0.135, -0.03), "x", 14), (-0.03, -0.128, -0.022), (0.098, 0.052, 0.040), 0.026), 0.02)  # cuff
        d = join(d, ball(q, (-0.118, -0.018, -0.004), (0.040, 0.088, 0.046)), 0.018)  # thumb
        gap = tube(q, (-0.052, 0.10, -0.02), (-0.082, 0.20, 0.0), 0.034, 0.05)  # opening for the T webbing
        d = cut(d, gap, 0.01)
        for a in (20, 48, 76):  # finger breaks on the pocket
            t = np.radians(a)
            d = d + 0.004 * np.exp(-((q[..., 0] * np.sin(t) - (q[..., 1] - 0.0) * np.cos(t)) / 0.005) ** 2) * (q[..., 0] * np.cos(t) + q[..., 1] * np.sin(t) > 0.04)
        return d

    def binding(p):
        q = turn(p, (0, 0, 0), "z", -18)
        t = np.linspace(-0.25 * np.pi, 1.30 * np.pi, 40)
        ring = np.stack([0.148 * np.cos(t), 0.158 * np.sin(t) + 0.004, 0.026 + 0.10 * np.abs(0.148 * np.cos(t)) - 0.05 * 0.158 * np.sin(t)], 1)
        return path(q, ring, 0.0135)

    def laces(p):
        q = turn(p, (0, 0, 0), "z", -18)
        out = [tube(q, (-0.052, 0.085, -0.055), (-0.082, 0.160, 0.012), 0.010)]
        for i in range(6):
            u = i / 5
            c = np.array([-0.052, 0.085, -0.055]) * (1 - u) + np.array([-0.082, 0.160, 0.012]) * u
            out += [tube(q, c, c + [0.050, 0.012 - 0.03 * u, 0.012], 0.0042), tube(q, c, c + [-0.044, -0.022, 0.012], 0.0042)]
        return np.min(out, 0)

    c = Sheet(-0.21, 0.21, -0.23, 0.21, 1024, (34, 35, 40), 0.80)
    r = np.radians(18)
    qx, qy = np.cos(r) * c.X - np.sin(r) * c.Y, np.sin(r) * c.X + np.cos(r) * c.Y
    c.fill(qy < -0.080, WHITE, 0.4, 0.45)
    c.fill((qy < -0.098) & (qy > -0.124), NAVY, 0.3, 0.42)
    c.fill((qy < -0.130) & (qy > -0.140), RED, 0.3, 0.42)
    c.fill((qx < -0.088) & (qy > -0.080), NAVY, 0.4, 0.45)
    back = lambda pts: [(np.cos(-r) * x - np.sin(-r) * y, np.sin(-r) * x + np.cos(-r) * y) for x, y in pts]
    for l in ([(-0.2, -0.080), (0.2, -0.080)], [(-0.2, -0.127), (0.2, -0.127)], [(-0.088, -0.08), (-0.088, 0.2)]):
        c.seam(back(l))
    t = np.linspace(0, 2 * np.pi, 60)
    for k in (0.55, 0.78):
        c.seam(back(np.stack([0.131 * k * np.cos(t), 0.140 * k * np.sin(t) + 0.018], 1).tolist()))
    palm = np.exp(-(((qx - 0.01) / 0.07) ** 2 + ((qy - 0.02) / 0.075) ** 2))  # worn, lighter pocket
    c.color = c.color + 26 * palm[..., None]
    c.leather(0.02, 1.0)
    c.scan("fabric_leather_01", 0.16, 0.9)
    c.wear(14, 0.06)
    lo, hi = (-0.20, -0.22, -0.15), (0.20, 0.20, 0.07)
    return combine("glove", [surface("gloveShell", shell, lo, hi, 0.003, material("gloveShell", c, coat=0.08), c, 32000, 0.09),
                             surface("gloveBinding", binding, lo, hi, 0.0035, material("gloveBinding", color=(212, 212, 208), rough=0.5), None, 9000),
                             surface("gloveLaces", laces, lo, hi, 0.0025, material("gloveLaces", color=(196, 194, 186), rough=0.8), None, 9000)])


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

    c = Sheet(-0.12, 0.12, -0.21, 0.21, 1024, WHITE, 0.46)
    c.fill([(-0.2, 0.21), (0.2, 0.21), (0.2, 0.06), (-0.2, 0.135)], NAVY, 0.5, 0.42)
    c.fill([(-0.2, 0.125), (0.2, 0.05), (0.2, 0.034), (-0.2, 0.109)], RED, 0.5, 0.42)
    c.fill([(-0.2, -0.108), (0.2, -0.108), (0.2, -0.3), (-0.2, -0.3)], NAVY, 0.5, 0.42)
    for l in ([(-0.2, 0.135), (0.2, 0.06)], [(-0.2, 0.109), (0.2, 0.034)], [(-0.2, -0.106), (0.2, -0.106)], [(-0.088, -0.2), (-0.088, 0.2)], [(0.088, -0.2), (0.088, 0.2)]):
        c.seam(l)
    c.leather(0.02, 0.8)
    c.scan("leather_white", 0.30, 0.8)
    c.wear(22, 0.06)
    return combine("blocker", [surface("blockerBoard", board, (-0.12, -0.21, -0.03), (0.12, 0.21, 0.07), 0.003, material("blockerBoard", c, coat=0.12), c, 22000),
                               surface("blockerHand", hand, (-0.09, -0.09, -0.14), (0.10, 0.25, 0.04), 0.004, material("blockerHand", color=(24, 27, 36), rough=0.6), None, 9000)])


def stick():
    """Goalie stick. Origin at the heel on the ice; shaft rises along +y, blade runs along +x before the lie angle."""
    def shaft(p):
        d = box(p, (0, 0.36, 0), (0.0445, 0.32, 0.0125), 0.007)  # paddle
        d = join(d, box(p, (0, 0.70, 0), (0.024, 0.10, 0.0125), 0.007), 0.05)
        return join(d, box(p, (0, 1.05, 0), (0.0155, 0.33, 0.0115), 0.005), 0.012)

    c = Sheet(-0.08, 0.08, 0.0, 1.42, 1536, (222, 222, 217), 0.38)
    c.fill([(-0.1, 0.17), (0.1, 0.25), (0.1, 0.42), (-0.1, 0.34)], NAVY, 0, 0.32)
    c.fill([(-0.1, 0.355), (0.1, 0.435), (0.1, 0.46), (-0.1, 0.38)], RED, 0, 0.32)
    c.fill([(-0.1, 0.66), (0.1, 0.66), (0.1, 0.80), (-0.1, 0.80)], (28, 28, 30), 0.4, 0.85)
    for i in range(16):
        c.line([(-0.1, 1.24 + i * 0.011), (0.1, 1.25 + i * 0.011)], 0.0025, -0.5)
    c.fill([(-0.1, 1.24), (0.1, 1.25), (0.1, 1.5), (-0.1, 1.5)], (224, 223, 218), 0.3, 0.85)
    c.wear(30, 0.06)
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
        for y in (-0.034, -0.010, 0.014, 0.040):
            w = 0.082 - 0.9 * max(0, abs(y - 0.005) - 0.02) ** 1.2
            xs = np.linspace(-w, w, 12)
            bars.append(path(p, np.stack([xs, y + 0.18 * xs ** 2 * (-1 if y > 0 else 1), front(xs, np.full(12, y)) + 0.010], 1), 0.0026))
        for x in (-0.056, -0.029, 0.029, 0.056):
            ys = np.linspace(-0.044, 0.066, 9)
            bars.append(path(p, np.stack([x * (1 - 1.2 * (ys - 0.012)), ys, front(np.full(9, x), ys) + 0.013], 1), 0.0026))
        t = np.linspace(0, 2 * np.pi, 40)
        ex, ey = 0.083 * np.sign(np.cos(t)) * np.abs(np.cos(t)) ** 0.6, 0.012 + 0.056 * np.sign(np.sin(t)) * np.abs(np.sin(t)) ** 0.6
        bars.append(path(p, np.stack([ex, ey, front(ex, ey) + 0.006], 1), 0.0034))
        return np.min(bars, 0)

    def face(p):
        d = join(ball(p, (0, 0.020, -0.035), (0.076, 0.105, 0.095)), ball(p, (0, -0.055, -0.010), (0.052, 0.052, 0.062)), 0.05)
        d = join(d, tube(p, (0, 0.022, 0.052), (0, -0.018, 0.074), 0.009, 0.014), 0.014)  # nose
        d = join(d, tube(p, (-0.045, 0.040, 0.042), (0.045, 0.040, 0.042), 0.011), 0.020)  # brow
        for s in (-1, 1):
            d = cut(d, ball(p, (s * 0.031, 0.017, 0.066), (0.019, 0.012, 0.020)), 0.012)
            d = join(d, ball(p, (s * 0.030, 0.017, 0.040), 0.0125), 0.002)
            d = join(d, ball(p, (s * 0.044, -0.018, 0.026), (0.020, 0.016, 0.020)), 0.02)
        return join(d, tube(p, (0, -0.06, -0.05), (0, -0.16, -0.075), 0.058), 0.03)

    c = Sheet(-0.14, 0.14, -0.17, 0.18, 1024, NAVY, 0.30)
    for s in (-1, 1):
        X = lambda pts: [(s * x, y) for x, y in pts]
        c.fill(X([(0.012, 0.2), (0.034, 0.2), (0.030, 0.075), (0.098, 0.030), (0.105, 0.052), (0.052, 0.090), (0.055, 0.2)]), WHITE, 0.1)
        c.fill(X([(0.060, 0.2), (0.058, 0.095), (0.112, 0.060), (0.116, 0.074), (0.070, 0.104), (0.072, 0.2)]), RED, 0.1)
        c.fill(X([(0.0, -0.060), (0.06, -0.050), (0.108, 0.0), (0.112, -0.028), (0.066, -0.078), (0.0, -0.088)]), WHITE, 0.1)
        c.fill(X([(0.0, -0.094), (0.064, -0.084), (0.112, -0.036), (0.112, -0.050), (0.066, -0.098), (0.0, -0.108)]), RED, 0.1)
    fleck = np.clip(noise(c.shape, 2, 1), 0, 2)[..., None]
    c.color = c.color + 5 * fleck
    c.wear(24, 0.03)

    f = Sheet(-0.09, 0.09, -0.17, 0.14, 768, (196, 146, 122), 0.55)
    red = np.exp(-(((np.abs(f.X) - 0.042) / 0.02) ** 2 + ((f.Y + 0.018) / 0.018) ** 2)) + np.exp(-((f.X / 0.012) ** 2 + ((f.Y + 0.016) / 0.012) ** 2))
    f.color += red[..., None] * np.array((14, -20, -18))
    f.fill(np.exp(-((f.X / 0.021) ** 2 + ((f.Y + 0.046) / 0.0065) ** 2) ** 2), (158, 92, 84))
    f.color *= (1 - 0.35 * np.clip((-0.045 - f.Y) / 0.03, 0, 1) * np.clip(noise(f.shape, 2, 2) * 0.3 + 0.7, 0, 1))[..., None]  # stubble
    for s in (-1, 1):
        ex, ey = f.X - s * 0.0305, f.Y - 0.017
        f.fill(1.0 * ((ex / 0.0125) ** 2 + (ey / 0.0058) ** 2 < 1), (222, 216, 208), 0, 0.15)
        f.fill(1.0 * ((ex ** 2 + ey ** 2 < 0.0052 ** 2) & (np.abs(ey) < 0.0055)), (62, 78, 92), 0, 0.1)
        f.fill(1.0 * (ex ** 2 + ey ** 2 < 0.0024 ** 2), (8, 8, 9), 0, 0.1)
        f.line([(s * 0.018, 0.0235), (s * 0.031, 0.0255), (s * 0.043, 0.0215)], 0.0025, 0, (52, 34, 28), 0.8)
        f.line([(s * 0.013, 0.037), (s * 0.032, 0.043), (s * 0.050, 0.038)], 0.007, 0.3, (72, 48, 34), 0.75)
    f.height += 0.08 * noise(f.shape, 3, 2)

    lo, hi = (-0.135, -0.165, -0.175), (0.135, 0.175, 0.165)
    padding = lambda p: np.maximum(np.maximum(solid(p, -0.0075), -solid(p, -0.022)), p[..., 2] - 0.045)
    return combine("mask", [surface("maskShell", shell, lo, hi, 0.0027, material("maskShell", c, coat=1.0), c, 36000, 0.03),
                            surface("maskCage", cage, (-0.1, -0.06, 0.02), (0.1, 0.09, 0.165), 0.0016, material("maskCage", color=(214, 217, 220), rough=0.18, metal=1.0), None, 17000),
                            surface("maskPadding", padding, lo, hi, 0.005, material("maskPadding", color=(16, 17, 20), rough=0.95), None, 9000),
                            surface("maskFace", face, lo, (0.135, 0.175, 0.1), 0.0026, material("maskFace", f), f, 14000, 0.03)])


def pants():
    """A waist and two thighs, so the legs can fold into the butterfly. Built along y."""
    c = Sheet(-0.2, 0.2, -0.3, 0.3, 768, (14, 20, 38), 0.55)
    c.height += 1.6 * noise(c.shape, 0.035 * c.k, 4) + 0.1 * noise(c.shape, 2, 1)
    m = material("pantsNylon", c, shine=0.25)

    def rumple(p):
        return 0.006 * np.sin(p[..., 1] * 60 + 9 * np.sin(p[..., 0] * 22 + 2) + 5 * np.sin(p[..., 2] * 17))

    thigh = lambda p: tube(p, (0, -0.10, 0), (0, 0.11, 0), 0.088, 0.108) + rumple(p) * 0.7
    waist = lambda p: join(ball(p, (0, 0.0, 0), (0.205, 0.135, 0.150)), ball(p, (0, 0.10, 0.01), (0.195, 0.10, 0.135)), 0.05) + rumple(p)
    out = [combine("waist", [surface("waistNylon", waist, (-0.24, -0.17, -0.18), (0.24, 0.23, 0.18), 0.007, m, c, 14000)])]
    for n in ("thighLeft", "thighRight"):
        out.append(combine(n, [surface(n + "Nylon", thigh, (-0.14, -0.22, -0.14), (0.14, 0.25, 0.14), 0.007, m, c, 9000)]))
    return out


# ---- Jersey: hung on a padded body and simulated as cloth
def jersey():
    neck, hip = np.array(RIG["neck"]), np.array(RIG["hip"])
    arms = [(RIG[h], s) for h, s in (("blocker", -1), ("glove", 1))]
    mid = (neck + hip) / 2

    def body(p, grow=0.0):
        d = join(ball(p, mid + [0, 0.075, 0.015], (0.185, 0.17, 0.125)), ball(p, mid + [0, -0.085, -0.02], (0.190, 0.19, 0.135)), 0.06)
        for a, s in arms:
            d = join(d, ball(p, np.array(a["shoulder"]) + [s * 0.0, 0.012, 0.005], (0.092, 0.080, 0.090)), 0.05)
            d = join(d, tube(p, a["shoulder"], a["elbow"], 0.070, 0.062), 0.03)
            e, w = np.array(a["elbow"]), np.array(a["wrist"])
            d = join(d, tube(p, e, e + (w - e) * 0.80, 0.060, 0.050), 0.02)
        return join(d, tube(p, neck - [0, 0.03, 0.02], neck + [0, 0.10, 0.02], 0.062), 0.04) - grow

    lo, hi = (-0.70, 0.36, -0.42), (0.74, 1.12, 0.26)
    plain = material("tmp")
    p, quads = quad_surface(lambda q: body(q, 0.017), lo, hi, 0.0115)
    me = bpy.data.meshes.new("jersey")
    me.from_pydata(to_blender(p).tolist(), [], quads.tolist())
    cloth = bpy.data.objects.new("jersey", me)
    bpy.context.collection.objects.link(cloth)
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(cloth.data)
    p = coords(cloth)
    gone = (p[:, 1] < mid[1] - 0.185) | ((p[:, 1] > neck[1] + 0.052 + 0.10 * (-p[:, 2])) & (np.abs(p[:, 0]) < 0.115))
    for a, s in arms:
        e, w = np.array(a["elbow"]), np.array(a["wrist"])
        gone |= ((p - e) @ (w - e) / ((w - e) @ (w - e)) > 0.76) & (np.linalg.norm(p - w, axis=1) < 0.17)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.flatnonzero(gone)], context="VERTS")
    loose = max((c for c in components(bm)), key=len)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in loose], context="VERTS")
    bm.to_mesh(cloth.data)
    bm.free()

    rest = coords(cloth)
    held = np.clip(1 - (neck[1] + 0.05 - rest[:, 1]) / 0.03, 0, 1) * (np.abs(rest[:, 0]) < 0.14)
    for a, s in arms:  # the cuffs tuck into the gloves
        e, w = np.array(a["elbow"]), np.array(a["wrist"])
        u = (rest - e) @ (w - e) / ((w - e) @ (w - e))
        held = np.maximum(held, np.clip((u - 0.70) / 0.04, 0, 1) * (np.linalg.norm(rest - w, axis=1) < 0.18))
    draped = drape(cloth, rest, held, lambda p: body(p.astype(np.float32), 0.004))
    cloth.data.vertices.foreach_set("co", to_blender(draped).astype(np.float32).ravel())
    cloth.data.update()
    moved = np.linalg.norm(draped - rest, axis=1)
    print(f"jersey: {len(rest)} points, settled {moved.mean() * 100:.1f} cm on average, {moved.max() * 100:.1f} cm at most")
    if not np.isfinite(moved).all() or moved.max() > 0.2:
        raise SystemExit("The jersey simulation blew up")
    apply(cloth, "SUBSURF", levels=1, render_levels=1)

    c = Sheet(-0.75, 0.75, 0.36, 1.14, 2048, (24, 43, 88), 0.80)
    hem = mid[1] - 0.185
    for y, h, col in ((hem + 0.030, 0.042, WHITE), (hem + 0.078, 0.016, RED)):
        c.fill([(-0.32, y), (0.32, y), (0.32, y + h), (-0.32, y + h)], col, 0.35)
    for a, s in arms:  # forearm stripes
        e, w = np.array(a["elbow"])[:2], np.array(a["wrist"])[:2]
        d = (w - e) / np.linalg.norm(w - e)
        q = np.array([-d[1], d[0]]) * 0.14
        for u, h, col in ((0.09, 0.040, WHITE), (0.145, 0.016, RED)):
            o = e + d * u
            c.fill([o - q, o + q, o + q + d * h, o - q + d * h], col, 0.35)
    cy = mid[1] + 0.045  # crest: a shield with crossed sticks
    shield = lambda k: [(k * x, cy + k * y) for x, y in [(-0.082, 0.088), (0, 0.098), (0.082, 0.088), (0.082, -0.015), (0.066, -0.062), (0, -0.108), (-0.066, -0.062), (-0.082, -0.015)]]
    c.fill(shield(1.0), WHITE, 0.9, 0.6)
    c.fill(shield(0.90), RED, 0.2, 0.6)
    c.fill(shield(0.82), WHITE, 0.2, 0.6)
    c.seam(shield(1.0) + shield(1.0)[:1])
    for s in (-1, 1):
        c.line([(s * -0.046, cy + 0.060), (s * 0.028, cy - 0.052), (s * 0.050, cy - 0.050)], 0.013, 0.8, NAVY)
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
    guard = lambda p: join(ball(p, (0, 0.035, -0.015), (0.112, 0.060, 0.088)), tube(p, (0, 0.03, -0.02), (0, 0.13, 0.0), 0.070, 0.062), 0.02)
    lo, hi = (-0.16, -0.05, -0.14), (0.16, 0.21, 0.12)
    c = Sheet(-0.16, 0.16, -0.05, 0.21, 512, (18, 19, 23), 0.8)
    for i in range(9):  # quilted neck guard
        c.line([(-0.16, -0.02 + i * 0.022), (0.16, -0.02 + i * 0.022)], 0.003, -1.0)
    return combine("collar", [surface("collarKnit", knit, lo, hi, 0.004, material("collarKnit", color=(24, 43, 88), rough=0.9, shine=0.2), None, 7000),
                              surface("collarGuard", guard, lo, hi, 0.005, material("collarGuard", c), c, 7000)])


def skater():
    """Net-front teammate, seen from the front. Origin between his feet; matches SKATER in sim.js."""
    c = Sheet(-0.55, 0.55, 0.0, 1.90, 1536, (236, 236, 233), 0.8)
    y = c.Y
    c.fill(y < 0.93, (20, 34, 72), 0, 0.6)  # pants
    c.fill(y < 0.57, (236, 236, 233), 0, 0.85)  # socks
    for lo_, hi_, col in ((0.30, 0.38, NAVY), (0.385, 0.405, RED), (0.275, 0.295, RED), (0.955, 1.005, NAVY), (1.015, 1.032, RED)):
        c.fill((y > lo_) & (y < hi_), col, 0.3, 0.85)
    for s in (-1, 1):  # sleeve stripes
        c.fill([(s * 0.30, 1.02), (s * 0.55, 1.14), (s * 0.55, 1.20), (s * 0.27, 1.07)], NAVY, 0.3)
        c.fill([(s * 0.14, 1.47), (s * 0.40, 1.52), (s * 0.40, 1.40), (s * 0.24, 1.42)], NAVY, 0.3)
    k, cy = 1.25, 1.235
    shield = [(k * x, cy + k * v) for x, v in [(-0.082, 0.088), (0, 0.098), (0.082, 0.088), (0.082, -0.015), (0.066, -0.062), (0, -0.108), (-0.066, -0.062), (-0.082, -0.015)]]
    c.fill(shield, NAVY, 0.8, 0.6)
    for s in (-1, 1):
        c.line([(s * -0.05, cy + 0.07), (s * 0.03, cy - 0.06), (s * 0.055, cy - 0.058)], 0.014, 0.5, WHITE)
    folds = noise(c.shape, 0.09 * c.k, 3)
    c.height += np.where(y > 0.93, 5.0, 2.0) * folds
    c.color *= (1 + 0.05 * folds)[..., None]
    c.scan("waffle_pique_cotton", 0.14, 0.5)

    def rumple(p):
        return 0.007 * np.sin(p[..., 1] * 34 + 5 * np.sin(p[..., 0] * 13) + 3 * np.sin(p[..., 2] * 19))

    def torso(p):
        d = join(ball(p, (0, 1.24, 0.0), (0.225, 0.22, 0.165)), ball(p, (0, 1.05, -0.02), (0.215, 0.17, 0.165)), 0.06)
        for s, el, wr in ((-1, (-0.38, 1.10, 0.05), (-0.20, 0.90, 0.24)), (1, (0.38, 1.12, 0.05), (0.22, 0.98, 0.24))):
            d = join(d, ball(p, (s * 0.21, 1.36, 0.0), (0.105, 0.095, 0.10)), 0.05)
            d = join(d, tube(p, (s * 0.21, 1.36, 0), el, 0.085, 0.078), 0.04)
            e, w = np.array(el), np.array(wr)
            d = join(d, tube(p, e, e + (w - e) * 0.72, 0.076, 0.062), 0.03)
        return np.maximum(d + rumple(p), 0.935 - p[..., 1])

    def legs(p):
        d = tube(p, (0, 0.94, -0.03), (0, 0.98, -0.03), 0.19)
        for s in (-1, 1):
            d = join(d, tube(p, (s * 0.10, 0.92, -0.02), (s * 0.22, 0.60, 0.07), 0.150, 0.125), 0.04)
        d = d + rumple(p) * 0.5
        for s in (-1, 1):
            d = np.minimum(d, join(tube(p, (s * 0.22, 0.56, 0.06), (s * 0.29, 0.14, -0.02), 0.086, 0.062), ball(p, (s * 0.225, 0.54, 0.095), (0.075, 0.085, 0.06)), 0.03))
        return d

    def skates(p):
        return np.min([join(tube(p, (s * 0.29, 0.10, -0.06), (s * 0.29, 0.19, -0.05), 0.058), ball(p, (s * 0.31, 0.085, 0.05), (0.052, 0.045, 0.115)), 0.04) for s in (-1, 1)], 0)

    steel = lambda p: np.min([box(p, (s * 0.31, 0.022, 0.0), (0.004, 0.024, 0.14), 0.003) for s in (-1, 1)], 0)

    def gloves(p):
        d = np.minimum(box(p, (-0.19, 0.89, 0.27), (0.062, 0.075, 0.055), 0.03), box(p, (0.21, 0.97, 0.27), (0.062, 0.075, 0.055), 0.03))
        return d + 0.004 * np.cos(p[..., 1] * 2 * np.pi / 0.042)

    helmet = lambda p: cut(cut(ball(p, (0, 1.715, -0.015), (0.108, 0.125, 0.140)), ball(p, (0, 1.640, 0.10), (0.095, 0.085, 0.13)), 0.01), tube(p, (-0.03, 1.80, 0.02), (0.03, 1.80, 0.02), 0.008), 0.004)
    head = lambda p: join(join(ball(p, (0, 1.675, -0.01), (0.076, 0.105, 0.092)), tube(p, (0, 1.672, 0.078), (0, 1.640, 0.096), 0.008, 0.013), 0.012), tube(p, (0, 1.60, -0.03), (0, 1.48, -0.03), 0.062), 0.03)
    visor = lambda p: np.maximum(np.maximum(ball(p, (0, 1.70, -0.01), (0.112, 0.13, 0.152)), -ball(p, (0, 1.70, -0.01), (0.108, 0.126, 0.148))), np.maximum(np.abs(p[..., 1] - 1.678) - 0.036, 0.03 - p[..., 2]))
    f = Sheet(-0.1, 0.1, 1.46, 1.80, 512, (198, 150, 126), 0.55)
    for s in (-1, 1):
        f.fill(1.0 * ((((f.X - s * 0.030) / 0.0125) ** 2 + ((f.Y - 1.677) / 0.006) ** 2) < 1), (215, 210, 203))
        f.fill(1.0 * ((f.X - s * 0.030) ** 2 + (f.Y - 1.677) ** 2 < 0.0055 ** 2), (52, 44, 36))
        f.line([(s * 0.014, 1.694), (s * 0.048, 1.696)], 0.007, 0.2, (62, 42, 30), 0.8)
    f.fill(np.exp(-((f.X / 0.021) ** 2 + ((f.Y - 1.612) / 0.006) ** 2) ** 2), (150, 88, 80))
    # He leans forward, so his head sits low between the shoulders.
    low = lambda fn: lambda p: fn(p + np.array([0, 0.07, 0], np.float32))
    helmet, head, visor = low(helmet), low(head), low(visor)
    f.y0 -= 0.07
    f.y1 -= 0.07
    stick_ = lambda p: np.minimum(tube(p, (0.24, 1.06, 0.29), (-0.42, 0.06, 0.42), 0.0145), box(turn(p, (-0.42, 0.045, 0.42), "y", -12), (-0.55, 0.042, 0.42), (0.150, 0.036, 0.010), 0.008))
    plain = lambda n, col, rough, **k_: material("skater" + n, color=col, rough=rough, **k_)
    lo, hi = (-0.52, 0.0, -0.24), (0.52, 1.55, 0.36)
    tape = plain("Stick", (36, 36, 40), 0.7)
    glass = plain("Visor", (190, 205, 215), 0.05, coat=1.0)
    b = glass.node_tree.nodes["Principled BSDF"]
    b.inputs["Alpha"].default_value = 0.16
    if hasattr(glass, "surface_render_method"):
        glass.surface_render_method = "BLENDED"
    return combine("skater", [
        surface("skaterJersey", torso, (-0.52, 0.90, -0.24), (0.52, 1.52, 0.32), 0.007, material("skaterJersey", c, shine=0.2), c, 26000),
        surface("skaterLegs", legs, (-0.42, 0.05, -0.26), (0.42, 1.18, 0.24), 0.008, material("skaterLegs", c, shine=0.25), c, 16000),
        surface("skaterSkates", skates, (-0.40, 0.03, -0.14), (0.40, 0.27, 0.19), 0.006, plain("Skates", (22, 23, 26), 0.35), None, 7000),
        surface("skaterSteel", steel, (-0.33, -0.01, -0.16), (0.33, 0.06, 0.16), 0.0035, plain("Steel", (205, 208, 212), 0.22, metal=1.0), None, 4000),
        surface("skaterGloves", gloves, (-0.28, 0.78, 0.18), (0.30, 1.08, 0.36), 0.005, plain("Gloves", (20, 38, 80), 0.5), None, 7000),
        surface("skaterHelmet", helmet, (-0.13, 1.49, -0.18), (0.13, 1.79, 0.15), 0.004, plain("Helmet", (236, 236, 234), 0.25, coat=0.6), None, 12000),
        surface("skaterHead", head, (-0.1, 1.35, -0.12), (0.1, 1.73, 0.12), 0.004, material("skaterHead", f), f, 9000),
        surface("skaterVisor", visor, (-0.13, 1.55, 0.0), (0.13, 1.67, 0.16), 0.0035, glass, None, 4000),
        surface("skaterStick", stick_, (-0.75, -0.01, 0.24), (0.30, 1.12, 0.50), 0.006, tape, None, 6000)])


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
        k = np.clip(0.5 + ((u1 - 1) * 0.31 + u2 * 0.30) / 0.10, 0, 1)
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
         "glove": glove, "blocker": blocker, "stick": stick, "blade": blade, "mask": mask, "pants": pants, "collar": collar, "jersey": jersey, "skater": skater}

if __name__ == "__main__":
    import time
    for name in sys.argv[1:] or PARTS:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        t = time.time()
        PARTS[name]()
        out = ROOT / "game" / "assets" / f"{name}.glb"
        bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_yup=True, export_vertex_color="ACTIVE",
                                  export_image_format="JPEG", export_jpeg_quality=88, export_animations=False, export_apply=False)
        print(f"{name}: {out.stat().st_size / 1e6:.1f} MB in {time.time() - t:.0f} s")

// Gives the skater model joints and moves them: the stride, the hockey stop, a slap shot, a celebration. The model
// (assets/skater.glb) is one still figure; here every point of it is tied to bones, and each pose is worked out from
// where his skates, hands and stick should be. Everything is in the figure's own space: x his left, y up, z the way he faces.
import * as THREE from 'three';

const V = (a) => new THREE.Vector3(...a), UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), step = (v, a, b) => { const u = clamp((v - a) / (b - a)); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a + (b - a) * u;

// Where his joints are in the model. Matches skater() in tools/build_goalie.py; s is +1 for his left side.
const PELVIS = V([0, 0.92, -0.03]), WAIST = V([0, 1.06, -0.03]), NECK = V([0, 1.475, -0.02]);
const side = (s) => ({
  hip: V([s * 0.11, 0.88, -0.02]), knee: V([s * 0.222, 0.545, 0.055]), ankle: V([s * 0.288, 0.13, -0.045]), blade: V([s * 0.31, 0, 0]),
  shoulder: V([s * 0.21, 1.36, 0]), elbow: s < 0 ? V([-0.38, 1.10, 0.05]) : V([0.38, 1.12, 0.05]), hand: s < 0 ? V([-0.19, 0.89, 0.27]) : V([0.21, 0.97, 0.27]),
});
const REST = { 1: side(1), '-1': side(-1) }, TOP = V([0.24, 1.06, 0.29]), HEEL = V([-0.42, 0.06, 0.42]), LONG = TOP.distanceTo(HEEL);
const BONES = ['pelvis', 'chest', 'head', 'stick', ...[1, -1].flatMap((s) => ['thigh', 'shin', 'foot', 'upper', 'fore', 'hand'].map((n) => n + s))];
const at = Object.fromEntries(BONES.map((n, i) => [n, i]));

/** Which bones move a point of the model, and how much of each. */
function weigh(kind, x, y, z, arm) {
  const s = x < 0 ? -1 : 1, r = REST[s], out = [];
  const two = (a, b, u) => out.push([a, 1 - u], [b, u]);
  if (kind === 'Jersey') {
    const u1 = along(r.shoulder, r.elbow, x, y, z), u2 = along(r.elbow, r.hand, x, y, z), fore = step((u1 - 1) * 0.31 + u2 * 0.33, -0.055, 0.055), up = step(y, 0.98, 1.22);
    out.push(['upper' + s, arm * (1 - fore)], ['fore' + s, arm * fore], ['pelvis', (1 - arm) * (1 - up)], ['chest', (1 - arm) * up]);
  } else if (kind === 'Pants') {
    const leg = step(-y, -0.93, -0.79), left = step(x, -0.035, 0.035); out.push(['pelvis', 1 - leg], ['thigh1', leg * left], ['thigh-1', leg * (1 - left)]);
  } else if (kind === 'Socks') two('shin' + s, 'thigh' + s, step(y, 0.50, 0.60));
  else if (/^(Boots|Laces|Holders|Steel)$/.test(kind)) out.push(['foot' + s, 1]);
  else if (kind === 'Gloves') out.push(['hand' + s, 1]);
  else if (kind === 'Stick') out.push(['stick', 1]);
  else if (kind === 'Collar') out.push(['chest', 1]);
  else if (kind === 'Neck') two('chest', 'head', step(y, 1.44, 1.53));
  else out.push(['head', 1]); // face, eyes, helmet, strap, visor
  return out.filter((w) => w[1] > 0.003).sort((a, b) => b[1] - a[1]).slice(0, 4);
}

/** How far along from a to b a point is: 0 at a, 1 at b. */
const along = (a, b, x, y, z) => { const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z; return ((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (dx * dx + dy * dy + dz * dz); };
const away = (a, b, x, y, z) => { const u = clamp(along(a, b, x, y, z)); return Math.hypot(x - mix(a.x, b.x, u), y - mix(a.y, b.y, u), z - mix(a.z, b.z, u)); };

/** Which parts of the sweater are sleeve, 0 to 1. The sleeves hang against his sides, so it is spread along the cloth, not through the air. */
function sleeves(p, index) {
  const n = p.length / 3, far = (x, y, z, cy, rx, ry, rz) => { const a = Math.hypot(x / rx, (y - cy) / ry, z / rz); return (a - 1) * Math.min(rx, ry, rz); };
  let w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], r = REST[x < 0 ? -1 : 1];
    const arm = Math.min(away(r.shoulder, r.elbow, x, y, z) - 0.062, away(r.elbow, r.hand, x, y, z) - 0.055), trunk = Math.min(far(x, y, z, 1.24, 0.225, 0.22, 0.165), far(x, y, z + 0.02, 1.02, 0.222, 0.25, 0.175));
    w[i] = Math.abs(x) > 0.10 && arm < trunk && along(r.shoulder, r.elbow, x, y, z) > 0.08 ? 1 : 0;
  }
  for (let k = 0; k < 14; k++) {
    const sum = new Float32Array(n), count = new Float32Array(n);
    for (let i = 0; i < index.length; i += 3) for (let e = 0; e < 3; e++) { const a = index[i + e], b = index[i + (e + 1) % 3]; sum[a] += w[b]; sum[b] += w[a]; count[a]++; count[b]++; }
    w = w.map((v, i) => (count[i] ? 0.4 * v + 0.6 * sum[i] / count[i] : v));
  }
  return w;
}

function bind(geometry, kind, placed) {
  if (geometry.attributes.skinIndex) return;
  const from = geometry.attributes.position, n = from.count, index = new Uint16Array(n * 4), weight = new Float32Array(n * 4), fore = new Float32Array(n), v = new THREE.Vector3(), p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) v.fromBufferAttribute(from, i).applyMatrix4(placed).toArray(p, i * 3);
  const arms = kind === 'Jersey' ? sleeves(p, geometry.index.array) : null;
  for (let i = 0; i < n; i++) {
    const w = weigh(kind, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], arms?.[i]), all = w.reduce((t, a) => t + a[1], 0);
    fore[i] = w.find(([name]) => name.startsWith('fore'))?.[1] || 0;
    w.forEach(([name, much], k) => { index[i * 4 + k] = at[name]; weight[i * 4 + k] = much / all; });
  }
  if (arms) geometry.setAttribute('fore', new THREE.BufferAttribute(fore, 1));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4)); geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
}

/** The turn that takes a bone from its place in the model (a to b, bending toward `bend`) to a new one. */
function basis(along, bend) { const x = along.clone().normalize(), z = x.clone().cross(bend).normalize(), y = z.clone().cross(x); return new THREE.Matrix4().makeBasis(x, y, z); }
function carry(a, b, bend, a2, b2, bend2) {
  const from = basis(b.clone().sub(a), bend), to = basis(b2.clone().sub(a2), bend2);
  return to.multiply(from.transpose()).setPosition(0, 0, 0).premultiply(new THREE.Matrix4().makeTranslation(a2)).multiply(new THREE.Matrix4().makeTranslation(a.clone().negate()));
}
const turned = ([yaw, pitch, roll], from, to) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')).premultiply(new THREE.Matrix4().makeTranslation(to)).multiply(new THREE.Matrix4().makeTranslation(from.clone().negate()));
/** The joint between two bones of lengths l1 and l2 that reach from a to b, bending toward `bend`. */
function joint(a, b, l1, l2, bend) {
  const d = b.clone().sub(a), far = clamp(d.length(), Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.998); d.normalize();
  const k = (l1 * l1 - l2 * l2 + far * far) / (2 * far), out = bend.clone().addScaledVector(d, -bend.dot(d)).normalize();
  return { mid: a.clone().addScaledVector(d, k).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - k * k))), end: a.clone().addScaledVector(d, far) };
}

/** A figure from the wardrobe, with joints. Call pose() every frame. */
export class Skater {
  constructor(figure) {
    this.figure = figure; this.bones = BONES.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; figure.add(b); return b; });
    this.skeleton = new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4())); this.cloth = { time: { value: 0 }, wind: { value: 0 } };
    figure.updateMatrixWorld(true); const home = figure.matrixWorld.clone().invert(), still = []; figure.traverse((o) => { if (o.isMesh) still.push(o); });
    for (const o of still) {
      const kind = o.material.name.replace(/^(skater|teammate|goalie|captain|rookie|veteran)/, '').replace(/Skin$/, ''), placed = home.clone().multiply(o.matrixWorld);
      bind(o.geometry, kind, placed);
      const m = new THREE.SkinnedMesh(o.geometry, o.material); m.name = o.name; m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow; m.visible = o.visible; m.renderOrder = o.renderOrder; m.frustumCulled = false;
      o.removeFromParent(); figure.add(m); m.bind(this.skeleton, placed);
      if (kind === 'Jersey') this.flutter(m.material);
    }
    const discard = figure.userData.discard; figure.userData.discard = () => { this.skeleton.dispose(); discard(); };
    this.pose(ready(0));
  }

  /** Loose cloth ripples in the wind of his own speed. */
  flutter(m) {
    const before = m.onBeforeCompile, key = m.customProgramCacheKey(); m.onBeforeCompile = (s, r) => {
      before?.call(m, s, r); Object.assign(s.uniforms, { clothTime: this.cloth.time, clothWind: this.cloth.wind });
      s.vertexShader = 'uniform float clothTime, clothWind;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float loose = smoothstep(1.34, 0.94, position.y), a = position.y * 26.0 + clothTime * 15.0, b = position.x * 19.0 + sign(position.z) * 2.0;
        transformed += normal * clothWind * loose * (sin(a + b) + 0.6 * sin(a * 1.7 - b * 1.3 + 1.0)) * 0.010; transformed.z -= clothWind * loose * 0.018;`);
    };
    m.customProgramCacheKey = () => key + 'flutter'; m.needsUpdate = true;
  }

  /**
   * p: { hip: [x, y, z], pelvis/chest/head: [turn, nod, tilt], feet: { 1, -1: [x, y, z, turn, nod, tilt] } (where the middle of
   * the blade is), stick: [top x, y, z, heel x, y, z], toe: which way the blade points, hold: 1 when the lower hand is on the
   * stick, free: [x, y, z] where that hand is otherwise }
   */
  pose(p, time = 0, wind = 0) {
    this.cloth.time.value = time; this.cloth.wind.value = wind;
    const set = (n, m) => this.bones[at[n]].matrix.copy(m), hip = V(p.hip), feet = {}, pel = () => turned(p.pelvis, PELVIS, hip);
    for (const s of [1, -1]) { const f = p.feet[s], r = REST[s]; feet[s] = turned(f.slice(3), r.blade, V(f)); set('foot' + s, feet[s]); }
    // He sinks if a skate is further away than his leg is long.
    for (let i = 0; i < 4; i++) for (const s of [1, -1]) {
      const r = REST[s], h = r.hip.clone().applyMatrix4(pel()), a = r.ankle.clone().applyMatrix4(feet[s]), most = (r.hip.distanceTo(r.knee) + r.knee.distanceTo(r.ankle)) * 0.985, flat = Math.hypot(h.x - a.x, h.z - a.z);
      if (h.distanceTo(a) > most) hip.y -= h.y - a.y - Math.sqrt(Math.max(0.05, most * most - flat * flat));
    }
    const pelvis = pel(), chest = turned(p.chest, WAIST, WAIST.clone().applyMatrix4(pelvis)); set('pelvis', pelvis); set('chest', chest);
    const lean = clamp(p.chest[1], 0, 1); // hunched forward, his head sits down between his shoulders
    set('head', turned(p.head, NECK, V([0, 1.475 - 0.075 * lean, -0.02 + 0.02 * lean]).applyMatrix4(chest)));
    const dir = (m, v) => v.clone().transformDirection(m);
    for (const s of [1, -1]) {
      const r = REST[s], h = r.hip.clone().applyMatrix4(pelvis), a = r.ankle.clone().applyMatrix4(feet[s]);
      const fwd = dir(feet[s], V([0, 0, 1])).multiplyScalar(0.60).add(dir(pelvis, V([s * 0.08, 0, 0.55])));
      const { mid } = joint(h, a, r.hip.distanceTo(r.knee), r.knee.distanceTo(r.ankle), fwd), bend = V([s * 0.1, 0, 1]);
      set('thigh' + s, carry(r.hip, r.knee, bend, h, mid, fwd)); set('shin' + s, carry(r.knee, r.ankle, bend, mid, a, fwd));
    }
    const top = V(p.stick), heel = top.clone().add(V(p.stick.slice(3)).sub(top).setLength(LONG)), up = top.clone().sub(heel).normalize();
    set('stick', carry(TOP, HEEL, V([-1, 0, 0]), top, heel, V(p.toe)));
    const grip = { 1: top.clone().addScaledVector(up, -0.10), '-1': top.clone().addScaledVector(up, -0.50) }, axis = { 1: TOP.clone().sub(HEEL).normalize(), '-1': UP };
    if (p.hold < 1) grip[-1].lerp(V(p.free), 1 - p.hold);
    for (const s of [1, -1]) {
      const r = REST[s], sh = r.shoulder.clone().applyMatrix4(chest), l1 = r.shoulder.distanceTo(r.elbow), l2 = r.elbow.distanceTo(r.hand), bend = dir(chest, V([s * 0.9, -0.55, -0.55]));
      const { mid, end } = joint(sh, grip[s], l1, l2, bend), rest = V([s * 0.9, -0.55, -0.55]);
      set('upper' + s, carry(r.shoulder, r.elbow, rest, sh, mid, bend)); set('fore' + s, carry(r.elbow, r.hand, rest, mid, end, bend));
      // The fist closes round the shaft; a free hand just follows the forearm.
      const arm0 = r.hand.clone().sub(r.elbow), arm = end.clone().sub(mid), loose = this.bones[at['fore' + s]].matrix;
      const fist = carry(r.hand, r.hand.clone().add(axis[s]), arm0, end, end.clone().add(up), arm), k = s > 0 ? 1 : p.hold;
      const q = new THREE.Quaternion().setFromRotationMatrix(loose).slerp(new THREE.Quaternion().setFromRotationMatrix(fist), k * 0.75);
      set('hand' + s, new THREE.Matrix4().makeRotationFromQuaternion(q).premultiply(new THREE.Matrix4().makeTranslation(end)).multiply(new THREE.Matrix4().makeTranslation(r.hand.clone().negate())));
    }
  }
}

// ---- Poses
export function blend(a, b, u) {
  if (Array.isArray(a)) return a.map((v, i) => blend(v, b[i], u)); if (typeof a === 'number') return mix(a, b, u);
  return Object.fromEntries(Object.keys(a).map((k) => [k, blend(a[k], b[k], u)]));
}
/** The pose at t among keys [time, pose], easing from one to the next. */
export function through(keys, t) {
  const i = keys.findIndex(([at_]) => at_ > t); if (i === 0) return keys[0][1]; if (i < 0) return keys[keys.length - 1][1];
  return blend(keys[i - 1][1], keys[i][1], step(t, keys[i - 1][0], keys[i][0]));
}

/** Set, knees bent, stick on the ice, breathing and shifting his weight. look: where his head turns. */
export function ready(t, look = 0, low = 0) {
  const b = Math.sin(t * 2.1) * 0.008, w = Math.sin(t * 0.85) * 0.028 + Math.sin(t * 1.7) * 0.006, flex = Math.sin(t * 1.7 + 0.6) * 0.009;
  const tap = Math.sin(t * 2.4) * 0.025;
  return { hip: [w, 0.825 - 0.125 * low + b + flex, -0.09 - 0.075 * low], pelvis: [w * 0.4, 0.20 + 0.16 * low, -w * 1.1],
    chest: [0.05 + w * 0.9, 0.34 + 0.38 * low + b * 2, w * 0.7], head: [look, 0.04 - 0.02 * low, -w * 0.6],
    feet: { 1: [0.21 + 0.08 * low, 0, 0.055, 0.20, 0, 0.08 + w * 1.2], '-1': [-0.21 - 0.08 * low, 0, -0.055, -0.20, 0, -0.08 + w * 1.2] },
    stick: [0.25 + w * 1.1, 0.96 - 0.14 * low + b, 0.37, -0.33 + tap, 0.055, 0.81 + 0.1 * low], toe: [-1, 0, 0.35 + tap * 1.5], hold: 1, free: [-0.3, 0.95, 0.3] };
}

/** Net-front screening & tip-ready battle stance: wide base, shifting weight, blade poised to tip point shots. tip: 0..1 quick deflection sweep. */
export function screening(t, look = 0, tip = 0) {
  const w = Math.sin(t * 1.15) * 0.032 + Math.sin(t * 2.3 + 0.7) * 0.008;
  const b = Math.sin(t * 2.4) * 0.009, flex = Math.sin(t * 1.9 + 0.4) * 0.012;
  const reach = clamp(tip), readyTap = Math.sin(t * 3.2) * 0.02;
  return {
    hip: [w, 0.79 + b + flex - 0.05 * reach, -0.10 - 0.04 * reach],
    pelvis: [w * 0.55 + 0.12 * reach, 0.26 + 0.08 * reach, -w * 1.2],
    chest: [0.08 + w * 1.1 + 0.22 * reach, 0.42 + 0.14 * reach + b * 2, w * 0.8 - 0.06 * reach],
    head: [look - 0.10 * reach, 0.05 + 0.08 * reach, -w * 0.5],
    feet: {
      1: [0.26, 0, 0.045, 0.26, 0, 0.10 + w * 1.1],
      '-1': [-0.26, 0, -0.045, -0.26, 0, -0.10 + w * 1.1],
    },
    stick: [
      0.24 + w * 1.1 + 0.10 * reach, 0.90 + b - 0.06 * reach, 0.40 + 0.06 * reach,
      -0.36 + readyTap + 0.46 * reach, 0.075 + 0.18 * reach, 0.86 + 0.10 * reach,
    ],
    toe: [-1 + 0.45 * reach, 0.15 * reach, 0.42 + readyTap * 1.4],
    hold: 1,
    free: [-0.30, 0.92, 0.32],
  };
}

// One leg through a power-skating stride: [time, out to the side, blade height, forward, toe out, ankle pitch (toe down), inside-edge lean].
// Lands under the hip on a soft glide edge, carves out and back at ~45 deg on a strong inside edge, snaps the toe off the ice, then sweeps low back under the hip.
const LEG = [
  [0.00, 0.075, 0.000,  0.17, 0.05, -0.03, -0.05], // touch-down under hip
  [0.14, 0.070, 0.000,  0.12, 0.09,  0.00,  0.04], // loaded single-leg glide
  [0.27, 0.135, 0.000,  0.02, 0.34,  0.00,  0.34], // inside edge bites in
  [0.43, 0.345, 0.002, -0.19, 0.62,  0.05,  0.52], // peak C-cut lateral-back drive
  [0.56, 0.495, 0.036, -0.38, 0.72,  0.30,  0.44], // full extension & toe-flick snap
  [0.64, 0.485, 0.112, -0.45, 0.64,  0.58,  0.18], // toe lifts off ice, follow-through
  [0.77, 0.265, 0.132, -0.29, 0.32,  0.38,  0.04], // low circular under-hip recovery
  [0.90, 0.110, 0.046,  0.04, 0.10,  0.06, -0.03], // knee drives forward to plant
  [1.00, 0.075, 0.000,  0.17, 0.05, -0.03, -0.05],
];
function leg(u) { // smooth Catmull-Rom through every key
  u = ((u % 1) + 1) % 1; const n = LEG.length - 1, i = LEG.findIndex((k) => k[0] > u) - 1, b = LEG[i], c = LEG[i + 1], a = i ? LEG[i - 1] : [LEG[n - 1][0] - 1, ...LEG[n - 1].slice(1)], d = i + 2 <= n ? LEG[i + 2] : [1 + LEG[1][0], ...LEG[1].slice(1)];
  const h = c[0] - b[0], w = (u - b[0]) / h;
  return b.map((v, k) => { const m0 = (c[k] - a[k]) / (c[0] - a[0]) * h, m1 = (d[k] - v) / (d[0] - b[0]) * h; return (2 * w ** 3 - 3 * w * w + 1) * v + (w ** 3 - 2 * w * w + w) * m0 + (3 * w * w - 2 * w ** 3) * c[k] + (w ** 3 - w * w) * m1; }).slice(1);
}
/** Skating forward. phase: strides taken (one push with each leg per 1). power: 0 easy to 1 flat out. two: both hands on the stick. */
export function skating(phase, power = 1, two = 0, look = 0) {
  const ang = 2 * Math.PI * (phase - 0.25), c = Math.cos(ang), sn = Math.sin(ang);
  // Holds weight cleanly over the glide skate, then transfers crisply onto the next stride.
  const shift = clamp(1.12 * (c - 0.11 * Math.cos(3 * ang)), -1, 1);
  // Sinks deepest through mid-push and drives slightly forward on each thrust.
  const drive = Math.cos(2 * ang - 0.35), surge = Math.sin(2 * ang - 0.25), k = 0.55 + 0.45 * power, feet = {};
  for (const s of [1, -1]) {
    const [x, y, z, toe, nod, edge] = leg(phase + (s > 0 ? 0 : 0.5));
    const py = nod * k, ex = s * edge * k, floor = 0.132 * Math.sin(Math.max(0, py)) + 0.012 * Math.abs(Math.sin(ex));
    feet[s] = [s * (0.065 + (x - 0.065) * k + 0.025) + 0.048 * shift, Math.max(floor, y * k), z * k, s * toe * k, py, ex];
  }
  const swing = -sn * k; // arms pump diagonally against the pushing leg
  // Free arm drives forward-and-inward up to chest height, and trails slightly lower past the hip on backswing.
  const fwdArm = Math.max(0, -swing), backArm = Math.max(0, swing);
  const free = [-0.33 + 0.16 * fwdArm - 0.11 * backArm, 0.80 + 0.17 * fwdArm + 0.06 * backArm, 0.22 + 0.36 * fwdArm - 0.32 * backArm];
  const top = [0.23 + 0.065 * shift + 0.025 * swing, 0.90 - 0.022 * drive, 0.47 + 0.13 * swing];
  const heel = [-0.14 + 0.19 * swing + 0.05 * shift, 0.10 + 0.05 * power + 0.03 * Math.abs(swing), 1.30 + 0.10 * swing];
  // Two-handed stickhandling: smooth forehand/backhand sweep with blade cupping the puck.
  const dPhase = phase * 4 * Math.PI, dangle = Math.sin(dPhase) * 0.21, dVel = Math.cos(dPhase);
  const carryStick = [0.22 + 0.055 * shift + 0.05 * dangle, 0.88 - 0.018 * drive, 0.46 + 0.02 * Math.abs(dangle), -0.28 + dangle, 0.055, 1.07 - 0.04 * Math.abs(dangle)];
  return {
    hip: [0.115 * shift, 0.728 - 0.035 * power - 0.022 * drive, -0.125 + 0.022 * surge],
    pelvis: [-0.21 * sn * k, 0.38 + 0.11 * power - 0.02 * drive, -0.095 * shift],
    chest: [0.28 * sn * k * (1 - 0.62 * two) - 0.04 * dangle * two, 0.56 + 0.21 * power + 0.028 * drive, -0.145 * shift],
    head: [look + 0.035 * sn, 0.045 - 0.015 * drive, 0.035 * shift],
    feet,
    stick: blend([...top, ...heel], carryStick, two),
    toe: blend([-1, 0, 0.50], [-1, 0.04 * dVel, 0.42 + 0.34 * dVel], two),
    hold: two,
    free,
  };
}
/** Digging in sideways to stop. He is turned across his path, which runs toward his side `s`; hard: 0 to 1, whip: early turn inertia. */
export function stopping(s, hard, look, whip = 0) {
  const h = hard, lead = s > 0 ? 1 : -1, trail = -lead;
  const feet = {};
  // Lead outside skate staggers forward and bites hardest on its inside edge; trailing skate carves parallel behind it.
  feet[lead] = [lead * (0.24 + 0.11 * h), 0.016 * h, 0.14 * h, lead * (0.04 + 0.06 * h), 0.03 * h, s * 0.60 * h];
  feet[trail] = [trail * (0.20 - 0.04 * h), 0.014 * h, -0.13 * h, trail * (-0.04 + 0.06 * h), 0.02 * h, s * 0.50 * h];
  return {
    hip: [-s * 0.35 * h, 0.78 - 0.17 * h, -0.09],
    pelvis: [s * 0.14 * whip, 0.26 + 0.10 * h, s * 0.24 * h],
    chest: [s * (0.38 * h - 0.28 * whip), 0.42 + 0.14 * h, s * 0.29 * h],
    head: [look, 0.04 + 0.03 * h, s * 0.04 * h],
    feet,
    stick: [0.22 - s * 0.05 * h, 0.93 - 0.07 * h + 0.06 * whip, 0.44, -0.26 - s * 0.12 * whip, 0.08 + 0.14 * h + 0.08 * whip, 1.00 - 0.08 * h],
    toe: [-1, 0.08 * h, 0.38],
    hold: 1,
    free: [-0.42, 0.98, 0.24],
  };
}
const SHOT = [ // a slap shot to his left: coil on back skate, hips snap open before shoulders, drive onto front skate, follow through
  [0, { hip: [-0.05, 0.75, -0.08], pelvis: [0.10, 0.25, 0.02], chest: [0.16, 0.50, 0], head: [0.25, 0.28, 0], feet: { 1: [0.28, 0, 0.02, 0.48, 0, 0.12], '-1': [-0.28, 0, 0, 0, 0, -0.10] }, stick: [0.22, 0.94, 0.40, -0.12, 0.05, 0.98], toe: [-0.2, 0, 1], hold: 1, free: [0, 1, 0.3] }],
  [0.40, { hip: [-0.18, 0.74, -0.09], pelvis: [-0.30, 0.22, 0.07], chest: [-0.78, 0.42, 0.13], head: [0.30, 0.32, -0.04], feet: { 1: [0.30, 0.025, 0.05, 0.60, 0.10, 0.06], '-1': [-0.28, 0, 0, -0.06, 0, -0.26] }, stick: [0.04, 1.08, 0.42, -1.04, 1.66, 0.08], toe: [-0.9, 0.45, 0.3], hold: 1, free: [0, 1, 0.3] }],
  [0.52, { hip: [0.02, 0.67, -0.06], pelvis: [0.18, 0.29, -0.04], chest: [-0.12, 0.58, 0.04], head: [0.30, 0.34, 0], feet: { 1: [0.39, 0, 0.07, 0.82, 0, 0.24], '-1': [-0.32, 0, -0.02, 0.05, 0.04, -0.22] }, stick: [0.22, 0.94, 0.43, -0.45, 0.58, 0.78], toe: [-0.5, 0.2, 0.85], hold: 1, free: [0, 1, 0.3] }],
  [0.60, { hip: [0.13, 0.64, -0.05], pelvis: [0.38, 0.31, -0.07], chest: [0.42, 0.66, -0.07], head: [0.32, 0.34, 0], feet: { 1: [0.43, 0, 0.08, 0.92, 0, 0.30], '-1': [-0.34, 0.01, -0.04, 0.12, 0.14, -0.18] }, stick: [0.33, 0.86, 0.42, 0.06, 0.035, 0.92], toe: [0, 0, 1], hold: 1, free: [0, 1, 0.3] }],
  [0.78, { hip: [0.22, 0.71, -0.02], pelvis: [0.70, 0.23, -0.06], chest: [1.06, 0.36, -0.06], head: [1.15, 0.04, 0], feet: { 1: [0.44, 0, 0.08, 1.10, 0, 0.18], '-1': [-0.35, 0.075, -0.12, 0.44, 0.54, -0.08] }, stick: [0.53, 1.03, 0.29, 1.40, 0.98, 0.74], toe: [0.6, 0.72, 0.4], hold: 1, free: [0, 1, 0.3] }],
  [1.15, { hip: [0.18, 0.78, -0.02], pelvis: [0.80, 0.18, 0], chest: [1.10, 0.26, 0], head: [1.25, 0, 0], feet: { 1: [0.42, 0, 0.08, 1.10, 0, 0.10], '-1': [-0.18, 0, -0.10, 0.70, 0, -0.08] }, stick: [0.50, 1.02, 0.28, 1.35, 0.70, 0.70], toe: [0.6, 0.7, 0.4], hold: 1, free: [0, 1, 0.3] }],
];
export const SHOT_HIT = 0.60, SHOT_PUCK = [0.12, 0, 1.06];
export const shooting = (t) => through(SHOT, t);
/** The pose at t among keys [time, pose], moving on through each key without stopping, and never past it. */
function flow(keys, t) {
  const n = keys.length - 1; if (t <= keys[0][0]) return keys[0][1]; if (t >= keys[n][0]) return keys[n][1];
  const i = keys.findIndex(([when]) => when > t) - 1, h = keys[i + 1][0] - keys[i][0], w = (t - keys[i][0]) / h;
  const speed = (j, get) => { // no speed at the top or bottom of a movement, else between the speeds on either side
    if (j === 0 || j === n) return 0;
    const v = get(keys[j][1]), before = (v - get(keys[j - 1][1])) / (keys[j][0] - keys[j - 1][0]), next = (get(keys[j + 1][1]) - v) / (keys[j + 1][0] - keys[j][0]); return before * next <= 0 ? 0 : 2 * before * next / (before + next);
  };
  const go = (v, get) => {
    if (Array.isArray(v)) return v.map((x, k) => go(x, (p) => get(p)[k]));
    if (typeof v === 'object') return Object.fromEntries(Object.keys(v).map((k) => [k, go(v[k], (p) => get(p)[k])]));
    const c = get(keys[i + 1][1]); return (2 * w ** 3 - 3 * w * w + 1) * v + (w ** 3 - 2 * w * w + w) * h * speed(i, get) + (3 * w * w - 2 * w ** 3) * c + (w ** 3 - w * w) * h * speed(i + 1, get);
  };
  return go(keys[i][1], (p) => p);
}
const key = (t, hip, pelvis, chest, head, left, right, stick, toe, hold, free) => [t, { hip, pelvis, chest, head, feet: { 1: left, '-1': right }, stick, toe, hold, free }];
// The scorer: gliding out on one leg he winds up and pumps his fist, once more for luck, then opens up to the crowd with his stick in the air.
const SCORER = [
  key(0, [0.02, 0.74, -0.10], [0.05, 0.30, 0], [0.10, 0.46, 0], [0.10, 0.02, 0], [0.20, 0, 0.10, 0.12, 0, 0], [-0.20, 0, -0.10, -0.15, 0, 0], [0.42, 0.98, 0.34, 0.72, 0.16, 1.24], [-1, 0, 0.4], 0, [-0.40, 0.98, 0.22]),
  key(0.34, [0.07, 0.68, -0.13], [-0.12, 0.38, -0.05], [-0.32, 0.58, -0.08], [0.12, 0.08, 0.03], [0.17, 0, 0.10, 0.10, 0, 0], [-0.21, 0.02, -0.18, -0.20, 0.15, 0], [0.50, 0.98, 0.26, 1.02, 0.30, 1.06], [-1, 0, 0.4], 0, [-0.44, 0.86, -0.08]),
  key(0.66, [0.14, 0.84, -0.04], [0.16, 0.06, -0.08], [0.34, 0.04, -0.12], [-0.12, -0.10, 0.06], [0.15, 0, 0.05, 0.10, 0, 0], [-0.17, 0.30, 0.10, -0.12, 0.35, 0], [0.56, 1.14, 0.18, 1.45, 0.92, 0.86], [-0.6, 0.5, 0.4], 0, [-0.26, 1.66, 0.36]),
  key(1.02, [0.09, 0.73, -0.10], [0.02, 0.28, -0.04], [-0.10, 0.44, -0.06], [0.05, 0.02, 0.05], [0.18, 0, 0.08, 0.12, 0, 0], [-0.20, 0.05, 0.10, -0.15, 0.08, 0], [0.52, 1.05, 0.24, 1.25, 0.55, 1.00], [-0.8, 0.3, 0.4], 0, [-0.36, 1.04, 0.24]),
  key(1.36, [0.02, 0.80, -0.06], [0.12, 0.14, 0], [0.24, 0.16, -0.03], [-0.08, -0.04, 0], [0.21, 0, 0.04, 0.16, 0, 0], [-0.22, 0, 0.10, -0.16, 0, 0], [0.55, 1.20, 0.20, 1.42, 1.15, 0.86], [-0.6, 0.5, 0.4], 0, [-0.30, 1.52, 0.38]),
  key(1.72, [-0.05, 0.76, -0.09], [0, 0.22, 0.04], [-0.06, 0.32, 0.05], [0.02, 0.02, -0.03], [0.23, 0, 0.00, 0.20, 0, 0], [-0.22, 0, 0.12, -0.16, 0, 0], [0.54, 1.22, 0.22, 1.36, 1.45, 0.76], [-0.6, 0.5, 0.4], 0, [-0.42, 1.10, 0.22]),
  key(2.35, [-0.03, 0.85, -0.05], [-0.06, 0.02, 0.03], [-0.14, -0.10, 0.09], [-0.10, -0.14, -0.05], [0.25, 0, -0.02, 0.24, 0, 0], [-0.23, 0, 0.12, -0.20, 0, 0], [0.47, 1.70, 0.14, 0.98, 2.90, 0.30], [-0.8, 0.4, 0.2], 0, [-0.68, 1.42, 0.16]),
  key(3.30, [0.04, 0.84, -0.05], [0.04, 0.04, -0.03], [0.06, -0.06, -0.04], [0.22, -0.10, 0.03], [0.25, 0, 0.02, 0.24, 0, 0], [-0.24, 0, 0.08, -0.22, 0, 0], [0.50, 1.66, 0.18, 1.12, 2.80, 0.42], [-0.8, 0.4, 0.2], 0, [-0.66, 1.50, 0.20]),
  key(4.20, [0.03, 0.80, -0.08], [0.06, 0.14, -0.02], [0.14, 0.14, -0.03], [0.48, 0.00, 0.04], [0.24, 0, 0.05, 0.22, 0, 0], [-0.23, 0, 0.02, -0.20, 0, 0], [0.54, 1.14, 0.32, 1.22, 0.85, 1.20], [-0.8, 0.2, 0.4], 0, [-0.42, 1.10, 0.26]),
  key(5.20, [0.00, 0.81, -0.08], [0.04, 0.16, 0], [0.10, 0.18, 0], [0.42, 0.00, 0.02], [0.23, 0, 0.05, 0.22, 0, 0], [-0.23, 0, 0.00, -0.20, 0, 0], [0.42, 0.95, 0.36, 0.62, 0.055, 1.14], [-1, 0, 0.4], 0, [-0.40, 0.98, 0.24]),
];
// His teammate: the stick thrown up in both hands and shaken, then he points him out, and taps the ice for him.
const TEAMMATE = [
  key(0, [-0.02, 0.78, -0.10], [-0.08, 0.22, 0], [-0.10, 0.36, 0], [-0.30, 0.04, 0], [0.24, 0, 0.02, 0.25, 0, 0], [-0.24, 0, 0.06, -0.20, 0, 0], [0.25, 0.98, 0.36, -0.50, 0.20, 1.10], [-1, 0, 0.35], 1, [-0.30, 0.98, 0.34]),
  key(0.24, [-0.03, 0.71, -0.13], [-0.05, 0.34, 0.02], [-0.06, 0.52, 0.03], [-0.20, 0.06, 0], [0.24, 0, 0.02, 0.25, 0, 0], [-0.24, 0, 0.06, -0.20, 0, 0], [0.26, 0.92, 0.38, -0.90, 0.60, 0.90], [-0.6, 0.5, 0.4], 1, [-0.30, 0.95, 0.34]),
  key(0.80, [-0.05, 0.87, -0.04], [0, 0.02, 0.03], [0.04, -0.12, 0.05], [-0.10, -0.12, -0.03], [0.25, 0.05, -0.08, 0.28, 0.25, 0], [-0.22, 0, 0.08, -0.18, 0, 0], [0.32, 1.74, 0.20, -0.90, 2.22, 0.24], [0, 0.6, 0.6], 1, [-0.12, 1.74, 0.22]),
  key(1.12, [-0.01, 0.81, -0.07], [0.02, 0.10, 0], [0.08, 0.06, 0], [-0.06, -0.02, 0.02], [0.25, 0, -0.04, 0.28, 0, 0], [-0.23, 0, 0.08, -0.18, 0, 0], [0.32, 1.54, 0.32, -0.94, 1.90, 0.40], [0, 0.6, 0.6], 1, [-0.12, 1.56, 0.32]),
  key(1.46, [0.04, 0.86, -0.04], [0, 0.03, -0.03], [-0.04, -0.09, -0.05], [-0.16, -0.10, 0.03], [0.25, 0, 0.00, 0.26, 0, 0], [-0.23, 0.02, 0.05, -0.18, 0.05, 0], [0.30, 1.72, 0.22, -0.96, 2.08, 0.28], [0, 0.6, 0.6], 1, [-0.14, 1.72, 0.22]),
  key(1.98, [0.03, 0.78, -0.09], [-0.08, 0.18, -0.02], [-0.10, 0.28, -0.03], [-0.40, 0.02, 0.02], [0.25, 0, 0.04, 0.26, 0, 0], [-0.23, 0, 0.02, -0.20, 0, 0], [0.40, 1.16, 0.34, 0.10, 0.30, 1.30], [-0.8, 0.3, 0.4], 0, [-0.30, 1.16, 0.34]),
  key(2.45, [-0.05, 0.80, -0.06], [-0.20, 0.10, 0.04], [-0.38, 0.12, 0.08], [-0.72, -0.02, -0.03], [0.26, 0, 0.02, 0.26, 0, 0], [-0.25, 0, 0.08, -0.32, 0, 0], [0.46, 1.00, 0.28, 0.66, 0.20, 1.22], [-1, 0.1, 0.4], 0, [-0.72, 1.40, 0.26]),
  key(3.05, [-0.06, 0.79, -0.07], [-0.20, 0.13, 0.05], [-0.34, 0.17, 0.08], [-0.66, 0.02, -0.05], [0.26, 0, 0.02, 0.26, 0, 0], [-0.25, 0, 0.08, -0.32, 0, 0], [0.45, 0.99, 0.29, 0.62, 0.18, 1.22], [-1, 0.1, 0.4], 0, [-0.71, 1.36, 0.30]),
  key(3.60, [-0.01, 0.76, -0.10], [-0.08, 0.24, 0], [-0.12, 0.38, 0.01], [-0.50, 0.03, 0], [0.25, 0, 0.04, 0.25, 0, 0], [-0.24, 0, 0.02, -0.24, 0, 0], [0.30, 0.98, 0.38, -0.24, 0.22, 1.12], [-1, 0, 0.35], 0.9, [-0.20, 0.90, 0.40]),
  key(3.82, [0, 0.745, -0.11], [-0.07, 0.26, 0], [-0.10, 0.42, 0], [-0.46, 0.04, 0], [0.25, 0, 0.04, 0.25, 0, 0], [-0.24, 0, 0.02, -0.24, 0, 0], [0.28, 0.93, 0.38, -0.30, 0.055, 0.98], [-1, 0, 0.35], 1, [-0.20, 0.90, 0.40]),
  key(4.02, [0, 0.755, -0.10], [-0.07, 0.25, 0], [-0.11, 0.40, 0], [-0.44, 0.03, 0], [0.25, 0, 0.04, 0.25, 0, 0], [-0.24, 0, 0.02, -0.24, 0, 0], [0.28, 0.96, 0.38, -0.28, 0.24, 1.06], [-1, 0, 0.35], 1, [-0.20, 0.90, 0.40]),
  key(4.20, [0, 0.745, -0.11], [-0.07, 0.26, 0], [-0.10, 0.42, 0], [-0.42, 0.04, 0], [0.25, 0, 0.04, 0.25, 0, 0], [-0.24, 0, 0.02, -0.24, 0, 0], [0.28, 0.93, 0.38, -0.30, 0.055, 0.98], [-1, 0, 0.35], 1, [-0.20, 0.90, 0.40]),
  key(5.20, [0.02, 0.79, -0.09], [-0.04, 0.20, 0], [-0.06, 0.32, 0], [-0.28, 0.02, 0], [0.24, 0, 0.04, 0.22, 0, 0], [-0.24, 0, 0.00, -0.22, 0, 0], [0.27, 0.96, 0.38, -0.32, 0.055, 0.92], [-1, 0, 0.35], 1, [-0.20, 0.90, 0.40]),
];
/** After a goal: who is 'scorer' or 'teammate'. A movement starts in the hips; the chest, arms and head follow a moment later. */
export function celebrating(who, t) {
  const keys = who === 'scorer' ? SCORER : TEAMMATE, p = flow(keys, t), chest = flow(keys, t - 0.03).chest, arms = flow(keys, t - 0.05), head = flow(keys, t - 0.09).head, sway = Math.sin(t * 1.9) * 0.012 + Math.sin(t * 3.1 + 1) * 0.006;
  return { ...p, hip: [p.hip[0] + sway, p.hip[1], p.hip[2]], chest: [chest[0] + sway, chest[1], chest[2] - sway], head, stick: arms.stick, toe: arms.toe, hold: arms.hold, free: arms.free };
}

/**
 * Coming in fast and stopping hard at t = hit. s: the side he turns toward his path. Returns the pose and how far his body is turned.
 * Unweights briefly before whipping the hips perpendicular, digs hard on both edges with a deep counter-lean, then uncoils into ready().
 */
export function arriving(t, hit, s, phase, two = 0, after = 0.45) {
  const pivot = step(t, hit - 0.34, hit - 0.02), rest = step(t, hit + after, hit + after + 0.58);
  // Brief unweight pop into the pivot, then hard edge bite and slight turn overshoot before settling.
  const whip = Math.sin(pivot * Math.PI), dig = step(t, hit - 0.18, hit + 0.04) * (1 - 0.35 * step(t, hit + 0.16, hit + after + 0.15));
  const over = Math.sin(step(t, hit - 0.06, hit + 0.34) * Math.PI) * 0.09;
  const turn = -s * ((1.22 + over) * pivot - 0.86 * rest);
  const stop = stopping(s, dig, s * 0.95, whip);
  const skate = skating(phase, 1 - 0.3 * pivot, two, s * 0.35 * pivot);
  const pose = blend(blend(skate, stop, pivot), ready(t, s * 0.33), rest);
  // Subtle unweight pop as skates snap sideways, and springy knee compression right at peak deceleration.
  pose.hip[1] += 0.045 * whip * (1 - dig) - 0.032 * Math.sin(step(t, hit - 0.04, hit + 0.28) * Math.PI);
  return { turn, pose };
}

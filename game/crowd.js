// The people in the stands: one low-detail seated figure, drawn a few thousand times with
// different clothes. They fidget, and get to their feet with their arms up when you score.
import * as THREE from 'three';

const SHIRT = 0, SKIN = 1, HAIR = 2, PANTS = 3;

/** One figure. Every vertex has a seated and a cheering position. */
function figure() {
  const seated = [], cheer = [], normal = [], part = [], index = [];
  const add = (geo, kind, m0, m1) => {
    const base = seated.length / 3, p = geo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      seated.push(...v.fromBufferAttribute(p, i).applyMatrix4(m0)); cheer.push(...v.fromBufferAttribute(p, i).applyMatrix4(m1));
      normal.push(...v.fromBufferAttribute(geo.attributes.normal, i).transformDirection(m0)); part.push(kind);
    }
    for (const i of geo.index.array) index.push(base + i);
  };
  const UP = new THREE.Vector3(0, 1, 0), V = (a) => new THREE.Vector3(...a);
  const limb = (a, b, r, kind, a1 = a, b1 = b) => {
    const span = (p, q) => { const d = V(q).sub(V(p)); return new THREE.Matrix4().compose(V(p).add(V(q)).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()), new THREE.Vector3(1, d.length() / V(b).sub(V(a)).length(), 1)); };
    add(new THREE.CapsuleGeometry(r, V(a).distanceTo(V(b)), 2, 7), kind, span(a, b), span(a1, b1));
  };
  const ball = (c, r, kind, c1 = c) => { const m = (p) => new THREE.Matrix4().makeTranslation(...p).multiply(new THREE.Matrix4().makeScale(...r)); add(new THREE.SphereGeometry(1, 10, 7), kind, m(c), m(c1)); };
  const S = 0.38; // how far they rise to stand
  const up = ([x, y, z]) => [x, y + S, z];
  ball([0, 0.74, 0], [0.185, 0.30, 0.13], SHIRT, [0, 0.74 + S, 0]);
  limb([-0.13, 0.95, 0], [0.13, 0.95, 0], 0.085, SHIRT, up([-0.13, 0.95, 0]), up([0.13, 0.95, 0]));
  for (const s of [-1, 1]) {
    const sh = [s * 0.20, 0.94, 0], el = [s * 0.27, 0.68, 0.06], wr = [s * 0.13, 0.60, 0.28];
    const el1 = [s * 0.34, 1.15 + S, 0.06], wr1 = [s * 0.27, 1.42 + S, 0.05];
    limb(sh, el, 0.058, SHIRT, up(sh), el1); limb(el, wr, 0.050, SHIRT, el1, wr1);
    ball(wr, [0.045, 0.045, 0.05], SKIN, [s * 0.26, 1.50 + S, 0.05]);
    limb([s * 0.09, 0.50, 0.02], [s * 0.11, 0.50, 0.42], 0.075, PANTS, [s * 0.09, 0.84, 0], [s * 0.10, 0.46, 0.02]);
    limb([s * 0.11, 0.46, 0.43], [s * 0.11, 0.08, 0.40], 0.055, PANTS, [s * 0.10, 0.44, 0.02], [s * 0.10, 0.06, 0.0]);
  }
  limb([0, 1.0, 0], [0, 1.10, 0.01], 0.05, SKIN, up([0, 1.0, 0]), up([0, 1.10, 0.01]));
  ball([0, 1.20, 0.02], [0.078, 0.108, 0.092], SKIN, up([0, 1.20, 0.02]));
  ball([0, 1.240, -0.014], [0.092, 0.098, 0.100], HAIR, up([0, 1.240, -0.014]));
  ball([0, 1.262, 0.030], [0.080, 0.050, 0.082], HAIR, up([0, 1.262, 0.030]));
  const g = new THREE.InstancedBufferGeometry(), set = (n, a, k) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
  set('position', seated, 3); set('cheer', cheer, 3); set('normal', normal, 3); set('part', part, 1); g.setIndex(index);
  return g;
}

const VERT = /* glsl */`
attribute vec3 cheer; attribute float part; attribute vec4 seat; attribute vec3 shirt, skin, hair, extra; // extra: random, size, stripe
uniform float time, excite; varying vec3 vN, vC, vHead; varying float vLit;
void main() {
  float r = extra.x, on = smoothstep(r * 0.5, r * 0.5 + 0.35, excite), hop = on * abs(sin(time * (5.0 + r * 3.0) + r * 40.0)) * 0.10;
  vec3 p = mix(position, cheer, on);
  p.xz += vec2(sin(time * (0.5 + r) + r * 60.0), cos(time * (0.4 + r) + r * 90.0)) * 0.02 * smoothstep(0.45, 1.2, position.y) * (1.0 + 2.0 * on); p.y += hop;
  p *= extra.y;
  float c = cos(seat.w), s = sin(seat.w); mat3 turn = mat3(c, 0, -s, 0, 1, 0, s, 0, c);
  vN = turn * normal; vec4 w = vec4(turn * p + seat.xyz, 1.0);
  vC = part < 0.5 ? shirt : part < 1.5 ? skin : part < 2.5 ? hair : vec3(0.018, 0.022, 0.035);
  if (part < 0.5 && extra.z > 0.5 && position.y > 0.56 && position.y < 0.66) vC = extra.z > 1.5 ? vec3(0.0, 0.14, 0.04) : vec3(0.85, 0.42, 0.02);
  vHead = part > 0.5 && part < 1.5 ? vec3((position.xy - vec2(0.0, 1.20)) / vec2(0.078, 0.108), step(0.03, position.z) * step(1.1, position.y)) : vec3(0.0);
  // The ice throws light up at the front rows, and less at the rows behind.
  vec3 toIce = turn * normalize(vec3(0.0, -0.25, 1.0));
  vLit = 0.055 + 0.62 * pow(max(dot(vN, toIce) * 0.6 + 0.4, 0.0), 2.0) * mix(1.0, 0.30, smoothstep(0.3, 5.0, seat.y)) + 0.30 * pow(max(vN.y, 0.0), 2.0);
  vLit *= smoothstep(0.35, 0.95, position.y) * 0.75 + 0.25;
  gl_Position = projectionMatrix * modelViewMatrix * w;
}`;
const FRAG = `uniform vec3 beacon; varying vec3 vN, vC, vHead; varying float vLit;
void main() {
  vec2 e = vec2(abs(vHead.x) - 0.40, vHead.y - 0.12) / vec2(0.30, 0.13), m = vec2(vHead.x, vHead.y + 0.50) / vec2(0.32, 0.09); // eyes and mouth
  float face = 1.0 - vHead.z * (0.65 * exp(-dot(e, e)) + 0.45 * exp(-dot(m, m)) + 0.25 * smoothstep(0.5, 1.0, abs(vHead.x)));
  gl_FragColor = vec4(vC * face * (vLit * vec3(0.92, 0.97, 1.08) + beacon), 1.0);
}`;

/** seats: [x, floor height, z, direction faced]. */
export function buildCrowd(seats) {
  const g = figure(), n = seats.length, rand = Math.random, pick = (a) => a[rand() * a.length | 0];
  const rgb = (hex) => new THREE.Color(hex).toArray(), put = { seat: [], shirt: [], skin: [], hair: [], extra: [] };
  // About half wear the home team's colours.
  const team = ['#046a38', '#04592f', '#17181b', '#1c1e21', '#e4e6ea', '#dfe2e8', '#e0a012'].map(rgb), plain = ['#16181d', '#22262e', '#3a3f48', '#5a5148', '#6b1f25', '#2f4a3a', '#8b8d92', '#2b3550', '#b9b2a4', '#704a2a'].map(rgb);
  const skins = ['#e3b797', '#d6a27e', '#c08a64', '#8d5d3f', '#5f3c28', '#edc6a8'].map(rgb), hairs = ['#1a1310', '#2e1f16', '#4d3421', '#8a6a42', '#b9b3aa', '#0e0d0d'].map(rgb), hats = ['#046a38', '#e4e6ea', '#e0a012', '#16181d'].map(rgb);
  for (const s of seats) {
    const fan = rand() < 0.52, shirt = fan ? pick(team) : pick(plain), shade = 0.8 + rand() * 0.35;
    put.seat.push(...s); put.shirt.push(...shirt.map((v) => v * shade)); put.skin.push(...pick(skins)); put.hair.push(...pick(rand() < 0.22 ? hats : hairs));
    put.extra.push(rand(), 0.92 + rand() * 0.16, fan ? (shirt[0] > 0.5 ? 2 : 1) : 0);
  }
  for (const [k, a] of Object.entries(put)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), a.length / n));
  g.instanceCount = n;
  const uniforms = { time: { value: 0 }, excite: { value: 0 }, beacon: { value: new THREE.Color(0, 0, 0) } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG })); mesh.frustumCulled = false;

  // Camera flashes here and there, many more after a goal.
  const spots = seats.filter(() => rand() < 0.12), fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(spots.flatMap(([x, y, z, a]) => [x + Math.sin(a) * 0.3, y + 1.25, z + Math.cos(a) * 0.3]), 3));
  fg.setAttribute('r', new THREE.Float32BufferAttribute(spots.map(rand), 1));
  const flashes = new THREE.Points(fg, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float r; uniform float time, excite; varying float v; void main() { float k = floor(time * 9.0 + r * 50.0), n = fract(sin(k * 12.9898 + r * 7823.3) * 43758.5); v = step(mix(0.9993, 0.975, excite), n) * (1.0 - fract(time * 9.0 + r * 50.0)); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = v > 0.0 ? 90.0 / -p.z : 0.0; }',
    fragmentShader: 'varying float v; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * 14.0 * v * pow(max(1.0 - d, 0.0), 2.0), 1.0); }' }));
  flashes.frustumCulled = false;
  return { objects: [mesh, flashes], uniforms };
}

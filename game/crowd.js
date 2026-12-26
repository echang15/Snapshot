// The people in the stands: one low-detail seated figure, drawn a few thousand times with
// different clothes. They fidget, and get to their feet with their arms up when you score.
// The rows nearest the glass are detailed people instead, made by tools/build_fans.py.
import * as THREE from 'three';
import { FANS, STANDINS } from './post.js';
import { LOGO } from './boards.js';

const people = await fetch('assets/fans.json').then((r) => r.json()), blob = await fetch('assets/fans.bin').then((r) => r.arrayBuffer());
const outfits = await new THREE.TextureLoader().loadAsync('assets/fans.webp'); outfits.colorSpace = THREE.SRGBColorSpace; outfits.flipY = false; outfits.anisotropy = 8;
const crest = new THREE.Texture(LOGO); crest.colorSpace = THREE.SRGBColorSpace; crest.generateMipmaps = true; crest.minFilter = THREE.LinearMipmapLinearFilter; crest.needsUpdate = true;

const SHIRT = 0, SKIN = 1, HAIR = 2, PANTS = 3;

/** One figure. Every vertex has a seated and a cheering position. rough: fewer triangles, for far away and for the reflection in the ice. */
function figure(rough) {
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
    add(new THREE.CapsuleGeometry(r, V(a).distanceTo(V(b)), rough ? 1 : 2, rough ? 5 : 7), kind, span(a, b), span(a1, b1));
  };
  const ball = (c, r, kind, c1 = c) => { const m = (p) => new THREE.Matrix4().makeTranslation(...p).multiply(new THREE.Matrix4().makeScale(...r)); add(new THREE.SphereGeometry(1, rough ? 6 : 10, rough ? 5 : 7), kind, m(c), m(c1)); };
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

// The detailed people. Each point has a sitting and a cheering position and normal.
const NEAR_VERT = /* glsl */`
attribute vec3 cheer, cheerNormal; attribute vec4 look; attribute vec4 seat; attribute vec3 shirt, extra;
uniform float time, excite; varying vec3 vN, vShirt, vChest; varying vec2 vUv; flat varying float vKind; varying float vHigh, vDim;
void main() {
  float r = extra.x, on = smoothstep(r * 0.5, r * 0.5 + 0.35, excite), hop = on * abs(sin(time * (4.0 + r * 3.0) + r * 40.0)) * 0.07;
  vec3 p = mix(position, cheer, on); p.y += sin(on * 3.1416) * 0.06 + hop;
  p.xz += vec2(sin(time * (0.5 + r) + r * 60.0), cos(time * (0.4 + r) + r * 90.0)) * 0.018 * smoothstep(0.45, 1.2, position.y) * (1.0 + 2.5 * on);
  float c = cos(seat.w), s = sin(seat.w); mat3 turn = mat3(c, 0, -s, 0, 1, 0, s, 0, c);
  vN = turn * mix(look.xyz, cheerNormal, on); vUv = uv; vKind = look.w * 127.0; vShirt = shirt;
  vChest = vec3((position.x) / 0.20 + 0.5, 0.5 - (position.y - 0.86) / 0.23, look.z < 0.35 ? 0.0 : extra.z > 0.5 ? 1.0 : 0.6);
  vHigh = position.y; vDim = mix(1.0, 0.30, smoothstep(0.3, 5.0, seat.y));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(turn * p * extra.y + seat.xyz, 1.0);
}`;
const NEAR_FRAG = /* glsl */`
uniform sampler2D outfits, crest; uniform vec3 beacon; varying vec3 vN, vShirt, vChest; varying vec2 vUv; flat varying float vKind; varying float vHigh, vDim;
void main() {
  vec4 t = texture2D(outfits, vUv); if (vKind > 1.5 && vKind < 2.5 && t.a < 0.45) discard;
  vec3 c = t.rgb, n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  if (vKind < 0.5) { // dyed to this fan's colour, keeping the folds but not the print on the front
    if (vChest.z > 0.3) c = mix(texture2D(outfits, vUv, 5.0).rgb, c, smoothstep(0.14, 0.18, length((vChest.xy - 0.5) * vec2(0.20, 0.23))));
    c = vShirt * clamp(0.45 + 3.2 * dot(c, vec3(0.35, 0.4, 0.25)), 0.4, 1.5);
    vec2 q = vChest.xy; if (vChest.z > 0.99 && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) { vec4 k = texture2D(crest, vec2(q.x, 1.0 - q.y)); c = mix(c, k.rgb, k.a); }
  } else if (vKind > 2.5) c *= 0.45;
  else if (vKind < 1.5) c = pow(c, vec3(0.82)) * 0.9;
  vec3 toIce = normalize(vec3(0.0, -0.25, 1.0));
  float up = max(n.y, 0.0), wrap = max(dot(n, toIce) * 0.6 + 0.4, 0.0), rim = max(-n.z * 0.3 + n.y * 0.5, 0.0);
  float lit = (0.06 + 0.60 * wrap * wrap * vDim * 1.35 + 0.42 * up * up + 0.10 * rim) * (smoothstep(0.30, 0.85, vHigh) * 0.75 + 0.25);
  gl_FragColor = vec4(c * (lit * vec3(0.95, 0.98, 1.05) + beacon), 1.0);
}`;

/** Splits seat numbers from..to into blocks `size` metres across, so the ones out of view can be skipped: [seat numbers, sphere around them]. */
export function blocks(seats, from, to, size) {
  const all = new Map();
  for (let i = from; i < to; i++) { const k = `${Math.floor(seats[i][0] / size)} ${Math.floor(seats[i][2] / size)}`; if (!all.has(k)) all.set(k, []); all.get(k).push(i); }
  return [...all.values()].map((mine) => {
    const box = new THREE.Box3().setFromPoints(mine.map((i) => new THREE.Vector3(...seats[i]))); box.min.x -= 0.8; box.min.z -= 0.8; box.max.x += 0.8; box.max.z += 0.8; box.max.y += 2.3; // room to stand up and cheer
    return [mine, box.getBoundingSphere(new THREE.Sphere())];
  });
}

/** Draws the seats as detailed people. put: the per-fan data, as for the simple crowd. */
function detailed(seats, put, uniforms) {
  const material = new THREE.ShaderMaterial({ uniforms: { ...uniforms, outfits: { value: outfits }, crest: { value: crest } }, vertexShader: NEAR_VERT, fragmentShader: NEAR_FRAG, side: THREE.DoubleSide });
  const who = seats.map(() => 0); let before = -1; // nobody sits next to their double
  seats.forEach((_, i) => { do who[i] = Math.random() * people.people.length | 0; while (who[i] === before); before = who[i]; });
  const parts = blocks(seats, 0, seats.length, 9);
  return people.people.flatMap(({ points, index, at }, k) => {
    const g = new THREE.BufferGeometry();
    const pos = new Int16Array(blob, at, points * 8), nor = new THREE.InterleavedBuffer(new Int8Array(blob, at + points * 16, points * 8), 8);
    const real = (off) => { const a = new Float32Array(points * 3); for (let i = 0; i < points; i++) for (let c = 0; c < 3; c++) a[i * 3 + c] = pos[i * 8 + off + c] * people.scale; return new THREE.BufferAttribute(a, 3); };
    g.setAttribute('position', real(0)); g.setAttribute('cheer', real(4));
    g.setAttribute('look', new THREE.InterleavedBufferAttribute(nor, 4, 0, true)); g.setAttribute('cheerNormal', new THREE.InterleavedBufferAttribute(nor, 3, 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(blob, at + points * 24, points * 2), 2, true)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(blob, at + points * 28, index), 1));
    return parts.map(([all, sphere]) => [all.filter((i) => who[i] === k), sphere]).filter(([mine]) => mine.length).map(([mine, sphere]) => placed(g, mine, sphere, put, ['seat', 'shirt', 'extra'], material, FANS));
  });
}

const SIZES = { seat: 4, shirt: 3, skin: 3, hair: 3, extra: 3 };
/** One shape drawn at each of the seats `mine`. */
function placed(shape, mine, sphere, put, names, material, layer) {
  const g = new THREE.InstancedBufferGeometry(); g.index = shape.index; Object.assign(g.attributes, shape.attributes); g.instanceCount = mine.length; g.boundingSphere = sphere;
  for (const name of names) { const size = SIZES[name]; g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(mine.flatMap((i) => put[name].slice(i * size, i * size + size))), size)); }
  const m = new THREE.Mesh(g, material); m.userData.layer = layer; return m;
}

const FAR = 24; // metres to a block of seats before its people are drawn roughly

/** seats: [x, floor height, z, direction faced], nearest to the net first. The first `close` of them get detailed people. */
export function buildCrowd(seats, close) {
  const fine = figure(), rough = figure(true), n = seats.length, rand = Math.random, pick = (a) => a[rand() * a.length | 0];
  const rgb = (hex) => new THREE.Color(hex).toArray(), put = { seat: [], shirt: [], skin: [], hair: [], extra: [] };
  // About half wear the home team's colours.
  const team = ['#046a38', '#04592f', '#17181b', '#1c1e21', '#e4e6ea', '#dfe2e8', '#e0a012'].map(rgb), plain = ['#16181d', '#22262e', '#3a3f48', '#5a5148', '#6b1f25', '#2f4a3a', '#8b8d92', '#2b3550', '#b9b2a4', '#704a2a'].map(rgb);
  const skins = ['#e3b797', '#d6a27e', '#c08a64', '#8d5d3f', '#5f3c28', '#edc6a8'].map(rgb), hairs = ['#1a1310', '#2e1f16', '#4d3421', '#8a6a42', '#b9b3aa', '#0e0d0d'].map(rgb), hats = ['#046a38', '#e4e6ea', '#e0a012', '#16181d'].map(rgb);
  for (const s of seats) {
    const fan = rand() < 0.52, shirt = fan ? pick(team) : pick(plain), shade = 0.8 + rand() * 0.35;
    put.seat.push(...s); put.shirt.push(...shirt.map((v) => v * shade)); put.skin.push(...pick(skins)); put.hair.push(...pick(rand() < 0.22 ? hats : hairs));
    put.extra.push(rand(), 0.92 + rand() * 0.16, fan ? (shirt[0] > 0.5 ? 2 : 1) : 0);
  }
  const uniforms = { time: { value: 0 }, excite: { value: 0 }, beacon: { value: new THREE.Color(0, 0, 0) } };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const simple = (shape, [mine, sphere], layer) => placed(shape, mine, sphere, put, Object.keys(put), material, layer);
  /** The rows behind: closer blocks in full, the rest roughly. */
  const rows = blocks(seats, close, n, 7).map((block) => {
    const lod = new THREE.LOD(), { center } = block[1]; lod.position.copy(center); lod.userData.layer = FANS;
    for (const [shape, from] of [[fine, 0], [rough, FAR]]) { const m = simple(shape, block, FANS); m.position.copy(center).negate(); lod.addLevel(m, from, 0.05); } // the seats are already where they belong
    return lod;
  });
  const front = detailed(seats.slice(0, close), put, uniforms), stand = blocks(seats, 0, close, 7).map((b) => simple(fine, b, FANS)); for (const m of stand) m.visible = false;
  const mirrored = blocks(seats, 0, n, 9).map((b) => simple(rough, b, STANDINS)); // what the ice reflects

  // Camera flashes here and there, many more after a goal.
  const spots = seats.filter(() => rand() < 0.12), fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(spots.flatMap(([x, y, z, a]) => [x + Math.sin(a) * 0.3, y + 1.25, z + Math.cos(a) * 0.3]), 3));
  fg.setAttribute('r', new THREE.Float32BufferAttribute(spots.map(rand), 1));
  const flashes = new THREE.Points(fg, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float r; uniform float time, excite; varying float v; void main() { float k = floor(time * 9.0 + r * 50.0), n = fract(sin(k * 12.9898 + r * 7823.3) * 43758.5); v = step(mix(0.9993, 0.975, excite), n) * (1.0 - fract(time * 9.0 + r * 50.0)); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = v > 0.0 ? 90.0 / -p.z : 0.0; }',
    fragmentShader: 'varying float v; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * 14.0 * v * pow(max(1.0 - d, 0.0), 2.0), 1.0); }' }));
  flashes.frustumCulled = false;
  /** on: anyone at all. light: simple people in the front rows too, and rough ones from nearer. */
  const show = (on, light) => {
    for (const m of [...rows, ...mirrored, flashes]) m.visible = on; for (const m of front) m.visible = on && !light; for (const m of stand) m.visible = on && light;
    for (const l of rows) l.levels[1].distance = light ? FAR / 2 : FAR;
  };
  return { objects: [...rows, ...stand, ...mirrored, ...front, flashes], uniforms, show };
}

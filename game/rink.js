// The arena: ice, net, boards, glass, crowd and lights.
import * as THREE from 'three';
import { Reflector } from './vendor/Reflector.js';
import { NET } from './sim.js';

function paint(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

// One end of a standard rink: 85 ft wide, corners of 28 ft radius, end boards 11 ft behind the goal line.
const HALF = 12.95, BACK = -3.35, CORNER = 8.53, FAR = 30, PX = 100;

function iceTexture() {
  const W = HALF * 2, L = FAR - BACK;
  return paint(Math.round(W * PX), Math.round(L * PX), (g, w, h) => {
    const X = (x) => (x + HALF) * PX, Y = (z) => (z - BACK) * PX, m = (v) => v * PX, red = '#b4232f', blue = '#1f4f9c';
    const ring = (x, z, r) => { g.beginPath(); g.arc(X(x), Y(z), m(r), 0, 7); };
    g.fillStyle = '#e6eef3'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#9cc8e4'; g.strokeStyle = red; g.lineWidth = m(0.05);
    g.beginPath(); g.moveTo(X(-1.22), Y(0)); g.lineTo(X(-1.22), Y(1.37)); g.quadraticCurveTo(X(0), Y(2.28), X(1.22), Y(1.37)); g.lineTo(X(1.22), Y(0)); g.fill(); g.stroke();
    g.fillStyle = red; g.fillRect(0, Y(0) - m(0.025), w, m(0.05));
    g.fillStyle = blue; g.fillRect(0, Y(19.51) - m(0.15), w, m(0.3)); // blue line
    g.fillStyle = red; g.fillRect(0, Y(27.13) - m(0.15), w, m(0.3)); // centre line
    for (const s of [-1, 1]) {
      const x = s * 6.71, z = 6.1;
      ring(x, z, 4.57); g.stroke(); g.fillStyle = red; ring(x, z, 0.305); g.fill(); ring(x, 21.03, 0.305); g.fill();
      for (const e of [-1, 1]) { // hash marks and the L shapes beside the dot
        g.fillRect(X(x + e * 4.57) - (e < 0 ? m(0.61) : 0), Y(z - 0.86), m(0.61), m(0.05)); g.fillRect(X(x + e * 4.57) - (e < 0 ? m(0.61) : 0), Y(z + 0.86), m(0.61), m(0.05));
        for (const f of [-1, 1]) { g.fillRect(X(x + e * 0.61) - (e < 0 ? m(0.9) : 0), Y(z + f * 0.23), m(0.9), m(0.05)); g.fillRect(X(x + e * 0.61), Y(z + f * 0.23) - (f < 0 ? m(1.2) : 0), m(0.05), m(1.2)); }
      }
    }
    for (let i = 0; i < 9000; i++) { // skate marks
      const x = Math.random() * w, y = Math.random() * h, a = Math.random() * 6.3, l = 12 + Math.random() * 150, c = (Math.random() - 0.5) * 50;
      g.strokeStyle = `rgba(${Math.random() < 0.6 ? '255,255,255' : '140,165,185'},${0.08 + Math.random() * 0.25})`; g.lineWidth = 0.5 + Math.random() * 1.1;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l / 2 + c, y + Math.sin(a) * l / 2, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  });
}

/** The line of the boards, `out` metres outside them. Returns [x, z, distance along]. */
function boardLine(out = 0) {
  const pts = [[-HALF - out, FAR]], cx = HALF - CORNER, cz = BACK + CORNER, r = CORNER + out;
  for (let i = 0; i <= 24; i++) { const a = Math.PI + i / 24 * Math.PI / 2; pts.push([-cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + i / 24 * Math.PI / 2; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  pts.push([HALF + out, FAR]);
  let d = 0; return pts.map(([x, z], i) => { if (i) d += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]); return [x, z, d]; });
}

/** A wall that follows the boards from (out0, y0) to (out1, y1); the texture repeats every `tile` metres. */
function wall(out0, y0, out1, y1, tile, material) {
  const a = boardLine(out0), b = boardLine(out1), pos = [], uv = [], idx = [];
  a.forEach((p, i) => { const q = b[i]; pos.push(p[0], y0, p[1], q[0], y1, q[1]); uv.push(p[2] / tile, 0, p[2] / tile, 1); if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); material.side = THREE.DoubleSide; m.receiveShadow = true; return m;
}

/** Keeps a loose puck inside the boards. p and v are in rink coordinates. */
export function bounce(p, v) {
  const cx = HALF - CORNER, cz = BACK + CORNER; let nx = 0, nz = 0, over = 0;
  if (p.z < cz && Math.abs(p.x) > cx) { const dx = p.x - Math.sign(p.x) * cx, dz = p.z - cz, d = Math.hypot(dx, dz); over = d - CORNER + 0.05; nx = dx / d; nz = dz / d; }
  else if (p.z < BACK + 0.05) { over = BACK + 0.05 - p.z; nz = -1; }
  else if (Math.abs(p.x) > HALF - 0.05) { over = Math.abs(p.x) - HALF + 0.05; nx = Math.sign(p.x); }
  if (over <= 0) return;
  p.x -= nx * over; p.z -= nz * over;
  const into = v.x * nx + v.z * nz; if (into > 0) { v.x = (v.x - 1.3 * into * nx) * 0.6; v.z = (v.z - 1.3 * into * nz) * 0.6; v.y *= 0.5; }
}

function crowdTexture() {
  // Out of focus, as the stands are when you look at the goalie.
  const sharp = document.createElement('canvas'); sharp.width = 2048; sharp.height = 640;
  const g = sharp.getContext('2d'), w = 2048, h = 640;
  g.fillStyle = '#0b0d12'; g.fillRect(0, 0, w, h);
  for (let row = 11; row >= 0; row--) {
    const y0 = h - 30 - row * 50; g.fillStyle = `rgba(0,0,0,.35)`; g.fillRect(0, y0 - 6, w, 60);
    for (let x = -20; x < w; x += 30 + Math.random() * 8) {
      if (Math.random() < 0.13) continue;
      const y = y0 + Math.random() * 10, s = 0.9 + Math.random() * 0.25, l = (10 + Math.random() * 20) * (1 - row * 0.035);
      g.fillStyle = `hsl(${[218, 218, 218, 355, 0, 30, 210][Math.random() * 7 | 0]} ${Math.random() < 0.4 ? 5 : 20 + Math.random() * 35}% ${Math.random() < 0.18 ? l + 34 : l}%)`;
      g.beginPath(); g.ellipse(x, y + 34 * s, 17 * s, 26 * s, 0, 0, 7); g.fill();
      const tone = [[24, 38, 38], [22, 40, 30], [20, 42, 20], [26, 45, 46]][Math.random() * 4 | 0];
      g.fillStyle = `hsl(${tone[0]} ${tone[1]}% ${tone[2] * (0.75 - row * 0.02)}%)`; g.beginPath(); g.ellipse(x + 2, y, 7.5 * s, 10 * s, 0, 0, 7); g.fill();
      g.fillStyle = `hsl(25 30% ${5 + Math.random() * 14}%)`; g.beginPath(); g.ellipse(x + 2, y - 5 * s, 8 * s, 7 * s, 0, Math.PI, 0); g.fill();
    }
  }
  return paint(w, h, (c) => { c.filter = 'blur(7px)'; c.drawImage(sharp, 0, 0); });
}

function boardTexture() {
  return paint(2048, 512, (g, w, h) => { // 12 m x 1 m
    const v = g.createLinearGradient(0, 0, 0, h); v.addColorStop(0, '#dfe3e5'); v.addColorStop(0.55, '#d3d8db'); v.addColorStop(1, '#b4bcc2');
    g.fillStyle = v; g.fillRect(0, 0, w, h);
    for (let x = 60; x < w; x += 408) { g.fillStyle = 'rgba(40,50,60,.35)'; g.fillRect(x, 0, 2, h); }
    for (let i = 0; i < 420; i++) { // puck and stick marks, mostly low
      const x = Math.random() * w, y = h * (1 - Math.random() ** 1.8 * 0.95), n = 5 + Math.random() * 40;
      g.strokeStyle = `rgba(25,28,34,${0.05 + Math.random() * 0.3})`; g.lineWidth = 0.8 + Math.random() * 3.2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + n, y + (Math.random() - 0.5) * 9); g.stroke();
    }
    g.filter = 'blur(1.2px)'; g.drawImage(g.canvas, 0, 0);
  });
}

/** What the gear reflects: rows of lamps in a dark roof, dim stands, and bright ice below. */
function arenaLight() {
  const s = new THREE.Scene(), glow = (v, tint = 0xffffff) => new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(v), side: THREE.DoubleSide });
  const flat = (w, d, y, m, x = 0, z = 0) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); p.rotation.x = -Math.PI / 2; p.position.set(x, y, z); s.add(p); };
  flat(90, 90, -1, glow(1.15, 0xdfeaf2));
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(34, 28, 16, 40, 1, true), glow(0.05, 0x8fa0c0)); bowl.position.y = 7; s.add(bowl);
  flat(80, 90, 15, glow(0.02));
  for (let x = -12; x <= 12; x += 8) for (let z = -24; z <= 32; z += 8) flat(1.7, 1.7, 13, glow(62, 0xfff8ee), x, z);
  return s;
}

export function buildRink(scene, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(arenaLight(), 0.012, 0.1, 100).texture;
  scene.environmentIntensity = 0.62;
  scene.background = new THREE.Color(0x07090d);

  const rink = new THREE.Group(); scene.add(rink); // origin: middle of the goal line

  const W = HALF * 2, L = FAR - BACK, std = (color, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness });
  const mirror = new Reflector(new THREE.PlaneGeometry(W, L), { textureWidth: 1024, textureHeight: 576, color: 0x9fb0bb });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, -0.004, BACK + L / 2); rink.add(mirror);
  const ice = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshStandardMaterial({ map: iceTexture(), roughness: 0.42, transparent: true, opacity: 0.86 }));
  ice.rotation.x = -Math.PI / 2; ice.position.set(0, 0, BACK + L / 2); ice.receiveShadow = true; rink.add(ice);

  const tiled = (t) => { t.wrapS = THREE.RepeatWrapping; return t; };
  rink.add(wall(0, 0.2, 0, 1.12, 12, new THREE.MeshPhysicalMaterial({ map: tiled(boardTexture()), color: 0xb9c2c9, roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.15 })));
  rink.add(wall(-0.012, 0, -0.012, 0.2, 1, std(0x9c7a22, 0.45)), wall(-0.02, 1.10, -0.02, 1.15, 1, std(0x1c3f73, 0.4)), wall(-0.02, 1.15, 0.12, 1.15, 1, std(0x1c3f73, 0.4)));
  rink.add(wall(0.06, 1.15, 0.06, 3.5, 1, new THREE.MeshStandardMaterial({ color: 0xbfd8e2, transparent: true, opacity: 0.07, roughness: 0.05, depthWrite: false })));
  const line = boardLine(0.06), posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 2.4, 0.03), std(0x9aa3a9, 0.3), Math.floor(line.at(-1)[2] / 1.22));
  for (let i = 0, k = 1; i < posts.count; i++) {
    const d = (i + 0.5) * 1.22; while (line[k][2] < d) k++;
    const u = (d - line[k - 1][2]) / (line[k][2] - line[k - 1][2]), at = (j) => line[k - 1][j] + (line[k][j] - line[k - 1][j]) * u;
    posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(at(0), 2.35, at(1)));
  }
  rink.add(posts, wall(1.6, 0.7, 2.6, 7.2, 13, new THREE.MeshBasicMaterial({ map: tiled(crowdTexture()) })), wall(0.13, 1.1, 1.6, 0.7, 1, new THREE.MeshBasicMaterial({ color: 0x0b0d12 })));

  // Net frame and mesh. Pipe centres sit one radius outside the 6 x 4 ft opening.
  const net = new THREE.Group(); rink.add(net);
  const red = new THREE.MeshStandardMaterial({ color: 0x9c1019, roughness: 0.38 });
  const r = NET.post, N = NET.halfW + r, H = NET.h + r, topBack = -0.5, botBack = -1.0;
  const pipe = (pts, rad, m = red) => { const p = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.02), 80, rad, 14), m); p.castShadow = true; net.add(p); };
  pipe([[-N, 0, 0], [-N, H - 0.02, 0], [-N + 0.02, H, 0], [N - 0.02, H, 0], [N, H - 0.02, 0], [N, 0, 0]], r);
  const white = std(0xe8ebec, 0.4);
  pipe([[-N, 0.02, 0], [-N * 0.95, 0.02, botBack * 0.6], [-N * 0.6, 0.02, botBack], [N * 0.6, 0.02, botBack], [N * 0.95, 0.02, botBack * 0.6], [N, 0.02, 0]], 0.022, white);
  pipe([[-N, H, 0], [-N * 0.92, H, topBack * 0.8], [-N * 0.75, H, topBack], [N * 0.75, H, topBack], [N * 0.92, H, topBack * 0.8], [N, H, 0]], 0.014, white);
  const cord = paint(64, 64, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 3.6; g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke(); });
  cord.wrapS = cord.wrapT = THREE.RepeatWrapping;
  const mesh = new THREE.MeshStandardMaterial({ map: cord, transparent: true, side: THREE.DoubleSide, roughness: 0.9, depthWrite: false, opacity: 0.85 });
  const panel = (a, b, c, d) => { // corners in order around the quad
    const g = new THREE.BufferGeometry(), q = [a, b, c, d].map((p) => new THREE.Vector3(...p));
    const u = q[0].distanceTo(q[1]) / 0.055, v = q[1].distanceTo(q[2]) / 0.055;
    g.setAttribute('position', new THREE.Float32BufferAttribute(q.flatMap((p) => p.toArray()), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, u, 0, u, v, 0, v], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals(); net.add(new THREE.Mesh(g, mesh));
  };
  const tx = N * 0.75, bx = N * 0.6;
  panel([-bx, 0, botBack], [bx, 0, botBack], [tx, H, topBack], [-tx, H, topBack]);
  panel([-N, H, 0], [N, H, 0], [tx, H, topBack], [-tx, H, topBack]);
  for (const s of [-1, 1]) panel([s * N, 0, 0], [s * bx, 0, botBack], [s * tx, H, topBack], [s * N, H, 0]);

  // Rink lights.
    const key = new THREE.DirectionalLight(0xfff7ec, 2.3);
  key.position.set(-1.8, 7, 4.2); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 5; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  rink.add(key, key.target); key.target.position.set(0, 0.4, 0);
  const fill = new THREE.DirectionalLight(0xe6f0ff, 0.9); fill.position.set(3.4, 6, 2.0); rink.add(fill, fill.target);
  const front = new THREE.DirectionalLight(0xf4f8ff, 1.0); front.position.set(-1, 6, 10); rink.add(front, front.target);
  const lamp = new THREE.PointLight(0xff2018, 0, 7); lamp.position.set(0, 2.1, BACK + 0.4); rink.add(lamp);
  return { group: rink, setLamp(v) { lamp.intensity = v * 14; } };
}

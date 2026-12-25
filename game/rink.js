// The arena: ice, net, boards, glass, crowd and lights.
import * as THREE from 'three';
import { Reflector } from './vendor/Reflector.js';
import { NET } from './sim.js';

function paint(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

const ICE_W = 12, ICE_L = 14, PX = 170;

function iceTexture() {
  // Goal line sits 4 m from the top edge of the texture.
  return paint(ICE_W * PX, ICE_L * PX, (g, w, h) => {
    const cx = w / 2, line = 4 * PX, m = (v) => v * PX;
    g.fillStyle = '#e6eef3'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#9cc8e4'; g.strokeStyle = '#b4232f'; g.lineWidth = m(0.05);
    g.beginPath(); g.moveTo(cx - m(1.22), line); g.lineTo(cx - m(1.22), line + m(1.37));
    g.quadraticCurveTo(cx, line + m(2.28), cx + m(1.22), line + m(1.37)); g.lineTo(cx + m(1.22), line); g.fill(); g.stroke();
    g.fillStyle = '#b4232f'; g.fillRect(0, line - m(0.025), w, m(0.05));
    for (let i = 0; i < 2600; i++) { // skate marks
      const x = Math.random() * w, y = Math.random() * h, a = Math.random() * 6.3, l = 20 + Math.random() * 190, c = (Math.random() - 0.5) * 60;
      g.strokeStyle = `rgba(${Math.random() < 0.6 ? '255,255,255' : '140,165,185'},${0.08 + Math.random() * 0.25})`; g.lineWidth = 0.6 + Math.random() * 1.4;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l / 2 + c, y + Math.sin(a) * l / 2, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  });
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
  flat(60, 90, -1, glow(1.15, 0xdfeaf2));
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

  const mirror = new Reflector(new THREE.PlaneGeometry(ICE_W, ICE_L), { textureWidth: 1024, textureHeight: 576, color: 0x9fb0bb });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, -0.004, ICE_L / 2 - 4); rink.add(mirror);
  const ice = new THREE.Mesh(new THREE.PlaneGeometry(ICE_W, ICE_L), new THREE.MeshStandardMaterial({ map: iceTexture(), roughness: 0.42, transparent: true, opacity: 0.86 }));
  ice.rotation.x = -Math.PI / 2; ice.position.set(0, 0, ICE_L / 2 - 4); ice.receiveShadow = true; rink.add(ice);

  // End boards, 11 ft behind the goal line, with glass and the stands.
  const back = -3.35, std = (color, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness });
  const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.receiveShadow = true; rink.add(b); return b; };
  box(ICE_W, 1.0, 0.1, new THREE.MeshPhysicalMaterial({ map: boardTexture(), color: 0xb9c2c9, roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.15 }), 0, 0.62, back);
  box(ICE_W, 0.2, 0.12, std(0x9c7a22, 0.45), 0, 0.1, back + 0.005);
  box(ICE_W, 0.05, 0.16, std(0x1c3f73, 0.4), 0, 1.12, back + 0.01);
  for (let x = -6; x <= 6; x += 1.22) box(0.03, 2.4, 0.03, std(0x9aa3a9, 0.3), x, 2.3, back);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(ICE_W, 2.4), new THREE.MeshStandardMaterial({ color: 0xbfd8e2, transparent: true, opacity: 0.07, roughness: 0.05 }));
  glass.position.set(0, 2.3, back + 0.02); rink.add(glass);
  const crowd = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.6), new THREE.MeshBasicMaterial({ map: crowdTexture() }));
  crowd.position.set(0, 2.9, back - 2.2); crowd.rotation.x = -0.35; rink.add(crowd);

  // Net frame and mesh. Pipe centres sit one radius outside the 6 x 4 ft opening.
  const net = new THREE.Group(); rink.add(net);
  const red = new THREE.MeshStandardMaterial({ color: 0x9c1019, roughness: 0.38 });
  const r = NET.post, W = NET.halfW + r, H = NET.h + r, topBack = -0.5, botBack = -1.0;
  const pipe = (pts, rad, m = red) => { const p = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.02), 80, rad, 14), m); p.castShadow = true; net.add(p); };
  pipe([[-W, 0, 0], [-W, H - 0.02, 0], [-W + 0.02, H, 0], [W - 0.02, H, 0], [W, H - 0.02, 0], [W, 0, 0]], r);
  const white = std(0xe8ebec, 0.4);
  pipe([[-W, 0.02, 0], [-W * 0.95, 0.02, botBack * 0.6], [-W * 0.6, 0.02, botBack], [W * 0.6, 0.02, botBack], [W * 0.95, 0.02, botBack * 0.6], [W, 0.02, 0]], 0.022, white);
  pipe([[-W, H, 0], [-W * 0.92, H, topBack * 0.8], [-W * 0.75, H, topBack], [W * 0.75, H, topBack], [W * 0.92, H, topBack * 0.8], [W, H, 0]], 0.014, white);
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
  const tx = W * 0.75, bx = W * 0.6;
  panel([-bx, 0, botBack], [bx, 0, botBack], [tx, H, topBack], [-tx, H, topBack]);
  panel([-W, H, 0], [W, H, 0], [tx, H, topBack], [-tx, H, topBack]);
  for (const s of [-1, 1]) panel([s * W, 0, 0], [s * bx, 0, botBack], [s * tx, H, topBack], [s * W, H, 0]);

  // Rink lights.
    const key = new THREE.DirectionalLight(0xfff7ec, 2.3);
  key.position.set(-1.8, 7, 4.2); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 5; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  rink.add(key, key.target); key.target.position.set(0, 0.4, 0);
  const fill = new THREE.DirectionalLight(0xe6f0ff, 0.9); fill.position.set(3.4, 6, 2.0); rink.add(fill, fill.target);
  const front = new THREE.DirectionalLight(0xf4f8ff, 1.0); front.position.set(-1, 6, 10); rink.add(front, front.target);
  const lamp = new THREE.PointLight(0xff2018, 0, 7); lamp.position.set(0, 2.1, back + 0.4); rink.add(lamp);
  return { group: rink, back, setLamp(v) { lamp.intensity = v * 14; } };
}

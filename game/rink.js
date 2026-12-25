// The arena: ice, net, boards, glass, crowd and lights.
import * as THREE from 'three';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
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
  return paint(2048, 512, (g, w, h) => {
    g.fillStyle = '#07090d'; g.fillRect(0, 0, w, h);
    for (let row = 0; row < 12; row++) for (let x = (row % 2) * 12; x < w; x += 24) {
      if (Math.random() < 0.1) continue;
      const y = h - 30 - row * 41, px = x + Math.random() * 8, l = 9 + Math.random() * 13 - row * 0.5;
      g.fillStyle = `hsl(${[215, 215, 355, 0, 40, 200][Math.random() * 6 | 0]} ${Math.random() * 45}% ${l}%)`;
      g.beginPath(); g.ellipse(px, y + 24, 12, 19, 0, 0, 7); g.fill();
      g.fillStyle = `hsl(24 32% ${l + 9}%)`; g.beginPath(); g.ellipse(px, y, 5.5, 7, 0, 0, 7); g.fill();
    }
    g.filter = 'blur(2px)'; g.drawImage(g.canvas, 0, 0);
  });
}

export function buildRink(scene, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.26;
  scene.background = new THREE.Color(0x07090d);

  const rink = new THREE.Group(); scene.add(rink); // origin: middle of the goal line

  const mirror = new Reflector(new THREE.PlaneGeometry(ICE_W, ICE_L), { textureWidth: 1024, textureHeight: 576, color: 0x9fb0bb });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, -0.004, ICE_L / 2 - 4); rink.add(mirror);
  const ice = new THREE.Mesh(new THREE.PlaneGeometry(ICE_W, ICE_L), new THREE.MeshStandardMaterial({ map: iceTexture(), roughness: 0.42, transparent: true, opacity: 0.86 }));
  ice.rotation.x = -Math.PI / 2; ice.position.set(0, 0, ICE_L / 2 - 4); ice.receiveShadow = true; rink.add(ice);

  // End boards, 11 ft behind the goal line, with glass and the stands.
  const back = -3.35, std = (color, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness });
  const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.receiveShadow = true; rink.add(b); return b; };
  box(ICE_W, 1.0, 0.1, std(0x8fa0ad, 0.4), 0, 0.62, back);
  box(ICE_W, 0.2, 0.12, std(0xa8842a, 0.5), 0, 0.1, back + 0.005);
  box(ICE_W, 0.05, 0.16, std(0x1c3f73, 0.4), 0, 1.12, back + 0.01);
  for (let x = -6; x <= 6; x += 1.22) box(0.03, 2.4, 0.03, std(0x9aa3a9, 0.3), x, 2.3, back);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(ICE_W, 2.4), new THREE.MeshStandardMaterial({ color: 0xbfd8e2, transparent: true, opacity: 0.07, roughness: 0.05 }));
  glass.position.set(0, 2.3, back + 0.02); rink.add(glass);
  const crowd = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.6), new THREE.MeshBasicMaterial({ map: crowdTexture() }));
  crowd.position.set(0, 2.9, back - 2.2); crowd.rotation.x = -0.35; rink.add(crowd);

  // Net frame and mesh. Pipe centres sit one radius outside the 6 x 4 ft opening.
  const net = new THREE.Group(); rink.add(net);
  const red = new THREE.MeshStandardMaterial({ color: 0xc01a26, roughness: 0.28 });
  const r = NET.post, W = NET.halfW + r, H = NET.h + r, topBack = -0.5, botBack = -1.0;
  const pipe = (pts, rad, m = red) => { const p = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.02), 80, rad, 14), m); p.castShadow = true; net.add(p); };
  pipe([[-W, 0, 0], [-W, H - 0.02, 0], [-W + 0.02, H, 0], [W - 0.02, H, 0], [W, H - 0.02, 0], [W, 0, 0]], r);
  const white = std(0xe8ebec, 0.4);
  pipe([[-W, 0.02, 0], [-W * 0.95, 0.02, botBack * 0.6], [-W * 0.6, 0.02, botBack], [W * 0.6, 0.02, botBack], [W * 0.95, 0.02, botBack * 0.6], [W, 0.02, 0]], 0.022, white);
  pipe([[-W, H, 0], [-W * 0.92, H, topBack * 0.8], [-W * 0.75, H, topBack], [W * 0.75, H, topBack], [W * 0.92, H, topBack * 0.8], [W, H, 0]], 0.014, white);
  const cord = paint(64, 64, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke(); });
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
  scene.add(new THREE.HemisphereLight(0xdfeaf2, 0x7f909b, 0.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(-2.2, 7, 4.5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 5; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  rink.add(key, key.target); key.target.position.set(0, 0.4, 0);
  const fill = new THREE.DirectionalLight(0xe6f0ff, 0.7); fill.position.set(3, 5, 5); rink.add(fill, fill.target);
  const lamp = new THREE.PointLight(0xff2018, 0, 7); lamp.position.set(0, 2.1, back + 0.4); rink.add(lamp);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0x5a0d0a, emissive: 0xff2a1c, emissiveIntensity: 0 }));
  bulb.position.set(0, 1.32, back + 0.02); rink.add(bulb);

  return { group: rink, back, setLamp(v) { lamp.intensity = v * 14; bulb.material.emissiveIntensity = v * 4; } };
}

// Things that fly: ice spray and rubber chips, and the smear a fast puck leaves on camera.
import * as THREE from 'three';
import { G, PUCK } from './sim.js';
import { LOGO } from './boards.js';

const MAX = 2400, GHOSTS = 12;

function puckMesh() {
  const mark = document.createElement('canvas'); mark.width = mark.height = 256; const g = mark.getContext('2d');
  g.fillStyle = '#17181b'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#c9ced4'; g.lineWidth = 7; g.beginPath(); g.arc(128, 128, 82, 0, 7); g.stroke();
  g.drawImage(LOGO, 76, 66, 106, 124);
  const map = new THREE.CanvasTexture(mark); map.colorSpace = THREE.SRGBColorSpace;
  const side = document.createElement('canvas'); side.width = 1024; side.height = 32; const s = side.getContext('2d'); // the knurled edge
  s.fillStyle = '#808080'; s.fillRect(0, 0, 1024, 32); s.strokeStyle = '#fff'; s.lineWidth = 2; for (let x = -32; x < 1024; x += 8) { s.beginPath(); s.moveTo(x, 4); s.lineTo(x + 24, 28); s.moveTo(x + 24, 4); s.lineTo(x, 28); s.stroke(); }
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.55, bumpMap: new THREE.CanvasTexture(side), bumpScale: 1.5 }), face = new THREE.MeshStandardMaterial({ map, roughness: 0.5 });
  const m = new THREE.Mesh(new THREE.CylinderGeometry(PUCK.r, PUCK.r, PUCK.halfH * 2, 48), [rubber, face, face]); m.castShadow = true; return m;
}

export class Effects {
  constructor(scene) {
    this.puck = puckMesh(); this.puck.visible = false; scene.add(this.puck);
    this.ghosts = Array.from({ length: GHOSTS }, (_, i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: 0x0c0d10, transparent: true, depthWrite: false, opacity: 0.20 * (1 - i / GHOSTS) })); m.scale.set(PUCK.r * 0.96, PUCK.halfH * 1.3, PUCK.r * 0.96); m.visible = false; scene.add(m); return m; });
    this.pos = new Float32Array(MAX * 3); this.look = new Float32Array(MAX * 2); this.vel = new Float32Array(MAX * 3); this.left = new Float32Array(MAX); this.life = new Float32Array(MAX); this.next = 0;
    const g = this.geo = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('look', new THREE.BufferAttribute(this.look, 2)); // look: size in metres, opacity
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { tall: { value: 1000 } },
      vertexShader: 'attribute vec2 look; uniform float tall; varying float a; void main() { a = look.y; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = a > 0.0 ? max(1.5, look.x * tall * projectionMatrix[1][1] / -p.z) : 0.0; }',
      fragmentShader: 'varying float a; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(0.82, 0.90, 0.97, a * smoothstep(1.0, 0.25, d)); }' }));
    this.points.frustumCulled = false; scene.add(this.points);
    this.arcPos = new Float32Array(64 * 3);
    const ag = this.arcGeo = new THREE.BufferGeometry(); ag.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3)); ag.setDrawRange(0, 0);
    this.arc = new THREE.Line(ag, new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 }));
    this.arc.visible = false; this.arc.frustumCulled = false; scene.add(this.arc);
  }

  /** Shows or hides a slow-motion puck flight arc. points: array of { x, y, z } in room coordinates. */
  setArc(points, color = 0xf59e0b) {
    if (!points || points.length < 2) { this.arc.visible = false; return; }
    const n = Math.min(points.length, 64);
    for (let i = 0; i < n; i++) this.arcPos.set([points[i].x, points[i].y, points[i].z], i * 3);
    this.arcGeo.attributes.position.needsUpdate = true; this.arcGeo.setDrawRange(0, n);
    this.arc.material.color.setHex(color); this.arc.visible = true;
  }

  /** Throws up n bits of ice from (x, y, z), mostly along (vx, vy, vz), in room coordinates. mist: how much of it is fine snow. */
  spray([x, y, z], [vx, vy, vz], n, spread = 1, wide = 0.05, mist = 0.15) {
    const r = () => Math.random() + Math.random() - 1;
    for (let j = 0; j < n; j++) {
      const i = this.next = (this.next + 1) % MAX, k = 0.3 + Math.random();
      this.pos.set([x + r() * wide, y + Math.random() * 0.03, z + r() * wide], i * 3); this.vel.set([vx * k + r() * spread, vy * k + Math.random() * spread * 0.7, vz * k + r() * spread], i * 3);
      this.life[i] = this.left[i] = 0.35 + Math.random() * 0.5; this.look[i * 2] = Math.random() < mist ? (0.05 + Math.random() * 0.06) * (mist > 0.2 ? 2.4 : 1) : 0.004 + Math.random() * 0.008; // a little mist among the chips
    }
  }

  /** where(ago): where the puck was `ago` seconds earlier, or null when it isn't moving fast. */
  update(dt, tall, where) {
    this.points.material.uniforms.tall.value = tall / 2;
    for (let i = 0; i < MAX; i++) {
      if (this.left[i] <= 0) { this.look[i * 2 + 1] = 0; continue; }
      this.left[i] -= dt; const mist = this.look[i * 2] > 0.02, drag = Math.exp(-dt * (mist ? 5 : 1.2)), j = i * 3;
      this.vel[j] *= drag; this.vel[j + 1] = this.vel[j + 1] * drag - G * dt * (mist ? 0.15 : 1); this.vel[j + 2] *= drag;
      for (let c = 0; c < 3; c++) this.pos[j + c] += this.vel[j + c] * dt;
      if (this.pos[j + 1] < 0.004) { this.pos[j + 1] = 0.004; this.vel[j] *= 0.5; this.vel[j + 1] = 0; this.vel[j + 2] *= 0.5; }
      this.look[i * 2 + 1] = Math.max(0, this.left[i] / this.life[i]) * (mist ? 0.12 : 0.85);
    }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.look.needsUpdate = true;
    this.ghosts.forEach((m, i) => { const p = this.puck.visible && where ? where((i + 1) * 0.0012) : null; m.visible = !!p; if (p) m.position.set(p.x, p.y, p.z); });
  }
}

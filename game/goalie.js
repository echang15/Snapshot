// The 3D goalie. Every piece is placed from the joints in sim.js, so what you see
// blocking the net is what the scoring uses.
import * as THREE from 'three';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { SIZE } from './sim.js';

const NAVY = 0x14305a, WHITE = 0xeef0ef, RED = 0xa81e2c, BLACK = 0x15171a;
const mat = (color, roughness = 0.65, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });

function paint(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

const padFace = paint(256, 768, (g, w, h) => {
  g.fillStyle = '#eceeec'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#14305a'; g.fillRect(0, 0, 42, h);
  g.beginPath(); g.moveTo(42, 90); g.lineTo(w, 190); g.lineTo(w, 260); g.lineTo(42, 160); g.fill();
  g.beginPath(); g.moveTo(42, 560); g.lineTo(w, 470); g.lineTo(w, 540); g.lineTo(42, 630); g.fill();
  g.fillStyle = '#a81e2c'; g.beginPath(); g.moveTo(42, 172); g.lineTo(w, 272); g.lineTo(w, 292); g.lineTo(42, 192); g.fill();
  g.strokeStyle = 'rgba(40,50,60,.45)'; g.lineWidth = 3;
  for (const y of [70, 330, 385, 440, 690]) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.beginPath(); g.moveTo(42, 0); g.lineTo(42, h); g.stroke();
  g.fillStyle = 'rgba(20,20,25,.14)'; // puck marks
  for (let i = 0; i < 26; i++) { g.save(); g.translate(Math.random() * w, Math.random() * h); g.rotate(Math.random() * 3); g.fillRect(0, 0, 8 + Math.random() * 34, 4); g.restore(); }
});
const jerseyFace = paint(1024, 512, (g, w, h) => {
  g.fillStyle = '#14305a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#eceeec'; g.fillRect(0, h * 0.76, w, 54); g.fillStyle = '#a81e2c'; g.fillRect(0, h * 0.785, w, 28);
  // Original crest: a shield with crossed sticks. Centred on the side facing the shooter.
  g.save(); g.translate(w * 0.5, h * 0.40);
  g.fillStyle = '#eceeec'; g.beginPath(); g.moveTo(-78, -84); g.lineTo(78, -84); g.lineTo(78, 20); g.quadraticCurveTo(66, 84, 0, 112); g.quadraticCurveTo(-66, 84, -78, 20); g.fill();
  g.strokeStyle = '#a81e2c'; g.lineWidth = 15; g.lineCap = 'round';
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(-44 * s, -58); g.lineTo(34 * s, 56); g.lineTo(52 * s, 50); g.stroke(); }
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 10; // cloth folds
  for (let i = 0; i < 22; i++) { const x = Math.random() * w; g.beginPath(); g.moveTo(x, h * 0.3); g.quadraticCurveTo(x + 26, h * 0.6, x - 8, h); g.stroke(); }
});

export class Goalie {
  constructor() {
    this.group = new THREE.Group();
    const add = (m, parent = this.group) => { m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
    const navy = mat(NAVY, 0.85), white = mat(WHITE, 0.6), red = mat(RED, 0.6), black = mat(BLACK, 0.5);

    // Leg pads: curved face, side rolls, knee and toe.
    const pad = (mirror) => {
      const g = new THREE.Group();
      const face = new RoundedBoxGeometry(SIZE.pad * 2, 1, 0.13, 4, 0.05);
      const skin = mat(0xffffff, 0.55, { map: padFace });
      const m = add(new THREE.Mesh(face, [white, white, white, white, skin, black]), g);
      m.scale.x = mirror; if (mirror < 0) m.material.forEach((k) => { k.side = THREE.DoubleSide; });
      for (const s of [-1, 1]) {
        const roll = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.88, 6, 12), s * mirror < 0 ? navy : white), g);
        roll.position.set(s * (SIZE.pad - 0.022), 0, 0.055);
      }
      this.group.add(g); return g;
    };
    this.lPad = pad(1); this.rPad = pad(-1);
    const skate = () => {
      const g = new THREE.Group();
      add(new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.09, 0.26, 3, 0.035), black), g).position.set(0, 0.06, -0.05);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.28), mat(0xc8ccd0, 0.2, { metalness: 0.9 })), g).position.set(0, 0.012, -0.05);
      this.group.add(g); return g;
    };
    this.lSkate = skate(); this.rSkate = skate();
    this.lThigh = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.135, 1, 6, 16), black));
    this.rThigh = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.135, 1, 6, 16), black));
    this.pants = add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), black));

    // Torso: a turned jersey shape with the crest toward the shooter.
    const outline = [[0.0, -0.55], [0.86, -0.52], [0.98, -0.3], [1.0, 0], [1.02, 0.22], [0.94, 0.4], [0.62, 0.52], [0.28, 0.58], [0, 0.59]];
    const curve = new THREE.SplineCurve(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    this.torso = add(new THREE.Mesh(new THREE.LatheGeometry(curve.getPoints(30).map((p) => (p.x = Math.max(p.x, 0), p)), 40, -Math.PI), mat(0xffffff, 0.88, { map: jerseyFace })));

    const limb = (r, m) => add(new THREE.Mesh(new THREE.CapsuleGeometry(r, 1, 6, 16), m));
    this.arms = { glove: [limb(SIZE.arm, navy), limb(0.072, navy)], blocker: [limb(SIZE.arm, navy), limb(0.072, navy)] };
    this.shoulders = [-1, 1].map(() => add(new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 14), navy)));

    // Mask with a cage.
    this.head = new THREE.Group(); this.group.add(this.head);
    const shell = add(new THREE.Mesh(new THREE.SphereGeometry(SIZE.head, 32, 24), mat(WHITE, 0.22)), this.head);
    shell.scale.set(0.92, 1.12, 1.02);
    for (const s of [-1, 1]) {
      const stripe = add(new THREE.Mesh(new THREE.TorusGeometry(SIZE.head * 1.02, 0.011, 8, 40, Math.PI), s < 0 ? navy : red), this.head);
      stripe.rotation.set(0, Math.PI / 2, 0); stripe.rotation.x = -0.4; stripe.position.x = s * 0.03; stripe.scale.y = 1.12;
    }
    const face = add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 20, 16), mat(0x0b0c0e, 0.9)), this.head);
    face.position.set(0, -0.015, 0.072); face.scale.set(1, 0.95, 0.8);
    const steel = mat(0xd5d9dc, 0.25, { metalness: 0.85 });
    for (let i = -2; i <= 2; i++) {
      const bar = add(new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.0035, 6, 24, Math.PI), steel), this.head);
      bar.rotation.x = Math.PI / 2; bar.position.set(0, -0.015 + i * 0.027, 0.068); bar.scale.set(1 - Math.abs(i) * 0.09, 0.95 - Math.abs(i) * 0.06, 1);
      const up = add(new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.0035, 6, 24, Math.PI), steel), this.head);
      up.rotation.set(0, -Math.PI / 2, Math.PI / 2, 'YXZ'); up.position.set(i * 0.027, -0.015, 0.072); up.scale.set(1, 0.95, 1);
    }

    // Catching glove: open pocket facing the shooter.
    this.glove = new THREE.Group(); this.group.add(this.glove);
    const cup = add(new THREE.Mesh(new THREE.SphereGeometry(SIZE.glove, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(BLACK, 0.8, { side: THREE.DoubleSide })), this.glove);
    cup.rotation.x = -Math.PI / 2; cup.scale.set(0.98, 0.5, 0.98);
    add(new THREE.Mesh(new THREE.TorusGeometry(SIZE.glove - 0.018, 0.026, 12, 36), white), this.glove);
    const cuff = add(new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.13, 0.075, 3, 0.03), navy), this.glove); cuff.position.set(-0.1, -0.12, 0.012); cuff.rotation.z = -0.7;
    for (let i = -2; i <= 2; i++) for (const r of [0, Math.PI / 2]) { // pocket webbing
      const lace = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.26 - Math.abs(i) * 0.03, 5), white);
      lace.rotation.z = r; lace.position.set(r ? 0 : i * 0.035, r ? i * 0.035 : 0, -0.03); this.glove.add(lace);
    }

    // Blocker, with the stick in the same hand.
    this.blocker = new THREE.Group(); this.group.add(this.blocker);
    add(new THREE.Mesh(new RoundedBoxGeometry(SIZE.blocker * 2, SIZE.blockerHalf * 2 + 0.1, 0.05, 4, 0.022), white), this.blocker).position.z = 0.05;
    add(new THREE.Mesh(new THREE.BoxGeometry(SIZE.blocker * 1.5, 0.05, 0.006), navy), this.blocker).position.set(0, 0.075, 0.076);
    add(new THREE.Mesh(new THREE.BoxGeometry(SIZE.blocker * 1.5, 0.018, 0.006), red), this.blocker).position.set(0, 0.03, 0.076);
    add(new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.13, 0.08, 3, 0.03), black), this.blocker);
    const wood = mat(0xc9a878, 0.5);
    this.blade = add(new THREE.Mesh(new RoundedBoxGeometry(0.37, 0.09, 0.022, 3, 0.01), black));
    this.shaft = add(new THREE.Mesh(new RoundedBoxGeometry(0.03, 1, 0.022, 2, 0.008), wood));
    this.paddle = add(new THREE.Mesh(new RoundedBoxGeometry(0.075, 1, 0.022, 2, 0.008), wood));
  }

  /** Puts a unit-length mesh between two points. */
  static span(mesh, a, b, unitLength = 1) {
    const d = new THREE.Vector3().subVectors(b, a), len = Math.max(d.length(), 1e-4);
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len));
    mesh.scale.y = len / unitLength;
  }

  update(pose, z, time) {
    const V = (p, dz = 0) => new THREE.Vector3(p[0], p[1], dz);
    const b = pose.butterfly, breathe = Math.sin(time * 1.9) * 0.006 * (1 - b);
    this.group.position.set(pose.x, 0, z);

    for (const [pad, top, toe, skate, thigh, s] of [
      [this.lPad, pose.lPadTop, pose.lPadToe, this.lSkate, this.lThigh, -1],
      [this.rPad, pose.rPadTop, pose.rPadToe, this.rSkate, this.rThigh, 1]]) {
      const a = V(top, 0.03), c = V(toe, 0.03 + 0.04 * (1 - b)), dir = c.clone().sub(a).normalize();
      // The capsule used for scoring extends one radius past each joint; so does the pad.
      Goalie.span(pad, c.clone().addScaledVector(dir, SIZE.pad * 0.85), a.clone().addScaledVector(dir, -SIZE.pad * 0.85));
      skate.position.set(toe[0] + s * 0.10 * b, 0, -0.03 - 0.06 * b); skate.rotation.y = s * (0.25 + 1.1 * b);
      thigh.position.set(0, 0, 0);
      Goalie.span(thigh, V([s * 0.12, pose.hip[1] + 0.02], -0.14), V([top[0] + s * 0.02, top[1] - 0.02], -0.08), 1.27);
    }
    this.pants.position.set(0, pose.hip[1] - 0.01, -0.14); this.pants.scale.set(0.235, 0.17, 0.14);

    const neck = pose.neck[1] + breathe, mid = (neck + pose.hip[1]) / 2;
    this.torso.position.set(0, mid + 0.02, -0.09); this.torso.rotation.x = 0.22;
    this.torso.scale.set(SIZE.torso * 1.08, (neck - pose.hip[1]) + 0.13, 0.17);
    this.head.position.set(0, pose.head[1] + breathe, 0.0); this.head.rotation.x = 0.1 + 0.12 * b;

    for (const [hand, s, i] of [['blocker', -1, 0], ['glove', 1, 1]]) {
      const sh = V([s * 0.22, neck - 0.05], -0.08), h = V(pose[hand], -0.02), d = h.clone().sub(sh);
      const reach = Math.min(d.length(), 0.70), bend = Math.sqrt(Math.max(0, 0.36 ** 2 - (reach / 2) ** 2));
      const side = new THREE.Vector3(d.y, -d.x, 0).normalize().multiplyScalar(d.y < 0 ? -s * bend * 0.55 : s * bend * 0.55);
      const elbow = sh.clone().addScaledVector(d, 0.5).add(side.x * s < 0 ? side.negate() : side); elbow.z -= bend * 0.4;
      this.shoulders[i].position.copy(sh);
      Goalie.span(this.arms[hand][0], sh, elbow, 1.17); Goalie.span(this.arms[hand][1], elbow, h, 1.144);
    }
    this.glove.position.set(pose.glove[0], pose.glove[1], 0.05);
    this.glove.rotation.z = Math.atan2(pose.glove[1] - neck, pose.glove[0] - 0.2) * 0.5;
    this.blocker.position.set(pose.blocker[0], pose.blocker[1], 0.04);

    const heel = V(pose.bladeA, 0.17), grip = V(pose.blocker, 0.06), up = grip.clone().sub(heel);
    this.blade.position.set((pose.bladeA[0] + pose.bladeB[0]) / 2, pose.bladeA[1], 0.17);
    Goalie.span(this.paddle, heel, heel.clone().addScaledVector(up, 0.86));
    Goalie.span(this.shaft, heel.clone().addScaledVector(up, 0.8), grip.clone().addScaledVector(up.normalize(), 0.42));
  }
}

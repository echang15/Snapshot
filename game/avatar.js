// Dresses the skater model (assets/skater.glb, a black sweater with no number) as a particular player.
import * as THREE from 'three';
import { LOGO, LETTERS } from './boards.js';

const TONES = [[1, 1, 1], [0.86, 0.76, 0.66], [0.66, 0.50, 0.39], [0.44, 0.30, 0.22], [0.27, 0.17, 0.12]]; // multiplies the skin; see SKINS in profile.js
const VISOR = { smoke: { color: 0x050608, opacity: 0.62, metalness: 0 }, gold: { color: 0xffa51c, opacity: 0.72, metalness: 0.85 } };
// Where each texture lies on the body, in metres, and where the numbers go: [x, y, height, turn]. Matches skater() in tools/build_goalie.py.
const SWEATER = { left: -0.55, top: 1.56, tall: 0.70, numbers: [[-0.2712, 1.2664, 0.062, Math.atan2(-0.26, -0.17) + Math.PI / 2], [0.2712, 1.2736, 0.062, Math.atan2(-0.24, 0.17) + Math.PI / 2]] };
const HELMET = { left: -0.13, top: 1.80, tall: 0.35, numbers: [[0, 1.722, 0.022, 0]] };
const TO_FACE = [0, 1.585, 0.018]; // from the goalie's eyes, inside his mask, to the skater's

/** Turns the black sweater green, and its green bands black. */
function green(g, w, h) {
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], v = d[i + 1], b = d[i + 2], hi = Math.max(r, v, b), lo = Math.min(r, v, b);
    if (hi < 75 && hi - lo < 16) { const k = hi / 24; d[i] = 4 * k; d[i + 1] = 100 * k; d[i + 2] = 52 * k; }
    else if (v - r > 45 && v > b) { const k = v / 100; d[i] = 22 * k; d[i + 1] = 23 * k; d[i + 2] = 25 * k; }
  }
  g.putImageData(img, 0, 0);
}

/** A copy of a texture with a number on it. */
function print(map, area, number, sweater) {
  const c = document.createElement('canvas'), w = c.width = map.image.width, h = c.height = map.image.height, g = c.getContext('2d', { willReadFrequently: true }), k = h / area.tall;
  g.drawImage(map.image, 0, 0);
  if (sweater === 'green') { green(g, w, h); const t = 0.315 * k, s = t * LOGO.width / LOGO.height; g.drawImage(LOGO, (0.012 - area.left) * k - s / 2, (area.top - 1.24) * k - t / 2, s, t); }
  g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  for (const [x, y, tall, turn] of area.numbers) {
    const size = tall * k / 0.7; g.save(); g.translate((x - area.left) * k, (area.top - y) * k); g.rotate(-turn); g.font = `800 ${size}px ${LETTERS}`;
    g.strokeStyle = sweater === 'green' ? '#16171a' : '#046434'; g.lineWidth = size * 0.2; if (area === SWEATER) g.strokeText(number, 0, size * 0.35);
    g.fillStyle = '#fafaf9'; g.fillText(number, 0, size * 0.35); g.restore();
  }
  const t = new THREE.CanvasTexture(c); for (const p of ['flipY', 'colorSpace', 'wrapS', 'wrapT', 'anisotropy', 'channel']) t[p] = map[p]; return t;
}

export class Wardrobe {
  /** model: the skater. mask: the goalie's, whose head is the second face. */
  constructor(model, mask) { this.model = model; this.mask = mask; }

  /** A new figure to add to the scene, facing the shooter with the origin between the skates. sweater: 'black' or 'green'. */
  dress({ number, face, skin, visor }, sweater) {
    const figure = this.model.clone(), own = [], retint = (o, set) => { const m = o.material.clone(); m.onBeforeCompile = o.material.onBeforeCompile; set(m); o.material = m; own.push(m); };
    if (face === 1) {
      for (const o of [...figure.children]) if (/^teammate/.test(o.name)) figure.remove(o);
      for (const o of this.mask.children) if (/^goalie/.test(o.name)) { const c = o.clone(); c.visible = true; c.position.fromArray(TO_FACE); figure.add(c); }
    }
    figure.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.material.name;
      if (n === 'skaterJersey') retint(o, (m) => { m.map = print(m.map, SWEATER, number, sweater); });
      else if (n === 'skaterHelmet') retint(o, (m) => { m.map = print(m.map, HELMET, number); });
      else if (/Skin$/.test(n) && skin) retint(o, (m) => m.color.multiply(new THREE.Color(...TONES[skin])));
      else if (n === 'skaterVisor') { o.visible = visor !== 'none'; if (VISOR[visor]) retint(o, (m) => { const v = VISOR[visor]; m.color.set(v.color); m.opacity = v.opacity; m.metalness = v.metalness; }); }
    });
    figure.userData.discard = () => { figure.removeFromParent(); for (const m of own) { if (/^skater(Jersey|Helmet)$/.test(m.name)) m.map.dispose(); m.dispose(); } };
    return figure;
  }
}

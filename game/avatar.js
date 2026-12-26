// Dresses the skater model (assets/skater.glb, a black sweater with no number) as a particular player.
import * as THREE from 'three';
import { weave } from './cloth.js';
import { LOGO, LETTERS } from './boards.js';

const TONES = [[1, 1, 1], [0.86, 0.76, 0.66], [0.66, 0.50, 0.39], [0.44, 0.30, 0.22], [0.27, 0.17, 0.12]]; // multiplies the skin; see SKINS in profile.js
const VISOR = { clear: { color: 0x0b0e11, opacity: 0.13, metalness: 0 }, smoke: { color: 0x050608, opacity: 0.62, metalness: 0 }, gold: { color: 0xffa51c, opacity: 0.72, metalness: 0.85 } };
// Where each texture lies on the body, in metres, and where the numbers go: [x, y, height, turn]. Matches skater() in tools/build_goalie.py.
const SWEATER = { left: -0.55, top: 1.56, tall: 0.70, numbers: [[-0.2712, 1.2664, 0.062, Math.atan2(-0.26, -0.17) + Math.PI / 2], [0.2712, 1.2736, 0.062, Math.atan2(-0.24, 0.17) + Math.PI / 2]] };
const HELMET = { left: -0.13, top: 1.80, tall: 0.35, numbers: [[0, 1.722, 0.022, 0]] };
const HEADS = ['teammate', 'goalie', 'captain', 'rookie', 'veteran']; // what each face's parts are called; FACES in profile.js is how many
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

/** The back of the sweater. The model wears the same picture front and back, so this covers the crest with a name bar and a big number. */
function printBack(map, number, name) {
  const c = document.createElement('canvas'), w = c.width = map.image.width / 2, h = c.height = map.image.height / 2, g = c.getContext('2d', { willReadFrequently: true }), k = h / SWEATER.tall, X = (x) => (x - SWEATER.left) * k, Y = (y) => (SWEATER.top - y) * k;
  g.drawImage(map.image, 0, 0, w, h);
  const [r, v, b] = g.getImageData(X(0.19) | 0, Y(1.30) | 0, 1, 1).data; g.fillStyle = `rgb(${r} ${v} ${b})`; g.fillRect(X(-0.185), Y(1.425), 0.37 * k, 0.37 * k);
  g.translate(X(0), 0); g.scale(-1, 1); g.textAlign = 'center'; g.lineJoin = 'round'; g.fillStyle = '#fafaf9'; g.strokeStyle = r + b > 40 || v > 60 ? '#16171a' : '#046434';
  const write = (text, y, tall, wide) => { const size = tall * k / 0.7; g.font = `800 ${size}px ${LETTERS}`; g.lineWidth = size * 0.13; g.strokeText(text, 0, Y(y), wide * k); g.fillText(text, 0, Y(y), wide * k); };
  write(name.toUpperCase(), 1.375, 0.042, 0.30); write(number, 1.115, 0.215, 0.32);
  const t = new THREE.CanvasTexture(c); for (const p of ['flipY', 'colorSpace', 'wrapS', 'wrapT', 'anisotropy', 'channel']) t[p] = map[p]; return t;
}
/** Shows the back's own picture behind him, and keeps the bands of his upper arms off his white forearms (`fore`, from skater.js). */
function tailor(m, back) {
  m.userData.back = back;
  m.onBeforeCompile = (s) => {
    s.uniforms.backMap = { value: back };
    s.vertexShader = 'attribute float fore; varying float vFore; varying vec3 vSewn;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFore = fore; vSewn = position;');
    s.fragmentShader = 'uniform sampler2D backMap; varying float vFore; varying vec3 vSewn;\n' + s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      if (vSewn.z < -0.01 && abs(vSewn.x) < 0.2) diffuseColor.rgb = diffuse * texture2D(backMap, vMapUv).rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90), smoothstep(0.5, 0.62, vFore));`);
  };
  m.customProgramCacheKey = () => 'printed'; weave(m);
}

export class Wardrobe {
  /** model: the skater. mask: the goalie's, whose head is the second face. faces: the rest of the heads. */
  constructor(model, mask, faces) {
    this.model = model; this.mask = mask; this.faces = faces; const done = new Set();
    model.traverse((o) => { if (o.isMesh && o.material.name !== 'skaterJersey' && !done.has(o.material)) { done.add(o.material); weave(o.material); if (o.material.name === 'skaterHelmet') { o.material.clearcoatRoughness = 0.22; o.material.clearcoat = 0.55; } } }); // the sweater gets its weave when it is printed
  }

  /** A new figure to add to the scene, facing the shooter with the origin between the skates. sweater: 'black' or 'green'. */
  dress({ number, face, skin, visor, name = 'Knights' }, sweater) {
    const figure = this.model.clone(), own = [], retint = (o, set) => { const m = o.material.clone(); m.onBeforeCompile = o.material.onBeforeCompile; m.customProgramCacheKey = o.material.customProgramCacheKey; set(m); o.material = m; own.push(m); };
    if (face > 0) {
      const named = (root, start) => { const all = []; root.traverse((o) => { if (o.isMesh && o.name.startsWith(start)) all.push(o); }); return all; };
      for (const o of named(figure, 'teammate')) o.removeFromParent();
      const from = face === 1 ? this.mask : this.faces, called = HEADS[face];
      for (const o of named(from, called)) { const c = o.clone(); c.visible = true; if (face === 1) c.position.fromArray(TO_FACE); figure.add(c); }
    }
    figure.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.material.name;
      if (n === 'skaterJersey') retint(o, (m) => { m.map = print(m.map, SWEATER, number, sweater); tailor(m, printBack(m.map, number, name)); });
      else if (n === 'skaterHelmet') retint(o, (m) => { m.map = print(m.map, HELMET, number); });
      else if (/Skin$/.test(n) && skin) retint(o, (m) => m.color.multiply(new THREE.Color(...TONES[skin])));
      else if (n === 'skaterVisor') { o.visible = visor !== 'none'; retint(o, (m) => { const v = VISOR[visor] || VISOR.clear; m.color.set(v.color); m.opacity = v.opacity; m.metalness = v.metalness; }); }
    });
    figure.userData.discard = () => { figure.removeFromParent(); for (const m of own) { if (/^skater(Jersey|Helmet)$/.test(m.name)) m.map.dispose(); m.userData.back?.dispose(); m.dispose(); } };
    return figure;
  }
}

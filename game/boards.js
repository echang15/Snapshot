// The rink's outline, its boards with sponsors, and the glass.
import * as THREE from 'three';

// One end of a standard rink: 85 ft wide, corners of 28 ft radius, end boards 11 ft behind the goal line.
export const HALF = 12.95, BACK = -3.35, CORNER = 8.53, FAR = 30;

export function paint(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

/** The line of the boards, `out` metres outside them. Returns [x, z, distance along]. */
export function boardLine(out = 0) {
  const pts = [[-HALF - out, FAR]], cx = HALF - CORNER, cz = BACK + CORNER, r = CORNER + out, N = 40;
  for (let i = 0; i <= N; i++) { const a = Math.PI + i / N * Math.PI / 2; pts.push([-cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  for (let i = 0; i <= N; i++) { const a = -Math.PI / 2 + i / N * Math.PI / 2; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  pts.push([HALF + out, FAR]);
  let d = 0; return pts.map(([x, z], i) => { if (i) d += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]); return [x, z, d]; });
}

/** Points every `step` metres along the boards, `out` metres outside: [x, z, direction facing the ice, distance from the middle]. */
export function along(out, step) {
  const line = boardLine(out), total = line.at(-1)[2], res = [], n = Math.floor(total / step);
  for (let i = 0, k = 1; i < n; i++) {
    const d = total / 2 + (i - (n - 1) / 2) * step; while (line[k][2] < d) k++;
    const [a, b] = [line[k - 1], line[k]], u = (d - a[2]) / (b[2] - a[2]), dx = b[0] - a[0], dz = b[1] - a[1];
    res.push([a[0] + dx * u, a[1] + dz * u, Math.atan2(-dz, dx), d - total / 2]);
  }
  return res;
}

/** A wall that follows the boards from (out0, y0) to (out1, y1). The texture repeats every `tile` metres, from the middle of the end boards. */
export function wall(out0, y0, out1, y1, tile, material) {
  const a = boardLine(out0), b = boardLine(out1), pos = [], uv = [], idx = [], half = a.at(-1)[2] / 2;
  a.forEach((p, i) => { const q = b[i], u = (p[2] - half) / tile; pos.push(p[0], y0, p[1], q[0], y1, q[1]); uv.push(u, 0, u, 1); if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); material.side = THREE.DoubleSide; m.receiveShadow = true; return m;
}
export const tiled = (t) => { t.wrapS = THREE.RepeatWrapping; return t; };

// The team logo, and the lettering used all over the rink.
export const LOGO = new Image(); LOGO.src = 'assets/knights.png'; await LOGO.decode();
await document.fonts.load('italic 800 40px "Barlow Condensed"');
export const LETTERS = '"Barlow Condensed", "Arial Black", Impact, sans-serif';

const picture = async (file) => { const i = new Image(); i.src = `assets/sponsors/${file}`; await i.decode(); return i; };
const [PIXEL8, ERICCHANG, DRBECKY, WARDCHANG, NOQUESTION] = await Promise.all(['pixel8.png', 'ericchangdev.png', 'drbecky.webp', 'wardchang.webp', 'noquestion.webp'].map(picture));

// From the middle of the end boards, going right; the last is just left of the middle. Either a sponsor's picture
// (about 4 times as wide as it is high) with the colour around it (add 'fill' if it should run to the edges, trimmed to fit), or [name, background, lettering, second colour, badge].
const SPONSORS = [
  [PIXEL8, '#ffffff'], ['DELAWARE KNIGHTS', '#046a38', '#ffffff', '#feb81c', 'logo'], [DRBECKY, '#f4f8fc'], [ERICCHANG, '#ffffff', 'fill'], [PIXEL8, '#ffffff'],
  ["LET'S GO KNIGHTS", '#f2f4f5', '#046a38', '#feb81c', 'logo'], [NOQUESTION, '#ebf0f3'], [ERICCHANG, '#ffffff', 'fill'], [WARDCHANG, '#edf2f4'],
];
const PANEL = 3.66;
export const ADS = PANEL * SPONSORS.length;

export function boardTexture() {
  const W = 8192, k = W / ADS, H = Math.round(0.92 * k);
  return tiled(paint(W, H, (g, w, h) => {
    SPONSORS.forEach(([name, back, ink, accent, badge], i) => {
      const x = i * PANEL * k, pw = PANEL * k;
      g.fillStyle = back; g.fillRect(x, 0, pw + 1, h);
      if (name instanceof Image) {
        const z = ink === 'fill' ? Math.max(pw / name.width, h / name.height) : Math.min(pw * 0.94 / name.width, h * 0.9 / name.height);
        g.save(); g.beginPath(); g.rect(x, 0, pw + 1, h); g.clip(); g.drawImage(name, x + (pw - name.width * z) / 2, (h - name.height * z) / 2, name.width * z, name.height * z); g.restore(); return;
      }
      g.font = `italic 800 ${h * 0.66}px ${LETTERS}`; g.textBaseline = 'middle';
      const s = h * 0.27, room = pw - s * 4.2, tw = g.measureText(name).width, squeeze = Math.min(1, room / tw), left = x + (pw - tw * squeeze - s * 2.6) / 2, cx = left + s, cy = h / 2;
      g.fillStyle = accent; g.strokeStyle = accent; g.lineWidth = s * 0.28; g.beginPath();
      if (badge === 'logo') { const n = h * 0.92; g.drawImage(LOGO, cx - n * 0.42, cy - n / 2, n * 600 / 704, n); }
      else if (badge === 'peak') { g.moveTo(cx - s, cy + s * 0.8); g.lineTo(cx - s * 0.1, cy - s); g.lineTo(cx + s, cy + s * 0.8); g.lineTo(cx + s * 0.3, cy + s * 0.8); g.lineTo(cx - s * 0.1, cy); g.lineTo(cx - s * 0.4, cy + s * 0.8); g.fill(); }
      else if (badge === 'bars') for (let j = 0; j < 3; j++) g.fillRect(cx - s + j * s * 0.72, cy - s * (0.4 + j * 0.3), s * 0.5, s * (0.8 + j * 0.6));
      else if (badge === 'puck') { g.ellipse(cx, cy, s, s * 0.55, -0.3, 0, 7); g.fill(); }
      else { g.arc(cx, cy, s * 0.8, 0.4, 5.6); g.stroke(); }
      g.fillStyle = ink; g.save(); g.translate(left + s * 2.6, cy + h * 0.03); g.scale(squeeze, 1); g.fillText(name, 0, 0); g.restore();
    });
    for (let x = 0; x < w; x += PANEL / 1.5 * k) { g.fillStyle = 'rgba(10,15,22,.55)'; g.fillRect(x, 0, 2, h); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x + 2, 0, 1.5, h); }
    g.lineCap = 'round';
    for (let i = 0; i < 1500; i++) { // puck and stick marks, mostly low
      const x = Math.random() * w, y = h * (1 - Math.random() ** 1.8 * 0.95), n = 3 + Math.random() * 28;
      g.strokeStyle = `rgba(20,22,28,${0.05 + Math.random() * 0.35})`; g.lineWidth = 0.6 + Math.random() * 2.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + n, y + (Math.random() - 0.5) * 6); g.stroke();
    }
    const v = g.createLinearGradient(0, h * 0.75, 0, h); v.addColorStop(0, 'rgba(225,235,242,0)'); v.addColorStop(1, 'rgba(225,235,242,.45)'); g.fillStyle = v; g.fillRect(0, 0, w, h); // frost
  }));
}

/** Faint light streaks and puck smudges, so you notice the glass. */
export function glassTexture() {
  return tiled(paint(1024, 1024, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i++) { // one pane each
      const x = i * w / 2; g.save(); g.beginPath(); g.rect(x, 0, w / 2, h); g.clip();
      for (let j = 0; j < 4; j++) { const p = x + Math.random() * w / 2, n = 30 + Math.random() * 110, v = g.createLinearGradient(p, 0, p + n, n * 0.4); v.addColorStop(0, 'rgba(180,215,240,0)'); v.addColorStop(0.5, `rgba(180,215,240,${0.10 + Math.random() * 0.16})`); v.addColorStop(1, 'rgba(180,215,240,0)'); g.fillStyle = v; g.fillRect(x, 0, w / 2, h); }
      for (let j = 0; j < 34; j++) { g.strokeStyle = `rgba(200,220,235,${Math.random() * 0.22})`; g.lineWidth = 1 + Math.random() * 5; const a = x + Math.random() * w / 2, b = h * (0.35 + Math.random() * 0.65); g.beginPath(); g.moveTo(a, b); g.lineTo(a + Math.random() * 50, b + (Math.random() - 0.5) * 24); g.stroke(); }
      g.restore();
    }
    const v = g.createLinearGradient(0, h * 0.82, 0, h); v.addColorStop(0, 'rgba(200,225,240,0)'); v.addColorStop(1, 'rgba(200,225,240,.30)'); g.fillStyle = v; g.fillRect(0, 0, w, h);
  }));
}

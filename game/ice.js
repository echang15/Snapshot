// The ice: painted lines under a cut-up surface that mirrors the arena, sharply where it is wet
// and softly where skates have chewed it up.
import * as THREE from 'three';
import { Reflector } from './vendor/Reflector.js';
import { ARENA, STANDINS, HOUSE } from './post.js';
import { HALF, BACK, FAR, boardLine, paint } from './boards.js';

const W = HALF * 2, L = FAR - BACK, PX = 128;

function lines() {
  return paint(Math.round(W * PX), Math.round(L * PX), (g, w, h) => {
    const X = (x) => (x + HALF) * PX, Y = (z) => (z - BACK) * PX, m = (v) => v * PX, red = '#b3202d', blue = '#1b4a9c';
    const ring = (x, z, r) => { g.beginPath(); g.arc(X(x), Y(z), m(r), 0, 7); };
    g.fillStyle = '#dfe9f0'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#7db9e2'; g.strokeStyle = red; g.lineWidth = m(0.05);
    g.beginPath(); g.moveTo(X(-1.22), Y(0)); g.lineTo(X(-1.22), Y(1.37)); g.quadraticCurveTo(X(0), Y(2.28), X(1.22), Y(1.37)); g.lineTo(X(1.22), Y(0)); g.fill(); g.stroke();
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(X(s * 3.35), Y(0)); g.lineTo(X(s * 4.27), Y(BACK)); g.stroke(); } // the goalie's area behind the net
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
  });
}

/** Where the ice is chewed up: the crease, the slot, the circles, and random patches elsewhere. */
function wear() {
  const t = paint(512, 660, (g, w, h) => {
    g.fillStyle = '#3a3a3a'; g.fillRect(0, 0, w, h);
    const k = w / W, blot = (x, z, r, a) => { const X = (x + HALF) * k, Y = (z - BACK) * k, v = g.createRadialGradient(X, Y, 0, X, Y, r * k); v.addColorStop(0, `rgba(255,255,255,${a})`); v.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = v; g.fillRect(0, 0, w, h); };
    blot(0, 0.9, 2.2, 0.75); blot(0, 5, 4, 0.3); blot(-6.7, 6.1, 2, 0.4); blot(6.7, 6.1, 2, 0.4);
    for (let i = 0; i < 260; i++) blot((Math.random() - 0.5) * W, BACK + Math.random() * L, 0.3 + Math.random() * 1.4, Math.random() * 0.22);
  }, false);
  return t;
}

/** A repeating square of skate cuts: tilt of the surface (r, g), scraped white ice (b), loose snow (a). */
function cuts() {
  const S = 2048, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#808080'; g.fillRect(0, 0, S, S); g.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = Math.random() * 6.3, n = 60 + Math.random() ** 2 * 900, bend = (Math.random() - 0.5) * n * 0.5, deep = Math.random() ** 2, twin = Math.random() < 0.3;
    for (const [ox, oy] of [[0, 0], [S, 0], [0, S], [S, S], [-S, 0], [0, -S]]) for (const off of twin ? [0, 5] : [0]) {
      const at = (d, e, s) => [x - ox + off + Math.cos(a) * d - Math.sin(a) * e + s, y - oy + off + Math.sin(a) * d + Math.cos(a) * e + s];
      for (const [shade, shift, wide] of [['255,255,255', 1.2, 1.3], ['0,0,0', 0, 0.9]]) { // a groove with a raised, snowy lip
        g.strokeStyle = `rgba(${shade},${0.10 + deep * 0.75})`; g.lineWidth = wide + deep * 1.6;
        g.beginPath(); g.moveTo(...at(0, 0, shift)); g.quadraticCurveTo(...at(n / 2, bend, shift), ...at(n, 0, shift)); g.stroke();
      }
    }
  }
  const src = g.getImageData(0, 0, S, S).data, out = new Uint8Array(S * S * 4), v = (x, y) => src[4 * ((y & (S - 1)) * S + (x & (S - 1)))];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = 4 * (y * S + x), h = v(x, y);
    out[i] = 128 + (v(x - 1, y) - v(x + 1, y)) / 4; out[i + 1] = 128 + (v(x, y - 1) - v(x, y + 1)) / 4;
    out[i + 2] = Math.max(0, h - 128) * 2; out[i + 3] = Math.random() ** 14 * 255;
  }
  const t = new THREE.DataTexture(out, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 16; t.needsUpdate = true; return t;
}

export const REFLECT = { value: 1 }; // 0 when the reflection is switched off

export function buildIce() {
  const outline = boardLine(0.01), shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ShapeGeometry(shape), p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + HALF) / W, 1 - (-p.getY(i) - BACK) / L);

  const mirror = new Reflector(new THREE.PlaneGeometry(W, L), { textureWidth: 1280, textureHeight: 720 });
  mirror.material.colorWrite = false; mirror.material.depthWrite = false; mirror.renderOrder = -1; // only its picture is used
  mirror.rotation.x = -Math.PI / 2; mirror.position.z = BACK + L / 2;
  const seen = mirror.getRenderTarget().texture; seen.generateMipmaps = true; seen.minFilter = THREE.LinearMipmapLinearFilter;
  const draw = mirror.onBeforeRender; // it has to see the arena too
  mirror.onBeforeRender = function (r, s, camera) { const seenBy = mirror.getReflectionCamera(camera).layers; seenBy.set(0); seenBy.enable(ARENA); seenBy.enable(STANDINS); draw.call(mirror, r, s, camera); };

  const mat = new THREE.MeshStandardMaterial({ map: lines(), color: 0xc3ced8, roughness: 0.3 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { seen: { value: seen }, seenAt: mirror.material.uniforms.textureMatrix, cuts: { value: cuts() }, wear: { value: wear() }, mid: { value: BACK + L / 2 }, house: HOUSE, mirrorOn: REFLECT });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 seenAt; uniform float mid; varying vec4 vSeen; varying vec2 vM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = position.xy; vSeen = seenAt * vec4(position.x, position.y + mid, 0.0, 1.0);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D seen, cuts, wear; uniform float house, mirrorOn; varying vec4 vSeen; varying vec2 vM; float gWorn; vec2 gTilt;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 c1 = texture2D(cuts, vM / 2.6), c2 = texture2D(cuts, mat2(0.8, 0.6, -0.6, 0.8) * vM / 4.3 + 0.37);
        float worn = texture2D(wear, vMapUv).r;
        gWorn = clamp(worn * 0.55 + (c1.b + c2.b) * (0.25 + worn), 0.0, 1.0); gTilt = ((c1.rg + c2.rg) - 1.004) * (0.5 + worn);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.77, 0.83), clamp((c1.b + c2.b * 0.7) * (0.12 + worn * 0.8) + worn * 0.10 + c1.a * worn, 0.0, 0.85));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.16 + 0.42 * gWorn;')
      .replace('#include <normal_fragment_maps>', 'vec3 flatN = normal; normal = normalize(normal + (viewMatrix * vec4(gTilt.x, 0.0, gTilt.y, 0.0)).xyz * 0.55);')
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        float graze = pow(1.0 - clamp(dot(normalize(vViewPosition), flatN), 0.0, 1.0), 4.0);
        vec2 at = vSeen.xy / vSeen.w + gTilt * vec2(0.03, 0.05), sp = vec2(0.0035, 0.011) * (0.35 + 1.3 * gWorn); vec3 r = vec3(0.0);
        float a = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
        for (int i = 0; i < 14; i++) { a += 2.39996; r += min(textureLod(seen, at + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 14.0) * sp, 1.0 + gWorn).rgb, 6.0); }
        float k = mix(0.10, 0.85, graze) * (1.0 - 0.5 * gWorn) * mirrorOn;
        gl_FragColor.rgb = gl_FragColor.rgb * (1.0 - 0.9 * k) + r / 14.0 * k * sqrt(house);`);
  };
  const ice = new THREE.Mesh(geo, mat); ice.rotation.x = -Math.PI / 2; ice.receiveShadow = true;
  return [mirror, ice];
}

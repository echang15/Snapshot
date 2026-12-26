// Close-up detail for the skaters' gear: knit, folds, woven nylon and leather grain, laid on from all three sides so it
// never stretches, plus the soft edge that light gives to cloth. The heights come from tools/build_fabric.py.
import * as THREE from 'three';

const heights = new THREE.TextureLoader().load('assets/fabric.png', (t) => { t.anisotropy = 8; });
heights.wrapS = heights.wrapT = THREE.RepeatWrapping;

// For each material: the size of a square of weave in metres, how deep it is, which weave (r knit, b grain), how deep the folds are, and the sheen.
const KINDS = {
  Jersey: { tile: 0.115, deep: 0.00075, weave: 0, folds: 0.0062, sheen: 0.40, dark: 0.30 },
  Socks: { tile: 0.16, deep: 0.0011, weave: 0, folds: 0.0035, sheen: 0.45, dark: 0.32 },
  Pants: { tile: 0.055, deep: 0.00028, weave: 1, folds: 0.0036, sheen: 0.10, dark: 0.15 },
  Gloves: { tile: 0.075, deep: 0.00045, weave: 1, folds: 0.0022, sheen: 0, dark: 0.22 },
  Boots: { tile: 0.085, deep: 0.00035, weave: 1, folds: 0.0012, sheen: 0, dark: 0.18 },
};

/** Adds the detail to a material of the skater model, if it is a kind that has any. */
export function weave(m) {
  const k = KINDS[m.name.replace(/^skater/, '')]; if (!k) return;
  if (k.sheen) { m.sheen = k.sheen; m.sheenRoughness = 0.55; m.sheenColor = new THREE.Color(0.55, 0.62, 0.60); }
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => {
    before?.call(m, s, r); s.uniforms.heights = { value: heights };
    s.vertexShader = 'varying vec3 vCloth, vClothN;\n' + s.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvCloth = position; vClothN = normal;');
    s.fragmentShader = `uniform sampler2D heights; varying vec3 vCloth, vClothN; float gKnit;
      vec3 clothW() { vec3 w = pow(abs(normalize(vClothN)), vec3(4.0)); return w / (w.x + w.y + w.z); }
      vec2 clothAt(vec3 p, vec3 w) { // x: weave, y: folds
        vec3 q = p / ${k.tile.toFixed(4)}, f = p / 0.62; f.y *= 0.9;
        vec3 a = texture2D(heights, q.zy).rgb * w.x + texture2D(heights, q.xz).rgb * w.y + texture2D(heights, q.xy).rgb * w.z;
        float b = texture2D(heights, f.zy + 0.31).g * w.x + texture2D(heights, f.xz + 0.17).g * w.y + texture2D(heights, f.xy).g * w.z;
        return vec2(${k.weave ? 'a.b' : 'a.r'}, b);
      }
      float clothUp(vec2 h) { return h.x * ${k.deep.toFixed(6)} + h.y * ${k.folds.toFixed(6)}; }\n` + s.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 cW = clothW(); vec2 cH = clothAt(vCloth, cW); gKnit = cH.x;
        diffuseColor.rgb *= (1.0 - ${k.dark.toFixed(2)} * (1.0 - cH.x)) * mix(0.88, 1.03, smoothstep(0.05, 0.65, cH.y));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + 0.14 * (0.5 - gKnit), 0.08, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 px = dFdx(vCloth), py = dFdy(vCloth), sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
          float up = clothUp(cH), dx = clothUp(clothAt(vCloth + px, cW)) - up, dy = clothUp(clothAt(vCloth + py, cW)) - up, det = dot(sx, r1) * faceDirection;
          normal = normalize(abs(det) * normal - sign(det) * (dx * r1 + dy * r2)); }`);
  };
  m.customProgramCacheKey = () => key + 'weave' + m.name;
}

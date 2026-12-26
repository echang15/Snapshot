// The light show for the introductions: moving spotlights with beams you can see in the haze, and camera flashes in the
// crowd. The lamps are always in the scene (switched off during play), since adding lights later would stop the picture for a moment.
import * as THREE from 'three';
import { ARENA } from './post.js';
import { HALF, BACK } from './boards.js';

const GREEN = 0x2dff8c, GOLD = 0xffb52e, WHITE = 0xeaf3ff, BEAT = 60 / 128;
// Hung over the net end and the sides, so the beams come toward the camera: [x, y, distance behind him, colour, half-angle, follows him]
const LAMPS = [[-6.5, 8.6, -7, GREEN, 0.10, 0], [6.5, 8.6, -7, GOLD, 0.10, 0], [-2.6, 9.2, -8.5, WHITE, 0.085, 1], [2.8, 9.2, -8.5, WHITE, 0.085, 1], [-8, 7.4, 1.5, GOLD, 0.11, 0], [8, 7.4, 1.5, GREEN, 0.11, 0]];
const POWER = 9, REACH = 19;

const BEAM = {
  vertexShader: 'varying vec3 vN, vP; varying float vU; varying float vS; void main() { vU = -position.y; vS = position.x * 2.5; vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * p; }',
  fragmentShader: `uniform vec3 color; uniform float power, time; varying vec3 vN, vP; varying float vU, vS;
    void main() { float edge = abs(dot(normalize(vN), normalize(vP))), haze = 0.75 + 0.25 * sin(vU * 13.0 - time * 0.9 + 2.0 * sin(vS + time * 0.5));
      float near = smoothstep(0.6, 3.5, -vP.z); // no wall of light when the camera is inside a beam
      gl_FragColor = vec4(color * power * haze * near * pow(edge, 2.2) * pow(max(0.0, 1.0 - vU), 1.6) * smoothstep(0.0, 0.02, vU), 1.0); }`,
};

export class ShowLights {
  constructor(scene) {
    this.group = new THREE.Group(); scene.add(this.group); const cone = new THREE.ConeGeometry(1, 1, 48, 1, true).translate(0, -0.5, 0);
    this.lamps = LAMPS.map(([x, y, z, color, angle, follows], i) => {
      const spot = new THREE.SpotLight(color, 0, 0, angle, 0.75, 0); spot.layers.enable(ARENA); this.group.add(spot, spot.target);
      const m = new THREE.ShaderMaterial({ ...BEAM, uniforms: { color: { value: new THREE.Color(color) }, power: { value: 0 }, time: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const beam = new THREE.Mesh(cone, m); beam.scale.set(Math.tan(angle) * REACH, REACH, Math.tan(angle) * REACH); beam.frustumCulled = false; beam.renderOrder = 5;
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshBasicMaterial({ color })); this.group.add(beam, lens);
      return { x, y, z, follows, i, spot, beam, lens, tint: new THREE.Color(color), aim: new THREE.Vector3() };
    });
    // Camera flashes, scattered over the stands behind the net and down both sides.
    const n = 420, at = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let k = 0; k < n; k++) { const row = Math.floor(Math.random() * 14), off = 1.0 + row * 0.84, y = 1.55 + row * 0.36 + row * row * 0.01, u = Math.random(); at.set(u < 0.6 ? [(Math.random() - 0.5) * 26, y, BACK - off] : [(u < 0.8 ? -1 : 1) * (HALF + off), y, Math.random() * 20], k * 3); seed[k] = Math.random(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.flashes = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, power: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float seed; uniform float time, power; varying float a; void main() { float t = time * (0.35 + 0.3 * seed) + seed * 71.0, w = fract(t) / (0.35 + 0.3 * seed); a = power * step(0.55, fract(sin(floor(t) * 12.9898 + seed * 78.233) * 43758.5)) * exp(-w * 22.0); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = a > 0.01 ? 130.0 / -p.z : 0.0; }',
      fragmentShader: 'varying float a; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.85, 0.93, 1.0) * 26.0 * a * pow(max(0.0, 1.0 - d), 2.0), 1.0); }' }));
    this.flashes.frustumCulled = false; this.flashes.layers.set(ARENA); this.group.add(this.flashes); this.off();
  }

  /** Switched off, the lamps leave the scene altogether: even dark, every lit surface pays for them. */
  get on() { return this.group.visible; }
  set on(v) { this.group.visible = v; }

  /** t: the time in the show. level: 0 to 1. follow: [x, y, z] of whoever the white lamps should find. */
  run(t, level, [fx, fy, fz]) {
    const beat = 0.78 + 0.22 * Math.exp(-((t % BEAT) / BEAT) * 3);
    for (const l of this.lamps) {
      const w = t * 0.9 + l.i * 1.9, wide = l.follows ? 0.12 : 2.6; l.aim.set(fx + Math.sin(w) * wide, l.follows ? fy : 0, fz + Math.cos(w * 0.8) * wide * 0.8 - (l.follows ? 0 : 0.6));
      const from = l.spot.position.set(l.x + fx * 0.5, l.y, fz + l.z); l.spot.target.position.copy(l.aim); l.spot.intensity = POWER * level * (l.follows ? 0.8 : beat);
      l.beam.position.copy(from); l.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), l.aim.clone().sub(from).normalize());
      l.beam.visible = l.lens.visible = level > 0; l.beam.material.uniforms.power.value = level * (l.follows ? 0.26 : 0.30 * beat); l.beam.material.uniforms.time.value = t + l.i * 7; l.lens.position.copy(from); l.lens.material.color.copy(l.tint).multiplyScalar(9 * level);
    }
    this.flashes.visible = level > 0; this.flashes.material.uniforms.time.value = t; this.flashes.material.uniforms.power.value = level;
  }
  off() { for (const l of this.lamps) { l.spot.intensity = 0; l.beam.visible = l.lens.visible = false; } this.flashes.visible = false; }
}

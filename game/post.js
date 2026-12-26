// The "TV camera": draws the scene in high dynamic range, then adds what a broadcast lens and
// its grading do: background blur, soft contact shadows, glow around bright lights, and colour.
//
// The arena (layer 1) is always behind the play (layer 0), so each is drawn on its own. That way the
// blurred background can't bleed over the goalie or the net, which stay perfectly sharp to aim at.
import * as THREE from 'three';

export const ARENA = 1, FANS = 2, STANDINS = 3; // layer numbers. The detailed front rows (FANS) are swapped for simple ones in the ice's reflection.
export const HOUSE = { value: 1 }; // how bright the arena behind the play is, for turning the lights down
const LEVELS = 5;

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])), vertexShader: VERT, fragmentShader: 'varying vec2 vUv;\n' + fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });

// Lays down the background, evening out the grain the lens blur leaves.
const COPY = 'uniform sampler2D map; uniform vec2 px; uniform float house; void main() { vec3 c = vec3(0); for (int x = -1; x <= 2; x++) for (int y = -1; y <= 2; y++) c += texture2D(map, vUv + (vec2(x, y) - 0.5) * px).rgb; gl_FragColor = vec4(c / 16.0 * house, 1.0); }';

// Blur that grows with distance behind the net, as it does through a long lens.
const LENS = /* glsl */`
uniform sampler2D map, depth; uniform mat4 unproject; uniform vec2 px; uniform float focus, radius;
float blurAt(vec2 uv) { vec4 p = unproject * vec4(uv * 2.0 - 1.0, texture2D(depth, uv).x * 2.0 - 1.0, 1.0); float d = -p.z / p.w; return radius * clamp((d - focus) / d, 0.0, 1.0); }
void main() {
  float here = blurAt(vUv), a = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))), sum = 1.0;
  vec3 c = min(texture2D(map, vUv).rgb, 12.0);
  for (int i = 1; i <= 56; i++) {
    float r = radius * 0.8 * sqrt(float(i) / 56.0); a += 2.39996;
    vec2 q = vUv + vec2(cos(a), sin(a)) * r * px;
    float w = smoothstep(r - 1.0, r + 1.0, min(blurAt(q), max(here, 0.5) * 1.6));
    c += min(texture2D(map, q).rgb, 12.0) * w; sum += w;
  }
  gl_FragColor = vec4(c / sum, 1.0);
}`;

// Ambient occlusion: how enclosed each point is by what is around it.
const SHADE = /* glsl */`
uniform sampler2D depth; uniform mat4 project, unproject; uniform vec2 px;
vec3 at(vec2 uv) { vec4 p = unproject * vec4(uv * 2.0 - 1.0, texture2D(depth, uv).x * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
void main() {
  if (texture2D(depth, vUv).x >= 1.0) { gl_FragColor = vec4(1.0); return; }
  vec3 p = at(vUv), l = p - at(vUv - vec2(px.x, 0)), r = at(vUv + vec2(px.x, 0)) - p, d = p - at(vUv - vec2(0, px.y)), u = at(vUv + vec2(0, px.y)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
  float a = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))), dark = 0.0;
  for (int i = 0; i < 20; i++) {
    float t = (float(i) + 0.5) / 20.0, R = 0.22 * t * t + 0.008; a += 2.39996;
    float z = 1.0 - t * 0.85, s = sqrt(1.0 - z * z);
    vec3 t1 = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), dir = (t1 * cos(a) + cross(n, t1) * sin(a)) * s + n * z;
    vec3 q = p + n * 0.004 + dir * R; vec4 c = project * vec4(q, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
    float gap = at(uv).z - q.z;
    dark += step(0.002, gap) * smoothstep(0.35, 0.05, gap);
  }
  gl_FragColor = vec4(vec3(1.0 - dark / 20.0), 1.0);
}`;
const SMOOTH = /* glsl */`
uniform sampler2D map, depth; uniform vec2 px; uniform mat4 unproject;
float z(vec2 uv) { vec4 p = unproject * vec4(0, 0, texture2D(depth, uv).x * 2.0 - 1.0, 1.0); return p.z / p.w; }
void main() {
  float c = z(vUv), s = 0.0, w = 0.0;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) { vec2 q = vUv + vec2(x, y) * px; float k = exp(-abs(z(q) - c) * 30.0); s += texture2D(map, q).r * k; w += k; }
  gl_FragColor = vec4(vec3(s / w), 1.0);
}`;

const DOWN = /* glsl */`
uniform sampler2D map; uniform vec2 px; uniform float knee;
vec3 s(float x, float y) { vec3 c = min(texture2D(map, vUv + vec2(x, y) * px).rgb, 20.0); float l = max(c.r, max(c.g, c.b)); return c * (knee > 0.0 ? max(0.0, l - knee) / max(l, 1e-4) : 1.0); }
void main() { gl_FragColor = vec4(s(0., 0.) * 0.25 + (s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.)) * 0.125 + (s(-2., 0.) + s(2., 0.) + s(0., 2.) + s(0., -2.)) * 0.0625, 1.0); }`;
const UP = /* glsl */`
uniform sampler2D map; uniform vec2 px;
void main() { vec3 c = vec3(0); for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) c += texture2D(map, vUv + vec2(x, y) * px).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0); gl_FragColor = vec4(c / 16.0, 1.0); }`;

const GRADE = /* glsl */`
uniform sampler2D map, shade, glow; uniform float time, exposure, goal; uniform vec2 px; uniform vec3 look; // look: contrast, colour, lift in the shadows
vec3 film(vec3 c) { // ACES, fitted by Stephen Hill
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  // A touch of sharpening, like a broadcast camera.
  vec3 near = (texture2D(map, vUv + vec2(px.x, 0)).rgb + texture2D(map, vUv - vec2(px.x, 0)).rgb + texture2D(map, vUv + vec2(0, px.y)).rgb + texture2D(map, vUv - vec2(0, px.y)).rgb) * 0.25;
  c = max(c + clamp((c - near) * 0.35, -0.08, 0.08), 0.0);
  float ao = texture2D(shade, vUv).r; c *= mix(vec3(0.06, 0.09, 0.15), vec3(1.0), ao);
  c += texture2D(glow, vUv).rgb * 0.055;
  vec2 v = (vUv - 0.5) * vec2(1.0, 0.9); float edge = dot(v, v);
  c *= 1.0 - 0.75 * edge; c += vec3(0.5, 0.02, 0.01) * goal * edge;
  c = film(c * exposure);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.14); c = mix(c, c * c * (3.0 - 2.0 * c), 0.22); // richer colour, firmer contrast
  c += (vec3(-0.006, 0.0, 0.014)) * (1.0 - l); // cool shadows
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c = pow(c, vec3(1.0 / (1.0 + look.z))); c = clamp((c - 0.45) * look.x + 0.45, 0.0, 1.0);
  c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, look.y), 0.0);
  c += (fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.012;
  gl_FragColor = vec4(c, 1.0);
}`;

export class Broadcast {
  constructor(renderer, scene, camera) {
    Object.assign(this, { renderer, scene, camera, goal: 0, exposure: 1, look: new THREE.Vector3(1, 1, 0), direct: false, on: { blur: true, occlusion: true, glow: true } }); // on: which effects are drawn
    renderer.toneMapping = THREE.NoToneMapping; // done in GRADE
    const target = (samples, depth) => { const t = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples }); if (depth) t.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); return t; };
    this.arena = target(4, true); this.soft = target(0); this.play = target(4, true); this.occlusion = target(0); this.smoothed = target(0);
    this.glow = Array.from({ length: LEVELS }, () => target(0));
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;
    this.flat = new THREE.Scene(); this.flat.add(this.quad); this.flatCamera = new THREE.Camera();
    const px = () => new THREE.Vector2(), m = () => new THREE.Matrix4();
    this.copy = pass({ map: this.soft.texture, px: px() }, COPY); this.copy.uniforms.house = HOUSE;
    this.lens = pass({ map: this.arena.texture, depth: this.arena.depthTexture, unproject: m(), px: px(), focus: 5, radius: 14 }, LENS);
    this.shade = pass({ depth: this.play.depthTexture, project: m(), unproject: m(), px: px() }, SHADE);
    this.smooth = pass({ map: this.occlusion.texture, depth: this.play.depthTexture, unproject: m(), px: px() }, SMOOTH);
    this.down = pass({ map: null, px: px(), knee: 0 }, DOWN); this.up = pass({ map: null, px: px() }, UP);
    this.up.blending = THREE.AdditiveBlending; this.up.transparent = true;
    this.grade = pass({ map: this.play.texture, shade: this.smoothed.texture, glow: this.glow[0].texture, time: 0, exposure: 1, goal: 0, px: px(), look: this.look }, GRADE);
  }

  resize() {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2()), w = s.x, h = s.y;
    for (const t of [this.arena, this.soft, this.play, this.occlusion, this.smoothed]) t.setSize(w, h);
    this.glow.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    for (const p of [this.copy, this.lens, this.shade, this.smooth, this.grade]) p.uniforms.px.value.set(1 / w, 1 / h);
    this.lens.uniforms.radius.value = h * 0.019;
  }

  /** Skips offscreen HDR targets and post-processing, drawing straight to the screen in one pass. */
  setDirect(on) {
    this.direct = on;
    this.renderer.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = this.exposure;
  }

  /** Turns the edge smoothing (multisampling) of the two scene pictures on or off. */
  setSmoothing(on) { for (const t of [this.arena, this.play]) if (t.samples !== (on ? 4 : 0)) { t.dispose(); t.samples = on ? 4 : 0; } }

  /** Fills a picture with one colour, for an effect that is switched off. */
  fill(target, color) { const r = this.renderer, was = r.getClearColor(new THREE.Color()), a = r.getClearAlpha(); r.setClearColor(color, 1); r.setRenderTarget(target); r.clear(true, false, false); r.setClearColor(was, a); }

  /** Each is a percentage, from the picture settings. */
  setPicture({ brightness, contrast, colour, shadows }) {
    this.exposure = (brightness / 100) ** 1.6;
    this.look.set(contrast / 100, colour / 100, shadows / 100);
    if (this.direct) this.renderer.toneMappingExposure = this.exposure;
  }

  draw(material, target) { this.quad.material = material; this.renderer.setRenderTarget(target); this.renderer.render(this.flat, this.flatCamera); }

  /** focus: metres from the eye to the net. */
  render(time, focus) {
    const { renderer: r, scene, camera } = this;
    if (this.direct) {
      camera.layers.set(0); camera.layers.enable(ARENA); camera.layers.enable(FANS);
      r.shadowMap.autoUpdate = true; r.setRenderTarget(null); r.render(scene, camera);
      camera.layers.set(0);
      return;
    }
    for (const p of [this.lens, this.shade, this.smooth]) p.uniforms.unproject.value.copy(camera.projectionMatrixInverse);
    this.shade.uniforms.project.value.copy(camera.projectionMatrix);

    camera.layers.set(ARENA); camera.layers.enable(FANS); r.shadowMap.autoUpdate = false;
    if (this.on.blur) { r.setRenderTarget(this.arena); r.render(scene, camera); this.lens.uniforms.focus.value = focus; this.draw(this.lens, this.soft); }
    else { r.setRenderTarget(this.soft); r.render(scene, camera); } // sharp: straight into the picture the background is laid from

    camera.layers.set(0); r.shadowMap.autoUpdate = true;
    this.draw(this.copy, this.play);
    r.autoClear = false; r.clearDepth(); r.render(scene, camera); r.autoClear = true;

    if (this.on.occlusion) { this.draw(this.shade, this.occlusion); this.draw(this.smooth, this.smoothed); } else this.fill(this.smoothed, 0xffffff);
    if (this.on.glow) {
      let from = this.play;
      for (const t of this.glow) {
        const u = this.down.uniforms; u.map.value = from.texture; u.knee.value = from === this.play ? 0.95 : 0; u.px.value.set(1 / from.width, 1 / from.height);
        this.draw(this.down, t); from = t;
      }
      r.autoClear = false;
      for (let i = LEVELS - 1; i > 0; i--) { const t = this.glow[i]; this.up.uniforms.map.value = t.texture; this.up.uniforms.px.value.set(1 / t.width, 1 / t.height); this.draw(this.up, this.glow[i - 1]); }
      r.autoClear = true;
    } else this.fill(this.glow[0], 0x000000);
    this.grade.uniforms.time.value = time % 97; this.grade.uniforms.exposure.value = this.exposure; this.grade.uniforms.goal.value = this.goal;
    this.draw(this.grade, null);
  }
}

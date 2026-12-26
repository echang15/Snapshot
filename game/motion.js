// Recorded human movement for the goalie (tools/build_motion.py): how people really shift, glance and react.
// It only colours what he does. It fades out while a shot is on its way, so it never changes a result.
const NONE = new Array(13).fill(0);
let data = { fps: 30, clips: {} };
export const useMotion = (d) => { data = d; };
export const loadMotion = async () => useMotion(await (await fetch('assets/motion.json')).json());
export const lengthOf = (name) => (data.clips[name]?.length || 0) / data.fps;

/** The clip t seconds in, between frames too. */
function sample(name, t, loop) {
  const c = data.clips[name]; if (!c) return NONE;
  let f = t * data.fps; if (loop) f %= c.length; else if (f < 0 || f >= c.length - 1) return f < 0 ? c[0] : c[c.length - 1];
  const i = Math.floor(f), u = f - i, a = c[i], b = c[(i + 1) % c.length];
  return a.map((v, k) => v + (b[k] - v) * u);
}

const soft = (v, most) => most * Math.tanh(v / most);
/** The pose with a clip laid over it. w: how much of it. body, chest, head: how strongly each follows the recording. */
export function overlay(pose, name, t, w, { body = 0.12, chest = 0.5, head = 0.8, hands = 0.06, loop = false } = {}) {
  if (w <= 0.001) return pose;
  const [hx, hy, nx, ny, nz, lx, ly, rx, ry, turn, yaw, nod, roll] = sample(name, t, loop), p = { ...pose };
  const add = (k, x, y, s) => { p[k] = [p[k][0] + soft(x * s / 1000, 0.05) * w, p[k][1] + soft(y * s / 1000, 0.05) * w]; };
  add('hip', hx, hy, body); add('neck', nx, ny, body); add('head', nx * 1.1, ny, body);
  add('glove', lx, ly, hands); add('blocker', rx, ry, hands);
  const more = (k, v, most) => { p[k] = (p[k] || 0) + soft(v, most) * w; };
  more('forward', nz * body / 1000, 0.05); more('twist', turn * chest / 1000, 0.3);
  more('yaw', (yaw * head + turn * chest * 0.6) / 1000, 0.85); more('nod', nod * head / 1000, 0.6); more('roll', roll * head / 1000, 0.35);
  return p;
}

/** How strongly a clip that lasts `length` seconds shows at t: it eases in and out. */
export const fade = (t, length, ease = 0.35) => { const u = Math.max(0, Math.min(1, t / ease, (length - t) / ease)); return u * u * (3 - 2 * u); };

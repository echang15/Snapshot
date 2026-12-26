// What the goalie does when it no longer matters: reactions once a shot is over, and small habits
// while he waits. None of this affects scoring: habits never move his pads, and all but fade out once a shot is on its way.
import { READY } from './sim.js';
import { withinReach } from './rig.js';
import { overlay, fade, lengthOf } from './motion.js';
const smooth = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
const bump = (t, a, b) => (t > a && t < b ? Math.sin((t - a) / (b - a) * Math.PI) : 0);
const pick = (list) => list[Math.random() * list.length | 0];

/** Chooses his reaction to a finished shot. */
export function reaction({ result, part }) {
  if (result === 'goal') return pick(['slump', 'look', 'slam', 'shake']);
  if (result === 'save') return part === 'glove' ? pick(['show', 'sweep', 'show']) : pick(['up', 'nod', 'follow']);
  return result === 'post' ? pick(['look', 'nod']) : 'follow';
}

const SAD = { head: 0.75, hands: 0 }, JOY = { body: 0.15, chest: 0.35, head: 0.4, hands: 0 };

/** The pose with his reaction added, t seconds after the shot was decided. */
export function react(pose, kind, t) { const p = reacting(pose, kind, t); return p === pose ? p : { ...p, glove: withinReach('glove', p, p.glove) }; }
function reacting(pose, kind, t) {
  const w = smooth((t - 0.35) / 0.45); if (!kind || w <= 0) return pose;
  const p = { ...pose }, add = (k, x, y) => { p[k] = [p[k][0] + x * w, p[k][1] + y * w]; };
  const rise = (to) => { // gets back to his feet
    const u = smooth((t - 0.7) / 0.8) * to; if (!pose.butterfly) return;
    for (const [k, x, y] of ['lPadTop', 'lPadToe', 'rPadTop', 'rPadToe'].map((n) => [n, ...READY[n]])) p[k] = [pose[k][0] + (x - pose[k][0]) * u, pose[k][1] + (y - pose[k][1]) * u];
    for (const [k, y] of [['hip', 0.74], ['neck', 1.05], ['head', 1.235]]) p[k] = [p[k][0], p[k][1] + (y - pose[k][1]) * u];
    for (const k of ['butterfly', 'downL', 'downR']) p[k] = pose[k] * (1 - u);
  };
  if (kind === 'slump') { add('head', 0, -0.035); add('neck', 0, -0.03); add('glove', -0.12, -0.03); add('blocker', 0.04, -0.06); p.nod = 0.12 * w; return overlay(p, 'sad', t - 0.35, w, SAD); }
  else if (kind === 'look') { const u = w * (1 - smooth((t - 1.5) / 0.5)); p.yaw = 0.8 * u; p.twist = 0.28 * u; p.roll = -0.1 * u; p.nod = 0.2 * w; rise(0.4); }
  else if (kind === 'shake') { rise(1); return overlay(p, 'sad', t + 1.2, w, SAD); } // the part where he shakes his head
  else if (kind === 'slam') { const k = bump(t, 0.4, 0.85); add('blocker', 0.02, 0.24 * k); p.bladeA = [p.bladeA[0], p.bladeA[1] + 0.24 * k]; p.bladeB = [p.bladeB[0], p.bladeB[1] + 0.24 * k]; p.nod = 0.35 * w; }
  else if (kind === 'show') { add('glove', 0.02, 0.17); p.nod = -0.08 * w; rise(1); return overlay(p, 'joy', t - 0.5, w * fade(t - 0.35, lengthOf('joy')), JOY); }
  else if (kind === 'sweep') { const a = smooth((t - 0.35) / 0.6) * 6.283; p.glove = [p.glove[0] - (1 - Math.cos(a)) * 0.06, p.glove[1] + Math.sin(a) * 0.12]; rise(1); return overlay(p, 'joy', t - 0.5, w * fade(t - 0.35, lengthOf('joy')), JOY); }
  else if (kind === 'up') rise(1);
  else if (kind === 'nod') { p.nod = bump(t, 0.5, 0.9) * 0.3 + bump(t, 0.95, 1.35) * 0.22; rise(1); }
  return p;
}

/** Habits while he waits for a shot. */
const CLIPS = { left: ['glanceLeft', { body: 0.08 }], right: ['glanceRight', { body: 0.08, head: 1.1 }], loosen: ['loosen', { body: 0.1, head: 0.35 }] };
export class Habits {
  constructor() { this.next = 3; this.kind = null; this.clock = Math.random() * 10; this.calm = 0; this.show = 0; }

  /** since: seconds he has been waiting. shot: a puck is on its way. Returns the pose; calls onTap when his stick hits the ice. */
  apply(pose, since, dt, shot, onTap) {
    this.clock += dt; // he is never quite still, except while he plays a shot
    this.calm += Math.max(-dt / 0.12, Math.min(dt / 0.7, (shot ? 0 : 1) - this.calm));
    if (since < 0.05) this.next = 2 + Math.random() * 2.5;
    else if (since > this.next && !this.kind) { this.kind = pick(['tap', 'left', 'right', 'loosen', 'tap']); this.t = 0; this.taps = 0; this.show = 1; }
    let p = overlay(pose, 'idle', this.clock, this.calm * (1 - 0.6 * (pose.butterfly || 0)), { loop: true });
    if (!this.kind) return p;
    this.t += dt; if (since < 0.05) this.show -= dt / 0.15; // interrupted: his eyes go straight back to the puck
    const t = this.t, [clip, how] = CLIPS[this.kind] || [], length = clip ? lengthOf(clip) : 0.7;
    if (clip) p = overlay(p, clip, t, fade(t, length) * Math.max(0, this.show), how);
    else if (since >= 0.05) { // stick on the ice, twice
      const y = 0.035 * (bump(t, 0, 0.22) + bump(t, 0.28, 0.5)); p = { ...p, bladeA: [p.bladeA[0], p.bladeA[1] + y], bladeB: [p.bladeB[0], p.bladeB[1] + y], nod: (p.nod || 0) + 0.12 * bump(t, 0, 0.6) };
      if ((t > 0.22 && this.taps === 0) || (t > 0.5 && this.taps === 1)) { this.taps++; onTap(); }
    }
    if (t > length || this.show <= 0) { this.kind = null; this.next = since + 3 + Math.random() * 5; }
    return p;
  }
}

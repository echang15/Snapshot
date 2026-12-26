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

const pulse = (t, rise = 0.075, fall = 0.26) => (t <= 0 ? 0 : smooth(t / rise) * Math.exp(-Math.max(0, t - rise) / fall));

/** Immediate physical recoil at contact (t = 0) before the deliberate post-shot reaction begins. */
function recoil(pose, outcome, t) {
  if (!outcome || t <= 0 || t > 1.8) return pose;
  const p = { ...pose }, cs = pose.catchSide ?? 1, { result, part, net } = outcome;
  const shift = (k, dx, dy) => { p[k] = [p[k][0] + dx, p[k][1] + dy]; };
  const add = (k, v) => { p[k] = (p[k] || 0) + v; };
  if (part === 'glove') {
    const k = pulse(t, 0.065, 0.24);
    add('glovePunch', -0.075 * k); add('gloveSnap', 0.36 * k); add('twist', cs * 0.09 * k); add('yaw', cs * 0.16 * k);
    shift('glove', cs * 0.014 * k, 0.024 * k);
  } else if (part === 'blocker') {
    const k = pulse(t, 0.065, 0.22);
    add('blockerPunch', -0.065 * k); add('blockerTilt', 0.32 * k); add('twist', -cs * 0.10 * k); add('yaw', -cs * 0.22 * k);
    shift('blocker', -cs * 0.018 * k, 0.016 * k); shift('bladeA', -cs * 0.012 * k, 0.022 * k); shift('bladeB', -cs * 0.012 * k, 0.022 * k);
  } else if (part === 'body' || part === 'arm') {
    // Absorbs the shot into the chest, hunches shoulders and tucks elbows inward to smother the rebound.
    const k = pulse(t, 0.075, 0.28);
    add('forward', -0.055 * k); add('nod', 0.24 * k);
    shift('neck', 0, -0.022 * k); shift('head', 0, -0.026 * k);
    shift('glove', -cs * 0.042 * k, -0.018 * k); shift('blocker', cs * 0.038 * k, -0.018 * k);
  } else if (part === 'mask') {
    const k = pulse(t, 0.06, 0.30);
    add('nod', -0.25 * k); add('roll', Math.sin(t * 28) * 0.13 * k); add('forward', -0.035 * k);
  } else if (part === 'pads' || part === 'skate' || part === 'stick') {
    const k = pulse(t, 0.07, 0.22);
    add('forward', -0.03 * k); add('nod', 0.14 * k);
    shift('hip', 0, -0.016 * k); shift('neck', 0, -0.011 * k);
    if (part === 'stick') { shift('bladeA', 0, 0.020 * k); shift('bladeB', 0, 0.020 * k); }
  } else if (result === 'goal') {
    // Immediate head whip following the puck past him into the net.
    const k = pulse(t - 0.03, 0.15, 0.55), side = Math.sign(net?.x || 1);
    add('yaw', side * 0.40 * k); add('twist', side * 0.12 * k);
  }
  return p;
}

/** The pose with impact recoil and his reaction added, t seconds after the shot was decided. */
export function react(pose, kind, t, outcome) {
  const base = recoil(pose, outcome, t), p = reacting(base, kind, t);
  return p === pose ? p : { ...p, glove: withinReach('glove', p, p.glove), blocker: withinReach('blocker', p, p.blocker) };
}
function reacting(pose, kind, t) {
  const w = smooth((t - 0.35) / 0.45); if (!kind || w <= 0) return pose;
  const p = { ...pose }, cs = pose.catchSide ?? 1, add = (k, x, y) => { p[k] = [p[k][0] + x * w, p[k][1] + y * w]; };
  const bumpA = (k, v) => { p[k] = (p[k] || 0) + v; };
  // Realistic two-stage butterfly recovery: plants one skate first, drives hips up over it, then brings the second pad off the ice.
  const rise = (to) => {
    if (!pose.butterfly) return;
    const u1 = smooth((t - 0.52) / 0.54) * to, u2 = smooth((t - 0.88) / 0.58) * to;
    if (u1 <= 0) return;
    const leadLeft = (pose.downL ?? pose.butterfly) < (pose.downR ?? pose.butterfly) - 0.05 || (Math.abs((pose.downL ?? 0) - (pose.downR ?? 0)) <= 0.05 && (pose.x || 0) >= 0);
    const uL = leadLeft ? u1 : u2, uR = leadLeft ? u2 : u1, uBody = u1 * 0.42 + u2 * 0.58;
    const liftPad = (topK, toeK, u) => {
      for (const k of [topK, toeK]) p[k] = [pose[k][0] + (READY[k][0] - pose[k][0]) * u, pose[k][1] + (READY[k][1] - pose[k][1]) * u];
    };
    liftPad('lPadTop', 'lPadToe', uL); liftPad('rPadTop', 'rPadToe', uR);
    const shiftX = (leadLeft ? -1 : 1) * 0.048 * Math.sin(u1 * Math.PI) * (1 - u2);
    for (const k of ['hip', 'neck', 'head']) p[k] = [p[k][0] + shiftX * (k === 'hip' ? 1 : 0.7), p[k][1] + (READY[k][1] - pose[k][1]) * uBody];
    p.downL = (pose.downL ?? pose.butterfly) * (1 - uL);
    p.downR = (pose.downR ?? pose.butterfly) * (1 - uR);
    p.butterfly = pose.butterfly * (1 - uBody);
    // Ease out save punches/twists as he recovers back to ready.
    p.glovePunch = (p.glovePunch || 0) * (1 - uBody); p.blockerPunch = (p.blockerPunch || 0) * (1 - uBody); p.blockerTilt = (p.blockerTilt || 0) * (1 - uBody);
  };
  if (kind === 'slump') { add('head', 0, -0.035); add('neck', 0, -0.03); add('glove', -cs * 0.12, -0.03); add('blocker', cs * 0.04, -0.06); bumpA('nod', 0.12 * w); return overlay(p, 'sad', t - 0.35, w, SAD); }
  else if (kind === 'look') { const u = w * (1 - smooth((t - 1.5) / 0.5)); bumpA('yaw', 0.75 * u); bumpA('twist', 0.26 * u); bumpA('roll', -0.1 * u); bumpA('nod', 0.2 * w); rise(0.4); }
  else if (kind === 'shake') { rise(1); return overlay(p, 'sad', t + 1.2, w, SAD); } // the part where he shakes his head
  else if (kind === 'slam') { const k = bump(t, 0.4, 0.85); add('blocker', cs * 0.02, 0.24 * k); p.bladeA = [p.bladeA[0], p.bladeA[1] + 0.24 * k]; p.bladeB = [p.bladeB[0], p.bladeB[1] + 0.24 * k]; bumpA('nod', 0.35 * w); }
  else if (kind === 'show') { add('glove', cs * 0.02, 0.17); bumpA('gloveSnap', 0.24 * w); bumpA('nod', -0.08 * w); rise(1); return overlay(p, 'joy', t - 0.5, w * fade(t - 0.35, lengthOf('joy')), JOY); }
  else if (kind === 'sweep') {
    const u = smooth((t - 0.35) / 0.65), a = u * 6.283, f = Math.sin(u * Math.PI);
    p.glove = [p.glove[0] - cs * (1 - Math.cos(a)) * 0.065, p.glove[1] + Math.sin(a) * 0.13];
    bumpA('gloveSnap', 0.38 * f); bumpA('twist', -cs * 0.14 * f); bumpA('roll', -cs * 0.08 * f);
    rise(1); return overlay(p, 'joy', t - 0.5, w * fade(t - 0.35, lengthOf('joy')), JOY);
  }
  else if (kind === 'up') rise(1);
  else if (kind === 'nod') { bumpA('nod', bump(t, 0.5, 0.9) * 0.3 + bump(t, 0.95, 1.35) * 0.22); rise(1); }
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

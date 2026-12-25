// What the goalie does when it no longer matters: reactions once a shot is over, and small habits
// while he waits. None of this affects scoring, so habits never move his pads, body or hands.
const smooth = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
const bump = (t, a, b) => (t > a && t < b ? Math.sin((t - a) / (b - a) * Math.PI) : 0);
const pick = (list) => list[Math.random() * list.length | 0];

/** Chooses his reaction to a finished shot. */
export function reaction({ result, part }) {
  if (result === 'goal') return pick(['slump', 'look', 'slam', 'shake']);
  if (result === 'save') return part === 'glove' ? pick(['show', 'sweep', 'show']) : pick(['up', 'nod', 'follow']);
  return result === 'post' ? pick(['look', 'nod']) : 'follow';
}

/** The pose with his reaction added, t seconds after the shot was decided. */
export function react(pose, kind, t) {
  const w = smooth((t - 0.35) / 0.45); if (!kind || w <= 0) return pose;
  const p = { ...pose }, add = (k, x, y) => { p[k] = [p[k][0] + x * w, p[k][1] + y * w]; };
  const rise = (to) => { // gets back to his feet
    const u = smooth((t - 0.7) / 0.8) * to; if (!pose.butterfly) return;
    for (const [k, x, y] of [['lPadTop', -0.19, 0.70], ['lPadToe', -0.31, 0.13], ['rPadTop', 0.19, 0.70], ['rPadToe', 0.31, 0.13]]) p[k] = [pose[k][0] + (x - pose[k][0]) * u, pose[k][1] + (y - pose[k][1]) * u];
    for (const [k, y] of [['hip', 0.74], ['neck', 1.05], ['head', 1.235]]) p[k] = [p[k][0], p[k][1] + (y - pose[k][1]) * u];
    for (const k of ['butterfly', 'downL', 'downR']) p[k] = pose[k] * (1 - u);
  };
  if (kind === 'slump') { p.nod = 0.55 * w; add('head', 0, -0.035); add('neck', 0, -0.03); add('glove', -0.05, -0.12); add('blocker', 0.04, -0.06); }
  else if (kind === 'look') { p.yaw = 1.15 * w * (1 - smooth((t - 1.5) / 0.4)); p.nod = 0.2 * w; rise(0.4); }
  else if (kind === 'shake') { p.yaw = Math.sin(t * 9) * 0.32 * w * (1 - smooth((t - 1.6) / 0.4)); p.nod = 0.3 * w; rise(1); }
  else if (kind === 'slam') { const k = bump(t, 0.4, 0.85); add('blocker', 0.02, 0.24 * k); p.bladeA = [p.bladeA[0], p.bladeA[1] + 0.24 * k]; p.bladeB = [p.bladeB[0], p.bladeB[1] + 0.24 * k]; p.nod = 0.35 * w; }
  else if (kind === 'show') { add('glove', 0.02, 0.17); p.nod = -0.08 * w; rise(1); }
  else if (kind === 'sweep') { const a = smooth((t - 0.35) / 0.6) * 6.283; p.glove = [p.glove[0] - (1 - Math.cos(a)) * 0.06, p.glove[1] + Math.sin(a) * 0.12]; rise(1); }
  else if (kind === 'up') rise(1);
  else if (kind === 'nod') { p.nod = bump(t, 0.5, 0.9) * 0.3 + bump(t, 0.95, 1.35) * 0.22; rise(1); }
  return p;
}

/** Habits while he waits for a shot. since: seconds he has been waiting. Returns the pose, and a sound when he makes one. */
export class Habits {
  constructor() { this.next = 3; this.kind = null; }

  apply(pose, since, onTap) {
    if (since < 0.05) { this.next = 2.5 + Math.random() * 3; this.kind = null; }
    if (since > this.next && !this.kind) { this.kind = pick(['tap', 'posts', 'roll', 'tap']); this.from = since; this.taps = 0; }
    if (!this.kind) return pose;
    const t = since - this.from, p = { ...pose };
    if (this.kind === 'tap') { // stick on the ice, twice
      const y = 0.035 * (bump(t, 0, 0.22) + bump(t, 0.28, 0.5)); p.bladeA = [p.bladeA[0], p.bladeA[1] + y]; p.bladeB = [p.bladeB[0], p.bladeB[1] + y]; p.nod = 0.12 * bump(t, 0, 0.6);
      if ((t > 0.22 && this.taps === 0) || (t > 0.5 && this.taps === 1)) { this.taps++; onTap(); }
    } else if (this.kind === 'posts') { p.yaw = 0.75 * (bump(t, 0, 0.7) - bump(t, 0.7, 1.4)); p.nod = 0.1 * bump(t, 0, 1.4); } // checks each post
    else p.roll = 0.16 * (bump(t, 0, 0.5) - bump(t, 0.5, 1)); // loosens his neck
    if (t > 1.4) { this.kind = null; this.next = since + 4 + Math.random() * 6; }
    return p;
  }
}

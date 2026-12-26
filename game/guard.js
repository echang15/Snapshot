// How the goalie plays you before the shot: he follows the puck on your stick, and may fall for a deke.
// No rendering in here. The puck comes from the stick camera (or the mouse) in room coordinates:
// x to the shooter's right, z from the tarp. What he is doing when the puck leaves goes into his
// stance, so an opening you see is an opening that scores.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const STEP = 1 / 120, KEEP = 240; // steps remembered
const GONE = 0.3;  // s without a sighting before he stops playing the puck
const MOVE = { across: 0.2, pace: 0.9, back: 0.04 };     // a sideways move he might buy: metres, m/s. back: how far the other way starts a new one
const FAKE = { forward: 0.18, pace: 1.6, stop: 0.35 };   // a faked shot: the puck shoved at the net, then held up. stop: share of its pace left
const REST = { x: 0, vx: 0, back: 0, open: 0, down: 0, falling: false, bit: null };

export class Guard {
  constructor(rng = Math.random) { this.rng = rng; this.reset(); }

  /** Back to his set position, with nothing on his mind. */
  reset() { Object.assign(this, { now: null, s: { ...REST }, past: [], seen: [], bite: null, wary: [], sweep: null, push: null, puck: null, lastMove: -9 }); }

  /** The puck was at (x, z) at time t. x null: it has gone. */
  see(t, x, z) {
    if (x === null || x === undefined) { this.seen = []; return; }
    const last = this.seen.at(-1); if (last && t <= last.t) return;
    if (last && t - last.t > GONE) { this.seen = []; this.sweep = this.push = null; }
    this.seen.push({ t, x, z }); if (this.seen.length > 12) this.seen.shift();
    const from = this.seen.find((p) => t - p.t < 0.06), dt = t - from.t;
    this.puck = { t, x, z, vx: dt > 0.02 ? (x - from.x) / dt : 0, vz: dt > 0.02 ? (z - from.z) / dt : 0 };
    if (Math.hypot(this.puck.vx, this.puck.vz) > 0.3) this.lastMove = t;
    this.read(this.puck);
  }

  /** Watches for the moves that could fool him. */
  read({ t, x, z, vx, vz }) {
    const w = this.sweep ||= { from: x, far: x, dir: 0, used: false };
    if (w.dir ? (x - w.far) * w.dir < -MOVE.back : Math.abs(x - w.from) > 0.02) Object.assign(w, { from: w.far, dir: Math.sign(x - w.far) || 1, far: x, used: false, pace: 0 });
    if ((x - w.far) * w.dir > 0) w.far = x;
    w.pace = Math.max(w.pace || 0, vx * w.dir);
    if (!w.used && Math.abs(x - w.from) > MOVE.across && w.pace > MOVE.pace) { w.used = true; this.tempt(t, 'side', w.dir, w.pace / 2); }
    const f = this.push ||= { z, x, pace: 0 };
    if (z > f.z || f.done) Object.assign(f, { z, x, pace: 0, done: false }); // still drawing it back
    f.pace = Math.max(f.pace, -vz);
    if (f.pace > FAKE.pace && f.z - z > FAKE.forward && -vz < f.pace * FAKE.stop) { f.done = true; if (f.z - z > Math.abs(x - f.x)) this.tempt(t, 'shot', 0, f.pace / 3); }
  }

  /** Does he buy it? Quicker moves sell better, and each one he has just seen through sells worse, so constant stickhandling won't do it. */
  tempt(t, kind, dir, sold) {
    if (this.bite || !this.level || (this.kneeling && kind === 'shot')) return; // he can't drop if he is down already
    this.wary = this.wary.filter((q) => t - q < 4);
    const chance = Math.min(0.97, this.level.bite * clamp(0.6 + 0.4 * sold, 0.75, 1.2)) * 0.6 ** this.wary.length;
    if (this.rng() < chance) this.bite = { kind, dir, at: t + this.level.read, reach: 0.27 + 0.12 * this.rng() }; else this.wary.push(t);
  }

  /** Moves him on to time t. place: the layout he is standing in. kneeling: he waits in the butterfly. */
  tick(t, level, place, kneeling = false) {
    this.level = level; this.kneeling = kneeling;
    if (this.now === null || t - this.now > 1) this.now = t - STEP;
    while (this.now + STEP <= t) { this.now += STEP; this.step(this.now, level, place); this.past.push({ t: this.now, s: { ...this.s } }); if (this.past.length > KEEP) this.past.shift(); }
    return this.s;
  }

  step(t, level, place) {
    const s = this.s, p = this.puck && t - this.puck.t < GONE ? this.puck : null, b = this.bite;
    let want = 0, back = 0, pace = level.slide, tau = 0.08 + level.lag * 0.5;
    if (p) { // stay on the line from the puck to the middle of the net, and give ground as it comes closer
      const depth = place.goalieZ - place.goalZ;
      want = clamp((p.x - place.puckX) * depth / Math.max(1, p.z - place.goalZ), -0.4, 0.4);
      back = clamp(-0.35 * (place.puckZ - p.z), -0.35, 0.35);
    }
    if (b && t >= b.at) {
      if (!b.began) { b.began = t; s.bit = t; this.sold = b.kind; }
      if (b.kind === 'side') { // throws himself across
        want = b.dir * b.reach; pace = Math.max(1.0, level.slide * 1.5); tau = 0.07;
        if (t - b.began > 0.5) this.bite = null;
      } else { s.falling = s.down < 1; if (t - b.began > level.drop + 0.35) this.bite = null; }
    }
    if (s.falling) { s.down = Math.min(1, s.down + STEP / level.drop); if (s.down === 1) s.falling = false; }
    else if (!this.bite?.began && s.down) s.down = Math.max(0, s.down - STEP / (0.3 + level.drop * 1.2)); // getting back up is slower
    if (s.down > 0.3 || this.kneeling) pace *= 0.6;
    const v = clamp((want - s.x) / tau, -pace, pace); s.vx += clamp(v - s.vx, -9 * STEP, 9 * STEP); s.x += s.vx * STEP; // his skates need a moment to bite
    s.back += clamp(back - s.back, -0.7 * STEP, 0.7 * STEP);
    s.open += (clamp(Math.abs(s.vx) / 1.1, 0, 1) - s.open) * STEP / 0.08;
  }

  /** What he was doing at time t, to add to his stance. fooled: he had just bitten or hadn't recovered yet, on 'side' or 'shot'. */
  at(t) {
    let i = this.past.length - 1; while (i > 0 && this.past[i].t > t) i--;
    const { s } = this.past[i] || { s: REST }; return { ...s, fooled: s.bit !== null && (t - s.bit < 0.9 || (t - s.bit < 3 && (Math.abs(s.x) > 0.15 || s.down > 0.3))) ? this.sold : null };
  }

  get busy() { return this.now !== null && (this.now - this.lastMove < 1 || !!this.bite || this.s.down > 0); }
}

/** His stance with what the guard adds: g from tick() or at(). */
export const withGuard = (stance, g) => ({ ...stance, x: stance.x + g.x, vx: g.vx, back: g.back, open: g.open, down: Math.max(stance.down || 0, g.down), falling: g.falling, fooled: g.fooled });

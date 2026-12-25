// Shot physics, goalie behaviour and scoring. No rendering in here, so it can be
// unit-tested. Metres and seconds. Origin: floor at the centre of the tarp.
// +x = shooter's right, +y = up, +z = from the tarp toward the shooter.

import { skeleton } from './rig.js';

export const FT = 0.3048;
export const MPH = 0.44704;
export const G = 9.81;
export const NET = { halfW: 0.9144, h: 1.2192, post: 0.030 };
export const PUCK = { r: 0.038, halfH: 0.0127 };
export const FALLBACK_SPEED = 50 * MPH; // used for flight only, never displayed

// react: s before he moves. hand: glove/blocker m/s. drop: s to reach the butterfly.
// slide: lateral m/s. noise: read error in m. drift: how far off-angle he may set up.
// lag: s behind a shooter who is moving across.
export const LEVELS = {
  youth:  { label: 'Youth',       react: 0.32, hand: 2.5, drop: 0.50, slide: 0.6, noise: 0.12, drift: 0.16, lag: 0.32 },
  junior: { label: 'High school', react: 0.25, hand: 2.8, drop: 0.45, slide: 0.7, noise: 0.13, drift: 0.12, lag: 0.26 },
  college:{ label: 'College',     react: 0.20, hand: 3.4, drop: 0.38, slide: 0.8, noise: 0.11, drift: 0.08, lag: 0.20 },
  pro:    { label: 'Pro',         react: 0.15, hand: 4.2, drop: 0.32, slide: 1.0, noise: 0.09, drift: 0.05, lag: 0.15 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a + (b - a) * u;
const mix2 = (a, b, u) => [mix(a[0], b[0], u), mix(a[1], b[1], u)];

// Where shots are taken from, in feet: `out` from the goal line, `side` to the shooter's right.
// depth: how far off the goal centre the goalie plays. Rink dimensions are standard: faceoff
// traffic: a teammate stands this far in front of the net, screening the goalie. Faceoff
// dots 20 ft out and 22 ft to each side, blue line 64 ft out.
export const SPOTS = {
  front:       { label: 'Front of net', side: 0, out: 18, depth: 3 },
  slot:        { label: 'Slot', side: 0, out: 25, depth: 3.5 },
  highSlot:    { label: 'High slot', side: 0, out: 35, depth: 4 },
  leftCircle:  { label: 'Left circle', side: -22, out: 20, depth: 2.6 },
  rightCircle: { label: 'Right circle', side: 22, out: 20, depth: 2.6 },
  leftPoint:   { label: 'Left point', side: -25, out: 60, depth: 4.5, traffic: 12 },
  rightPoint:  { label: 'Right point', side: 25, out: 60, depth: 4.5, traffic: 12 },
};
export const spotDistance = (s) => Math.round(Math.hypot(s.side, s.out));

/**
 * The rink as it lies in the room, for a shooter at (side, out) metres looking at the net.
 * `turn` is the rink's rotation; the goalie is at goalieX, goalieZ and faces the shooter.
 * goalieAt: his own rink position, if he isn't already square to the puck.
 */
export function layout(venue, side, out, depth, goalieAt) {
  const dist = Math.hypot(side, out), turn = -Math.atan2(side, out), goalZ = venue.puckToTarp - dist;
  const place = { dist, turn, goalX: 0, goalZ, puckX: venue.puckX, puckZ: venue.puckToTarp, viewY: venue.viewHeight, spread: 0 };
  if (goalieAt) [place.goalieX, place.goalieZ] = toRoom(place, ...goalieAt);
  else { place.goalieZ = goalZ + depth; place.goalieX = venue.puckX * depth / dist; }
  return place;
}
export function spotPlace(venue, s) {
  const place = layout(venue, s.side * FT, s.out * FT, s.depth * FT);
  if (s.traffic) { const d = s.traffic * FT; place.trafficZ = place.goalZ + d; place.trafficX = venue.puckX * d / place.dist; }
  return place;
}

/** The screening teammate, facing the shooter: [from, to, radius], relative to his feet. Matches skater.glb. */
export const SKATER = [
  [[0, 1.59], [0, 1.65], 0.115], [[-0.14, 1.36], [0.14, 1.36], 0.13], [[0, 1.30], [0, 0.98], 0.20],
  [[-0.21, 1.36], [-0.38, 1.10], 0.075], [[-0.38, 1.10], [-0.20, 0.90], 0.07], [[0.21, 1.36], [0.38, 1.12], 0.075], [[0.38, 1.12], [0.22, 0.98], 0.07],
  [[-0.10, 0.92], [-0.22, 0.58], 0.13], [[-0.22, 0.56], [-0.29, 0.12], 0.085], [[0.10, 0.92], [0.22, 0.58], 0.13], [[0.22, 0.56], [0.29, 0.12], 0.085],
  [[-0.29, 0.06], [-0.31, 0.06], 0.06], [[0.29, 0.06], [0.31, 0.06], 0.06],
];

/** Rink (x across, z out from the goal line) <-> room. */
export function toRoom(p, x, z) {
  const c = Math.cos(p.turn), s = Math.sin(p.turn);
  return [p.goalX + x * c + z * s, p.goalZ - x * s + z * c];
}
export function toRink(p, x, z) {
  const c = Math.cos(p.turn), s = Math.sin(p.turn), dx = x - p.goalX, dz = z - p.goalZ;
  return [dx * c - dz * s, dx * s + dz * c];
}

// ---- Skating in on the goalie
export const RUSHES = { shootout: 'Shootout', rush: 'Rush' };
const CLOSEST = 19 * FT; // the tarp is 15 ft away, so he can't be nearer than that

/**
 * One trip down the ice. at(t) gives the layout t seconds in; it ends when you run out of room.
 * Shootout: from centre ice, weaving. Rush: over the blue line on one wing, cutting in.
 */
export function makeRush(kind, venue, level, rng = Math.random) {
  const s = rng() < 0.5 ? -1 : 1, w = 0.75 + rng() * 0.5;
  const way = (kind === 'shootout'
    ? [[89, 0], [66, s * 7 * w], [42, -s * 8 * w], [16, s * 3 * w]]
    : [[84, s * 27], [64, s * 25], [42, s * 17 * w], [16, rng() < 0.5 ? s * 9 : -s * 5]]).map(([o, x]) => [o * FT, x * FT]);
  const [slow, fast] = (kind === 'shootout' ? [11, 20] : [19, 24]).map((v) => v * FT);
  const skated = (t) => { const T = 1.6, u = Math.min(t, T); return slow * t + (fast - slow) * (u * u / (2 * T) + Math.max(0, t - T)); };
  const me = (t) => {
    const out = way[0][0] - skated(Math.max(0, t));
    let i = 0; while (i < way.length - 2 && out < way[i + 1][0]) i++;
    const [a, b] = [way[i], way[i + 1]], u = clamp((a[0] - out) / (a[0] - b[0]), 0, 1);
    return [a[1] + (b[1] - a[1]) * smooth(u) + Math.sin(t * 9) * 0.05, Math.max(out, 1)]; // the sway of each stride
  };
  // He starts well out to cut down the angle, then backs in as you close.
  const him = (t) => {
    const [x, z] = me(t - level.lag), d = Math.hypot(x, z), depth = clamp(2.8 + (d / FT - 19) * 0.13, 2.8, 7.5) * FT;
    return [x / d * depth, z / d * depth];
  };
  const at = (t) => {
    const now = him(t), before = him(t - 0.05), place = layout(venue, ...me(t), 0, now);
    place.goalieZ = Math.min(place.goalieZ, 0);
    // Moving across opens his legs.
    place.spread = clamp(Math.hypot(now[0] - before[0], (now[1] - before[1]) * 0.2) / 0.05 / 1.6, 0, 1);
    return place;
  };
  let end = 0; while (Math.hypot(...me(end)) > CLOSEST) end += 0.01;
  return { kind, at, end };
}

/**
 * Real flight from the pad to the measured point (x, y) on the tarp. Past the tarp the puck is
 * virtual, and continues straight into the picture along the line of view. So it goes exactly
 * where it appeared to hit: what you see is what you hit, at any shot distance.
 */
export function makeShot(place, x, y, speed) {
  const v = speed || FALLBACK_SPEED;
  const dx = x - place.puckX, dz = place.puckZ;
  const y0 = PUCK.halfH;
  y = Math.max(y, y0);
  const T = Math.hypot(dx, dz, y - y0) / v; // `speed` is the average speed to the tarp
  const vel = { x: dx / T, y: (y - y0) / T + G * T / 2, z: -dz / T };
  const at = (t) => ({
    x: place.puckX + vel.x * t,
    y: Math.max(y0, t <= T ? y0 + vel.y * t - G * t * t / 2 : place.viewY + (y - place.viewY) * t / T),
    z: place.puckZ + vel.z * t,
  });
  return { x, y, speed: speed || null, vel, tarpTime: T, at };
}

// Poses are 2D joints (x right, y up) in the goalie's plane, relative to his centre.
// He catches with his left hand, which is on the shooter's right.
const READY = {
  head: [0, 1.17], neck: [0, 0.97], hip: [0, 0.68],
  lPadTop: [-0.19, 0.70], lPadToe: [-0.31, 0.13],
  rPadTop: [0.19, 0.70], rPadToe: [0.31, 0.13],
  blocker: [-0.50, 0.68], glove: [0.52, 0.74],
  bladeA: [-0.18, 0.045], bladeB: [0.17, 0.045],
};
const BUTTERFLY = {
  head: [0, 0.98], neck: [0, 0.78], hip: [0, 0.48],
  lPadTop: [-0.10, 0.17], lPadToe: [-0.68, 0.14],
  rPadTop: [0.10, 0.17], rPadToe: [0.68, 0.14],
  blocker: [-0.50, 0.52], glove: [0.52, 0.58],
  bladeA: [-0.18, 0.045], bladeB: [0.17, 0.045],
};
export const SIZE = { head: 0.112, torso: 0.185, shoulder: 0.095, arm: 0.072, skate: 0.045, pad: 0.14, glove: 0.165, blocker: 0.10, blockerHalf: 0.10, blade: 0.042, paddle: 0.036, shaft: 0.015 };

export const STICK = 0.80; // blade to blocker hand, m

/** The set position he holds before a shot, relative to being square. Varied so the openings change. */
export function setStance(level, rng = Math.random) {
  const r = () => rng() * 2 - 1;
  return { x: r() * level.drift, gloveY: r() * 0.12, blockerY: r() * 0.10, traffic: (r() < 0 ? -1 : 1) * (0.12 + 0.38 * rng()) };
}

/** First time after the shot that f(t) falls to zero, or null. */
function firstCrossing(f, until = 4) {
  for (let t = 0.02; t < until; t += 0.01) if (f(t) <= 0) {
    let a = t - 0.01, b = t;
    for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (f(m) > 0) a = m; else b = m; }
    return b;
  }
  return null;
}
/** When and where (relative to the goalie) the puck reaches him. placeAt(t): layout t seconds after release. */
function atGoalie(shot, placeAt) {
  const t = firstCrossing((u) => shot.at(u).z - placeAt(u).goalieZ), p = shot.at(t);
  return { t, x: p.x - placeAt(t).goalieX, y: p.y, point: p };
}

/** Decide his reaction to a shot. Returned plan is a pure function of time. */
export function planSave(level, stance, placeAt, shot, rng = Math.random) {
  const p = atGoalie(shot, placeAt);
  const n = () => (rng() + rng() + rng() - 1.5) / 1.5 * 2 * level.noise;
  const read = [p.x + n(), Math.max(0.02, p.y + n())];
  const rel = read[0] - stance.x;
  // Through traffic he picks the puck up late: the more the skater covers his sight line, the later.
  const hidden = placeAt(0).trafficZ === undefined ? 0 : 0.13 + 0.24 * clamp(1 - (Math.abs(stance.traffic || 0) - 0.15) / 0.45, 0, 1);
  return {
    level, stance, read, react: level.react + hidden,
    drop: read[1] < 0.45,
    hand: read[1] > 0.22 && Math.abs(rel) > 0.12 ? (rel > 0 ? 'glove' : 'blocker') : null,
    shift: clamp(rel, -0.45, 0.45),
  };
}

/** When to stop his movement: just after a save, or once he sees he's beaten. */
export function settleTime(outcome, plan) {
  return outcome.part ? outcome.t + 0.06 : Math.max(outcome.t, plan.react) + 0.3;
}

/** The nearest point to p that the hand can get to: 0.60 m from the shoulder, the arm length in rig.js. */
function withinReach(hand, pose, p) {
  const shoulder = [hand === 'glove' ? 0.205 : -0.205, pose.neck[1] - 0.06], d = Math.hypot(p[0] - shoulder[0], p[1] - shoulder[1]);
  return d > 0.60 ? mix2(shoulder, p, 0.60 / d) : p;
}

/** His pose t seconds after release. pose.x is relative to the layout's goalieX. */
export function poseAt(plan, stance, t, spread = 0) {
  const level = plan?.level;
  const dt = plan ? Math.max(0, t - (plan.react ?? level.react)) : 0;
  const u = plan?.drop ? smooth(dt / level.drop) : 0;
  const pose = {};
  for (const k in READY) pose[k] = mix2(READY[k], BUTTERFLY[k], u);
  if (spread) for (const [k, dx, dy] of [['lPadTop', -0.05, -0.03], ['lPadToe', -0.13, 0], ['rPadTop', 0.05, -0.03], ['rPadToe', 0.13, 0], ['hip', 0, -0.04], ['neck', 0, -0.04], ['head', 0, -0.04], ['bladeA', -0.07, 0.03], ['bladeB', -0.07, 0.03]]) {
    pose[k][0] += dx * spread * (1 - u); pose[k][1] += dy * spread * (1 - u);
  }
  pose.glove[1] += stance.gloveY;
  pose.blocker[1] += stance.blockerY;
  let x = stance.x;
  if (plan) {
    const push = Math.min(Math.abs(plan.shift), level.slide * dt * smooth(dt / 0.15));
    x += Math.sign(plan.shift) * push;
    if (plan.hand) {
      const from = pose[plan.hand];
      const to = withinReach(plan.hand, pose, [plan.read[0] - x, plan.read[1]]);
      const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (d > 1e-6) pose[plan.hand] = mix2(from, to, Math.min(1, level.hand * dt / d));
    }
  }
  for (const k of ['glove', 'blocker']) pose[k] = withinReach(k, pose, pose[k]);
  // The stick has a fixed length: once his blocker hand is too high, the blade leaves the ice with it.
  const lift = Math.hypot(pose.bladeA[0] - pose.blocker[0], pose.bladeA[1] - pose.blocker[1]) - STICK;
  if (lift > 0) {
    const [bx, by] = pose.blocker, k = STICK / (STICK + lift), len = pose.bladeB[0] - pose.bladeA[0];
    pose.bladeA = [bx + (pose.bladeA[0] - bx) * k, by + (pose.bladeA[1] - by) * k];
    pose.bladeB = [pose.bladeA[0] + len, pose.bladeA[1]];
  }
  pose.x = x;
  pose.butterfly = u;
  return pose;
}

function segDist(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const u = clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
  return Math.hypot(p[0] - a[0] - u * vx, p[1] - a[1] - u * vy);
}

/**
 * Everything that can stop a puck: [name, from, to, radius]. These follow the outline of the 3D
 * model, so the gaps you see are the gaps that score. tools/check_outline.cjs measures the match.
 */
export function bodyParts(pose) {
  const s = SIZE, k = skeleton(pose), b = pose.blocker, half = s.blockerHalf, [nx, ny] = pose.neck, down = pose.butterfly || 0;
  const up = [b[0] - pose.bladeA[0], b[1] - pose.bladeA[1]], n = Math.hypot(...up), knob = [b[0] + up[0] / n * 0.58, b[1] + up[1] / n * 0.58];
  const skate = (toe, side) => [[toe[0] + side * 0.05, 0.05], [toe[0] + side * (0.05 + 0.15 * down), 0.05 + 0.03 * down]];
  return [
    ['glove', pose.glove, pose.glove, s.glove],
    ['blocker', [b[0], b[1] - half], [b[0], b[1] + half], s.blocker],
    ['pads', pose.lPadTop, pose.lPadToe, s.pad],
    ['pads', pose.rPadTop, pose.rPadToe, s.pad],
    ['skate', ...skate(pose.lPadToe, -1), s.skate],
    ['skate', ...skate(pose.rPadToe, 1), s.skate],
    ['stick', pose.bladeA, pose.bladeB, s.blade],
    ['stick', pose.bladeA, b, s.paddle],
    ['stick', b, knob, s.shaft],
    ['mask', [pose.head[0], pose.head[1] - 0.045], [pose.head[0], pose.head[1] + 0.045], s.head],
    ['body', [nx, ny - 0.11], [pose.hip[0], pose.hip[1] + 0.02], s.torso],
    ['body', [nx - 0.17, ny - 0.065], [nx + 0.17, ny - 0.065], s.shoulder],
    ['arm', k.blocker.shoulder, k.blocker.elbow, s.arm], ['arm', k.blocker.elbow, k.blocker.wrist, s.arm],
    ['arm', k.glove.shoulder, k.glove.elbow, s.arm], ['arm', k.glove.elbow, k.glove.wrist, s.arm],
  ];
}

export function hitPart(pose, x, y) {
  const p = [x - pose.x, y];
  let best = null, depth = 0;
  for (const [name, a, b, r] of bodyParts(pose)) {
    const d = r + PUCK.halfH - segDist(p, a, b);
    if (d > depth) { depth = d; best = name; }
  }
  return best;
}

/** result: 'goal' | 'save' | 'post' | 'miss'. net = [x, y] where it crossed (or would have crossed) the goal line. */
export function resolveShot(shot, plan, stance, placeAt) {
  const g = atGoalie(shot, placeAt);
  const tGoal = firstCrossing((t) => { const p = shot.at(t); return toRink(placeAt(t), p.x, p.z)[1]; }) ?? g.t + 0.3;
  const end = shot.at(tGoal), net = { x: clamp(toRink(placeAt(tGoal), end.x, end.z)[0], -20, 20), y: end.y };
  const inX = NET.halfW - Math.abs(net.x), inY = NET.h - net.y; // clearance inside the frame
  const onNet = inX > -2 * NET.post && inY > -2 * NET.post;
  const part = hitPart(poseAt(plan, stance, g.t, placeAt(g.t).spread), g.x, g.y);
  if (placeAt(0).trafficZ !== undefined) { // did it get through the teammate?
    const t = firstCrossing((u) => shot.at(u).z - placeAt(u).trafficZ), p = shot.at(t);
    const q = [p.x - placeAt(t).trafficX - (stance.traffic || 0), p.y];
    if (SKATER.some(([a, b, r]) => segDist(q, a, b) < r + PUCK.halfH)) return { result: 'miss', part: 'traffic', t, point: p, net };
  }
  // Contact with the goalie on a puck that was going wide is still a miss, not a save.
  if (part && g.t < tGoal) return { result: onNet ? 'save' : 'miss', part, t: g.t, point: g.point, net };
  if (!onNet) return { result: 'miss', t: tGoal, point: end, net };
  if (inX < PUCK.r * 0.6 || inY < PUCK.halfH) return { result: 'post', t: tGoal, point: end, net };
  return { result: 'goal', t: tGoal, point: end, net };
}

/** Points in every scored mode: 100 per goal, up to 3x on a streak, plus the speed in mph. */
export function points(result, streak, speed) {
  if (result !== 'goal') return 0;
  return 100 * clamp(streak, 1, 3) + Math.round((speed || 0) / MPH);
}

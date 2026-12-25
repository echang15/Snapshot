// Shot physics, goalie behaviour and scoring. No rendering in here, so it can be
// unit-tested. Metres and seconds. Origin: floor at the centre of the tarp.
// +x = shooter's right, +y = up, +z = from the tarp toward the shooter.

import { skeleton } from './rig.js';

export const FT = 0.3048;
export const MPH = 0.44704;
export const G = 9.81;
export const NET = { halfW: 0.9144, h: 1.2192, post: 0.030 };
export const PUCK = { r: 0.038, halfH: 0.0127 };
export const GOALIE_DEPTH = 3 * FT; // how far the goalie stands off the goal line
export const FALLBACK_SPEED = 50 * MPH; // used for flight only, never displayed

// react: s before he moves. hand: glove/blocker m/s. drop: s to reach the butterfly.
// slide: lateral m/s. noise: read error in m. drift: how far off-angle he may set up.
export const LEVELS = {
  youth:  { label: 'Youth',       react: 0.32, hand: 2.5, drop: 0.50, slide: 0.6, noise: 0.12, drift: 0.16 },
  junior: { label: 'High school', react: 0.25, hand: 2.8, drop: 0.45, slide: 0.7, noise: 0.13, drift: 0.12 },
  college:{ label: 'College',     react: 0.20, hand: 3.4, drop: 0.38, slide: 0.8, noise: 0.11, drift: 0.08 },
  pro:    { label: 'Pro',         react: 0.15, hand: 4.2, drop: 0.32, slide: 1.0, noise: 0.09, drift: 0.05 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a + (b - a) * u;
const mix2 = (a, b, u) => [mix(a[0], b[0], u), mix(a[1], b[1], u)];

/** Where the net and goalie sit for a chosen shot distance (puck to goal line). */
export function layout(venue, shotDistance) {
  const goalZ = -Math.max(shotDistance - venue.puckToTarp, GOALIE_DEPTH);
  return { goalZ, goalieZ: goalZ + GOALIE_DEPTH, puckX: venue.puckX, puckZ: venue.puckToTarp, viewY: venue.viewHeight };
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
  const timeAtZ = (z) => (z - place.puckZ) / vel.z;
  return { x, y, speed: speed || null, vel, tarpTime: T, at, timeAtZ };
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

/** The set position he holds before a shot. Varied so the openings change every time. */
export function setStance(level, place, rng = Math.random) {
  const r = () => rng() * 2 - 1;
  // Square to the puck: on the line from the puck to the middle of the net.
  const u = (place.goalieZ - place.goalZ) / (place.puckZ - place.goalZ);
  return { x: place.puckX * u + r() * level.drift, gloveY: r() * 0.12, blockerY: r() * 0.10 };
}

/** Decide his reaction to a shot. Returned plan is a pure function of time. */
export function planSave(level, stance, place, shot, rng = Math.random) {
  const p = shot.at(shot.timeAtZ(place.goalieZ));
  const n = () => (rng() + rng() + rng() - 1.5) / 1.5 * 2 * level.noise;
  const read = [p.x + n(), Math.max(0.02, p.y + n())];
  const rel = read[0] - stance.x;
  return {
    level, stance, read,
    drop: read[1] < 0.45,
    hand: read[1] > 0.22 && Math.abs(rel) > 0.12 ? (rel > 0 ? 'glove' : 'blocker') : null,
    shift: clamp(rel, -0.45, 0.45),
  };
}

/** When to stop his movement: just after a save, or once he sees he's beaten. */
export function settleTime(outcome, level) {
  return outcome.part ? outcome.t + 0.06 : Math.max(outcome.t, level.react) + 0.3;
}

export function poseAt(plan, stance, t) {
  const level = plan?.level;
  const dt = plan ? Math.max(0, t - level.react) : 0;
  const u = plan?.drop ? smooth(dt / level.drop) : 0;
  const pose = {};
  for (const k in READY) pose[k] = mix2(READY[k], BUTTERFLY[k], u);
  pose.glove[1] += stance.gloveY;
  pose.blocker[1] += stance.blockerY;
  let x = stance.x;
  if (plan) {
    const push = Math.min(Math.abs(plan.shift), level.slide * dt * smooth(dt / 0.15));
    x += Math.sign(plan.shift) * push;
    if (plan.hand) {
      const from = pose[plan.hand];
      const shoulder = [plan.hand === 'glove' ? 0.22 : -0.22, pose.neck[1] - 0.05];
      let to = [plan.read[0] - x, plan.read[1]];
      const reach = Math.hypot(to[0] - shoulder[0], to[1] - shoulder[1]);
      if (reach > 0.72) to = mix2(shoulder, to, 0.72 / reach);
      const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (d > 1e-6) pose[plan.hand] = mix2(from, to, Math.min(1, level.hand * dt / d));
    }
  }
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

/** result: 'goal' | 'save' | 'post' | 'miss'. net = where it crossed (or would have crossed) the goal line. */
export function resolveShot(shot, plan, stance, place) {
  const tGoalie = shot.timeAtZ(place.goalieZ), tGoal = shot.timeAtZ(place.goalZ);
  const g = shot.at(tGoalie), net = shot.at(tGoal);
  const inX = NET.halfW - Math.abs(net.x), inY = NET.h - net.y; // clearance inside the frame
  const onNet = inX > -2 * NET.post && inY > -2 * NET.post;
  const part = hitPart(poseAt(plan, stance, tGoalie), g.x, g.y);
  // Contact with the goalie on a puck that was going wide is still a miss, not a save.
  if (part && onNet) return { result: 'save', part, t: tGoalie, point: g, net };
  if (!onNet) return part ? { result: 'miss', part, t: tGoalie, point: g, net } : { result: 'miss', t: tGoal, point: net, net };
  if (inX < PUCK.r * 0.6 || inY < PUCK.halfH) return { result: 'post', t: tGoal, point: net, net };
  return { result: 'goal', t: tGoal, point: net, net };
}

/** Timed-challenge points: 100 per goal, up to 3x on a streak, plus the speed in mph. */
export function points(result, streak, speed) {
  if (result !== 'goal') return 0;
  return 100 * clamp(streak, 1, 3) + Math.round((speed || 0) / MPH);
}

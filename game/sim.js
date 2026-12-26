// Shot physics, goalie behaviour and scoring. No rendering in here, so it can be
// unit-tested. Metres and seconds. Origin: floor at the centre of the tarp.
// +x = shooter's right, +y = up, +z = from the tarp toward the shooter.

import { skeleton, withinReach } from './rig.js';

export const FT = 0.3048;
export const MPH = 0.44704;
export const G = 9.81;
export const NET = { halfW: 0.9144, h: 1.2192, post: 0.030 };
export const PUCK = { r: 0.038, halfH: 0.0127 };
export const FALLBACK_SPEED = 50 * MPH; // used for flight only, never displayed

// ---- Difficulty. Every goalie is a setting of six dials.
export const DIALS = [
  { name: 'Goalie size', min: 60, max: 100, step: 5, unit: '%' },
  { name: 'Reactions', min: 1, max: 10, step: 1, unit: '' },
  { name: 'Quickness', min: 1, max: 10, step: 1, unit: '' },
  { name: 'Positioning', min: 1, max: 10, step: 1, unit: '' },
  { name: 'Your skating speed', min: 40, max: 120, step: 10, unit: '%' }, // shootout and rush
  { name: 'Patience', min: 1, max: 10, step: 1, unit: '' }, // against dekes; needs the stick camera, see guard.js
];
export const PRESETS = {
  beginner: { label: 'Beginner', dials: [70, 1, 1, 3, 50, 1] },
  kids:     { label: 'Kids', dials: [85, 4, 3, 5, 70, 2] },
  youth:    { label: 'Youth', dials: [100, 7, 7, 6, 90, 4] },
  junior:   { label: 'High school', dials: [100, 8, 8, 7, 100, 6] },
  college:  { label: 'College', dials: [100, 9, 9, 8, 100, 8] },
  pro:      { label: 'Pro', dials: [100, 10, 10, 10, 100, 10] },
};

/** The saved name for a set of dials: a preset's, or custom-70-1-1-3-50. Records are kept per name.
 * A sixth number is patience; names from before it existed leave it out, which means the same as positioning. */
export function goalieId(dials) {
  return Object.keys(PRESETS).find((k) => PRESETS[k].dials.every((v, i) => v === dials[i])) || 'custom-' + (dials[5] === dials[3] ? dials.slice(0, 5) : dials).join('-');
}
export function dialsOf(id) {
  if (Object.hasOwn(PRESETS, id)) return [...PRESETS[id].dials];
  const d = /^custom(-\d+){5,6}$/.test(id) ? id.split('-').slice(1).map(Number) : null; if (d?.length === 5) d.push(d[3]);
  return d?.every((v, i) => v >= DIALS[i].min && v <= DIALS[i].max) ? d : null;
}
/**
 * The goalie behind a saved name (College if unknown). react: s before he moves. hand: glove/blocker m/s.
 * drop: s to reach the butterfly. slide: lateral m/s. noise: read error in m. drift: how far off-angle
 * he may set up. lag: s behind a shooter who is moving across. pace: skating speed in rushes.
 * bite: chance of falling for a good deke. read: s until he acts on one.
 */
export function levelFor(id) {
  const dials = dialsOf(id) || PRESETS.college.dials, [size, react, quick, place, pace, patience] = dials;
  const dial = (v, slow, fast) => slow * (fast / slow) ** ((v - 1) / 9); // each step changes it by the same percentage
  return {
    label: PRESETS[id]?.label || (dialsOf(id) ? 'Custom' : 'College'), size: size / 100, pace: pace / 100,
    react: dial(react, 1.1, 0.15), hand: dial(quick, 0.8, 4.2), drop: dial(quick, 1.3, 0.32), slide: dial(quick, 0.2, 1.0),
    noise: dial(place, 0.25, 0.09), drift: dial(place, 0.5, 0.05), lag: dial(place, 0.7, 0.15),
    bite: 0.95 - (patience - 1) / 9 * 0.85, read: 0.05 + 0.3 * dial(react, 1.1, 0.15),
  };
}
export const LEVELS = Object.fromEntries(Object.keys(PRESETS).map((k) => [k, levelFor(k)]));

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a + (b - a) * u;
const mix2 = (a, b, u) => [mix(a[0], b[0], u), mix(a[1], b[1], u)];

// Where shots are taken from, in feet: `out` from the goal line, `side` to the shooter's right.
// depth: how far off the goal centre the goalie plays. Rink dimensions are standard: faceoff
// down: he waits on his knees, in the butterfly.
// traffic: a teammate stands this far in front of the net, screening the goalie. Faceoff
// dots 20 ft out and 22 ft to each side, blue line 64 ft out.
export const SPOTS = {
  front:       { label: 'Front of net', side: 0, out: 18, depth: 3 },
  frontDown:   { label: 'Front, butterfly', side: 0, out: 18, depth: 3, down: true },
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
/** Which wing a rush comes down, as the shooter sees it. */
export const WINGS = { random: 'random', left: 'left', right: 'right', alternate: 'alternating' };
/** Which hand the goalie catches with. Regular: catches left (shooter's right). Full right: catches right (shooter's left). */
export const HANDS_MODE = { regular: 'Regular', fullRight: 'Full right', random: 'Random' };
/** The wing for an attempt, counted from 1: 'left', 'right', or null to leave it to chance. Alternating starts on the left. */
export const sideFor = (choice, attempt) => (choice === 'alternate' ? (attempt % 2 ? 'left' : 'right') : choice === 'random' ? null : choice);
const CLOSEST = 19 * FT; // the tarp is 15 ft away, so he can't be nearer than that

/**
 * One trip down the ice. at(t) gives the layout t seconds in; it ends when you run out of room.
 * Shootout: from centre ice, weaving. Rush: over the blue line on one wing, cutting in.
 */
export function makeRush(kind, venue, level, rng = Math.random, side = null) {
  const toss = rng() < 0.5 ? -1 : 1, s = side ? (side === 'left' ? -1 : 1) : toss, w = 0.75 + rng() * 0.5;
  const way = (kind === 'shootout'
    ? [[89, 0], [66, s * 7 * w], [42, -s * 8 * w], [16, s * 3 * w]]
    : [[84, s * 27], [64, s * 25], [42, s * 17 * w], [16, rng() < 0.5 ? s * 9 : -s * 5]]).map(([o, x]) => [o * FT, x * FT]);
  const [slow, fast] = (kind === 'shootout' ? [11, 20] : [19, 24]).map((v) => v * FT * level.pace);
  const skated = (t) => { const T = 1.6, u = Math.min(t, T); return slow * t + (fast - slow) * (u * u / (2 * T) + Math.max(0, t - T)); };
  const me = (t) => {
    const d = skated(Math.max(0, t)), out = way[0][0] - d;
    let i = 0; while (i < way.length - 2 && out < way[i + 1][0]) i++;
    const [a, b] = [way[i], way[i + 1]], u = clamp((a[0] - out) / (a[0] - b[0]), 0, 1);
    return [a[1] + (b[1] - a[1]) * smooth(u) + Math.sin(d * 1.15) * 0.055, Math.max(out, 1)]; // the sway of each stride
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
  return { kind, at, end, side: s < 0 ? 'left' : 'right' };
}

/**
 * A cross-ice pass from one wing to the shooter in the opposite slot. The goalie starts square
 * to the passer and T-pushes across the crease once the pass leaves; shooting on arrival catches him moving.
 */
export function makeOneTimer(venue, level, side = null, rng = Math.random) {
  const s = side ? (side === 'left' ? -1 : 1) : (rng() < 0.5 ? -1 : 1); // which wing the pass starts from
  const me = [-s * 9 * FT, 23 * FT], passer = [s * 14 * FT, 17 * FT], passTime = 0.88;
  const startD = Math.hypot(...passer), endD = Math.hypot(...me), depth = 3.2 * FT;
  const fromG = [passer[0] / startD * depth, passer[1] / startD * depth];
  const toG = [me[0] / endD * depth, me[1] / endD * depth];
  const pushDist = Math.hypot(toG[0] - fromG[0], toG[1] - fromG[1]);
  const delay = 0.12 + level.lag * 0.55, speed = Math.max(0.95, level.slide * 1.45);
  const him = (t) => {
    const move = Math.max(0, t - delay);
    const u = smooth(clamp(move * speed / (pushDist || 1), 0, 1));
    return [mix(fromG[0], toG[0], u), mix(fromG[1], toG[1], u)];
  };
  const at = (t) => {
    const now = him(t), before = him(t - 0.04), place = layout(venue, me[0], me[1], 0, now);
    place.goalieZ = Math.min(place.goalieZ, 0);
    place.spread = clamp(Math.hypot(now[0] - before[0], (now[1] - before[1]) * 0.2) / 0.04 / 1.4, 0, 1);
    return place;
  };
  const base = at(0);
  const [p0x, p0z] = toRoom(base, passer[0], passer[1]);
  const [p1x, p1z] = [venue.puckX, venue.puckToTarp - 0.4];
  const passAt = (t) => {
    const u = clamp(t / passTime, 0, 1);
    return { x: mix(p0x, p1x, u), y: PUCK.halfH, z: mix(p0z, p1z, u), u, arrived: t >= passTime };
  };
  return { kind: 'oneTimer', side: s < 0 ? 'left' : 'right', passTime, end: 3.2, at, passAt };
}

/**
 * Real flight from the pad to the measured point (x, y) on the tarp. Past the tarp the puck is
 * virtual, and continues straight into the picture along the line of view. So it goes exactly
 * where it appeared to hit: what you see is what you hit, at any shot distance.
 * from: where the puck really left the stick, [x, z], if the stick camera saw it.
 */
export function makeShot(place, x, y, speed, from) {
  const v = speed || FALLBACK_SPEED;
  const [fromX, fromZ] = from || [place.puckX, place.puckZ], dx = x - fromX, dz = fromZ;
  const y0 = PUCK.halfH;
  y = Math.max(y, y0);
  const T = Math.hypot(dx, dz, y - y0) / v; // `speed` is the average speed to the tarp
  const vel = { x: dx / T, y: (y - y0) / T + G * T / 2, z: -dz / T };
  const at = (t) => ({
    x: t <= T ? fromX + vel.x * t : place.puckX + (x - place.puckX) * beyond(t),
    y: Math.max(y0, t <= T ? y0 + vel.y * t - G * t * t / 2 : place.viewY + (y - place.viewY) * beyond(t)),
    z: fromZ + vel.z * t,
  });
  const beyond = (t) => (place.puckZ - fromZ - vel.z * t) / place.puckZ; // along the line of view, 1 at the tarp
  return { x, y, speed: speed || null, vel, tarpTime: T, at };
}

// Poses are 2D joints (x right, y up) in the goalie's plane, relative to his centre.
// He catches with his left hand, which is on the shooter's right.
// Sized as a 6 ft 1 in goalie crouched in his stance: ~1.43 m to the top of the mask, adult pads to mid-thigh, elbows tucked.
export const READY = {
  head: [0, 1.275], neck: [0, 1.11], hip: [0, 0.75],
  lPadTop: [-0.185, 0.65], lPadToe: [-0.30, 0.13],
  rPadTop: [0.185, 0.65], rPadToe: [0.30, 0.13],
  blocker: [-0.43, 0.74], glove: [0.47, 0.80],
  bladeA: [-0.18, 0.045], bladeB: [0.17, 0.045],
};
const BUTTERFLY = {
  head: [0, 1.065], neck: [0, 0.90], hip: [0, 0.54],
  lPadTop: [-0.10, 0.165], lPadToe: [-0.65, 0.14],
  rPadTop: [0.10, 0.165], rPadToe: [0.65, 0.14],
  blocker: [-0.44, 0.56], glove: [0.47, 0.65],
  bladeA: [-0.18, 0.045], bladeB: [0.17, 0.045],
};
// Other ways to go down, as changes to the butterfly for a puck on his left (the shooter's right).
// kick: that leg shoots out along the ice. half: only that knee drops, so he can push off the other leg.
const DOWN = {
  butterfly: {},
  kick: { rPadTop: [0.11, 0.17], rPadToe: [0.76, 0.16], lPadTop: [-0.09, 0.17], lPadToe: [-0.62, 0.135], hip: [-0.02, 0.55], neck: [0.03, 0.91], head: [0.06, 1.075] },
  half: { rPadTop: [0.11, 0.17], rPadToe: [0.65, 0.14], lPadTop: [-0.16, 0.54], lPadToe: [-0.26, 0.13], hip: [0, 0.62], neck: [0.03, 0.98], head: [0.05, 1.145] },
};
const flip = { rPadTop: 'lPadTop', rPadToe: 'lPadToe', lPadTop: 'rPadTop', lPadToe: 'rPadToe' };
/** Where he ends up when he drops in a given style toward side s (1: shooter's right). */
function downPose(style, s) {
  const pose = { ...BUTTERFLY };
  for (const [k, [x, y]] of Object.entries(DOWN[style] || {})) pose[s < 0 ? flip[k] || k : k] = [x * s, y];
  return pose;
}
export const SIZE = { head: 0.112, torso: 0.19, hips: 0.142, thigh: 0.118, shoulder: 0.095, arm: 0.072, skate: 0.045, pad: 0.137, glove: 0.150, blocker: 0.10, blockerHalf: 0.10, blade: 0.042, paddle: 0.036, shaft: 0.015 };

export const STICK = 0.80; // blade to blocker hand, m

/** The set position he holds before a shot, relative to being square. Varied so the openings change. wide: -1 upright, 1 low and wide. down: already in the butterfly. hand: 'regular' | 'fullRight' | 'random'. */
export function setStance(level, rng = Math.random, down = false, hand = 'regular') {
  const r = () => rng() * 2 - 1;
  const catchSide = hand === 'fullRight' ? -1 : hand === 'random' ? (rng() < 0.5 ? 1 : -1) : 1;
  return { size: level.size, x: r() * level.drift, gloveY: r() * 0.12, blockerY: r() * 0.10, wide: r(), traffic: (r() < 0 ? -1 : 1) * (0.12 + 0.38 * rng()), down: +down, catchSide };
}

/**
 * Adaptive reading: after 3+ recent on-net shots clustered to one side or height, the goalie subtly
 * cheats his stance toward the shooter's favorite spot and records what he is reading.
 */
export function adaptStance(stance, recent, level) {
  if (!recent?.length) return stance;
  const on = recent.filter((s) => s?.net && Math.abs(s.net.x) <= NET.halfW + 0.08 && s.net.y >= 0 && s.net.y <= NET.h + 0.08).slice(-6);
  if (on.length < 3) return stance;
  const avgX = on.reduce((t, s) => t + s.net.x, 0) / on.length;
  const avgY = on.reduce((t, s) => t + s.net.y, 0) / on.length;
  const leftShare = on.filter((s) => s.net.x < -0.18).length / on.length;
  const rightShare = on.filter((s) => s.net.x > 0.18).length / on.length;
  const highShare = on.filter((s) => s.net.y > 0.72).length / on.length;
  const lowShare = on.filter((s) => s.net.y < 0.44).length / on.length;
  const readSide = leftShare >= 0.65 || avgX < -0.32 ? -1 : rightShare >= 0.65 || avgX > 0.32 ? 1 : 0;
  const readHeight = highShare >= 0.65 || avgY > 0.80 ? 'high' : lowShare >= 0.65 || avgY < 0.38 ? 'low' : null;
  if (!readSide && !readHeight) return stance;
  const skill = 0.55 + 0.45 * (1 - clamp(((level?.drift ?? 0.15) - 0.05) / 0.45, 0, 1));
  const next = { ...stance };
  const cs = stance.catchSide ?? 1;
  if (readSide) next.x = clamp(stance.x + clamp(avgX * 0.24 * skill, -0.14, 0.14), -0.38, 0.38);
  if (readHeight === 'high') {
    next.gloveY = clamp((stance.gloveY || 0) + 0.065 * skill, -0.12, 0.14);
    next.blockerY = clamp((stance.blockerY || 0) + 0.055 * skill, -0.10, 0.13);
    next.wide = Math.min(stance.wide || 0, -0.25);
  } else if (readHeight === 'low') {
    next.gloveY = clamp((stance.gloveY || 0) - 0.045 * skill, -0.12, 0.14);
    next.blockerY = clamp((stance.blockerY || 0) - 0.045 * skill, -0.10, 0.13);
    next.wide = Math.max(stance.wide || 0, 0.45);
  }
  const sideLabel = readSide ? (readSide * cs > 0 ? 'glove' : 'blocker') : null;
  const text = readHeight && sideLabel ? `Reading ${readHeight} ${sideLabel}` : readHeight ? `Cheating ${readHeight}` : `Shading ${sideLabel} side`;
  next.reading = { side: readSide || null, height: readHeight, text };
  return next;
}

/**
 * Live rebound stance immediately after a non-glove save: the goalie starts from where he ended
 * the first shot (often still down in the butterfly or off-angle) for a quick second-chance shot.
 */
export function reboundStance(outcome, pose, stance) {
  if (!outcome || outcome.result !== 'save' || outcome.part === 'glove' || outcome.part === 'mask') return null;
  return {
    size: stance.size ?? pose.size ?? 1,
    x: clamp(pose.x ?? stance.x ?? 0, -0.55, 0.55),
    gloveY: stance.gloveY || 0,
    blockerY: stance.blockerY || 0,
    wide: stance.wide || 0,
    traffic: stance.traffic || 0,
    down: clamp(pose.butterfly ?? stance.down ?? 0, 0, 1),
    catchSide: stance.catchSide ?? pose.catchSide ?? 1,
    rebound: true,
  };
}

/** The layout with what he was already doing (see guard.js), t seconds after the puck left. He never comes out past the tarp. */
export function guarded(place, stance, t = 0) {
  if (stance.back === undefined) return place;
  return { ...place, goalieZ: Math.min(Math.max(0, place.goalieZ), place.goalieZ + stance.back), spread: Math.max(place.spread, stance.open * Math.exp(-t / 0.25)) };
}
/** How far a push he had already started carries him in t seconds. */
const coast = (stance, t) => (stance.vx || 0) * 0.13 * (1 - Math.exp(-t / 0.13));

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
  const rel = read[0] - stance.x - coast(stance, level.react);
  const cs = stance.catchSide ?? 1;
  // Through traffic he picks the puck up late: the more the skater covers his sight line, the later.
  const hidden = placeAt(0).trafficZ === undefined ? 0 : 0.13 + 0.24 * clamp(1 - (Math.abs(stance.traffic || 0) - 0.15) / 0.45, 0, 1);
  const drop = read[1] < 0.45 * level.size, far = Math.abs(rel) / level.size, luck = rng();
  const style = stance.down || stance.falling ? 'butterfly' : far > 0.32 && luck < 0.6 ? 'kick' : far > 0.12 && luck > 0.72 ? 'half' : 'butterfly';
  return {
    style, side: rel < 0 ? -1 : 1, level, stance, read, react: level.react + hidden,
    drop,
    hand: read[1] > 0.22 * level.size && Math.abs(rel) > 0.12 ? (rel * cs > 0 ? 'glove' : 'blocker') : null,
    shift: clamp(rel, -0.45, 0.45),
  };
}

/** When to stop his movement: just after a save, or once he sees he's beaten. */
export function settleTime(outcome, plan) {
  return outcome.part ? outcome.t + 0.06 : Math.max(outcome.t, plan.react) + 0.3;
}

/** His pose t seconds after release. pose.x is relative to the layout's goalieX. */
export function poseAt(plan, stance, t, spread = 0) {
  const level = plan?.level, cs = stance.catchSide ?? 1;
  const dt = plan ? Math.max(0, t - (plan.react ?? level.react)) : 0;
  const fell = clamp((stance.down || 0) + (stance.falling && plan ? t / level.drop : 0), 0, 1); // he may be down already, on a fake
  const raw = clamp(fell + (plan?.drop ? dt / level.drop : 0), 0, 1), u = smooth(raw);
  // Real butterfly drop is staged: knees drive down first, toes flare wide into the seal, torso stays tall slightly longer.
  const uKnee = smooth(raw), uFlare = smooth(Math.max(0, (raw - 0.16) / 0.84));
  const uHip = smooth(Math.min(1, raw * 1.02)), uTorso = smooth(Math.max(0, (raw - 0.08) / 0.92)), uHands = smooth(Math.max(0, (raw - 0.05) / 0.95));
  const uKick = smooth(Math.min(1, raw * 1.08));
  const style = plan?.drop ? plan.style : 'butterfly', side = plan?.side || 1;
  const pose = { catchSide: cs }, down = plan?.drop ? downPose(style, side) : BUTTERFLY, w = (stance.wide || 0) * (1 - u);
  const stage = (k) => {
    if (k === 'lPadTop' || k === 'rPadTop') return uKnee;
    if (k === 'lPadToe') return style === 'kick' && side < 0 ? uKick : uFlare;
    if (k === 'rPadToe') return style === 'kick' && side > 0 ? uKick : uFlare;
    if (k === 'hip') return uHip;
    if (k === 'neck' || k === 'head') return uTorso;
    if (k === 'glove' || k === 'blocker') return uHands;
    return u;
  };
  for (const k in READY) {
    const p = mix2(READY[k], down[k], stage(k));
    pose[k] = cs < 0 && (k === 'glove' || k === 'blocker' || k === 'bladeA' || k === 'bladeB') ? [-p[0], p[1]] : p;
  }
  // Subtle five-hole knee pinch as the knees drive down toward the ice.
  const pinch = Math.sin(uKnee * Math.PI) * (1 - fell);
  if (pinch > 1e-4) {
    if (style !== 'half' || side < 0) pose.lPadTop[0] += 0.016 * pinch;
    if (style !== 'half' || side > 0) pose.rPadTop[0] -= 0.016 * pinch;
  }
  pose.downL = pose.downR = u;
  if (style === 'half' && plan?.drop) pose[side > 0 ? 'downL' : 'downR'] = u * 0.14;
  pose.lPadToe[0] -= 0.035 * w; pose.rPadToe[0] += 0.035 * w; for (const k of ['hip', 'neck', 'head']) pose[k][1] -= 0.02 * w;
  if (spread) for (const [k, dx, dy] of [['lPadTop', -0.05, -0.03], ['lPadToe', -0.13, 0], ['rPadTop', 0.05, -0.03], ['rPadToe', 0.13, 0], ['hip', 0, -0.04], ['neck', 0, -0.04], ['head', 0, -0.04], ['bladeA', -0.07 * cs, 0.03], ['bladeB', -0.07 * cs, 0.03]]) {
    pose[k][0] += dx * spread * (1 - u); pose[k][1] += dy * spread * (1 - u);
  }
  pose.glove[1] += stance.gloveY;
  pose.blocker[1] += stance.blockerY;
  let x = stance.x, twist = 0, forward = 0, glovePunch = 0, blockerPunch = 0, blockerTilt = 0;
  if (plan) {
    x += coast(stance, t);
    const push = Math.min(Math.abs(plan.shift), level.slide * (1 - 0.4 * fell) * dt * smooth(dt / 0.15));
    x += Math.sign(plan.shift) * push;
    if (plan.drop) {
      // Weight drives forward over his knees as he drops; kick/half styles turn slightly into the push.
      forward = 0.035 * uKnee;
      if (style === 'kick' || style === 'half') twist -= side * 0.14 * uKnee;
    }
    if (plan.hand) {
      const from = pose[plan.hand], engage = smooth(dt * level.hand / 0.6);
      const lean = clamp((plan.read[0] - x) / level.size * 0.16, -0.09, 0.09) * engage;
      pose.hip[0] += lean * 0.30; pose.neck[0] += lean; pose.head[0] += lean * 1.4; // he leans into it
      const to = withinReach(plan.hand, pose, [(plan.read[0] - x) / level.size, plan.read[1] / level.size]);
      const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (d > 1e-6) {
        const lin = Math.min(1, level.hand * dt / d), move = mix(lin, smooth(lin), 0.25);
        pose[plan.hand] = mix2(from, to, move);
        // Natural forearm sweep arc on high glove reaches.
        if (plan.hand === 'glove') pose.glove[0] += cs * Math.sin(move * Math.PI) * 0.016 * clamp((to[1] - from[1]) / 0.35, 0, 1);
      }
      const reach = clamp(d / 0.45, 0.35, 1);
      if (plan.hand === 'glove') {
        twist -= cs * 0.22 * engage * reach; forward = Math.max(forward, 0.045 * engage); glovePunch = 0.09 * engage;
      } else {
        twist += cs * 0.24 * engage * reach; forward = Math.max(forward, 0.045 * engage); blockerPunch = 0.10 * engage; blockerTilt = 0.34 * engage;
      }
    }
  }
  pose.twist = twist; pose.forward = forward; pose.glovePunch = glovePunch; pose.blockerPunch = blockerPunch; pose.blockerTilt = blockerTilt;
  for (const k of ['glove', 'blocker']) pose[k] = withinReach(k, pose, pose[k]);
  // The stick has a fixed length: once his blocker hand is too high, the blade leaves the ice with it.
  const lift = Math.hypot(pose.bladeA[0] - pose.blocker[0], pose.bladeA[1] - pose.blocker[1]) - STICK;
  if (lift > 0) {
    const [bx, by] = pose.blocker, k = STICK / (STICK + lift), len = pose.bladeB[0] - pose.bladeA[0];
    pose.bladeA = [bx + (pose.bladeA[0] - bx) * k, by + (pose.bladeA[1] - by) * k];
    pose.bladeB = [pose.bladeA[0] + len, pose.bladeA[1]];
  }
  pose.x = x;
  pose.size = stance.size ?? 1; // everything else in the pose is for a full-size goalie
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
  const s = SIZE, k = skeleton(pose), b = pose.blocker, half = s.blockerHalf, [nx, ny] = pose.neck;
  const up = [b[0] - pose.bladeA[0], b[1] - pose.bladeA[1]], n = Math.hypot(...up), knob = [b[0] + up[0] / n * 0.58, b[1] + up[1] / n * 0.58];
  const skate = (toe, side, down) => [[toe[0] + side * 0.05, 0.05], [toe[0] + side * (0.05 + 0.15 * down), 0.05 + 0.03 * down]];
  return [
    ['glove', pose.glove, pose.glove, s.glove],
    ['blocker', [b[0], b[1] - half], [b[0], b[1] + half], s.blocker],
    ['pads', pose.lPadTop, pose.lPadToe, s.pad],
    ['pads', pose.rPadTop, pose.rPadToe, s.pad],
    ['skate', ...skate(pose.lPadToe, -1, k.left.down), s.skate],
    ['skate', ...skate(pose.rPadToe, 1, k.right.down), s.skate],
    ['stick', pose.bladeA, pose.bladeB, s.blade],
    ['stick', pose.bladeA, b, s.paddle],
    ['stick', b, knob, s.shaft],
    ['mask', [pose.head[0], pose.head[1] - 0.045], [pose.head[0], pose.head[1] + 0.045], s.head],
    ['body', [nx, ny - 0.11], [pose.hip[0], pose.hip[1] + 0.02], s.torso],
    ['body', [pose.hip[0] - 0.12, pose.hip[1]], [pose.hip[0] + 0.12, pose.hip[1]], s.hips],
    ...[k.left, k.right].map(({ hip, knee }) => ['body', hip, knee, s.thigh]),
    ['body', [nx - 0.19, ny - 0.065], [nx + 0.19, ny - 0.065], s.shoulder],
    ['arm', k.blocker.shoulder, k.blocker.elbow, s.arm], ['arm', k.blocker.elbow, k.blocker.wrist, s.arm],
    ['arm', k.glove.shoulder, k.glove.elbow, s.arm], ['arm', k.glove.elbow, k.glove.wrist, s.arm],
  ];
}

export function hitPart(pose, x, y) {
  const p = [(x - pose.x) / pose.size, y / pose.size];
  let best = null, depth = 0;
  for (const [name, a, b, r] of bodyParts(pose)) {
    const d = r + PUCK.halfH / pose.size - segDist(p, a, b);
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

/** The share of shots on net he stops, for shots aimed anywhere in the net. mode: a rush, or null to shoot from `spot`. */
export function saveRate(venue, level, speed, spot, mode, n = 500, rng = Math.random) {
  let saves = 0, on = 0;
  for (let i = 0; i < n; i++) {
    let at, v = speed * (0.85 + 0.3 * rng());
    if (mode) { const run = makeRush(mode, venue, level, rng), t0 = Math.max(0, run.end - 0.25 - rng() * 0.9); at = (t) => run.at(t0 + t); }
    else { const p = spotPlace(venue, SPOTS[spot]); at = () => p; }
    // Aim at the net as it is drawn when the puck arrives.
    const p = at(venue.puckToTarp / v), [x, z] = toRoom(p, (rng() * 2 - 1) * 0.86, 0), y = 0.02 + rng() * 1.14, u = p.puckZ / (p.puckZ - z);
    const stance = setStance(level, rng, !mode && SPOTS[spot].down), shot = makeShot(at(0), p.puckX + (x - p.puckX) * u, p.viewY + (y - p.viewY) * u, v);
    const { result } = resolveShot(shot, planSave(level, stance, at, shot, rng), stance, at);
    saves += result === 'save'; on += result === 'save' || result === 'goal';
  }
  return on ? saves / on : 0;
}

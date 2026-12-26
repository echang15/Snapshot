import test from 'node:test';
import assert from 'node:assert/strict';
import { FT, MPH, LEVELS, SPOTS, spotPlace, makeShot, planSave, poseAt, resolveShot, setStance, guarded, toRoom, levelFor, goalieId, dialsOf } from '../game/sim.js';
import { Guard, withGuard } from '../game/guard.js';

const venue = { puckToTarp: 15 * FT, puckX: 0, viewHeight: 2 * FT }, D = venue.puckToTarp, front = spotPlace(venue, SPOTS.front);
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const ease = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };

/** Plays a path (t -> [x, z]) at camera pace, and returns the guard. */
function handle(path, until, level = LEVELS.college, r = Math.random, place = front) {
  const g = new Guard(r); for (let i = 0; i <= until * 60; i++) { const t = i / 60; g.tick(t, level, place); g.see(t, ...path(t)); } g.tick(until, level, place); return g;
}
const deke = (t) => [0.4 * ease((t - 1) / 0.25) - 0.75 * ease((t - 1.35) / 0.3), D]; // sells right, pulls it left
const wrister = (t) => [0.05, D + 0.35 * ease((t - 0.6) / 0.35) - 0.7 * ease((t - 1) / 0.2)];
const jab = (t) => [0, D - 0.32 * ease((t - 1) / 0.2)];

test('he follows the puck across, and gives ground as it comes closer', () => {
  const slow = (t) => [0.6 * ease(t / 2), D], right = handle(slow, 3, LEVELS.pro).at(3);
  assert.ok(right.x > 0.06 && right.x < 0.16, `${right.x}`);
  assert.equal(right.fooled, null);
  assert.ok(handle((t) => [0, D - 0.6 * ease(t / 2)], 3).at(3).back < -0.15);
  assert.ok(handle((t) => [0, D + 0.4 * ease(t / 2)], 3, LEVELS.pro, Math.random, spotPlace(venue, SPOTS.highSlot)).at(3).back > 0.1);
});

test('how often he bites depends on the level', () => {
  const rate = (level, path, end) => { const r = rng(11); let n = 0; for (let i = 0; i < 400; i++) n += handle(path, end, level, r).s.bit !== null; return n / 400; };
  const table = {}; for (const k in LEVELS) table[k] = { deke: rate(LEVELS[k], deke, 2.2), fake: rate(LEVELS[k], jab, 1.9) }; console.table(table);
  const order = Object.values(table); for (let i = 1; i < order.length; i++) for (const m of ['deke', 'fake']) assert.ok(order[i][m] < order[i - 1][m] + 0.02, `${m} ${i}`);
  assert.ok(table.beginner.deke > 0.9 && table.pro.deke < 0.25 && table.beginner.fake > 0.7 && table.pro.fake < 0.2);
  const d = dialsOf('college'); d[5] = 1; assert.ok(rate(levelFor(goalieId(d)), deke, 2.2) > 0.9);
});

test('an ordinary shot or holding the puck still is not a deke', () => {
  const r = rng(3), always = { ...LEVELS.beginner, bite: 1 };
  assert.equal(handle(wrister, 1.17, always, r).s.bit, null);
  for (let i = 0; i < 20; i++) assert.equal(handle((t) => [(r() - 0.5) * 0.012, D + (r() - 0.5) * 0.012], 4, always, r).s.bit, null);
});

test('constant stickhandling does not wear a pro down', () => {
  const r = rng(5); let bites = 0; for (let i = 0; i < 100; i++) bites += handle((t) => [0.25 * Math.sin(t * 7), D], 6, LEVELS.pro, r).s.bit !== null;
  assert.ok(bites < 55, `${bites}`);
});

/** Goals from the front, on shots at one side of the net, after a path. */
function scoring(level, path, at, aim, start) {
  const r = rng(17); let goals = 0; const N = 500;
  for (let i = 0; i < N; i++) {
    const g = path ? handle(path, at, level, r) : null, base = setStance(level, r), stance = g ? withGuard(base, g.at(at)) : base;
    const placeAt = (t) => guarded(front, stance, t), nx = aim * (0.45 + r() * 0.35), ny = 0.15 + r() * 0.9, [x, z] = toRoom(front, nx, 0), u = front.puckZ / (front.puckZ - z);
    const shot = makeShot(front, x * u, front.viewY + (ny - front.viewY) * u, 50 * MPH, start), plan = planSave(level, stance, placeAt, shot, r);
    goals += resolveShot(shot, plan, stance, placeAt).result === 'goal';
  }
  return goals / N;
}
test('a deke opens the far side, and much more so against the easy goalies', () => {
  const table = {};
  for (const k of ['kids', 'youth', 'college', 'pro']) table[k] = { straight: scoring(LEVELS[k], null, 0, -1), deke: scoring(LEVELS[k], deke, 1.75, -1, [-0.35, D]) };
  console.table(table);
  assert.ok(table.youth.deke > table.youth.straight + 0.05);
  for (const k of ['college', 'pro']) assert.ok(table[k].deke < 0.75, k);
  assert.ok(table.pro.deke - table.pro.straight < table.youth.deke - table.youth.straight);
});

test('on a faked shot he drops, gets up slowly, and then is himself again', () => {
  const r = () => 0.01, g = new Guard(r), level = LEVELS.college; let most = 0;
  for (let t = 0; t < 5; t += 1 / 60) { g.tick(t, level, front); g.see(t, ...jab(t)); most = Math.max(most, g.s.down); if (most === 1 && g.s.down === 1) assert.equal(poseAt(null, withGuard({ x: 0, gloveY: 0, blockerY: 0 }, g.s), 0).butterfly, 1); }
  assert.equal(most, 1); assert.equal(g.s.down, 0); assert.ok(!g.bite);
});

test('what is drawn before the shot carries on smoothly into the save', () => {
  const r = rng(9);
  for (let i = 0; i < 60; i++) {
    const level = Object.values(LEVELS)[i % 6], at = 1.1 + r() * 0.8, g = handle(i % 2 ? deke : jab, at, { ...level, bite: 1 }, r), base = setStance(level, r), stance = withGuard(base, g.at(at)), placeAt = (t) => guarded(front, stance, t);
    const plan = planSave(level, stance, placeAt, makeShot(front, 0.5, 0.2, 40 * MPH), r); let last = poseAt(null, stance, 0, placeAt(0).spread);
    for (let t = 0; t < 2; t += 1 / 120) { const p = poseAt(plan, stance, t, placeAt(t).spread); for (const k of ['x', 'hip', 'neck', 'lPadToe', 'rPadToe']) { const a = [p[k]].flat(), b = [last[k]].flat(); assert.ok(Math.hypot(...a.map((v, j) => v - b[j])) < 0.06, `${k} jumps at ${t}`); } last = p; }
  }
});

test('a shot from beside the pad still goes where it landed', () => {
  const s = makeShot(front, 0.6, 0.9, 50 * MPH, [-0.4, D - 0.3]), a = s.at(s.tarpTime), b = s.at(s.tarpTime + 1e-6), start = s.at(0);
  assert.ok(Math.abs(a.x - 0.6) < 1e-6 && Math.abs(a.y - 0.9) < 1e-6 && Math.abs(b.x - 0.6) < 1e-3 && Math.abs(b.y - 0.9) < 1e-3);
  assert.deepEqual([start.x, start.z], [-0.4, D - 0.3]);
  const past = s.at(s.tarpTime * 1.2), plain = makeShot(front, 0.6, 0.9, 50 * MPH), u = (plain.at(plain.tarpTime * 1.2)); // same line of view
  assert.ok(Math.abs((past.x - 0.6) / past.z - (u.x - 0.6) / u.z) < 1e-6);
});

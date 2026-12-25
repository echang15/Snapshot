import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../game/match.js';
import { makePlan, progress, weekOf, PLAN_SHOTS } from '../game/plans.js';
import { releasePoints } from '../game/feedback.js';
import { command } from '../game/clicker.js';

const A = { id: 1, name: 'Ann' }, B = { id: 2, name: 'Ben' }, C = { id: 3, name: 'Cy' };
const run = (m, list) => { for (const w of list) { assert.equal(m.winner, null); m.play(!!w); } return m; };

test('a shootout ends as soon as nobody can catch up', () => {
  const m = run(new Match('duel', [A, B]), [1, 0, 1, 0, 1, 0]);
  assert.equal(m.winner.name, 'Ann'); assert.equal(m.current.name, 'Ben'); // 3-0 with two left each
});
test('a tied shootout goes to sudden death, and both get to shoot', () => {
  const m = run(new Match('duel', [A, B]), [1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  assert.ok(m.sudden); m.play(true); assert.equal(m.winner, null); m.play(true); assert.equal(m.winner, null); m.play(false); m.play(true); assert.equal(m.winner.name, 'Ben');
});
test('only the leaders go on to sudden death', () => {
  const m = run(new Match('duel', [A, B, C]), [1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(m.people[1].out); assert.equal(m.current.name, 'Ann'); m.play(false); assert.equal(m.current.name, 'Cy'); m.play(true); assert.equal(m.winner.name, 'Cy');
});
test('H-O-R-S-E: a made shot must be matched, a miss passes the call on', () => {
  const m = new Match('horse', [A, B, C]); assert.ok(m.calling); const z = m.zone; m.callNext(); assert.notEqual(m.zone, z);
  m.play(true); assert.equal(m.current.name, 'Ben'); assert.ok(!m.calling); const same = m.zone; m.callNext(); assert.equal(m.zone, same);
  assert.match(m.play(false), /Ben gets an H\. Cy must match/); m.play(true); assert.equal(m.current.name, 'Ann'); assert.ok(m.calling); assert.equal(m.letters(m.people[1]), 'H');
  m.play(false); assert.equal(m.current.name, 'Ben'); assert.ok(m.calling);
});
test('H-O-R-S-E: five letters and you are out, and the last one in wins', () => {
  const m = new Match('horse', [A, B, C]); for (let i = 0; i < 5; i++) { m.play(true); m.play(false); m.play(true); }
  assert.ok(m.people[1].out); assert.equal(m.current.name, 'Ann'); m.play(true); assert.equal(m.current.name, 'Cy'); m.play(false);
  for (let i = 0; i < 4; i++) { m.play(true); m.play(false); } assert.equal(m.winner.name, 'Ann');
});

const shot = (time, x, y, result) => ({ time, x, y, result, part: '' }), many = (n, ...a) => Array.from({ length: n }, () => shot(...a)), now = new Date('2026-12-23T12:00');
test('the plan works on the weakest corners and holds still all week', () => {
  const old = [...many(8, '2026-12-16T12:00', 0.6, 0.9, 'save'), ...many(8, '2026-12-16T12:00', -0.6, 0.2, 'goal'), ...many(8, '2026-12-16T12:00', 0, 0.1, 'save')], plan = makePlan(old, now);
  assert.deepEqual(plan.slice(0, 2).map((s) => s.zone).sort(), ['five', 'highGlove']); assert.equal(plan.reduce((t, s) => t + s.of, 0), PLAN_SHOTS);
  assert.deepEqual(makePlan([...old, ...many(20, '2026-12-22T12:00', 0.6, 0.9, 'goal')], now), plan); assert.equal(makePlan([], now).length, 3);
});
test('the mark to beat is from the last week practised, at the same difficulty and spot', () => {
  const r = (time, score, goalie = 'pro', spot = 'front') => ({ time, score, goalie, spot });
  const p = progress([r('2026-12-01T12:00', 20), r('2026-12-09T12:00', 9), r('2026-12-10T12:00', 12), r('2026-12-16T12:00', 25, 'kids'), r('2026-12-22T12:00', 14)], 'pro', 'front', now);
  assert.equal(p.beat, 12); assert.equal(p.best, 14); assert.equal(p.weeks.length, 2); assert.equal(weekOf(now).getDay(), 1); assert.equal(+weekOf('2026-12-27T23:00'), +weekOf(now));
});
test('quick release rewards speed, but only on net', () => {
  assert.equal(releasePoints(0.3, 'goal'), 150); assert.equal(releasePoints(1.2, 'save'), 50); assert.equal(releasePoints(0.3, 'miss'), 0); assert.equal(releasePoints(3, 'save'), 0); assert.equal(releasePoints(null, 'goal'), 50);
});
test('clicker buttons are recognised, shortcuts are not', () => {
  assert.equal(command({ key: 'PageDown' }), 'next'); assert.equal(command({ key: 'PageUp' }), 'back'); assert.equal(command({ key: 'F5', shiftKey: true }), 'menu'); assert.equal(command({ key: 'F5', ctrlKey: true }), null); assert.equal(command({ key: 'b' }), null);
});

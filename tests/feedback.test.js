import test from 'node:test';
import assert from 'node:assert/strict';
import { ZONES, TARGET, zoneOf, summarize, advice, byDay, nextTarget, judge, describe } from '../game/feedback.js';

const many = (n, s) => Array.from({ length: n }, () => ({ time: '2026-12-20T18:00:00+00:00', mph: 50, part: '', ...s }));
const shots = [...many(6, { x: 0.6, y: 0.9, result: 'save', part: 'glove' }), ...many(1, { x: 0.6, y: 0.9, result: 'goal' }), ...many(5, { x: -0.6, y: 0.2, result: 'goal' }), ...many(4, { x: 0, y: 1.5, result: 'miss' })];

test('every target sits in its own zone, inside the net', () => {
  for (const [k, z] of Object.entries(ZONES)) { assert.equal(zoneOf(z.x, z.y), k); assert.ok(Math.abs(z.x) + TARGET.r < 0.92 && z.y + TARGET.r < 1.22); }
});
test('finds the strong and weak spots, and says what stopped the shots', () => {
  const s = summarize(shots), text = advice(s).join(' ');
  assert.equal(s.best, 'lowBlocker'); assert.equal(s.worst, 'highGlove'); assert.equal(s.all.goals, 6); assert.equal(s.all.high, 4);
  assert.match(text, /high glove side, 1 goal on 7\. Mostly stopped by his glove/); assert.match(text, /25% miss the net, mostly high/);
});
test('gives no verdict on a handful of shots', () => { const s = summarize(shots.slice(0, 3)); assert.equal(s.worst, null); assert.equal(advice(s).length, 1); });
test('groups by day', () => { const d = byDay([...shots, ...many(2, { time: '2026-12-22T18:00:00+00:00', x: 0, y: 0.1, result: 'goal' })]); assert.deepEqual(d.map((q) => [q.shots, q.goals]), [[16, 6], [2, 2]]); });
test('targets favour weak spots and never repeat', () => {
  const s = summarize(shots), n = {}; let last = null, r = 1; const rng = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 3000; i++) { const t = nextTarget(s, last, rng); assert.notEqual(t, last); n[t] = (n[t] || 0) + 1; last = t; }
  assert.ok(n.highGlove > n.lowBlocker * 1.3, JSON.stringify(n));
});
test('judges aim', () => {
  assert.ok(judge('five', 0.1, 0.2).hit); const m = judge('highGlove', 0.62, 0.5); assert.equal(m.hit, false); assert.match(m.text, /^17 in low of/);
  assert.equal(describe({ result: 'miss', net: { x: 1.0, y: 0.5 } }), '3 in wide right'); assert.equal(describe({ result: 'goal', net: { x: 0, y: 0.1 } }), 'Five-hole');
  assert.equal(judge('highGlove', 0.62 + 0.20, 0.93, 0.27).hit, true);
  assert.equal(judge('highGlove', 0.62 + 0.20, 0.93, 0.15).hit, false);
});

test('tracks velocity by zone and directional miss bias', () => {
  const sample = [
    ...many(4, { x: 0.6, y: 0.9, mph: 66, result: 'goal' }),
    ...many(4, { x: -0.6, y: 0.9, mph: 54, result: 'save', part: 'blocker' }),
    ...many(4, { x: -1.2, y: 0.5, mph: 58, result: 'miss' }),
  ];
  const s = summarize(sample), text = advice(s).join(' ');
  assert.equal(s.zones.highGlove.avgMph, 66);
  assert.equal(s.zones.highBlocker.avgMph, 54);
  assert.equal(s.all.missLeft, 4);
  assert.match(text, /mostly wide left/);
  assert.match(text, /Hardest shot: high glove side \(66 mph vs 54 mph high blocker side\)/);
});

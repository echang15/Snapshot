import test from 'node:test';
import assert from 'node:assert/strict';
import { HERE, joined, upNext, lately, byRecent } from '../game/turns.js';
import { takeaway } from '../game/feedback.js';
import { personalBest } from '../game/calls.js';
import { FT, LEVELS, makeRush, sideFor, toRink } from '../game/sim.js';

test('the turn goes round everyone shooting today, in order', () => {
  let g = []; for (const id of [3, 7, 5]) g = joined(g, id, 1000);
  g = joined(g, 3, 2000); assert.deepEqual(g.map((q) => q.id), [3, 7, 5], 'a shot does not change the order');
  const ids = [3, 5, 7]; assert.deepEqual([3, 7, 5].map((id) => upNext(g, id, ids, 3000)), [7, 5, 3]);
  assert.equal(upNext(g, undefined, ids, 3000), 3, 'after a guest'); assert.equal(upNext(g, 3, [3, 5], 3000), 5, 'skips a deleted player');
  assert.equal(upNext(joined(g, 5, HERE), 3, ids, HERE + 1500), 5, 'skips someone who has left');
  assert.equal(upNext(joined([], 3, 0), 3, ids, 10), null); assert.equal(upNext([], undefined, ids, 10), null);
});
test('the latest players come first', () => {
  assert.deepEqual(lately([1, 2, 3], 3), [3, 1, 2]); assert.equal(lately([1, 2, 3, 4, 5, 6, 7, 8], 9).length, 8);
  const { recent, rest } = byRecent([{ id: 1 }, { id: 2 }, { name: 'waiting' }], [2, 99]);
  assert.deepEqual([recent, rest], [[{ id: 2 }], [{ id: 1 }, { name: 'waiting' }]]);
});
test('a round has one lesson', () => {
  const many = (n, s) => Array.from({ length: n }, () => ({ x: 0.6, y: 0.9, part: '', ...s })), miss = many(4, { result: 'save', target: 'highGlove', hit: false });
  assert.deepEqual(takeaway([...miss, ...many(2, { result: 'goal', target: 'five', hit: true })]), { text: 'You missed the high glove side ring 4 times', zone: 'highGlove' });
  assert.deepEqual(takeaway(many(3, { result: 'save', x: -0.6, y: 0.2 })), { text: 'He stopped you 3 times: low blocker side', zone: 'lowBlocker' });
  assert.equal(takeaway([...many(4, { y: 1.6, result: 'miss' }), ...many(3, { result: 'save' })]).text, '4 of 7 missed the net, mostly high');
  assert.equal(takeaway(many(3, { result: 'goal' })).zone, null); assert.equal(takeaway(many(1, { result: 'save' })), null); assert.equal(takeaway([]), null);
});
test('the announcer calls a personal best', () => { assert.match(personalBest('hardest', 78), /^78 miles an hour/); assert.match(personalBest('streak', 5), /^Five goals in a row/); });
test('a rush comes down the wing you choose', () => {
  assert.deepEqual([1, 2, 3].map((n) => sideFor('alternate', n)), ['left', 'right', 'left']); assert.equal(sideFor('left', 2), 'left'); assert.equal(sideFor('random', 1), null);
  const venue = { puckToTarp: 15 * FT, puckX: 0, viewHeight: 2 * FT }, seen = new Set();
  for (let i = 0; i < 40; i++) {
    for (const side of ['left', 'right']) { const run = makeRush('rush', venue, LEVELS.college, Math.random, side), x = toRink(run.at(0), venue.puckX, venue.puckToTarp)[0]; assert.equal(run.side, side); assert.ok(side === 'left' ? x < -5 : x > 5, `${side}: ${x}`); }
    seen.add(makeRush('rush', venue, LEVELS.college).side);
  }
  assert.equal(seen.size, 2);
});

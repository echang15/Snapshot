import test from 'node:test';
import assert from 'node:assert/strict';
import { career, lookOf, maybeSame, rivalry } from '../game/profile.js';

const player = (o) => ({ shots: 10, onnet: 8, goals: 2, hardest: 61.4, matches: 0, won: 0, best: { shootout: [] }, ...o });
const duel = (goals, against) => ({ game: 'duel', won: goals > against, goals, against });

test('career stats leave out what has not happened and mark who is better', () => {
  const rows = career(player(), player({ goals: 5, hardest: 50 }));
  assert.deepEqual(rows.map((r) => [r.label, `${r.value}${r.unit}`, r.lead]), [['Goals', '2', false], ['Shooting', '25%', false], ['Hardest shot', '61 mph', true]]);
  assert.deepEqual(career(player({ shots: 0, onnet: 0, goals: 0, hardest: null }), player()), []);
});

test('the record between two players', () => {
  assert.equal(rivalry([], 'Ann', 'Ben').headline, 'First meeting');
  assert.equal(rivalry([duel(3, 1), duel(1, 2)], 'Ann', 'Ben').headline, 'Series tied');
  const r = rivalry([duel(3, 1), duel(4, 2), duel(1, 2)], 'Ann', 'Ben');
  assert.deepEqual([r.wins, r.losses, r.headline, r.last], [2, 1, 'Ann leads the series', 'Last time: Ben won the shootout, 2\u20131']);
  assert.equal(rivalry([{ game: 'horse', won: true, goals: 1, against: 3 }], 'Ann', 'Ben').last, 'Last time: Ann won at H-O-R-S-E');
});

test('avatars keep what a player chose', () => {
  assert.notEqual(lookOf({ id: 1 }).number, lookOf({ id: 2 }).number);
  assert.equal(lookOf({ id: 1, look: { number: 29, visor: 'gold' } }).number, 29);
});

test('someone from the roster may already be playing here', () => {
  const list = [{ name: 'ann' }, { name: 'Ben', roster: 'ben-ray' }, { name: 'Cam Fox' }, { name: 'Cam' }];
  assert.equal(maybeSame({ name: 'Ann Lee' }, list), list[0]);
  assert.equal(maybeSame({ name: 'Ben Ray' }, list), null);
  assert.equal(maybeSame({ name: 'Cam Fox' }, list), list[2]);
});

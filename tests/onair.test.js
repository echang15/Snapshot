import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, roundOf, sessionOf, careerOf, matchOf, leaderboardOf } from '../game/onair.js';
import { Match } from '../game/match.js';

test('the round shows its clock, or how far through it is', () => {
  const base = { score: 0, goals: 0, shots: 0, hits: 0, streak: 0, n: 0, attempt: 1 };
  assert.equal(roundOf(null, 'free'), null);
  assert.deepEqual([roundOf({ ...base, drill: 'timed', state: 'countdown', left: 2.4 }, 'timed')].map((r) => [r.count, r.clock]), [[2, 60]]);
  assert.equal(roundOf({ ...base, drill: 'timed', state: 'running', left: 41.2 }, 'timed').clock, 42);
  assert.equal(roundOf({ ...base, drill: 'skate', of: 5, attempt: 3, state: 'running', left: 0 }, 'rush').progress, 'Attempt 3 of 5');
  assert.equal(roundOf({ ...base, drill: 'oneTimer', of: 5, attempt: 2, state: 'running', left: 0 }, 'oneTimer').progress, 'Attempt 2 of 5');
  assert.equal(roundOf({ ...base, drill: 'rebound', of: 5, attempt: 4, state: 'running', left: 0 }, 'rebound').progress, 'Attempt 4 of 5');
  assert.deepEqual([roundOf({ ...base, drill: 'corners', hits: 2, score: 3, state: 'running' }, 'corners')].map((r) => [r.progress, r.unit]), [['Corner 3 of 4', 'shots']]);
  assert.deepEqual([roundOf({ ...base, drill: 'ladder', hits: 4, score: 4, state: 'running' }, 'ladder')].map((r) => [r.progress, r.unit]), [['Hit 4', 'hits']]);
  assert.equal(roundOf({ ...base, drill: 'aim', of: 10, n: 10, state: 'over', final: 'New personal best' }, 'target').progress, 'Shot 10 of 10');
  assert.equal(roundOf({ ...base, drill: 'aim', of: Infinity, state: 'running' }, 'match').progress, null); // H-O-R-S-E goes on until someone wins
  const plan = roundOf({ ...base, drill: 'aim', of: 10, state: 'running', step: 1, steps: [{ label: 'Top left' }, { label: 'Low right' }, { label: 'Rush' }] }, 'plan', { planShots: 25 });
  assert.deepEqual([plan.step, plan.unit], ['Step 2 of 3: Low right', 'of 25']);
  for (const m of ['oneTimer', 'rebound', 'corners', 'ladder']) assert.ok(MODES[m]);
});

test('this session counts the shots, and the goals in a row at the end', () => {
  const s = sessionOf([{ result: 'goal', mph: 50, x: 0, y: 0 }, { result: 'miss', mph: null, x: 1, y: 1 }, { result: 'save', mph: 60, x: 0, y: 0 }, { result: 'goal', mph: 70.4, x: 0, y: 0 }, { result: 'goal', mph: 40, x: 0, y: 0 }]);
  assert.deepEqual([s.shots, s.goals, s.onnet, s.avg, s.top, s.streak], [5, 3, 4, 55, 70, 2]);
  assert.deepEqual(s.recent.at(-2), { result: 'goal', mph: 70 });
  assert.deepEqual(sessionOf([]), { shots: 0, goals: 0, onnet: 0, avg: null, top: null, streak: 0, dots: [], recent: [] });
});

test('a career has a shooting percentage and every personal best, and a guest has none', () => {
  const c = careerOf({ shots: 40, goals: 9, onnet: 30, hardest: 71.6, matches: 3, won: 2 }, (m) => (m === 'timed' ? 900 : null));
  assert.deepEqual([c.shooting, c.hardest, c.won], [30, 72, 2]);
  assert.deepEqual(c.bests.find((b) => b.mode === 'timed').score, 900);
  assert.equal(c.bests.find((b) => b.mode === 'rush').score, null);
  assert.equal(careerOf({ shots: 0, goals: 0, onnet: 0, hardest: null, matches: 0, won: 0 }, () => null).shooting, null);
  assert.equal(careerOf(null, () => 1), null);
});

test('a match shows whose turn it is, and the letters in H-O-R-S-E', () => {
  const m = new Match('horse', [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bo' }]);
  m.play(true); m.play(false); // Ann hits it, Bo doesn't match: Bo gets an H
  const shown = matchOf(m, 'H-O-R-S-E');
  assert.deepEqual(shown.people.map((p) => [p.name, p.letters, p.on]), [['Ann', '', true], ['Bo', 'H', false]]);
  assert.equal(matchOf(null), null);
});

test('leaderboard ranks shooters by goals, hardest shot, and tracks best streak', () => {
  const all = [
    { player: 1, result: 'goal', mph: 58 }, { player: 1, result: 'goal', mph: 62 }, { player: 1, result: 'save', mph: 55 },
    { player: 2, result: 'goal', mph: 71 }, { player: 2, result: 'goal', mph: 68 }, { player: 2, result: 'miss', mph: 60 },
    { player: null, result: 'save', mph: 45 },
  ];
  const board = leaderboardOf(all, [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bo' }]);
  assert.deepEqual(board.map((r) => [r.name, r.goals, r.top, r.bestStreak]), [['Bo', 2, 71, 2], ['Ann', 2, 62, 2], ['Guest', 0, 45, 0]]);
});

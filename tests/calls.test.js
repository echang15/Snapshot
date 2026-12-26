import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../game/match.js';
import { introduction, score, snap, shortNames, finalScore } from '../game/calls.js';

const people = [{ id: 1, name: 'Ann Lee' }, { id: 2, name: 'Ben Ray' }];
/** Plays a match and returns what is said after each shot. */
const run = (m, shots) => [...shots].map((c) => { const b = snap(m); m.play(c === '1'); return score(m, b); });

test('the score is read once both have shot, never in between', () => {
  const said = run(new Match('duel', people), '101100' + '01');
  assert.deepEqual(said, [null, 'After one round, Lee leads, one to nothing!', null, 'After two rounds, Lee leads, two to one!', null, 'After three rounds, Lee leads, two to one!', null, 'After four rounds, it\'s tied at two! Last round coming up!']);
});
test('a shootout decided early, tied, and in sudden death', () => {
  assert.equal(run(new Match('duel', people), '101010').at(-1), 'That\'ll do it! Ann Lee wins the shootout, three to nothing!');
  const said = run(new Match('duel', people), '0000000000' + '11' + '01');
  assert.equal(said[9], 'After five rounds, still no score! We\'re going to sudden death!');
  assert.equal(said[11], 'Still sudden death, it\'s tied at one!');
  assert.equal(said[13], 'That\'ll do it! Ben Ray wins it in sudden death, two to one!');
});
test('three players are read in order of goals', () => {
  assert.equal(run(new Match('duel', [...people, { id: 3, name: 'Cam Ray' }]), '011').at(-1), 'After one round, Ben Ray one, Cam Ray one and Lee nothing.');
});
test('H-O-R-S-E: letters are read when a challenge is over', () => {
  const said = run(new Match('horse', people), '0' + '10' + '11');
  assert.deepEqual(said, [null, null, 'Lee has H.', null, 'Lee has H.']);
  assert.equal(run(new Match('horse', people), '10'.repeat(5)).at(-1), 'That\'s the game! Ann Lee wins it!');
});
test('introductions fit what each player has done', () => {
  const best = { shootout: [] }, old = { name: 'Ann Lee', shots: 9, goals: 1, onnet: 5, hardest: 71.6, matches: 2, won: 1, best }, fresh = { name: 'Zed', shots: 0, matches: 0, goals: 0, best };
  const w = introduction([old, fresh], [{ number: 7 }, { number: 9 }], 'duel', [{ won: true }, { won: true }, { won: false }]);
  assert.deepEqual(w.stars[0], ['First up, in green! Number 7... Ann Lee!', 'One career goal. And a cannon of a shot, up to 72 miles an hour! Winner of one match.']);
  assert.match(w.stars[1][1], /debut/); assert.match(w.faceoff, /^Lee leads the series, two to one!/);
  assert.match(introduction([old, fresh], [{}, {}], 'duel', []).faceoff, /never met/);
  assert.deepEqual(shortNames([{ name: 'Al Fox' }, { name: 'Bo Fox' }, { name: 'Cy' }]), ['Al Fox', 'Bo Fox', 'Cy']);
  assert.equal(finalScore(1, true), 'Final score: 1 point. That\'s a new personal best!');
});

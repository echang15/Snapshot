import test from 'node:test';
import assert from 'node:assert/strict';
import { Pace } from '../game/pace.js';

/** Runs for some seconds on a computer that needs `cost` ms for a full-detail frame, on a 60 Hz screen. Returns how often the detail changed. */
function run(p, seconds, cost, calm = true) {
  let n = 0; for (let t = 0; t < seconds;) { const took = Math.max(1, Math.ceil(cost * p.detail ** 2 / 16.7)) * 16.7; n += p.frame(took, 0.55, calm); t += took / 1000; } return n;
}

test('it gives up detail when slow, and gets it back afterwards', () => {
  const p = new Pace(); assert.equal(run(p, 60, 10), 0); assert.equal(p.detail, 1);
  run(p, 20, 30); assert.ok(p.detail < 1 && p.detail >= 0.55);
  run(p, 60, 10); assert.equal(p.detail, 1);
});

test('it settles, rather than going up and down for ever', () => {
  const p = new Pace(); run(p, 600, 20); const n = run(p, 600, 20); assert.ok(n <= 8, `${n} changes in ten minutes`);
});

test('it never steps up in the middle of the action, and ignores a hidden tab', () => {
  const p = new Pace(); run(p, 20, 30); const low = p.detail; run(p, 60, 10, false); assert.equal(p.detail, low);
  assert.equal(p.frame(5000, 0.55, true), false);
});

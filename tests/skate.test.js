import test from 'node:test';
import assert from 'node:assert/strict';
import { FT, MPH, NET, LEVELS, toRoom, toRink, makeShot, setStance, planSave, resolveShot } from '../game/sim.js';
import { FreeSkate, onIce, depthFor, ICE, NEAREST, STOPS } from '../game/skate.js';

const venue = { puckToTarp: 15 * FT, puckX: 0, viewHeight: 2 * FT };
const rng = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const skateTo = (s, x, z) => { s.go(x, z); let t = 0; while (s.moving && t < 20) { s.tick(1 / 60); t += 1 / 60; } return t; };

test('you stay on the ice, and far enough from the net for the tarp', () => {
  const r = rng(5);
  for (let i = 0; i < 3000; i++) {
    const [x, z] = onIce((r() - 0.5) * 60, (r() - 0.3) * 60);
    assert.ok(Math.hypot(x, z) >= NEAREST - 1e-9 && z > 0 && z <= ICE.centre + 1e-9 && Math.abs(x) < ICE.half);
    const p = new FreeSkate(x, z).place(venue); assert.ok(p.goalieZ <= 0 && p.goalieZ > p.goalZ);
    const [gx, gz] = toRink(p, p.goalieX, p.goalieZ); assert.ok(gz > 0 && Math.abs(gx) < NET.halfW && Math.hypot(gx, gz) < 1.5, `${x} ${z}`);
  }
  assert.ok(depthFor(12, 1) < depthFor(0, 12)); // back on his post at a sharp angle
});

test('it reaches any place you pick, even round the net', () => {
  const r = rng(9);
  for (let i = 0; i < 200; i++) {
    const s = new FreeSkate((r() - 0.5) * 24, r() * 27), to = onIce((r() - 0.5) * 26, r() * 27), t = skateTo(s, ...to);
    assert.ok(Math.hypot(s.x - to[0], s.z - to[1]) < 0.01 && t < 9, `${to} in ${t}`);
  }
  for (let i = 0; i < 100; i++) { const a = r() * 3, s = new FreeSkate(0, 6), to = onIce(Math.cos(a) * 2, Math.sin(a) * 2); skateTo(s, ...to); assert.ok(!s.goal, `circling ${to}`); } // right at the limit
  const s = new FreeSkate(-10, 0.4); assert.ok(skateTo(s, 10, 0.4) < 9);
});

test('the arrow keys go the way you see it', () => {
  const s = new FreeSkate(0, 15); for (let i = 0; i < 30; i++) s.tick(1 / 60, [1, 0]); assert.ok(s.x > 1);
  const f = new FreeSkate(10, 10), d = Math.hypot(f.x, f.z); for (let i = 0; i < 30; i++) f.tick(1 / 60, [0, 1]); assert.ok(Math.hypot(f.x, f.z) < d - 1 && Math.abs(f.x - f.z) < 0.1);
  const q = new FreeSkate(10, 10); for (let i = 0; i < 20; i++) q.tick(1 / 60, [1, 0]); // facing the net from the right, your right is toward the end boards
  assert.ok(q.x > 10 && q.z < 10);
});

test('the clicker goes round every stop', () => {
  const s = new FreeSkate(...STOPS[0]), seen = new Set();
  for (let i = 0; i < STOPS.length; i++) { s.next(); skateTo(s, ...s.goal); seen.add(`${s.x.toFixed(1)} ${s.z.toFixed(1)}`); }
  assert.equal(seen.size, STOPS.length);
});

test('shots work from everywhere: some score, some are stopped', () => {
  for (const [x, z] of [[0, 18], [22, 20], [-30, 25], [36, 45], [0, 85], [-25, 5]]) {
    const r = rng(77), p = new FreeSkate(x * FT, z * FT).place(venue), n = { goal: 0, save: 0, post: 0, miss: 0 };
    for (let i = 0; i < 400; i++) {
      const [nx, nz] = toRoom(p, (r() * 2 - 1) * 0.86, 0), y = 0.05 + r() * 1.1, u = p.puckZ / (p.puckZ - nz), st = setStance(LEVELS.college, r);
      const shot = makeShot(p, nx * u, p.viewY + (y - p.viewY) * u, 60 * MPH), out = resolveShot(shot, planSave(LEVELS.college, st, () => p, shot, r), st, () => p);
      assert.ok(Number.isFinite(out.t)); n[out.result]++;
    }
    assert.ok(n.goal > 3 && n.save > 100, `${x},${z}: ${JSON.stringify(n)}`);
  }
});

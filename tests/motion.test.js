import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useMotion, overlay, lengthOf } from '../game/motion.js';
import { Habits, react } from '../game/moves.js';
import { poseAt } from '../game/sim.js';
import { skeleton, gloveTurn } from '../game/rig.js';

const data = JSON.parse(readFileSync(new URL('../game/assets/motion.json', import.meta.url)));
useMotion(data);
const still = { x: 0, gloveY: 0, blockerY: 0 }, ready = () => poseAt(null, still, 0);
const PARTS = ['hip', 'neck', 'head', 'glove', 'blocker'], PADS = ['lPadTop', 'lPadToe', 'rPadTop', 'rPadToe'];
const off = (a, b, k) => Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1]);

test('waiting, he moves but stays within 5 cm of where he blocks, and his pads never move', () => {
  const h = new Habits(), pose = ready(); let most = 0;
  for (let t = 0; t < 120; t += 1 / 60) {
    const p = h.apply(pose, t, 1 / 60, false, () => {});
    for (const k of PARTS) most = Math.max(most, off(p, pose, k));
    for (const k of PADS) assert.deepEqual(p[k], pose[k]);
  }
  assert.ok(most > 0.005 && most < 0.05, `${most}`);
});

test('once a shot is on its way he is exactly where the scoring says within 0.2 s', () => {
  for (let n = 0; n < 40; n++) {
    const h = new Habits(), pose = ready();
    for (let t = 0; t < 3 + n / 5; t += 1 / 60) h.apply(pose, t, 1 / 60, false, () => {});
    let p; for (let t = 0; t < 0.2; t += 1 / 60) p = h.apply(pose, 0, 1 / 60, true, () => {});
    for (const k of PARTS) assert.ok(off(p, pose, k) < 1e-6, k);
  }
});

test('the waiting clip joins up with its own start', () => {
  const pose = ready(), end = lengthOf('idle'), a = overlay(pose, 'idle', end - 1e-6, 1, { loop: true }), b = overlay(pose, 'idle', 0, 1, { loop: true });
  for (const k of PARTS) assert.ok(off(a, b, k) < 0.001);
  for (const k of ['yaw', 'nod', 'roll', 'twist']) assert.ok(Math.abs(a[k] - b[k]) < 0.01, k);
});

test('his reactions move smoothly', () => {
  for (const kind of ['slump', 'look', 'slam', 'shake', 'show', 'sweep', 'up', 'nod', 'follow']) {
    let last = react(ready(), kind, 0);
    for (let t = 1 / 60; t < 6; t += 1 / 60) {
      const p = react(ready(), kind, t);
      for (const k of PARTS) assert.ok(off(p, last, k) < 0.035, `${kind} ${k} at ${t}`);
      for (const k of ['yaw', 'nod', 'roll', 'twist']) assert.ok(Math.abs((p[k] || 0) - (last[k] || 0)) < 0.12, `${kind} ${k} at ${t}`);
      last = p;
    }
  }
});

test('turning his chest carries his shoulders round, and his hands stay put', () => {
  const pose = ready(), a = skeleton(pose), b = skeleton({ ...pose, twist: 0.3 });
  assert.ok(b.glove.shoulder[2] < a.glove.shoulder[2] - 0.05 && b.blocker.shoulder[2] > a.blocker.shoulder[2] + 0.05);
  for (const h of ['glove', 'blocker']) assert.ok(Math.hypot(...b[h].wrist.map((v, i) => v - a[h].wrist[i])) < 0.03, h);
});

test('his glove never spins as his hand moves, and in his stance the cuff points up his arm', () => {
  const pose = ready(), at = (x, y) => gloveTurn({ ...pose, glove: [x, y] });
  assert.ok(at(...pose.glove) < -1.8 && at(...pose.glove) > -2.4, `${at(...pose.glove)}`);
  for (let x = 0; x <= 0.86; x += 0.01) for (let y = 0.4; y < 1.5; y += 0.01) {
    if (Math.hypot(x - 0.225, y - 0.99) > 0.62) continue;
    assert.ok(Math.abs(at(x, y) - at(x + 0.01, y)) < 0.15 && Math.abs(at(x, y) - at(x, y + 0.01)) < 0.15, `${x}, ${y}`);
  }
});

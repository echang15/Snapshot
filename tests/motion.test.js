import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useMotion, overlay, lengthOf } from '../game/motion.js';
import { Habits, react } from '../game/moves.js';
import { poseAt, LEVELS } from '../game/sim.js';
import { skeleton, gloveTurn, gloveOut, blockerOut, gloveHand } from '../game/rig.js';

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

test('impact recoil reacts immediately at contact, moves smoothly, and keeps hands attached', () => {
  const cases = [
    ['show', { result: 'save', part: 'glove' }],
    ['up', { result: 'save', part: 'blocker' }],
    ['nod', { result: 'save', part: 'body' }],
    ['nod', { result: 'save', part: 'mask' }],
    ['up', { result: 'save', part: 'pads' }],
    ['up', { result: 'save', part: 'stick' }],
    ['look', { result: 'goal', net: { x: 0.6, y: 0.9 } }],
  ];
  for (const [kind, outcome] of cases) {
    const start = ready();
    const hit = react(start, kind, 0.08, outcome);
    const moved = PARTS.some((k) => off(hit, start, k) > 0.005) || ['yaw', 'nod', 'roll', 'twist', 'forward', 'glovePunch', 'blockerPunch'].some((k) => Math.abs((hit[k] || 0) - (start[k] || 0)) > 0.02);
    assert.ok(moved, `no immediate recoil for ${outcome.part || outcome.result}`);
    let last = react(start, kind, 0, outcome);
    for (let t = 1 / 60; t < 2.5; t += 1 / 60) {
      const p = react(start, kind, t, outcome), k = skeleton(p);
      for (const part of PARTS) assert.ok(off(p, last, part) < 0.035, `${outcome.part || outcome.result} ${part} at ${t}`);
      for (const a of ['yaw', 'nod', 'roll', 'twist']) assert.ok(Math.abs((p[a] || 0) - (last[a] || 0)) < 0.12, `${outcome.part || outcome.result} ${a} at ${t}`);
      for (const [h, at] of [['glove', gloveHand(p)], ['blocker', p.blocker]]) assert.ok(Math.hypot(k[h].wrist[0] - at[0], k[h].wrist[1] - at[1]) < 0.005, `${h} detached at ${t}`);
      last = p;
    }
  }
});

test('recovering from butterfly lifts one leg before the other and stands smoothly', () => {
  const down = poseAt({ level: LEVELS.pro, drop: true, shift: 0, style: 'butterfly', side: 1 }, still, 2);
  const mid = react(down, 'up', 0.85, { result: 'save', part: 'pads' });
  assert.ok(Math.abs(mid.downL - mid.downR) > 0.25, `expected one-leg-up recovery, got downL=${mid.downL} downR=${mid.downR}`);
  const up = react(down, 'up', 1.6, { result: 'save', part: 'pads' });
  assert.ok(up.downL < 0.01 && up.downR < 0.01 && up.butterfly < 0.01);
});

test('butterfly drop drives knees down before toes flare, and hand saves punch out in 3D', () => {
  const dropPlan = { level: LEVELS.college, drop: true, shift: 0, style: 'butterfly', side: 1, react: 0 };
  const start = poseAt(dropPlan, still, 0), early = poseAt(dropPlan, still, 0.08), full = poseAt(dropPlan, still, 1);
  const kneeProg = (start.rPadTop[1] - early.rPadTop[1]) / (start.rPadTop[1] - full.rPadTop[1]);
  const toeProg = (early.rPadToe[0] - start.rPadToe[0]) / (full.rPadToe[0] - start.rPadToe[0]);
  assert.ok(kneeProg > toeProg + 0.05, `expected knees (${kneeProg.toFixed(2)}) ahead of toe flare (${toeProg.toFixed(2)})`);
  const gPose = poseAt({ level: LEVELS.college, drop: false, hand: 'glove', shift: 0.2, read: [0.55, 0.9], react: 0 }, still, 0.2);
  const bPose = poseAt({ level: LEVELS.college, drop: false, hand: 'blocker', shift: -0.2, read: [-0.55, 0.85], react: 0 }, still, 0.2);
  assert.ok(gPose.glovePunch > 0.04 && gPose.twist < -0.05 && gloveOut(gPose) > 0.085);
  assert.ok(bPose.blockerPunch > 0.04 && bPose.blockerTilt > 0.1 && bPose.twist > 0.05 && blockerOut(bPose) > 0.085);
});

test('full-right goalie mirrors gloveTurn, recoil, and keeps hands attached to arms', () => {
  const fr = { ...still, catchSide: -1 };
  const pose = poseAt(null, fr, 0);
  assert.equal(pose.catchSide, -1);
  assert.ok(pose.glove[0] < -0.3 && pose.blocker[0] > 0.3);
  assert.ok(gloveTurn(pose) > 1.8 && gloveTurn(pose) < 2.4, `unexpected full-right gloveTurn: ${gloveTurn(pose)}`);
  for (const [kind, outcome] of [['show', { result: 'save', part: 'glove' }], ['sweep', { result: 'save', part: 'glove' }], ['up', { result: 'save', part: 'blocker' }]]) {
    let last = react(pose, kind, 0, outcome);
    for (let t = 1 / 60; t < 2.0; t += 1 / 60) {
      const p = react(pose, kind, t, outcome), k = skeleton(p);
      for (const part of PARTS) assert.ok(off(p, last, part) < 0.035, `full-right ${kind} ${part} at ${t}`);
      for (const [h, at] of [['glove', gloveHand(p)], ['blocker', p.blocker]]) {
        assert.ok(Math.hypot(k[h].wrist[0] - at[0], k[h].wrist[1] - at[1]) < 0.005, `full-right ${h} detached at ${t}`);
      }
      last = p;
    }
  }
});

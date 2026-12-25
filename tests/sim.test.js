import test from 'node:test';
import assert from 'node:assert/strict';
import { FT, MPH, NET, LEVELS, layout, makeShot, setStance, planSave, poseAt, hitPart, resolveShot, points } from '../game/sim.js';

const venue = { puckToTarp: 15 * FT, puckX: 0, viewHeight: 2 * FT };
const place = layout(venue, 18 * FT);
const still = { x: 0, gloveY: 0, blockerY: 0 };
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

function shoot(x, y, mph, level = LEVELS.college, stance = still, pl = place, r = () => 0.5) {
  const s = makeShot(pl, x, y, mph * MPH);
  return resolveShot(s, planSave(level, stance, pl, s, r), stance, pl);
}

test('goalie stands at the tarp at the default distance', () => near(place.goalieZ, 0));

test('flight passes through the measured tarp point at the measured speed', () => {
  const s = makeShot(place, 0.5, 0.9, 60 * MPH), p = s.at(s.tarpTime);
  near(p.x, 0.5); near(p.y, 0.9); near(p.z, 0);
  near(s.tarpTime, Math.hypot(0.5, 0.8873, 15 * FT) / (60 * MPH), 1e-4);
});

test('what you see is what you hit: the visible crossbar is the scoring crossbar', () => {
  for (const ft of [18, 25, 35]) {
    const pl = layout(venue, ft * FT), u = pl.puckZ / (pl.puckZ - pl.goalZ);
    const bar = pl.viewY + (NET.h - pl.viewY) * u; // where the crossbar is drawn on the tarp
    assert.equal(shoot(0.8 * u, bar - 0.06 * u, 80, LEVELS.youth, still, pl).result, 'goal', `${ft} ft under`);
    assert.equal(shoot(0.8 * u, bar + 0.12 * u, 80, LEVELS.youth, still, pl).result, 'miss', `${ft} ft over`);
  }
});

test('top corner beats a goalie with no time; chest shot does not', () => {
  assert.equal(shoot(0.68, 1.02, 75).result, 'goal');
  const s = shoot(0, 0.9, 75);
  assert.equal(s.result, 'save'); assert.equal(s.part, 'body');
});

test('wide and high shots miss, frame shots hit the post', () => {
  assert.equal(shoot(1.1, 0.5, 60).result, 'miss');
  assert.equal(shoot(0.72, 1.36, 60).result, 'miss');
  const u = place.puckZ / (place.puckZ - place.goalZ);
  assert.equal(shoot((NET.halfW + 0.01) * u, 0.7, 70, LEVELS.youth).result, 'post');
});

test('more time means more saves: slower or longer shots', () => {
  assert.equal(shoot(0.68, 0.95, 75).result, 'goal');
  assert.equal(shoot(0.68, 0.95, 25).result, 'save');
});

test('butterfly closes the ice', () => {
  const pose = poseAt({ level: LEVELS.pro, drop: true, shift: 0 }, still, 2);
  for (let x = -0.8; x <= 0.8; x += 0.02) assert.ok(hitPart(pose, x, 0.05), `gap at ${x}`);
});

test('save percentage rises with level and distance', () => {
  const rate = (level, ft, mph) => {
    const pl = layout(venue, ft * FT), r = rng(7);
    let saves = 0, on = 0;
    for (let i = 0; i < 4000; i++) {
      const u = pl.puckZ / (pl.puckZ - pl.goalZ);
      const nx = (r() * 2 - 1) * 0.86, ny = r() * 1.18;
      const y = pl.viewY + (ny - pl.viewY) * u;
      const res = shoot(nx * u, y, mph, level, setStance(level, pl, r), pl, r);
      if (res.result === 'save') saves++;
      if (res.result === 'save' || res.result === 'goal') on++;
    }
    return saves / on;
  };
  const table = Object.entries(LEVELS).map(([k, l]) => [k, rate(l, 18, 40), rate(l, 18, 60), rate(l, 35, 60)]);
  console.table(table.map(([level, a, b, c]) => ({ level, '18ft 40mph': a.toFixed(2), '18ft 60mph': b.toFixed(2), '35ft 60mph': c.toFixed(2) })));
  for (let i = 1; i < table.length; i++) assert.ok(table[i][1] >= table[i - 1][1] - 0.02);
  // From farther out he covers less angle, so distance only helps goalies quick enough to use the time.
  for (const row of table) assert.ok(Math.max(...row.slice(1)) < 0.97, `${row[0]} is unbeatable`);
  for (const row of table.slice(1)) assert.ok(row[3] >= row[2] - 0.02);
});

test('points', () => {
  assert.equal(points('save', 3, 30), 0);
  assert.equal(points('goal', 5, 60 * MPH), 360);
  assert.equal(points('goal', 1, null), 100);
});

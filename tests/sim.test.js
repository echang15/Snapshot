import test from 'node:test';
import assert from 'node:assert/strict';
import { skeleton } from '../game/rig.js';
import { FT, MPH, NET, LEVELS, SPOTS, RUSHES, HANDS_MODE, spotPlace, spotDistance, toRoom, toRink, makeRush, makeOneTimer, makeShot, setStance, adaptStance, reboundStance, planSave, poseAt, hitPart, resolveShot, points, PRESETS, DIALS, dialsOf, goalieId, levelFor, saveRate } from '../game/sim.js';
import { gloveHand } from '../game/rig.js';

const venue = { puckToTarp: 15 * FT, puckX: 0, viewHeight: 2 * FT };
const still = { x: 0, gloveY: 0, blockerY: 0 };
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const front = spotPlace(venue, SPOTS.front);

/** Shoot at a point on the tarp. at: layout as a function of time after release. */
function shoot(x, y, mph, level = LEVELS.college, stance = still, at = () => front, r = () => 0.5) {
  const s = makeShot(at(0), x, y, mph * MPH);
  return resolveShot(s, planSave(level, stance, at, s, r), stance, at);
}
/** Where a point in the net's opening is drawn on the tarp: this is what a player aims at. */
function drawn(place, nx, ny) {
  const [x, z] = toRoom(place, nx, 0), u = place.puckZ / (place.puckZ - z);
  return [place.puckX + (x - place.puckX) * u, place.viewY + (ny - place.viewY) * u];
}

test('at the default spot the goalie stands exactly at the tarp, life-size', () => { near(front.goalieZ, 0); near(front.goalieX, 0); });

test('spots are at true rink positions', () => {
  assert.equal(spotDistance(SPOTS.leftCircle), 30); assert.equal(spotDistance(SPOTS.rightPoint), 65);
  for (const s of Object.values(SPOTS)) {
    const p = spotPlace(venue, s), [x, z] = toRink(p, 0, p.puckZ); // the shooter, in rink terms
    near(x, s.side * FT, 1e-9); near(z, s.out * FT, 1e-9);
    assert.ok(p.goalieZ <= 1e-9, 'goalie is never in front of the tarp');
    const back = toRoom(p, 1.2, -0.7); near(toRink(p, ...back)[0], 1.2); near(toRink(p, ...back)[1], -0.7);
  }
});

test('from the right circle the left post is the far one', () => {
  const p = spotPlace(venue, SPOTS.rightCircle), far = toRoom(p, -NET.halfW, 0), close = toRoom(p, NET.halfW, 0);
  assert.ok(far[1] < close[1]); assert.ok(far[0] < close[0]);
});

test('flight passes through the measured tarp point at the measured speed', () => {
  const s = makeShot(front, 0.5, 0.9, 60 * MPH), p = s.at(s.tarpTime);
  near(p.x, 0.5); near(p.y, 0.9); near(p.z, 0);
  near(s.tarpTime, Math.hypot(0.5, 0.8873, 15 * FT) / (60 * MPH), 1e-4);
});

test('what you see is what you hit: aiming at a drawn point of the net hits that point, from every spot', () => {
  for (const [name, spot] of Object.entries(SPOTS)) {
    const p = spotPlace(venue, spot);
    for (const [nx, ny] of [[-0.8, 1.1], [0.8, 1.1], [0.8, 0.3], [-0.8, 0.3], [0, 0.6]]) {
      const [x, y] = drawn(p, nx, ny), out = shoot(x, y, 80, LEVELS.youth, still, () => p);
      near(out.net.x, nx, 0.01); near(out.net.y, ny, 0.01);
    }
    const [x, y] = drawn(p, 0.8, NET.h + 0.12);
    assert.equal(shoot(x, y, 80, LEVELS.youth, still, () => p).result, 'miss', name);
  }
});

test('top corner beats a goalie with no time; chest shot does not', () => {
  assert.equal(shoot(0.68, 1.02, 75).result, 'goal');
  const s = shoot(0, 0.8, 75);
  assert.equal(s.result, 'save'); assert.equal(s.part, 'body');
});

test('wide and high shots miss, frame shots hit the post', () => {
  assert.equal(shoot(1.1, 0.5, 60).result, 'miss');
  assert.equal(shoot(0.72, 1.36, 60).result, 'miss');
  assert.equal(shoot(...drawn(front, NET.halfW + 0.01, 0.75), 70, LEVELS.youth).result, 'post');
});

test('more time means more saves', () => {
  assert.equal(shoot(0.68, 0.95, 75).result, 'goal');
  assert.equal(shoot(0.68, 0.95, 25).result, 'save');
});

test('his hands never leave his arms', () => {
  const r = rng(11);
  for (let i = 0; i < 400; i++) {
    const level = Object.values(LEVELS)[i % 4], stance = setStance(level, r), s = makeShot(front, r() * 4 - 2, r() * 1.6, (20 + r() * 60) * MPH);
    const plan = planSave(level, stance, () => front, s, r);
    for (let t = 0; t < 1.2; t += 0.05) {
      const pose = poseAt(plan, stance, t, r()), k = skeleton(pose);
      for (const [h, at] of [['glove', gloveHand(pose)], ['blocker', pose.blocker]]) assert.ok(Math.hypot(k[h].wrist[0] - at[0], k[h].wrist[1] - at[1]) < 0.005, `${h} at ${t}`);
    }
  }
});

test('butterfly closes the ice', () => {
  const pose = poseAt({ level: LEVELS.pro, drop: true, shift: 0 }, still, 2);
  for (let x = -0.8; x <= 0.8; x += 0.02) assert.ok(hitPart(pose, x, 0.05), `gap at ${x}`);
});

test('rushes: you skate in smoothly, he backs in, and moving across opens him up', () => {
  for (const kind of Object.keys(RUSHES)) for (let seed = 1; seed < 40; seed++) {
    const run = makeRush(kind, venue, LEVELS.college, rng(seed * 7919));
    assert.ok(run.end > 2 && run.end < 6, `${kind} lasts ${run.end}`);
    let before = run.at(0), widest = 0;
    assert.ok(before.dist > 80 * FT);
    for (let t = 0.05; t <= run.end; t += 0.05) {
      const p = run.at(t);
      assert.ok(p.dist < before.dist, 'always closing'); assert.ok(p.goalieZ <= 0);
      assert.ok(Math.abs(p.turn - before.turn) < 0.12 && Math.abs(p.goalieX - before.goalieX) < 0.12, 'no jumps');
      widest = Math.max(widest, p.spread); before = p;
    }
    assert.ok(widest > 0.15, `${kind} never opens him (${widest})`);
    near(before.dist, 19 * FT, 0.4);
  }
});

test('a quicker goalie keeps up better with a shooter moving across', () => {
  const off = (level) => { let sum = 0; for (let s = 1; s < 30; s++) { const run = makeRush('rush', venue, level, rng(s * 104729)); for (let t = 1; t < run.end; t += 0.1) sum += Math.abs(run.at(t).goalieX); } return sum; };
  assert.ok(off(LEVELS.pro) < off(LEVELS.youth) * 0.7);
});

const PLACES = ['front', 'slot', 'highSlot', 'rightCircle', 'rightPoint', 'shootout', 'rush'];
const rate = (level, mph, place) => saveRate(venue, level, mph * MPH, place, place in RUSHES ? place : null, 900, rng(7));

test('save percentage is believable everywhere, and nothing is unbeatable', () => {
  const adults = ['youth', 'junior', 'college', 'pro'], table = {};
  for (const k of adults) table[k] = Object.fromEntries(PLACES.map((c) => [c, +rate(LEVELS[k], 65, c).toFixed(2)]));
  console.table(table);
  for (const k in table) for (const c of PLACES) assert.ok(table[k][c] > 0.35 && table[k][c] < 0.97, `${k} from ${c}: ${table[k][c]}`);
  for (const c of PLACES) assert.ok(table.pro[c] > table.youth[c], c);
});

test('a child with a slow shot can score on the easy goalies', () => {
  const table = {};
  for (const [k, mph] of [['beginner', 15], ['beginner', 25], ['kids', 25], ['kids', 35]]) table[`${k} ${mph} mph`] = Object.fromEntries(PLACES.map((c) => [c, +rate(LEVELS[k], mph, c).toFixed(2)]));
  console.table(table);
  for (const k in table) for (const c of ['front', 'slot', 'shootout', 'rush']) assert.ok(table[k][c] > 0.2 && table[k][c] < 0.75, `${k} from ${c}: ${table[k][c]}`);
});

test('every dial does what it says', () => {
  const mid = [80, 5, 5, 5, 80];
  for (let i = 0; i < 4; i++) {
    const ends = [DIALS[i].min, DIALS[i].max].map((v) => rate(levelFor(goalieId(mid.map((m, j) => (j === i ? v : m)))), [40, 25, 25, 40][i], ['front', 'front', 'slot', 'rush'][i]));
    assert.ok(ends[1] > ends[0] + 0.03, `${DIALS[i].name}: ${ends}`);
  }
  const time = (p) => makeRush('shootout', venue, levelFor(`custom-80-5-5-5-${p}`), rng(5)).end;
  assert.ok(time(40) > time(100) * 2);
});

test('difficulty names round-trip and nonsense is refused', () => {
  for (const k in PRESETS) assert.equal(goalieId(dialsOf(k)), k);
  assert.equal(goalieId([75, 2, 3, 4, 60, 4]), 'custom-75-2-3-4-60'); assert.deepEqual(dialsOf('custom-75-2-3-4-60'), [75, 2, 3, 4, 60, 4]); // from before patience existed
  assert.equal(goalieId([75, 2, 3, 4, 60, 9]), 'custom-75-2-3-4-60-9'); assert.deepEqual(dialsOf('custom-75-2-3-4-60-9'), [75, 2, 3, 4, 60, 9]);
  for (const bad of ['custom-10-1-1-1-50', 'custom-75-2', 'toString', '']) assert.equal(dialsOf(bad), null);
});

test('a smaller goalie leaves the top of the net open', () => {
  const small = { ...still, size: 0.7 };
  assert.equal(shoot(0, 1.05, 75).result, 'save'); assert.equal(shoot(0, 1.05, 75, LEVELS.beginner, small).result, 'goal');
});

test('points', () => {
  assert.equal(points('save', 3, 30), 0);
  assert.equal(points('goal', 5, 60 * MPH), 360);
  assert.equal(points('goal', 1, null), 100);
});

test('he has several ways to go down, and each covers the ice where the puck is going', () => {
  const r = rng(23), seen = new Set();
  for (let i = 0; i < 500; i++) {
    const stance = setStance(LEVELS.pro, r), s = makeShot(front, r() * 1.6 - 0.8, 0.06, 20 * MPH), plan = planSave(LEVELS.pro, stance, () => front, s, r);
    if (!plan.drop) continue;
    seen.add(plan.style + plan.side); const pose = poseAt(plan, stance, 2);
    for (let x = 0; x <= 0.6; x += 0.05) assert.ok(hitPart(pose, pose.x + plan.side * x, 0.05), `${plan.style} leaves a gap at ${x}`);
  }
  assert.deepEqual([...seen].sort(), ['butterfly-1', 'butterfly1', 'half-1', 'half1', 'kick-1', 'kick1']);
});

test('from the butterfly spot he covers the ice and leaves the top open', () => {
  const p = spotPlace(venue, SPOTS.frontDown), goals = (spot, low) => { const r = rng(31); let n = 0; for (let i = 0; i < 400; i++) { const st = setStance(LEVELS.college, r, SPOTS[spot].down), [x, y] = drawn(p, (r() * 2 - 1) * 0.8, low ? 0.03 + r() * 0.2 : 0.95 + r() * 0.2); n += shoot(x, y, 60, LEVELS.college, st, () => p, r).result === 'goal'; } return n / 400; };
  const table = { standing: { low: goals('front', true), high: goals('front', false) }, butterfly: { low: goals('frontDown', true), high: goals('frontDown', false) } }; console.table(table);
  assert.equal(poseAt(null, setStance(LEVELS.college, rng(1), true), 0).butterfly, 1);
  assert.ok(table.butterfly.low < table.standing.low && table.butterfly.high > table.standing.high);
});

test('full-right goalie mirrors glove and blocker sides cleanly and stops shots symmetrically', () => {
  assert.ok(HANDS_MODE.regular && HANDS_MODE.fullRight && HANDS_MODE.random);
  const reg = setStance(LEVELS.college, () => 0.5, false, 'regular');
  const fr = setStance(LEVELS.college, () => 0.5, false, 'fullRight');
  assert.equal(reg.catchSide, 1); assert.equal(fr.catchSide, -1);
  const pReg = poseAt(null, reg, 0), pFr = poseAt(null, fr, 0);
  near(pFr.glove[0], -pReg.glove[0]); near(pFr.blocker[0], -pReg.blocker[0]);
  near(pFr.bladeA[0], -pReg.bladeA[0]); near(pFr.bladeB[0], -pReg.bladeB[0]);
  // A shot to shooter's left (-0.55) is glove side on full-right, blocker side on regular.
  const leftShot = makeShot(front, -0.55, 0.95, 50 * MPH);
  const planReg = planSave(LEVELS.pro, reg, () => front, leftShot, () => 0.5);
  const planFr = planSave(LEVELS.pro, fr, () => front, leftShot, () => 0.5);
  assert.equal(planReg.hand, 'blocker'); assert.equal(planFr.hand, 'glove');
  // Hands stay attached to arms throughout a full-right save.
  for (let t = 0; t <= 0.8; t += 0.05) {
    const p = poseAt(planFr, fr, t), k = skeleton(p);
    for (const [h, at] of [['glove', gloveHand(p)], ['blocker', p.blocker]]) {
      assert.ok(Math.hypot(k[h].wrist[0] - at[0], k[h].wrist[1] - at[1]) < 0.005, `${h} detached at ${t}`);
    }
  }
});

test('adaptive goalie shades toward repeated shots and ignores scattered ones', () => {
  const base = setStance(LEVELS.college, () => 0.5, false, 'regular');
  const scattered = [{ net: { x: -0.6, y: 0.9 } }, { net: { x: 0.6, y: 0.2 } }, { net: { x: 0, y: 0.6 } }];
  assert.equal(adaptStance(base, scattered, LEVELS.college).reading, undefined);
  const clustered = [{ net: { x: 0.62, y: 0.96 } }, { net: { x: 0.58, y: 0.92 } }, { net: { x: 0.65, y: 1.0 } }, { net: { x: 0.55, y: 0.88 } }];
  const read = adaptStance(base, clustered, LEVELS.pro);
  assert.ok(read.x > base.x + 0.05, 'shifts stance toward shooter right');
  assert.ok(read.gloveY > base.gloveY + 0.03, 'raises glove for high shots');
  assert.equal(read.reading?.text, 'Reading high glove');
  const readFr = adaptStance({ ...base, catchSide: -1 }, clustered, LEVELS.pro);
  assert.equal(readFr.reading?.text, 'Reading high blocker');
});

test('cross-ice one-timer glides pass from the wing while the goalie T-pushes across the crease', () => {
  const play = makeOneTimer(venue, LEVELS.college, 'left', rng(7));
  assert.equal(play.side, 'left');
  const p0 = play.passAt(0), p1 = play.passAt(play.passTime);
  assert.ok(p0.z < p1.z && p1.arrived);
  const g0 = play.at(0), gMid = play.at(play.passTime * 0.6), gEnd = play.at(play.end);
  assert.ok(Math.hypot(gEnd.goalieX - g0.goalieX, gEnd.goalieZ - g0.goalieZ) > 0.4, 'goalie slides across crease');
  assert.ok(gMid.spread > 0.1, `expected open legs while sliding, got ${gMid.spread}`);
  assert.ok(gEnd.spread < 0.05, 'goalie settles once across');
});

test('reboundStance opens a follow-up stance after pad/blocker saves but not glove catches', () => {
  const base = setStance(LEVELS.college, () => 0.5, false, 'regular');
  const downPose = poseAt({ level: LEVELS.college, drop: true, shift: 0.25, style: 'butterfly', side: 1, react: 0 }, base, 0.5);
  assert.equal(reboundStance({ result: 'save', part: 'glove' }, downPose, base), null);
  assert.equal(reboundStance({ result: 'goal' }, downPose, base), null);
  const rb = reboundStance({ result: 'save', part: 'pads' }, downPose, base);
  assert.ok(rb && rb.rebound && rb.down > 0.5 && Math.abs(rb.x - downPose.x) < 1e-6);
});

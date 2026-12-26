// What a player's shots say about them: how they do in each part of the net, and where to work.
// No drawing in here, so it can be unit-tested. x, y: metres in the net's opening, as in sim.js.
import { NET } from './sim.js';

// He catches with his left hand, so his glove is on the shooter's right.
export const ZONES = {
  highBlocker: { label: 'High blocker side', x: -0.62, y: 0.93 }, highGlove: { label: 'High glove side', x: 0.62, y: 0.93 },
  lowBlocker: { label: 'Low blocker side', x: -0.62, y: 0.25 }, five: { label: 'Five-hole', x: 0, y: 0.25 }, lowGlove: { label: 'Low glove side', x: 0.62, y: 0.25 },
};
export const TARGET = { r: 0.27, shots: 10 };
const ENOUGH = 5; // shots before a zone is judged

/** Quick release: up to 100 for getting it away fast (0.4 s or less; nothing after 2 s) and on net, plus 50 for a goal. */
export function releasePoints(seconds, result) {
  if (result !== 'goal' && result !== 'save') return 0;
  return (seconds === null ? 0 : Math.round(100 * Math.max(0, Math.min(1, (2 - seconds) / 1.6)))) + (result === 'goal' ? 50 : 0);
}

export function zoneOf(x, y) {
  if (Math.abs(x) < 0.3 && y < NET.h / 2) return 'five';
  return (y >= NET.h / 2 ? 'high' : 'low') + (x < 0 ? 'Blocker' : 'Glove');
}

export function summarize(shots) {
  const zones = Object.fromEntries(Object.keys(ZONES).map((k) => [k, { goals: 0, shots: 0, parts: {}, mphSum: 0, mphCount: 0, avgMph: null }]));
  const all = { shots: shots.length, goals: 0, onNet: 0, high: 0, wide: 0, missLeft: 0, missRight: 0, posts: 0, blocked: 0 };
  for (const s of shots) {
    if (s.result === 'goal' || s.result === 'save') {
      const z = zones[zoneOf(s.x, s.y)]; z.shots++; all.onNet++;
      if (s.mph) { z.mphSum += s.mph; z.mphCount++; }
      if (s.result === 'goal') { z.goals++; all.goals++; } else z.parts[s.part] = (z.parts[s.part] || 0) + 1;
    } else if (s.result === 'post') all.posts++;
    else if (s.part === 'traffic') all.blocked++;
    else {
      if (s.y > NET.h) all.high++; else all.wide++;
      if (s.x < -NET.halfW) all.missLeft++; else if (s.x > NET.halfW) all.missRight++;
    }
  }
  for (const z of Object.values(zones)) z.avgMph = z.mphCount ? Math.round(z.mphSum / z.mphCount) : null;
  const mph = shots.map((s) => s.mph).filter(Boolean);
  all.average = mph.length ? mph.reduce((a, b) => a + b) / mph.length : null; all.hardest = mph.length ? Math.max(...mph) : null;
  const quick = shots.map((s) => s.release).filter(Number.isFinite); all.release = quick.length ? quick.reduce((a, b) => a + b) / quick.length : null;
  const judged = Object.keys(zones).filter((k) => zones[k].shots >= ENOUGH).sort((a, b) => zones[b].goals / zones[b].shots - zones[a].goals / zones[a].shots);
  const best = judged[0] ?? null, worst = judged.length > 1 ? judged.at(-1) : null;
  return { zones, all, best, worst: worst && zones[worst].goals / zones[worst].shots < zones[best].goals / zones[best].shots ? worst : null };
}

const STOPPED = { glove: 'his glove', blocker: 'his blocker', pads: 'his pads', stick: 'his stick', skate: 'his skate', mask: 'his mask', body: 'his body', arm: 'his arms' };
const tally = (z) => `${z.goals} goal${z.goals === 1 ? '' : 's'} on ${z.shots}`;

/** Plain-language advice, most useful first. */
export function advice({ zones, all, best, worst }) {
  if (all.shots < ENOUGH) return ['Take a few more shots to see where you score and where you get stopped.'];
  const out = [], missed = all.high + all.wide;
  if (worst) {
    const z = zones[worst], [part, n] = Object.entries(z.parts).sort((a, b) => b[1] - a[1])[0] || [];
    out.push(`Work on: ${ZONES[worst].label.toLowerCase()}, ${tally(z)}.${n > 1 && STOPPED[part] ? ` Mostly stopped by ${STOPPED[part]}.` : ''}`);
  }
  if (best && zones[best].goals) out.push(`Best spot: ${ZONES[best].label.toLowerCase()}, ${tally(zones[best])}.`);
  if (missed >= 3 && missed / all.shots > 0.2) {
    const bias = all.high > all.wide * 1.5
      ? ', mostly high'
      : all.wide > all.high * 1.5
        ? (all.missLeft >= 2 && all.missLeft > all.missRight * 1.6 ? ', mostly wide left' : all.missRight >= 2 && all.missRight > all.missLeft * 1.6 ? ', mostly wide right' : ', mostly wide')
        : '';
    out.push(`${Math.round(missed / all.shots * 100)}% miss the net${bias}.`);
  }
  const clocked = Object.keys(zones).filter((k) => zones[k].mphCount >= 3).sort((a, b) => zones[b].avgMph - zones[a].avgMph);
  if (clocked.length >= 2) {
    const fast = clocked[0], slow = clocked.at(-1);
    if (zones[fast].avgMph - zones[slow].avgMph >= 5) out.push(`Hardest shot: ${ZONES[fast].label.toLowerCase()} (${zones[fast].avgMph} mph vs ${zones[slow].avgMph} mph ${ZONES[slow].label.toLowerCase()}).`);
  }
  const untried = Object.keys(zones).filter((k) => !zones[k].shots);
  if (all.shots >= 20 && untried.length) out.push(`Not tried yet: ${untried.map((k) => ZONES[k].label.toLowerCase()).join(', ')}.`);
  return out.length ? out : ['Your goals are spread evenly. Try targets (5) to sharpen your aim.'];
}

/**
 * The one thing to take from a round. list: its shots; where he had a corner to hit, `target` says which and `hit` whether he did.
 * Returns { text, zone: the corner to practise, or null }, or null when nothing stands out.
 */
export function takeaway(list) {
  const count = (some, zone) => { const n = {}; for (const s of some) n[zone(s)] = (n[zone(s)] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0] || [null, 0]; }, name = (k) => ZONES[k].label.toLowerCase();
  const [missed, times] = count(list.filter((s) => s.target && !s.hit), (s) => s.target);
  if (times >= 2) return { text: `You missed the ${name(missed)} ring ${times} times`, zone: missed };
  const free = list.filter((s) => !s.target), { all } = summarize(free), off = all.high + all.wide;
  if (off >= 3 && off / free.length >= 0.4) return { text: `${off} of ${free.length} missed the net${all.high > all.wide * 1.5 ? ', mostly high' : all.wide > all.high * 1.5 ? ', mostly wide' : ''}`, zone: null };
  const at = (s) => zoneOf(s.x, s.y), [stopped, saves] = count(free.filter((s) => s.result === 'save'), at);
  if (saves >= 2) return { text: `He stopped you ${saves} times: ${name(stopped)}`, zone: stopped };
  const [scored, goals] = count(free.filter((s) => s.result === 'goal'), at);
  return goals >= 2 ? { text: `Your best spot: ${name(scored)}, ${goals} goals`, zone: null } : null;
}

/** One entry per day with shots, oldest first. */
export function byDay(shots, days = 10) {
  const out = new Map();
  for (const s of shots) { const d = new Date(s.time).toLocaleDateString('en-CA'); out.set(d, [...(out.get(d) || []), s]); }
  return [...out].slice(-days).map(([day, list]) => { const { all } = summarize(list); return { day, shots: all.shots, goals: all.goals, onNet: all.onNet, average: all.average, hardest: all.hardest }; });
}

/** The next target: never the same twice in a row, and more often where you score less. */
export function nextTarget({ zones }, last, rng = Math.random) {
  const list = Object.keys(ZONES).filter((k) => k !== last).map((k) => [k, zones[k].shots >= ENOUGH ? 1 + 2 * (1 - zones[k].goals / zones[k].shots) : 1.5]);
  let r = rng() * list.reduce((t, [, w]) => t + w, 0);
  for (const [k, w] of list) if ((r -= w) < 0) return k;
  return list.at(-1)[0];
}

/** How a shot at (x, y) did against a target of radius r (default TARGET.r). */
export function judge(zone, x, y, r = TARGET.r) {
  const { x: tx, y: ty } = ZONES[zone], dx = x - tx, dy = y - ty, hit = Math.hypot(dx, dy) <= r, inches = (v) => Math.round(Math.abs(v) / 0.0254);
  const off = [inches(dy) >= 2 && `${inches(dy)} in ${dy > 0 ? 'high' : 'low'}`, inches(dx) >= 2 && `${inches(dx)} in ${dx > 0 ? 'right' : 'left'}`].filter(Boolean);
  return { hit, text: hit ? 'On target' : `${off.join(', ')} of the target` };
}

/** Where a shot went, in words. */
export function describe({ result, part, net: { x, y } }) {
  const inches = (v) => Math.max(1, Math.round(v / 0.0254));
  if (part === 'traffic' || result === 'post') return '';
  if (result === 'miss') {
    const high = y - NET.h, wide = Math.abs(x) - NET.halfW;
    return [high > 0 && `${inches(high)} in high`, wide > 0 && `${inches(wide)} in wide ${x > 0 ? 'right' : 'left'}`].filter(Boolean).join(', ');
  }
  return ZONES[zoneOf(x, y)].label;
}

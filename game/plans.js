// The weekly practice plan: 25 shots built from a player's weak spots, with last time's result to beat.
import { ZONES, summarize } from './feedback.js';

/** Monday, 00:00, of the week `date` is in. */
export function weekOf(date) { const d = new Date(date); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; }

/** This week's steps. Only shots from before this week count, so the plan stays the same until Monday. */
export function makePlan(shots, now = new Date()) {
  const { zones } = summarize(shots.filter((s) => new Date(s.time) < weekOf(now)));
  const rate = (k) => (zones[k].shots >= 5 ? zones[k].goals / zones[k].shots : 0.3); // untested corners rank as average
  const weak = Object.keys(ZONES).sort((a, b) => rate(a) - rate(b)).slice(0, 2);
  return [...weak.map((zone) => ({ drill: 'aim', zone, of: 10, label: ZONES[zone].label, goal: 'hit the ring' })), { drill: 'skate', kind: 'rush', of: 5, label: 'Rush', goal: 'score' }];
}
export const PLAN_SHOTS = 25;

/** Results at the same difficulty and spot. best: this week's. beat: the best of the last week they practised before that. */
export function progress(rounds, goalie, spot, now = new Date()) {
  const weeks = new Map();
  for (const r of rounds) if (r.goalie === goalie && r.spot === spot) { const w = +weekOf(r.time); weeks.set(w, Math.max(weeks.get(w) ?? 0, r.score)); }
  const current = +weekOf(now), earlier = [...weeks].filter(([w]) => w < current).sort((a, b) => a[0] - b[0]);
  return { best: weeks.get(current) ?? null, beat: earlier.at(-1)?.[1] ?? null, weeks: earlier.slice(-5).map(([w, score]) => ({ week: new Date(w), score })) };
}

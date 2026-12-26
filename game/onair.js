// What the monitor page shows: who is shooting, the round they are in and their records, as plain data.
// No drawing in here, so it can be unit-tested. The game sends this over its WebSocket; monitor.js draws it.

export const MODES = {
  free: 'Free shoot', skate: 'Free skate', timed: '60 seconds', shootout: 'Shootout', rush: 'Rush',
  oneTimer: 'One-timer', rebound: 'Rebounds',
  target: 'Targets', corners: '4 Corners', ladder: 'Shrinking target', quick: 'Quick release',
  plan: 'Weekly plan', match: 'Match',
};
export const BESTS = [['free', 'Goal streak'], ['timed', '60 seconds'], ['target', 'Targets'], ['quick', 'Quick release'], ['shootout', 'Shootout'], ['rush', 'Rush']];

const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y) / a.length) : null);
const percent = (part, whole) => (whole ? Math.round(100 * part / whole) : null);

/** The round being played, or null in free shoot. plan: the steps of a practice plan, out of `planShots`. */
export function roundOf(round, mode, { timed = 60, planShots = 25 } = {}) {
  if (!round) return null;
  const { drill, state, of, n, attempt } = round, skating = drill === 'skate' || drill === 'oneTimer';
  const count = state === 'countdown' ? Math.max(1, skating ? Math.ceil(round.left) : Math.floor(round.left)) : null;
  const step = mode === 'plan' && round.steps ? `Step ${round.step + 1} of ${round.steps.length}: ${round.steps[round.step].label}` : null;
  let progress = null, clock = null;
  if (drill === 'timed') clock = state === 'countdown' ? timed : Math.max(0, Math.ceil(round.left));
  else if (drill === 'corners') progress = `Corner ${Math.min(round.hits + 1, 4)} of 4`;
  else if (drill === 'ladder') progress = `Hit ${round.hits}`;
  else if (drill === 'rebound' && Number.isFinite(of)) progress = `Attempt ${Math.min(attempt, of)} of ${of}`;
  else if (mode !== 'match' && Number.isFinite(of)) progress = skating ? `Attempt ${attempt} of ${of}` : `Shot ${Math.min(n + 1, of)} of ${of}`;
  const unit = mode === 'plan' ? `of ${planShots}` : drill === 'corners' ? 'shots' : drill === 'ladder' ? 'hits' : 'pts';
  return { state, count, clock, progress, step, score: round.score, unit, goals: round.goals, shots: round.shots, hits: round.hits, streak: round.streak, final: round.final ?? null };
}

/** This session's shots by one player, oldest first, as the game keeps them. */
export function sessionOf(shots) {
  const goals = shots.filter((q) => q.result === 'goal').length, mph = shots.map((q) => q.mph).filter(Boolean);
  let streak = 0; for (let i = shots.length - 1; i >= 0 && shots[i].result === 'goal'; i--) streak++;
  return {
    shots: shots.length, goals, onnet: goals + shots.filter((q) => q.result === 'save').length, avg: mean(mph), top: mph.length ? Math.round(Math.max(...mph)) : null, streak,
    dots: shots.slice(-40).map(({ x, y, result }) => ({ x, y, result })), recent: shots.slice(-12).map(({ result, mph: m }) => ({ result, mph: m ? Math.round(m) : null })),
  };
}

/** Today's practice leaderboard across every shooter who has taken a shot this session. */
export function leaderboardOf(allShots, playersList = [], lookOf = null) {
  const by = new Map();
  for (const s of allShots || []) {
    const id = s.player ?? 'guest';
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(s);
  }
  const rows = [];
  for (const [id, list] of by) {
    const p = id === 'guest' ? null : playersList.find((q) => q.id === id);
    const goals = list.filter((q) => q.result === 'goal').length;
    const onnet = goals + list.filter((q) => q.result === 'save').length;
    const mph = list.map((q) => q.mph).filter(Boolean);
    let bestStreak = 0, run = 0;
    for (const q of list) { run = q.result === 'goal' ? run + 1 : 0; if (run > bestStreak) bestStreak = run; }
    rows.push({
      id: id === 'guest' ? null : id,
      name: p?.name ?? 'Guest',
      number: p && lookOf ? lookOf(p).number : null,
      shots: list.length, goals, onnet,
      shooting: percent(goals, onnet),
      top: mph.length ? Math.round(Math.max(...mph)) : null,
      avg: mean(mph),
      bestStreak,
    });
  }
  return rows.sort((a, b) => b.goals - a.goals || (b.top ?? 0) - (a.top ?? 0) || (b.shooting ?? -1) - (a.shooting ?? -1) || b.shots - a.shots);
}

/** A player's records. best(mode): their best at their own difficulty from where they shoot, or null. */
export function careerOf(p, best) {
  if (!p) return null;
  return {
    shots: p.shots, goals: p.goals, onnet: p.onnet, shooting: percent(p.goals, p.onnet), hardest: p.hardest ? Math.round(p.hardest) : null,
    matches: p.matches, won: p.won, bests: BESTS.map(([mode, label]) => ({ mode, label, score: best(mode) })),
  };
}

/** What the monitor's controls need to know: everyone who can play, latest first, and how the game is set up. x: the rest, passed on as it is. */
export function controlOf({ list, waiting, recent, here, goalieOf, lookOf, ...x }) {
  const place = (p) => { const i = recent.indexOf(p.id); return i < 0 ? Infinity : i; };
  return {
    ...x, players: [...list].sort((a, b) => (place(a) === place(b) ? a.name.localeCompare(b.name) : place(a) - place(b))).map((p) => ({ id: p.id, name: p.name, picture: p.picture, goalie: goalieOf(p), look: lookOf(p), here: here.includes(p.id) })),
    waiting: waiting.map(({ slug, name, number }) => ({ slug, name, number })),
  };
}

/** A head-to-head, from match.js. */
export function matchOf(match, label) {
  if (!match) return null;
  return {
    label, game: match.game, sudden: match.sudden, winner: match.winner?.name ?? null,
    people: match.people.map((p) => ({ name: p.name, goals: p.goals, marks: p.marks, letters: match.game === 'horse' ? 'HORSE'.slice(0, p.marks.length) : null, out: p.out, on: p === match.current && !match.winner })),
  };
}

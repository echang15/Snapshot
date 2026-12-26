// What the match intro says about two players, and how each one's avatar looks. No drawing, so it can be unit-tested.
export const FACES = 5, SKINS = 5; // the colours are in avatar.js
export const VISORS = { clear: 'Clear', smoke: 'Smoke', gold: 'Gold', none: 'None' };
const NUMBERS = [9, 19, 87, 4, 71, 16, 91, 27, 88, 11];

/** A player's skater. Until they choose, it has their roster number, or one that depends on their id, so two rarely look the same. */
export const lookOf = ({ id = 0, look, number } = {}) => ({ number: number ?? NUMBERS[id % NUMBERS.length], face: id % FACES, skin: 0, visor: 'clear', ...look });

/** Someone already playing on this computer who may be this person on the roster: not linked yet, and the same name or first name. */
export function maybeSame(member, players) {
  const full = member.name.toLowerCase(), first = full.split(' ')[0];
  return players.find((p) => !p.roster && p.name.toLowerCase() === full) ?? players.find((p) => !p.roster && p.name.toLowerCase() === first) ?? null;
}

const percent = (p) => (p.onnet ? Math.round(100 * p.goals / p.onnet) : null);
const STATS = [
  ['Goals', (p) => p.goals, ''], ['Shooting', percent, '%'], ['Hardest shot', (p) => p.hardest && Math.round(p.hardest), ' mph'],
  ['Best shootout', (p) => p.best.shootout[0]?.score, ' pts'], ['Matches won', (p) => (p.matches ? p.won : null), (p) => ` of ${p.matches}`],
];
/** Their career so far, leaving out what they haven't done yet. lead: better than the rival's. */
export function career(p, rival) {
  if (!p.shots && !p.matches) return [];
  return STATS.map(([label, of, unit]) => ({ label, value: of(p), unit: typeof unit === 'string' ? unit : unit(p), lead: (of(p) ?? 0) > (of(rival) ?? 0) })).filter((s) => s.value !== null && s.value !== undefined);
}

/** games: player a's matches against b, oldest first, as the server gives them. */
export function rivalry(games, a, b) {
  const wins = games.filter((g) => g.won).length, losses = games.length - wins, last = games.at(-1);
  const headline = !last ? 'First meeting' : wins === losses ? 'Series tied' : `${wins > losses ? a : b} leads the series`;
  const score = last && last.game === 'duel' ? `, ${Math.max(last.goals, last.against)}\u2013${Math.min(last.goals, last.against)}` : '';
  return { wins, losses, headline, last: last ? `Last time: ${last.won ? a : b} won ${last.game === 'duel' ? 'the shootout' : 'at H-O-R-S-E'}${score}` : '' };
}

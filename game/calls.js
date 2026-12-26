// What the announcer says. Only words in here, so it can be unit-tested; announcer.js does the talking.
const COUNT = ['nothing', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const say = (n) => COUNT[n] ?? String(n);
const many = (n, word) => `${n ? say(n) : 'no'} ${word}${n === 1 ? '' : word === 'match' ? 'es' : 's'}`;
const start = (s) => s[0].toUpperCase() + s.slice(1);
const list = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

/** Surnames where that is clear, as on a broadcast, otherwise the whole name. */
export function shortNames(people) {
  const last = people.map((p) => p.name.trim().split(/\s+/).at(-1));
  return people.map((p, i) => (last.filter((q) => q.toLowerCase() === last[i].toLowerCase()).length > 1 ? p.name : last[i]));
}

/** Someone steps onto the ice. */
export const welcome = (name, number) => `Now on the ice! Number ${number}... ${name}!`;

/** The opening of a two-player match: { title, stars: [[name, numbers] for each], faceoff }. games: a's matches against b, or null. */
export function introduction(people, looks, game, games) {
  const [a, b] = shortNames(people);
  const stars = people.map((p, i) => [`${i ? 'And the challenger, in black!' : 'First up, in green!'} Number ${looks[i].number}... ${p.name}!`, numbers(p)]);
  return { title: `Ladies and gentlemen! ${game === 'horse' ? 'It\'s time for a game of HORSE!' : 'It\'s time for a shootout!'}`, stars, faceoff: `${history(games, a, b)} Let's drop the puck!` };
}
function numbers(p) {
  if (!p.shots && !p.matches) return 'Making a career debut tonight. Let\'s see what they\'ve got!';
  const out = [`${start(many(p.goals, 'career goal'))}.`];
  if (p.hardest) out.push(`${p.hardest >= 70 ? 'And a cannon of a shot, up to' : 'Hardest shot,'} ${Math.round(p.hardest)} miles an hour!`);
  if (p.matches) out.push(p.won ? `Winner of ${many(p.won, 'match')}.` : 'Still hunting for that first win.');
  return out.join(' ');
}
function history(games, a, b) {
  if (!games) return 'Here we go!';
  if (!games.length) return 'These two have never met!';
  const w = games.filter((g) => g.won).length, l = games.length - w;
  return w === l ? `This series is all tied up, at ${say(w)} apiece!` : `${w > l ? a : b} leads the series, ${say(Math.max(w, l))} to ${say(Math.min(w, l))}!`;
}

/** The score, once everyone has shot in a round, or null in between. before: the match as it was before this shot, from snap(). */
export function score(match, before) {
  const all = match.people, names = shortNames(all), name = (p) => names[all.indexOf(p)];
  if (match.game === 'horse') {
    if (match.winner) return `That's the game! ${match.winner.name} wins it!`;
    if (!before.queue || match.queue.length) return null; // the challenge isn't over yet, or was never set
    const hurt = all.filter((p) => p.marks.length);
    return hurt.length ? `${list(hurt.map((p) => `${name(p)} ${p.out ? 'is out' : `has ${[...match.letters(p)].join(', ')}`}`))}.` : 'Everybody\'s still clean!';
  }
  const goals = all.map((p) => p.goals), top = Math.max(...goals);
  if (match.winner) {
    const rest = Math.max(...all.filter((p) => p !== match.winner).map((p) => p.goals));
    return `That'll do it! ${match.winner.name} wins ${before.sudden ? 'it in sudden death' : 'the shootout'}, ${say(top)} to ${say(rest)}!`;
  }
  if (match.round === before.round) return null;
  const lead = all.filter((p) => p.goals === top), when = before.sudden ? 'Still sudden death,' : `After ${many(before.round, 'round')},`;
  const tail = !before.sudden && match.sudden ? ' We\'re going to sudden death!' : before.round === 4 ? ' Last round coming up!' : '';
  if (all.length === 2) return `${when} ${lead.length === 2 ? `${top ? `it's tied at ${say(top)}` : 'still no score'}!` : `${name(lead[0])} leads, ${say(top)} to ${say(Math.min(...goals))}!`}${tail}`;
  return `${when} ${list([...all].sort((p, q) => q.goals - p.goals).map((p) => `${name(p)} ${say(p.goals)}`))}.${tail}`;
}
/** What score() needs to know about a match before a shot. */
export const snap = (m) => ({ round: m.round, sudden: m.sudden, queue: m.queue.length });

/** A record broken in the middle of things. kind: 'hardest' (mph) or 'streak' (goals). */
export const personalBest = (kind, value) => (kind === 'hardest' ? `${value} miles an hour! That's a new personal best!` : `${start(say(value))} goals in a row! That's a new personal best!`);

/** The end of a game played alone. */
export const finalScore = (points, best) => `Final score: ${points} ${points === 1 ? 'point' : 'points'}.${best ? ' That\'s a new personal best!' : ''}`;

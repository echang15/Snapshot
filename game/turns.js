// Whose turn it is: who is shooting today, who comes next, and who played last. No page in here, so it can be unit-tested.
export const HERE = 45 * 60e3; // ms without a shot before someone has probably left
const LATELY = 8; // one row of cards

/** group: [{ id, at }] in shooting order. Someone was picked or took a shot at time `now`; they keep their place in the order. */
export const joined = (group, id, now) => (group.some((g) => g.id === id) ? group.map((g) => (g.id === id ? { id, at: now } : g)) : [...group, { id, at: now }]);

/** Who shoots after `current`, or null if nobody else has been shooting. ids: the players who still exist. */
export function upNext(group, current, ids, now) {
  const at = group.findIndex((g) => g.id === current), order = [...group.slice(at + 1), ...group.slice(0, Math.max(0, at))];
  return order.find((g) => g.id !== current && ids.includes(g.id) && now - g.at < HERE)?.id ?? null;
}

/** The latest players' ids, newest first. */
export const lately = (ids, id) => [id, ...ids.filter((q) => q !== id)].slice(0, LATELY);

/** Splits the cards into those who played lately, newest first, and everyone else in the order they came. */
export function byRecent(cards, ids) {
  const recent = ids.map((id) => cards.find((c) => c.id === id)).filter(Boolean); return { recent, rest: cards.filter((c) => !recent.includes(c)) };
}

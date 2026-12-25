// Head-to-head games: whose turn it is, the score and who has won. No drawing, so it can be unit-tested.
import { ZONES } from './feedback.js';

export const GAMES = {
  duel: { label: 'Shootout', about: 'Five shootout attempts each, taking turns. Most goals wins; if it\'s tied, sudden death.' },
  horse: { label: 'H-O-R-S-E', about: 'Call a corner and hit its ring. Everyone else must hit it too, or take a letter. Five letters and you\'re out.' },
};
const TRIES = 5, WORD = 'HORSE', CORNERS = Object.keys(ZONES);

export class Match {
  /** people: [{id, name}] in shooting order, two or more. */
  constructor(game, people) {
    this.game = game; this.people = people.map(({ id, name }) => ({ id, name, goals: 0, taken: 0, marks: [], out: false }));
    this.at = 0; this.winner = null; this.round = 1; // duel: every person still in shoots once per round
    this.setter = 0; this.queue = []; this.zone = CORNERS[Math.random() * CORNERS.length | 0]; // horse: queue is who still has to match the shot
  }

  get current() { return this.people[this.at]; }
  /** In H-O-R-S-E, whether this shot sets the challenge, so the shooter may pick the corner. */
  get calling() { return this.game === 'horse' && !this.queue.length && !this.winner; }
  get sudden() { return this.game === 'duel' && this.round > TRIES; }
  callNext() { if (this.calling) this.zone = CORNERS[(CORNERS.indexOf(this.zone) + 1) % CORNERS.length]; }
  letters(p) { return WORD.slice(0, p.marks.length); }

  /** The current shooter's attempt is over. won: a goal, or in H-O-R-S-E a hit. Returns what happened, in words. */
  play(won) {
    const p = this.current; p.taken++; p.goals += won ? 1 : 0;
    return this.game === 'duel' ? this.duel(p, won) : this.horse(p, won);
  }

  next(from) { // the next person still in
    let i = from; do i = (i + 1) % this.people.length; while (this.people[i].out); return i;
  }

  duel(p, won) {
    p.marks.push(won); const said = `${p.name} ${won ? 'scores' : 'is stopped'}`, still = this.people.filter((q) => !q.out);
    if (!this.sudden) { // nobody can catch up any more
      const lead = still.find((a) => still.every((b) => a === b || a.goals > b.goals + TRIES - b.taken));
      if (lead) { this.winner = lead; return said; }
    }
    const last = still.at(-1) === p;
    if (last) {
      if (this.round >= TRIES) {
        const top = Math.max(...still.map((q) => q.goals)), best = still.filter((q) => q.goals === top);
        if (best.length === 1) { this.winner = best[0]; return said; }
        for (const q of still) q.out = q.goals < top;
      }
      this.round++; this.at = this.people.findIndex((q) => !q.out);
      return this.round === TRIES + 1 ? `${said}. Tied: sudden death` : said;
    }
    this.at = this.next(this.at); return said;
  }

  horse(p, won) {
    if (!this.queue.length) {
      if (!won) { this.setter = this.at = this.next(this.at); return `${p.name} misses. ${this.current.name} calls the next one`; }
      for (let i = this.next(this.at); i !== this.at; i = this.next(i)) this.queue.push(i);
      this.at = this.queue[0]; return `${p.name} hits it. ${this.current.name} must match`;
    }
    let said = `${p.name} matches it`;
    if (!won) {
      p.marks.push(true); p.out = p.marks.length === WORD.length; said = p.out ? `${p.name} is out` : `${p.name} gets ${'AEFHILMNORSX'.includes(WORD[p.marks.length - 1]) ? 'an' : 'a'} ${WORD[p.marks.length - 1]}`;
      const still = this.people.filter((q) => !q.out); if (still.length === 1) { this.winner = still[0]; return said; }
    }
    this.queue.shift(); this.at = this.queue[0] ?? this.setter;
    return `${said}. ${this.current.name} ${this.queue.length ? 'must match' : 'calls the next one'}`;
  }
}

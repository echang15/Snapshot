// Keeps the picture smooth: draws fewer pixels when the computer can't keep up, and tries more again once it can.
// No drawing in here, so it can be unit-tested.

const SLOW = 24, STEP = 0.8;      // ms a frame before it counts as slow. How much of the detail is left after a step down
const FIRST = 8, LONGEST = 240;   // s of smooth running before trying more detail; it waits twice as long after each try that fails
const TRIAL = 6;                  // s in which a slow spell means the last step up was too much

export class Pace {
  constructor() { this.start(); }

  /** From full detail again, after the settings or the effects change. */
  start() { this.detail = 1; this.slow = 0; this.good = 0; this.wait = FIRST; this.since = Infinity; }

  /** One frame that took `took` ms. least: the lowest detail allowed. calm: nothing is happening, so a step up won't be noticed. Returns whether the detail changed. */
  frame(took, least, calm) {
    if (took >= 250) return false; // a hidden tab, not slow drawing
    const s = took / 1000; this.since += s; this.slow = Math.max(0, this.slow + (took > SLOW ? 1 : -1));
    this.good = this.slow > 8 ? 0 : this.good + s;
    if (this.slow > (this.since < TRIAL ? 30 : 90) && this.detail > least) {
      if (this.since < TRIAL) this.wait = Math.min(LONGEST, this.wait * 2);
      this.detail = Math.max(least, this.detail * STEP); this.slow = this.good = 0; this.since = Infinity; return true;
    }
    if (this.detail < 1 && this.good > this.wait && calm) { this.detail = Math.min(1, this.detail / STEP); this.slow = this.good = 0; this.since = 0; return true; }
    return false;
  }
}

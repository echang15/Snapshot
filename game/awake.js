// Keeps the screen from dimming or sleeping while someone is playing. Nobody touches the mouse while they shoot.

/** Lets go again after `minutes` without a shot or a key, so a projector isn't left on all night. */
export class Awake {
  constructor(minutes = 60, nav = navigator, doc = document) {
    Object.assign(this, { limit: minutes * 60e3, nav, doc, lock: null, asking: false, used: Date.now() });
    doc.addEventListener('visibilitychange', () => this.check()); // the browser lets go whenever the window is hidden
    setInterval(() => this.check(), 20e3).unref?.(); this.check();
  }

  get on() { return !!this.lock && !this.lock.released; }
  /** Someone is here. */
  touch() { this.used = Date.now(); if (!this.on) this.check(); }

  async check() {
    const want = Date.now() - this.used < this.limit && this.doc.visibilityState === 'visible';
    if (!want) { this.lock?.release(); this.lock = null; return; }
    if (this.on || this.asking || !this.nav.wakeLock) return;
    this.asking = true;
    try { this.lock = await this.nav.wakeLock.request('screen'); } catch { this.lock = null; } // e.g. the battery is low
    this.asking = false;
  }
}

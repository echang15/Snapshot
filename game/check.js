// The pre-game check: is everything ready for real pucks? A list with green, amber or red marks, then one test shot,
// with a cross where the tracker thinks it landed.

const FT = 0.3048, MPH = 0.44704, $ = (id) => document.getElementById(id);
const el = (tag, set = {}, ...kids) => { const e = Object.assign(document.createElement(tag), set); e.append(...kids); return e; };
const NAMES = { tarp: 'Tarp camera', side: 'Side camera', stick: 'Stick camera' };

/** What to show, from the server's /api/setup and the game itself. mark: good, warn or bad. fix: what its button does. */
export function checks(server, { full, lined, fits, sound, awake }) {
  const out = [], add = (id, mark, name, text, fix) => out.push({ id, mark, name, text, fix });
  if (!server) add('cameras', 'warn', 'Cameras', 'Checking...');
  else {
    const on = server.source === 'cameras';
    if (!on) add('cameras', 'bad', 'Cameras', server.source === 'mouse' ? 'Off: this is mouse mode' : 'Not live: this is a demo or a recording', server.source === 'mouse' ? ['cameras', 'Turn on'] : undefined);
    for (const [k, name] of Object.entries(NAMES)) {
      const c = server.cameras[k], h = server.health?.[k]; if (!c?.enabled) continue;
      if (on && h?.state === 'lost') add(k, 'bad', name, h.text);
      else if (c.calibrated !== 'yes') add(k, 'bad', name, c.calibrated === 'stale' ? 'Calibrate it again: the room\'s measurements changed' : 'Not calibrated yet', ['setup', 'Open setup']);
      else if (!on) add(k, 'warn', name, 'Calibrated, not running');
      else if (!h || h.state === 'starting') add(k, 'warn', name, 'Starting...');
      else add(k, h.state === 'ok' ? 'good' : 'warn', name, h.text ?? `${h.fps} frames a second, calibrated`);
    }
  }
  if (!full) add('picture', 'bad', 'Picture', 'Not full screen, so it won\'t land on the tarp\'s marks', ['full', 'Full screen']);
  else if (!lined) add('picture', 'warn', 'Picture', 'Never lined up with the tarp\'s marks', ['align', 'Line up']);
  else if (!fits) add('picture', 'bad', 'Picture', 'Was lined up on a different screen', ['align', 'Line up']);
  else add('picture', 'good', 'Picture', 'Lined up on this screen. Do its corners touch the marks?', ['align', 'Line up']);
  if (sound === 'on') add('sound', 'good', 'Sound', 'On', ['beep', 'Play a sound']);
  else add('sound', 'warn', 'Sound', sound === 'muted' ? 'Muted' : 'The browser is waiting for a key press', [sound === 'muted' ? 'unmute' : 'beep', sound === 'muted' ? 'Turn on' : 'Play a sound']);
  add('awake', awake ? 'good' : 'warn', 'Screen', awake ? 'Stays on while you play' : 'This computer may dim or sleep. Check its power settings');
  return out;
}

/** Where a shot landed, in words. x: metres right of the picture's middle, y: above the floor. */
export function landing({ x, y, speed }) {
  const ft = (v) => (Math.abs(v) / FT).toFixed(1), side = Math.abs(x) < 0.03 ? 'in the middle' : `${ft(x)} ft ${x < 0 ? 'left' : 'right'} of the middle`;
  return `${side}, ${ft(Math.max(0, y))} ft up, ${speed ? `${Math.round(speed / MPH)} mph` : 'but its speed couldn\'t be measured'}`;
}

export class Check {
  /** local(): the game's side of `checks`. setup(path, body): asks the server. fixes: {name: function}. place(x, y): where that is on the picture, as shares of it. */
  constructor({ local, setup, fixes, place }) {
    Object.assign(this, { local, setup, fixes, place, testing: false, server: null, error: '', shot: null, verdict: null, drawn: '' });
    this.fixes.cameras = () => this.turnOn();
  }

  get isOpen() { return !$('check').hidden; }
  open() { Object.assign(this, { server: null, error: '', shot: null, verdict: null, drawn: '' }); $('check').hidden = false; this.draw(); this.look(); this.timer = setInterval(() => this.look(), 1000); $('checktest').focus({ focusVisible: true }); }
  /** Closed, by whatever means. */
  stop() { clearInterval(this.timer); this.test(false); }

  async look() {
    if (this.busy) return;
    try { const s = await this.setup(''); if (this.busy) return; this.server = s; } catch (e) { this.error = e.message; }
    if (this.isOpen) this.draw();
  }
  async turnOn() {
    this.busy = true; this.error = 'Starting the cameras...'; this.draw();
    try { this.server = await this.setup('/source', { source: 'cameras' }); this.error = ''; } catch (e) { this.error = e.message; }
    this.busy = false; if (this.isOpen) this.draw();
  }

  draw() {
    const rows = checks(this.server, this.local()), now = JSON.stringify([rows, this.error, this.verdict]); if (now === this.drawn) return; this.drawn = now;
    const held = document.activeElement?.closest?.('#checks') && document.activeElement.dataset.fix;
    rows.push({ id: 'shot', mark: { yes: 'good', no: 'bad' }[this.verdict] ?? 'warn', name: 'Test shot', text: { yes: this.shot?.speed ? 'Lands where it should' : 'Lands where it should, but without a speed. See Tuning in the README', no: 'Off. If only the projector moved, line up the picture. If the camera moved, calibrate it again' }[this.verdict] ?? 'Not taken yet' });
    if (this.verdict === 'yes' && !this.shot?.speed) rows.at(-1).mark = 'warn';
    $('checks').replaceChildren(...rows.map((r) => {
      const li = el('li', { className: r.mark }, el('i', { ariaLabel: { good: 'Ready', warn: 'Look at this', bad: 'Not ready' }[r.mark], role: 'img' }), el('b', { textContent: r.name }), el('span', { textContent: r.text }));
      if (r.fix) { const b = el('button', { textContent: r.fix[1] }); b.dataset.fix = `${r.id}-${r.fix[0]}`; b.addEventListener('click', () => { this.fixes[r.fix[0]](); if (this.isOpen) this.draw(); }); li.append(b); }
      return li;
    }));
    if (held) $('checks').querySelector(`[data-fix="${held}"]`)?.focus({ focusVisible: true });
    const bad = rows.filter((r) => r.mark === 'bad').length, warn = rows.filter((r) => r.mark === 'warn').length;
    $('checksay').textContent = this.error || (bad ? `${bad} ${bad > 1 ? 'things need' : 'thing needs'} fixing first.` : warn ? 'Playable. Look at the amber ones.' : 'All set. Have a good session!');
  }

  /** Clears the list away so the picture can be shot at. */
  test(on) {
    this.testing = on; $('check').classList.toggle('test', on); $('landed').hidden = true; if (!on) return;
    this.shot = null; this.ask('Shoot one puck anywhere at the picture.');
  }
  ask(text) {
    $('checkask').textContent = text; $('checkyes').hidden = $('checkno').hidden = !this.shot; $('checkagain').hidden = !this.shot; $('checkback').hidden = !!this.shot;
    (this.shot ? $('checkyes') : $('checkback')).focus({ focusVisible: true });
  }
  /** A shot came in during the test. */
  landed(shot) {
    this.shot = shot; const [u, v] = this.place(shot.x, shot.y), mark = $('landed'); mark.style.left = `${u * 100}%`; mark.style.top = `${v * 100}%`; mark.hidden = false;
    this.ask(`Seen ${landing(shot)}. Is the cross where the puck hit?`);
  }
  unseen() { this.ask('The side camera saw a shot, but the tarp camera didn\'t see it land. Try again.'); }
  answer(v) { this.verdict = v; this.test(false); this.draw(); $('checktest').focus({ focusVisible: true }); }
}

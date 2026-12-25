// Who is shooting, their saved records, and the players screen.
import { levelFor, SPOTS, RUSHES } from './sim.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const setupName = (b) => `${levelFor(b.goalie).label}, ${SPOTS[b.spot].label.toLowerCase()}`;

async function api(method, path, body) {
  const r = await fetch('/api/players' + path, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'The server had a problem');
  return data;
}

export class Players {
  /** onChange runs when a different player steps up. spot() gives the current spot, goalieOf(player) that player's difficulty. */
  constructor({ onChange, onNotice, spot, goalieOf, onDifficulty, onRemove }) {
    Object.assign(this, { onChange, onNotice, spot, goalieOf, onDifficulty, onRemove, list: [], current: null, source: 'mouse', arming: null });
    $('add').addEventListener('submit', (e) => { e.preventDefault(); this.add($('name').value); });
    $('close').addEventListener('click', () => this.close());
  }

  get isOpen() { return !$('players').hidden; }

  async load(source) {
    this.source = source;
    try { this.list = await api('GET', `?source=${source}`); } catch (e) { return this.onNotice(e.message, true); }
    const saved = this.current?.id ?? +localStorage.getItem('snapshot.player');
    this.select(this.list.find((p) => p.id === saved) || null);
    if (this.isOpen) this.draw();
  }

  select(player) {
    const changed = player?.id !== this.current?.id;
    this.current = player;
    localStorage.setItem('snapshot.player', player?.id ?? '');
    $('player').textContent = player ? player.name : 'Guest';
    this.showBests();
    if (changed) this.onChange(player);
  }

  next() {
    if (!this.list.length) return this.open();
    this.select(this.list[(this.list.findIndex((p) => p.id === this.current?.id) + 1) % this.list.length]);
  }

  /** Their best at their own difficulty, from the current spot. */
  best(player, mode) {
    const goalie = this.goalieOf(player), spot = mode in RUSHES ? 'rush' : this.spot();
    return player.best[mode].find((b) => b.goalie === goalie && b.spot === spot)?.score ?? null;
  }

  showBests() {
    const p = this.current;
    $('besthard').textContent = p?.hardest ? Math.round(p.hardest) + ' mph' : '--';
    for (const [id, mode] of [['beststreak', 'free'], ['bestround', 'timed'], ['bestshootout', 'shootout'], ['bestrush', 'rush'], ['besttarget', 'target'], ['bestquick', 'quick']]) $(id).textContent = (p && this.best(p, mode)) ?? '--';
  }

  /** Saves a shot or round for `player`. Resolves to {before, after}, or null for a guest. */
  async save(player, kind, data) {
    if (!player) return null;
    try {
      const after = await api('POST', `/${player.id}/${kind}`, data);
      if (data.source !== this.source) return null; // e.g. a mouse click while the cameras are on
      const i = this.list.findIndex((p) => p.id === after.id), before = this.list[i];
      if (i < 0) return null;
      this.list[i] = after;
      if (this.current?.id === after.id) { this.current = after; this.showBests(); }
      if (this.isOpen) this.draw();
      return { before, after };
    } catch (e) { this.onNotice(`Not saved: ${e.message}`, true); return null; }
  }

  /** Every shot saved for the current player, oldest first. */
  history() { return api('GET', `/${this.current.id}/shots?source=${this.source}`); }

  /** The current player's finished rounds of one kind, oldest first. */
  rounds(mode) { return api('GET', `/${this.current.id}/rounds?source=${this.source}&mode=${mode}`); }

  async add(name) {
    try {
      const p = await api('POST', '', { name });
      $('name').value = ''; $('error').textContent = '';
      await this.load(this.source);
      this.select(this.list.find((q) => q.id === p.id)); this.draw();
    } catch (e) { $('error').textContent = e.message; }
  }

  async remove(player) {
    if (this.arming !== player.id) { this.arming = player.id; return this.draw(); } // first click asks, second removes
    this.arming = null;
    try { await api('DELETE', `/${player.id}`); this.onRemove(player); await this.load(this.source); } catch (e) { $('error').textContent = e.message; }
    this.draw();
  }

  open() { this.arming = null; $('error').textContent = ''; $('players').hidden = false; this.draw(); if (!this.list.length) $('name').focus(); }
  close() { $('players').hidden = true; document.activeElement?.blur(); }

  draw() {
    const body = $('rows');
    $('here').textContent = SPOTS[this.spot()].label;
    $('kind').textContent = 'Scores are at each player\'s own difficulty. ' + { camera: '', mouse: 'Mouse play is scored separately from real shots.', synthetic: 'Demo shots are scored separately from real shots.', replay: 'Replayed clips are scored separately from live shots.' }[this.source];
    $('empty').hidden = this.list.length > 0; $('table').hidden = !this.list.length;
    const top = (f) => Math.max(0, ...this.list.map((p) => f(p) || 0));
    const cols = [(p) => p.hardest && Math.round(p.hardest), (p) => this.best(p, 'free'), (p) => this.best(p, 'timed'), (p) => this.best(p, 'target'), (p) => this.best(p, 'quick'), (p) => this.best(p, 'shootout'), (p) => this.best(p, 'rush')];
    const leads = cols.map(top);
    body.replaceChildren(...[...this.list].sort((a, b) => (this.best(b, 'timed') || 0) - (this.best(a, 'timed') || 0)).map((p) => {
      const tr = el('tr'), pick = el('button', p.name, 'pick'); if (p.id === this.current?.id) tr.className = 'on';
      pick.addEventListener('click', () => { this.select(p); this.close(); });
      const who = el('td'); who.append(pick); tr.append(who);
      const how = el('td'), set = el('button', levelFor(this.goalieOf(p)).label); set.title = 'Change difficulty'; set.addEventListener('click', () => { this.select(p); this.close(); this.onDifficulty(); }); how.append(set); tr.append(how);
      cols.forEach((f, i) => { const v = f(p), td = el('td', v ? `${v}${i ? '' : ' mph'}` : '--', v && v === leads[i] ? 'lead' : ''); tr.append(td); });
      const any = p.best.timed[0], all = el('td', any ? any.score : '--'); if (any) all.append(el('small', setupName(any))); tr.append(all, el('td', p.matches ? `${p.won} of ${p.matches}` : '--'));
      const act = el('td'), rm = el('button', this.arming === p.id ? 'Delete player and history?' : 'Remove', 'remove'); rm.addEventListener('click', () => this.remove(p)); act.append(rm); tr.append(act);
      return tr;
    }));
  }
}

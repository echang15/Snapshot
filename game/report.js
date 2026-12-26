// The "My shots" screen: where you score, where you get stopped, and how you are coming along.
import { ZONES, summarize, advice, byDay } from './feedback.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const svg = (tag, set, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in set) e.setAttribute(k, set[k]); if (text !== undefined) e.textContent = text; return e; };
const BOX = { highBlocker: [0, 0, 150, 98], highGlove: [150, 0, 150, 98], lowBlocker: [0, 98, 100, 98], five: [100, 98, 100, 98], lowGlove: [200, 98, 100, 98] };
const RANGES = { session: 'This session', month: 'Last 30 days', all: 'All time' };
const percent = (a, b) => (b ? `${Math.round(a / b * 100)}%` : '--');

/** Semi-transparent goalie silhouette in ready stance inside a w x h net SVG. cs: 1 regular, -1 full right. */
export function goalieSilhouette(w, h, cs = 1) {
  const g = svg('g', { class: 'silhouette', 'aria-hidden': 'true' });
  const X = (nx) => w / 2 + nx * (w / 1.8288), Y = (ny) => h - ny * (h / 1.2192);
  // Pads
  g.append(svg('path', { d: `M${X(-0.22)} ${Y(0.58)} L${X(-0.10)} ${Y(0.58)} L${X(-0.16)} ${Y(0.02)} L${X(-0.34)} ${Y(0.02)} Z` }));
  g.append(svg('path', { d: `M${X(0.10)} ${Y(0.58)} L${X(0.22)} ${Y(0.58)} L${X(0.34)} ${Y(0.02)} L${X(0.16)} ${Y(0.02)} Z` }));
  // Torso & shoulders
  g.append(svg('path', { d: `M${X(-0.24)} ${Y(0.95)} Q${X(0)} ${Y(1.01)} ${X(0.24)} ${Y(0.95)} L${X(0.19)} ${Y(0.58)} L${X(-0.19)} ${Y(0.58)} Z` }));
  // Mask
  g.append(svg('ellipse', { cx: X(0), cy: Y(1.09), rx: w * 0.056, ry: h * 0.095 }));
  // Glove (catching hand) & blocker + stick paddle/blade
  g.append(svg('ellipse', { cx: X(cs * 0.44), cy: Y(0.75), rx: w * 0.075, ry: h * 0.105 }));
  g.append(svg('rect', { x: X(-cs * 0.41) - w * 0.048, y: Y(0.78), width: w * 0.096, height: h * 0.16, rx: 4 }));
  g.append(svg('path', { d: `M${X(-cs * 0.39)} ${Y(0.64)} L${X(-cs * 0.16)} ${Y(0.05)} L${X(cs * 0.17)} ${Y(0.05)}`, fill: 'none', 'stroke-width': 4, 'stroke-linecap': 'round' }));
  return g;
}

export class Report {
  /** session(): this session's shots for the current player. history(): resolves to all their saved ones, or null for a guest. */
  constructor({ session, history, name, catchSide = () => 1 }) {
    Object.assign(this, { session, history, name, catchSide, range: 'all', saved: null });
    for (const [id, label] of Object.entries(RANGES)) { const b = el('button', label); b.dataset.id = id; b.addEventListener('click', () => { this.range = id; this.draw(); }); $('ranges').append(b); }
  }

  async open() {
    $('report').hidden = false; $('rwho').textContent = this.name(); this.saved = null; this.failed = ''; this.draw();
    try { this.saved = await this.history(); } catch (e) { this.failed = e.message; }
    if (!$('report').hidden) this.draw();
  }

  draw() {
    const guest = !this.saved, since = Date.now() - 30 * 864e5;
    const shots = guest || this.range === 'session' ? this.session() : this.range === 'month' ? this.saved.filter((s) => Date.parse(s.time) > since) : this.saved;
    for (const b of $('ranges').children) { b.setAttribute('aria-pressed', b.dataset.id === (guest ? 'session' : this.range)); b.disabled = guest && b.dataset.id !== 'session'; }
    const s = summarize(shots), { all } = s;
    $('totals').replaceChildren(...[['Shots', all.shots], ['Goals', all.goals], ['On net', percent(all.onNet, all.shots)], ['Average', all.average ? `${Math.round(all.average)} mph` : '--'], ['Hardest', all.hardest ? `${Math.round(all.hardest)} mph` : '--'], ...(all.release ? [['Average release', `${all.release.toFixed(2)} s`]] : [])].map(([k, v]) => { const d = el('div'); d.append(el('b', v), el('small', k)); return d; }));
    const net = $('netmap'); net.replaceChildren();
    for (const [k, [x, y, w, h]] of Object.entries(BOX)) {
      const z = s.zones[k], rate = z.shots ? z.goals / z.shots : 0, g = svg('g', {});
      const stops = Object.entries(z.parts).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ${n}`).join(', ');
      g.append(svg('title', {}, `${ZONES[k].label}: ${z.goals} goals on ${z.shots} shots${z.avgMph ? `, avg ${z.avgMph} mph` : ''}${stops ? `. Saves: ${stops}` : ''}`));
      g.append(svg('rect', { x: x + 1.5, y: y + 1.5, width: w - 3, height: h - 3, rx: 3, fill: '#2fa866', 'fill-opacity': z.shots ? 0.12 + 0.75 * rate : 0.04 }));
      net.append(g);
    }
    net.append(goalieSilhouette(300, 196, this.catchSide()));
    for (const [k, [x, y, w, h]] of Object.entries(BOX)) {
      const z = s.zones[k], g = svg('g', {});
      g.append(
        svg('text', { x: x + w / 2, y: y + 14, class: 'zone' }, ZONES[k].label.replace(' side', '')),
        svg('text', { x: x + w / 2, y: y + h / 2 - 2, class: 'rate' }, z.shots ? percent(z.goals, z.shots) : '--'),
        svg('text', { x: x + w / 2, y: y + h / 2 + 14 }, z.shots ? `${z.goals} of ${z.shots}` : 'no shots'),
      );
      if (z.avgMph) g.append(svg('text', { x: x + w / 2, y: y + h - 8, class: 'mph' }, `${z.avgMph} mph`));
      net.append(g);
    }
    net.append(svg('path', { d: 'M-3 197V-3H303V197', class: 'frame' }));
    $('advice').replaceChildren(...(this.failed ? [`Saved shots couldn't be loaded: ${this.failed}`] : advice(s)).map((t) => el('li', t)));
    const days = byDay(shots); $('days').hidden = !days.length;
    $('dayrows').replaceChildren(...days.reverse().map((d) => {
      const tr = el('tr'), bar = el('td', undefined, 'bar'), fill = el('i'), rate = d.onNet ? d.goals / d.onNet : 0; fill.style.width = `${rate * 70}%`; bar.append(fill, el('span', percent(d.goals, d.onNet)));
      tr.append(el('td', new Date(d.day + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })), el('td', d.shots), el('td', percent(d.onNet, d.shots)), bar, el('td', d.average ? Math.round(d.average) : '--'), el('td', d.hardest ? Math.round(d.hardest) : '--')); return tr;
    }));
  }
}

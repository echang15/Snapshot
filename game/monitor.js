// The monitor page: a TV-style picture of who is shooting, their round and their records, for a second screen.
// The game sends what is happening (see onair.js); this draws it. The Manage panel (manage.js) sends back what to do.
import { manager } from './manage.js';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const SVG = 'http://www.w3.org/2000/svg', svg = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const dash = (v, unit = '') => (v === null || v === undefined ? '--' : v + unit);
const SOURCES = { mouse: 'Mouse', synthetic: 'Demo', replay: 'Replayed clip', camera: '' };
const LETTER = { goal: 'G', save: 'S', post: 'P', miss: 'M' };

let was = null; // the state drawn last, to see what changed

// ---- Fit the 1920 x 1080 frame to the window; click or F for full screen; hide the mouse when it rests
const fit = () => document.documentElement.style.setProperty('--k', Math.min(innerWidth / 1920, innerHeight / 1080));
addEventListener('resize', fit); fit();
const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
addEventListener('click', (e) => { if (!e.target.closest('#manage, #managebutton') && $('manage').hidden) full(); });
addEventListener('keydown', (e) => {
  if (e.target.matches('input, select') && e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase(); if (k === 'f') full(); else if (k === 'm') controls.toggle(); else if (k === 'escape') controls.toggle(false);
});
let idle; addEventListener('mousemove', () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2000); });
const tick = () => { $('time').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }; tick(); setInterval(tick, 5000);

/** Restarts a CSS animation on an element by toggling its class. */
function replay(e, cls) { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); }

function drawShooter(p) {
  const words = p.name.trim().split(/\s+/), last = words.length > 1 ? words.pop() : words[0], first = words.length && last !== words[0] ? words.join(' ') : '';
  $('firstname').textContent = first; $('lastname').textContent = last; $('lastname').style.setProperty('--long', Math.max(...last.split('-').map((w) => w.length)));
  $('number').textContent = p.number === null ? '' : `#${p.number}`; $('bignumber').textContent = p.number ?? '';
  $('face').hidden = !p.picture; if (p.picture && !$('face').src.endsWith(p.picture)) $('face').src = p.picture;
  $('bignumber').hidden = !!p.picture; $('level').textContent = p.level; $('where').textContent = p.where || '--';
}

function drawRound(s) {
  const r = s.round, m = s.match, sess = s.session;
  $('roundtitle').textContent = m ? m.label : r ? 'This round' : 'Free shoot';
  $('step').textContent = r?.step || (m?.sudden ? 'Sudden death' : '');
  $('count').hidden = !(r?.state === 'countdown' && !m);
  if (!$('count').hidden) { const b = $('count').querySelector('b'); if (b.textContent !== String(r.count)) { b.textContent = r.count; replay(b, 'go'); } }
  $('final').hidden = !(r?.state === 'over' && !m);
  $('main').hidden = !!m; $('vs').hidden = !m;
  if (m) drawMatch(m);
  else {
    // In free shoot the big number is the run of goals; in a round, its score.
    const score = r ? r.score : sess.streak, b = $('score').querySelector('b');
    if (b.textContent !== String(score)) { b.textContent = score; if (was) replay($('score'), 'pop'); }
    $('score').querySelector('small').textContent = r ? r.unit : sess.streak === 1 ? 'goal in a row' : 'in a row';
    const clock = $('clock'), timed = r?.clock !== null && r?.clock !== undefined;
    clock.hidden = !r || (!timed && !r.progress);
    clock.classList.toggle('hurry', timed && r.state === 'running' && r.clock <= 10);
    if (r) { const [, what, at, of] = timed ? [] : r.progress.match(/^(\w+) (\d+) of (\d+)$/) || []; clock.querySelector('b').textContent = timed ? `0:${String(r.clock).padStart(2, '0')}` : `${at}/${of}`; clock.querySelector('small').textContent = timed ? 'left' : what; }
  }
  const t = r ? [['Goals', r.goals], ['Shots', r.shots]] : [['Goals', sess.goals], ['Shots', sess.shots]];
  if (r && r.hits !== r.goals && (s.mode === 'target' || s.mode === 'quick' || s.mode === 'plan')) t.push(['Hits', r.hits]);
  const streak = r ? r.streak : 0;
  $('tally').replaceChildren(...t.map(([k, v]) => { const d = el('span'); d.append(el('b', '', v), k); return d; }));
  if (streak >= 2) { const d = el('span', 'hot'); d.append(el('b', '', streak), 'in a row'); $('tally').append(d); }
  $('tally').hidden = !!m;
  $('note').textContent = m?.winner ? `${m.winner} wins!` : r?.final || (s.replay ? 'Replay' : s.intro ? 'Match introduction' : '');
}

function drawMatch(m) {
  $('vs').replaceChildren(...m.people.map((p) => {
    const row = el('div', `row${p.on ? ' on' : ''}${p.out ? ' out' : ''}${m.winner === p.name ? ' won' : ''}`), marks = el('div', 'marks');
    if (m.game === 'horse') marks.append(...[...'HORSE'].map((c, i) => el('span', i < p.letters.length ? 'letter' : '', i < p.letters.length ? c : '·')));
    else marks.append(...p.marks.slice(-5).map((g) => el('i', g ? 'g' : 's')));
    row.append(el('div', 'who', p.name), el('div', 'goals', m.game === 'duel' ? p.goals : ''), marks); return row;
  }));
}

function drawLast(l, fresh) {
  const box = $('last'); box.className = l.kind || '';
  $('lasttext').textContent = l.text || 'Ready'; $('lastdetail').textContent = l.detail || ''; $('lastmph').querySelector('b').textContent = dash(l.mph);
  if (fresh) replay(box, 'flash');
}

function drawNet(s, fresh) {
  const { halfW, h } = s.net, W = 360, k = W / (2 * halfW), H = h * k, X = (x) => W / 2 + x * k, Y = (y) => H - y * k, n = $('net');
  const parts = [svg('line', { class: 'ice', x1: -12, y1: H, x2: W + 12, y2: H })];
  for (let i = 1; i < 8; i++) parts.push(svg('line', { class: 'mesh', x1: (W * i) / 8, y1: 0, x2: (W * i) / 8, y2: H }));
  for (let i = 1; i < 5; i++) parts.push(svg('line', { class: 'mesh', x1: 0, y1: (H * i) / 5, x2: W, y2: (H * i) / 5 }));
  parts.push(svg('path', { class: 'frame', d: `M0 ${H} V0 H${W} V${H}` }));
  const dots = s.session.dots;
  dots.forEach((d, i) => parts.push(svg('circle', { class: `${d.result}${fresh && i === dots.length - 1 ? ' new' : ''}`, cx: Math.min(W + 6, Math.max(-6, X(d.x))), cy: Math.max(-6, Math.min(H + 6, Y(d.y))), r: 9 })));
  if (!dots.length) { const t = svg('text', { x: W / 2, y: H / 2 }); t.textContent = 'Shots this session land here'; parts.push(t); }
  n.setAttribute('viewBox', `-16 -16 ${W + 32} ${H + 32}`); n.replaceChildren(...parts);
}

function drawCareer(s) {
  const c = s.career, old = was?.player.id === s.player.id ? was.career : null;
  $('career').querySelector('h2').textContent = c ? 'Career' : 'Guest: not saved';
  const tiles = c ? [['Goals', c.goals, ''], ['Shooting', c.shooting, '%'], ['Hardest', c.hardest, 'mph'], ['Shots', c.shots, ''], ['On net', c.onnet, ''], ['Matches won', c.matches ? c.won : null, c.matches ? `of ${c.matches}` : '']] : [];
  const keys = ['goals', 'shooting', 'hardest', 'shots', 'onnet', 'won'];
  $('stats').replaceChildren(...tiles.map(([label, v, unit], i) => {
    const d = el('div', `stat${old && v !== null && (old[keys[i]] ?? -1) < v ? ' up' : ''}`); d.append(el('span', '', label), el('b', '', dash(v))); if (v !== null && unit) d.append(el('small', '', unit)); return d;
  }));
  $('bests').replaceChildren(...(c ? c.bests : []).map((b) => { const li = el('li', b.mode === s.mode ? 'on' : ''); li.append(el('span', '', b.label), el('b', '', dash(b.score))); return li; }));
  $('bests').previousElementSibling.hidden = !c;
}

function drawTicker(sess, shot) {
  const t = [['Shots', sess.shots], ['Goals', sess.goals], ['On net', sess.onnet], ['Avg mph', dash(sess.avg)], ['Top mph', dash(sess.top)]];
  $('totals').replaceChildren(...t.map(([k, v]) => { const d = el('span'); d.append(el('b', '', v), k); return d; }));
  $('recent').replaceChildren(...(sess.recent.length ? sess.recent.map((q) => { const c = el('span', `chip ${q.result}`); c.append(LETTER[q.result] || '?'); if (q.mph) c.append(el('small', '', q.mph)); return c; }) : [el('span', 'empty', 'No shots yet')]));
  if (shot) $('recent').lastElementChild.classList.add('new');
}

function goal(s) {
  $('goalwho').textContent = s.player.name; $('goalmph').textContent = s.last.mph ? `${s.last.mph} mph` : '';
  const g = $('goal'); g.hidden = true; void g.offsetWidth; g.hidden = false;
  clearTimeout(goal.timer); goal.timer = setTimeout(() => { g.hidden = true; }, 3000);
}

function draw(s) {
  controls.update(s);
  $('tv').classList.toggle('off', !s);
  if (!s) { $('slatesay').textContent = 'Waiting for the game'; was = null; return; }
  const fresh = !!was && s.last.seq !== was.last.seq && s.player.id === was.player.id;
  $('modename').textContent = s.modeLabel; $('source').textContent = SOURCES[s.source] ?? '';
  $('live').textContent = s.replay ? 'Replay' : 'Live'; $('live').classList.toggle('replay', s.replay);
  drawShooter(s.player); drawRound(s); drawLast(s.last, fresh); const shot = fresh && s.session.shots > was.session.shots;
  drawNet(s, shot); drawCareer(s); drawTicker(s.session, shot);
  if (fresh && s.last.kind === 'goal') goal(s);
  was = s;
}

let wire = null;
const controls = manager((act, more) => { if (wire?.readyState === WebSocket.OPEN) wire.send(JSON.stringify({ type: 'do', act, ...more })); });
function connect() {
  const ws = wire = new WebSocket(`ws://${location.host}/ws?page=monitor`);
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.type === 'onair') draw(m.state); };
  ws.onclose = () => { draw(null); $('slatesay').textContent = 'Snapshot isn’t running'; setTimeout(connect, 1500); };
}
connect();

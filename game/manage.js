// The monitor page's Manage panel: start and run games, choose and adjust players, and set things up. It only asks;
// the game (main.js, `managed`) does the work, keeps its own rules, and sends back how things stand (controlOf in onair.js).
import { SPOTS, WINGS, HANDS_MODE, PRESETS, DIALS, dialsOf, goalieId, levelFor } from './sim.js';
import { FACES, SKINS, VISORS } from './profile.js';
import { GAMES } from './match.js';
import { MODES } from './onair.js';
import { iceMap } from './icemap.js';

const $ = (id) => document.getElementById(id);
const el = (tag, set = {}, ...kids) => { const { on = {}, data = {}, ...rest } = set, e = Object.assign(document.createElement(tag), rest); Object.assign(e.dataset, data); for (const k in on) e.addEventListener(k, on[k]); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
const TABS = { play: 'Play', players: 'Players', setup: 'Setup' };
const ABOUT = {
  free: 'No clock', skate: 'Shoot from anywhere', timed: 'Score all you can', shootout: 'Five tries, one on one', rush: 'Five tries down the wing',
  oneTimer: 'Five cross-ice passes', rebound: 'Five shots + quick follow-ups',
  target: 'Ten shots at the rings', corners: 'Hit all 4 corners in fewest shots', ladder: 'Ring shrinks 12% per hit',
  quick: 'Shoot on green', plan: '25 shots at weak spots',
};
const PICTURE = [['brightness', 'Brightness', 40, 250], ['contrast', 'Contrast', 60, 160], ['colour', 'Colour', 0, 180], ['shadows', 'Shadow detail', 0, 100]], CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

/** send(act, more) asks the game to do something. Returns { update(state), toggle(open) }. */
export function manager(send) {
  const box = $('manage'), opener = $('managebutton');
  let s = null, tab = 'play', chosen = null, game = 'duel', lineup = [], sure = null, sureTimer, drawn = '', held = false, seq = null, toast = null, toastTimer, cameras = null, cameraNote = '';

  let skatedAt = 0; const map = iceMap((x, z) => { const now = performance.now(); if (now - skatedAt > 80) { skatedAt = now; send('skate', { x, z }); } });

  // ---- Parts
  const button = (key, text, run, { on, cls = '', off = false } = {}) => { const b = el('button', { type: 'button', className: cls, disabled: off, data: { key }, on: { click: run } }, ...[text].flat()); if (on !== undefined) b.setAttribute('aria-pressed', on); return b; };
  /** One that takes a second press, because it ends or deletes something. */
  const careful = (key, text, ask, run, set = {}) => button(key, sure === key ? ask : text, () => {
    clearTimeout(sureTimer); if (sure === key) { sure = null; run(); } else { sure = key; sureTimer = setTimeout(() => { sure = null; draw(); }, 3500); } draw();
  }, { ...set, cls: `${set.cls || ''}${sure === key ? ' sure' : ''}` });
  const row = (...kids) => el('div', { className: 'row' }, ...kids), title = (text) => el('h3', { textContent: text });
  const pick = (name, options, now, run, off) => row(...Object.entries(options).map(([k, label]) => button(`${name}-${k}`, label, () => run(k), { on: String(now) === k, off })));
  const slider = (key, label, min, max, step, value, unit, run) => { const out = el('output', { textContent: value + unit }); return el('label', { className: 'slider' }, el('span', { textContent: label }), el('input', { type: 'range', min, max, step, value, data: { key }, on: { input: (e) => { out.textContent = e.target.value + unit; }, change: (e) => run(+e.target.value) } }), out); };
  const field = (key, label, value, max, does, run) => el('form', { className: 'field', on: { submit: (e) => { e.preventDefault(); const i = e.target.querySelector('input'), v = i.value.trim(); if (v) { i.blur(); run(v); if (!value) i.value = ''; } } } }, el('label', {}, el('span', { textContent: label }), el('input', { value, maxLength: max, autocomplete: 'off', data: { key } })), el('button', { textContent: does, data: { key: key + '-go' } }));

  // ---- Pages
  function play(c) {
    const r = s.round, start = (m, text) => { const run = () => (m === 'plan' ? send('plan') : send('play', { mode: m })), label = [el('b', { textContent: text }), el('small', { textContent: ABOUT[m] })], set = { on: s.mode === m, cls: 'game' }; return c.busy ? careful(`play-${m}`, label, 'End this game?', run, set) : button(`play-${m}`, label, run, set); };
    const skip = s.replay ? 'Skip replay' : s.intro ? 'Skip intro' : r?.state === 'countdown' && r.progress?.startsWith('Attempt') || s.match?.game === 'duel' && r?.state === 'countdown' ? 'Start now' : c.calling ? 'Another corner' : null;
    const begin = () => { send('match', { game, ids: lineup }); };
    lineup = lineup.filter((id) => c.players.some((p) => p.id === id));
    return [
      row(
        c.busy ? button('pause', c.panel === 'go' ? 'Resume' : 'Pause', () => send('pause'), { cls: 'gold', off: s.replay || (!!c.panel && c.panel !== 'go') }) : null,
        skip ? button('go', skip, () => send('go')) : null,
        c.canReplay ? button('replayLast', 'Replay last shot', () => send('replayLast')) : null,
        r?.state === 'over' ? button('again', 'Play again', () => send('again'), { cls: 'gold' }) : null,
        c.practise ? button('practise', c.practise, () => send('practise')) : null,
        c.busy ? careful('end', 'End game', 'Really end it?', () => send('end')) : button('next', 'Next shooter', () => send('next'))),
      ...(c.latest ? [title('Last shot'), el('p', { textContent: `${c.latest.text}. Not right? Remove it, or tap who took it.` }), row(careful('dropshot', 'Remove it', 'Really remove it?', () => send('fixshot', { at: c.latest.at })),
        ...c.players.filter((p) => p.id !== c.latest.who).map((p) => careful(`shotby-${p.id}`, p.name, `Give it to ${p.name}?`, () => send('fixshot', { at: c.latest.at, to: p.id }))), c.latest.who === null ? null : careful('shotby-guest', 'Guest', 'Make it a guest\u2019s?', () => send('fixshot', { at: c.latest.at, to: null })))] : []),
      title('Start a game'), el('div', { className: 'games' }, ...Object.entries(MODES).filter(([m]) => m !== 'match').map(([m, text]) => start(m, text))),
      ...(s.mode === 'skate' ? [title('Skate to'), el('p', { textContent: 'Click anywhere on the ice.' }), map.el] : []),
      title('Shoot from'), pick('spot', Object.fromEntries(Object.entries(SPOTS).map(([k, v]) => [k, v.label])), c.spot, (spot) => send('spot', { spot }), c.busy),
      title('Goalie catches'), pick('hand', HANDS_MODE, c.hand ?? 'regular', (hand) => send('hand', { hand }), c.busy),
      title('Goalie behaviour & replays'), row(
        button('adaptive', c.adaptive ? 'Adaptive reading: on' : 'Adaptive reading: off', () => send('adaptive', { on: !c.adaptive }), { on: !!c.adaptive }),
        button('saveReplay', c.saveReplay ? 'Big-save replays: on' : 'Big-save replays: off', () => send('saveReplay', { on: !c.saveReplay }), { on: !!c.saveReplay }),
      ),
      title('Rushes & passes come from'), pick('side', { random: 'Random', left: 'Left', right: 'Right', alternate: 'Alternating' }, c.side, (side) => send('side', { side })),
      title('Match'), pick('game', Object.fromEntries(Object.entries(GAMES).map(([k, g]) => [k, g.label])), game, (g) => { game = g; draw(); }), el('p', { textContent: `${GAMES[game].about} Tap the players in shooting order.` }),
      row(...c.players.map((p) => { const at = lineup.indexOf(p.id); return button(`line-${p.id}`, at < 0 ? p.name : `${at + 1}. ${p.name}`, () => { lineup = at < 0 ? [...lineup, p.id] : lineup.filter((id) => id !== p.id); draw(); }, { on: at >= 0 }); })),
      row(c.busy ? careful('match', 'Start match', 'End this game?', begin, { cls: 'gold', off: lineup.length < 2 }) : button('match', 'Start match', begin, { cls: 'gold', off: lineup.length < 2 })),
    ];
  }

  function people(c) {
    const p = c.players.find((q) => q.id === chosen) ?? c.players.find((q) => q.id === c.current) ?? c.players[0];
    const list = c.players.map((q) => button(`pick-${q.id}`, [el('img', { src: q.picture, alt: '' }), el('b', { textContent: q.look.number }), el('span', { textContent: q.name }), el('small', { textContent: q.id === c.current ? 'Shooting' : q.here ? 'Here today' : '' })], () => { chosen = q.id; draw(); }, { on: q === p, cls: 'person' }));
    return [
      el('div', { className: 'split' },
        el('div', { className: 'list' }, ...list, button('guest', 'Guest (nothing saved)', () => send('shooter', { id: null }), { off: c.busy, on: c.current === null })),
        p ? edit(p, c) : el('p', { textContent: 'Add a player to begin.' })),
      title('Add someone'), field('newname', 'New player', '', 20, 'Add and shoot', (name) => { chosen = null; send('add', { name }); }),
      c.waiting.length ? el('p', { textContent: 'From the roster:' }) : null, row(...c.waiting.map((m) => button(`join-${m.slug}`, `${m.number} ${m.name}`, () => { chosen = null; send('shooter', { slug: m.slug }); }, { off: c.busy }))),
    ];
  }
  function edit(p, c) {
    const look = (to) => send('look', { id: p.id, look: to }), level = (goalie) => send('level', { id: p.id, goalie }), dials = dialsOf(p.goalie), now = c.busy && p.id === c.current, many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, i + 1]));
    return el('div', { className: 'edit' },
      row(button('shoot', p.id === c.current ? 'Shooting now' : 'Shoot now', () => send('shooter', { id: p.id }), { cls: 'gold', off: c.busy || p.id === c.current }), careful('delete', 'Delete', `Delete ${p.name} and all records?`, () => { chosen = null; send('remove', { id: p.id }); }, { off: c.busy })),
      field(`name-${p.id}`, 'Name', p.name, 20, 'Rename', (name) => send('rename', { id: p.id, name })),
      title(`Goalie: ${levelFor(p.goalie).label}`), now ? el('p', { textContent: 'This can change once the game is over.' }) : null,
      pick('level', Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, v.label])), p.goalie, level, now),
      el('fieldset', { disabled: now }, ...DIALS.map((d, i) => slider(`dial-${p.id}-${i}`, d.name, d.min, d.max, d.step, dials[i], d.unit, (v) => { const next = [...dials]; next[i] = v; level(goalieId(next)); }))),
      title('Avatar'), row(el('span', { textContent: 'Number' }), ...[-10, -1].map((n) => button(`num${n}`, String(n).replace('-', '\u2212'), () => look({ number: (p.look.number + n + 100) % 100 }))), el('output', { textContent: p.look.number }), ...[1, 10].map((n) => button(`num${n}`, `+${n}`, () => look({ number: (p.look.number + n) % 100 })))),
      ...[['Face', 'face', many(FACES)], ['Skin', 'skin', many(SKINS)], ['Visor', 'visor', VISORS]].map(([name, k, options]) => { const r = pick(k, options, p.look[k], (v) => look({ [k]: k === 'visor' ? v : +v })); r.prepend(el('span', { textContent: name })); return r; }));
  }

  function setup(c) {
    const a = c.align, names = { tarp: 'Tarp camera', side: 'Side camera', stick: 'Stick camera' }, on = cameras?.source === 'cameras', move = (key, text, by) => button(key, text, () => send('align', { by }));
    const diag = cameras?.diagnostics;
    const diagRows = diag ? Object.entries(names).filter(([k]) => diag.cameras?.[k]).map(([k, name]) => {
      const d = diag.cameras[k], bits = [`${Math.round(d.fps || 0)} fps`, `thresh ${d.threshold}`];
      if (d.last_area) bits.push(`blob ${Math.round(d.last_area)} px`);
      if (d.last_ignored) bits.push(`ignored: ${d.last_ignored}`);
      return el('p', { className: 'camera' }, el('b', { textContent: `${name} live` }), bits.join(' · '));
    }) : [];
    return [
      title('Cameras'),
      ...(cameras ? Object.entries(names).map(([k, name]) => { const q = cameras.cameras[k]; return el('p', { className: 'camera' }, el('b', { textContent: name }), !q.enabled ? 'Not used' : { yes: 'Calibrated', no: 'Not calibrated yet', stale: 'Calibrate again: the room changed' }[q.calibrated] ?? '--'); }) : [el('p', { textContent: 'Checking...' })]),
      ...diagRows,
      diag?.last_ignored ? el('p', { className: 'camera' }, el('b', { textContent: 'Last filtered shot' }), diag.last_ignored) : null,
      row(button('cameras', on ? 'Turn cameras off' : 'Turn cameras on', () => source(on ? 'mouse' : 'cameras'), { cls: on ? '' : 'gold', off: !cameras || c.busy }), button('check', 'Pre-game check, on the game screen', () => send('check'), { off: c.busy }), button('setup', 'Room, cameras and calibration', () => window.open('/setup.html', 'setup'))),
      cameraNote ? el('p', { className: 'bad', textContent: cameraNote }) : null,
      title('Line up the picture'),
      a ? el('p', { textContent: a.say }) : el('p', { textContent: 'Fits the picture to the marks on the tarp. The game must be full screen.' }),
      ...(a ? [pick('corner', CORNERS, a.corner, (k) => send('align', { corner: +k })), row(move('left', '\u25C0', [-1, 0]), move('up', '\u25B2', [0, -1]), move('down', '\u25BC', [0, 1]), move('right', '\u25B6', [1, 0]), button('step', a.big ? 'Big steps' : 'Small steps', () => send('align', { big: !a.big })), careful('fitreset', 'Start over', 'Really start over?', () => send('align', { reset: true }))),
        row(button('find', 'Only the projector moved: find it', () => send('align', { find: 'align' })), button('auto', 'The camera moved: set it from this', () => send('align', { find: 'auto' }))), row(button('aligned', 'Done', () => send('align', { open: false }), { cls: 'gold' }))] : [row(button('align', 'Line up', () => send('align', { open: true }), { off: c.busy }))]),
      title('Picture'), ...PICTURE.map(([k, name, lo, hi]) => slider(`pic-${k}`, name, lo, hi, 5, c.picture[k], '%', (v) => send('picture', { to: { [k]: v } }))),
      row(button('standard', 'Standard', () => send('picture', { to: { brightness: 100, contrast: 100, colour: 100, shadows: 0 } })), button('projector', 'Projector', () => send('picture', { to: { brightness: 130, contrast: 105, colour: 115, shadows: 30 } }))),
      title('Sound'), slider('volume', 'Volume', 20, 100, 20, Math.round(c.volume * 100), '%', (v) => send('sound', { volume: v / 100 })), row(button('mute', c.muted ? 'Sound is off: turn on' : 'Mute', () => send('sound', { muted: !c.muted }), { on: c.muted })),
      el('p', { textContent: 'Announcer' }), pick('voice', c.voices, c.voice, (voice) => send('voice', { voice })),
      title('Records'), row(button('reset', c.restore ? 'Undo clearing stats' : 'Clear this shooter\u2019s session stats', () => send('reset')), button('export', 'Export every shot (CSV)', () => { const l = el('a', { href: '/api/shots.csv', download: '' }); l.click(); })),
    ];
  }
  async function look(path = '', body) {
    try { const r = await fetch('/api/setup' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), d = await r.json(); if (!r.ok) throw new Error(d.error || 'Something went wrong'); cameras = d; if (body) cameraNote = ''; } catch (e) { if (body) cameraNote = e.message; }
    draw();
  }
  const source = (to) => look('/source', { source: to });
  setInterval(() => { if (!box.hidden && tab === 'setup' && s) look(); }, 3000);

  // ---- Drawing. Not while a button or slider is held or a name is being typed, or it would vanish from under the hand.
  function draw(force) {
    if (box.hidden) return;
    const c = s?.control, typing = box.contains(document.activeElement) && document.activeElement.matches('input:not([type=range])');
    if (!force && (held || typing)) return;
    const now = JSON.stringify([c && { ...c, said: 0 }, s && [s.mode, s.replay, s.intro, s.round?.state, s.round?.progress?.split(' ')[0], s.match?.game], tab, chosen, game, lineup, sure, toast, cameras, cameraNote]);
    if (!force && now === drawn) return; drawn = now;
    const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : null, at = box.querySelector('.page')?.scrollTop ?? 0;
    const page = el('div', { className: 'page' }, ...(!c ? [el('p', { textContent: 'The game isn\u2019t open. Its window must be open and in view.' }), row(button('open', 'Open the game', () => window.open('/', 'snapshot-game'), { cls: 'gold' }))] : { play, players: people, setup }[tab](c)).filter(Boolean));
    const head = el('header', {}, el('h2', { textContent: 'Manage' }), el('nav', {}, ...Object.entries(TABS).map(([k, text]) => button(`tab-${k}`, text, () => { tab = k; draw(true); box.querySelector('.page').scrollTop = 0; if (k === 'setup') look(); }, { on: tab === k }))), button('close', 'Close', () => toggle(false)));
    const ask = c?.question ? el('div', { className: 'ask' }, el('p', { textContent: c.question.text }), row(...c.question.answers.map((text, n) => button(`answer-${n}`, text, () => send('answer', { n }), { cls: n ? '' : 'gold' })))) : null;
    const wait = c?.finding ? el('div', { className: 'ask' }, el('p', { textContent: c.finding }), row(button('cancel', 'Cancel', () => send('align', { open: false })))) : null;
    box.replaceChildren(head, ...[ask, wait].filter(Boolean), page, el('p', { id: 'said', className: toast?.bad ? 'bad' : '', role: 'status', textContent: toast?.text ?? '' }));
    page.scrollTop = at; if (key) [...box.querySelectorAll('[data-key]')].find((e) => e.dataset.key === key)?.focus({ preventScroll: true });
  }
  box.addEventListener('pointerdown', () => { held = true; });
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { if (held) setTimeout(() => { held = false; draw(); }, 0); }); // after the click
  box.addEventListener('focusout', () => setTimeout(draw, 0));
  opener.addEventListener('click', () => toggle());

  function toggle(open = box.hidden) { box.hidden = !open; opener.setAttribute('aria-expanded', open); sure = null; if (open) { draw(true); if (tab === 'setup') look(); box.querySelector('nav button').focus(); } else opener.focus(); }
  function update(state) {
    s = state; if (s?.skate) map.show(s.skate); const say = s?.control?.said;
    if (say && say.seq !== seq) { if (seq !== null) { toast = say; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast = null; draw(); }, 4000); } seq = say.seq; }
    draw();
  }
  return { update, toggle };
}

// The setup screen: room, cameras, lens, calibration, brightness, clicker and a test, one step at a time.
import { command, KEYS } from './clicker.js';
import { lay } from './screen.js';

const $ = (id) => document.getElementById(id);
const el = (tag, set = {}, ...kids) => { const { on, ...rest } = set, e = Object.assign(document.createElement(tag), rest); for (const k in on || {}) e.addEventListener(k, on[k]); e.append(...kids.filter((k) => k !== null)); return e; };
const svg = (tag, set, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in set) e.setAttribute(k, set[k]); if (text !== undefined) e.textContent = text; return e; };

async function api(method, path = '', body) {
  const r = await fetch('/api/setup' + path, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).catch(() => { throw new Error('Snapshot isn\'t running. Start it again, then reload this page.'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Look at the Snapshot window for details.');
  return data;
}

let state = await api('GET'), step = null, clean = [], shots = [], onShot = null, onPuck = null; // clean: what to undo when leaving a step
const inUse = () => ['tarp', 'side', 'stick'].filter((c) => state.cameras[c].enabled);
const label = (c) => ({ tarp: 'Tarp camera', side: 'Side camera', stick: 'Stick camera' })[c];

// ---- A camera picture that keeps itself up to date.
function liveView(onStatus) {
  const img = el('img', { alt: 'What the camera sees', hidden: true }), over = svg('svg', { viewBox: '0 0 1000 1000', preserveAspectRatio: 'none' }), wait = el('p', { textContent: 'Camera off' });
  const box = el('div', { className: 'view' }, img, over, wait); let on = true, url = null;
  clean.push(() => { on = false; if (url) URL.revokeObjectURL(url); });
  (async () => {
    while (on) {
      const start = performance.now();
      try {
        const s = await api('GET'); if (!on) return; state = s; const b = s.bench;
        if (b.size) {
          const r = await fetch('/api/setup/frame.jpg'); if (!on) return;
          if (r.ok) { const next = URL.createObjectURL(await r.blob()); img.src = next; if (url) URL.revokeObjectURL(url); url = next; box.style.aspectRatio = b.size.join('/'); }
        }
        img.hidden = !b.size; wait.hidden = !!b.size; wait.textContent = { opening: 'Starting the camera...', failed: b.message }[b.state] || 'Camera off';
        onStatus(b, over); drawSteps();
      } catch (e) { if (!on) return; wait.hidden = false; img.hidden = true; wait.textContent = e.message; await new Promise((r) => setTimeout(r, 1500)); }
      await new Promise((r) => setTimeout(r, Math.max(30, 120 - (performance.now() - start))));
    }
  })();
  return box;
}
const camera = (name, task, show) => api('POST', '/camera', { camera: name, task, show });
/** A button that waits for its work, and shows any problem in `note`. */
function act(text, work, note, cls = '') {
  const b = el('button', { textContent: text, className: cls });
  b.addEventListener('click', async () => { b.disabled = true; note.className = 'note'; note.textContent = ''; try { await work(note); } catch (e) { note.className = 'note bad'; note.textContent = e.message; } b.disabled = false; });
  return b;
}
const noteLine = () => { const n = el('p', { className: 'note' }); n.setAttribute('role', 'status'); return n; };

// ---- Steps. done(): true, false, or null when it doesn't apply or can't be known.
const ROOM = [['The shot', [
  ['venue.puck_to_tarp_ft', 'Puck to tarp', 'ft', 'From the spot you shoot from, along the floor. It also sets the speed scale, so measure it to the inch.'],
  ['venue.puck_x_ft', 'Puck off centre', 'ft', 'How far right of the picture\'s middle the puck is. Negative if it is to the left.'],
]], ['The picture on the tarp', [
  ['venue.image_width_ft', 'Width', 'ft', 'Edge to edge. Below about 7 ft the net is cropped.'], ['venue.image_height_ft', 'Height', 'ft', ''],
  ['venue.image_bottom_ft', 'Bottom edge above the floor', 'ft', '0 if the picture reaches the floor.'],
  ['venue.view_height_ft', 'Viewpoint height', 'ft', 'Leave it at 2 unless the net looks cut off.'], ['display_lag_ms', 'Picture delay', 'ms', 'From the computer to the tarp. 60 is a guess; film the laptop and the tarp together to measure it.'],
]]];
const SIDE = [['The side camera', [
  ['side_camera_ft.from_tarp', 'Distance from the tarp', 'ft', ''], ['side_camera_ft.height', 'Height', 'ft', ''],
  ['side_camera_ft.right_of_shooting_line', 'Right of the shooting line', 'ft', 'Negative if it is on the left. Measure to within a few inches.'],
]], ['Its four marks, straight above the shooting line', [['mark0', 'Near mark from the tarp', 'ft', ''], ['mark1', 'Far mark from the tarp', 'ft', ''], ['mark2', 'Height of the upper marks', 'ft', 'Two upright sticks work.']]]];
const PAD = [['The shooting pad, for the stick camera', [
  ['pad_ft.far', 'Far edge from the tarp', 'ft', 'The edge nearest the tarp.'], ['pad_ft.near', 'Near edge from the tarp', 'ft', ''], ['pad_ft.width', 'Width', 'ft', 'Across, as you face the tarp.'],
  ['pad_ft.centre', 'Pad\'s middle off centre', 'ft', 'How far right of the picture\'s middle. Negative if it is to the left.'],
]]];

function room(page) {
  const note = noteLine(), inputs = new Map();
  const get = (path) => (path.startsWith('mark') ? state.marks[+path[4]] : path.split('.').reduce((o, k) => o[k], state));
  for (const [title, fields] of [...ROOM, ...(state.cameras.side.enabled ? SIDE : []), ...(state.cameras.stick.enabled ? PAD : [])]) {
    page.append(el('h3', { textContent: title }), el('div', { className: 'fields' }, ...fields.map(([path, name, unit, hint]) => {
      const i = el('input', { type: 'number', step: 'any', value: get(path) }); inputs.set(path, i); return el('label', {}, name, i, unit, hint ? el('small', { textContent: hint }) : null);
    })));
  }
  const measureLag = act('Measure picture delay', async () => {
    if (!state.games) throw new Error('Open the game window on the projector first, then try again.');
    note.textContent = 'Starting the tarp camera to flash and measure picture delay...';
    await camera('tarp', 'lag', true);
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 250));
      state = await api('GET');
      const b = state.bench;
      if (b.message) note.textContent = b.message;
      if (b.state === 'done') {
        inputs.get('display_lag_ms').value = state.display_lag_ms;
        note.className = 'note good'; note.textContent = b.message || `Measured picture delay: ${state.display_lag_ms} ms.`;
        return;
      }
      if (b.state === 'failed' || b.state === 'off') throw new Error(b.message || 'Measurement stopped.');
    }
    throw new Error('Timed out waiting for the flash measurement.');
  }, note);
  page.append(el('div', { className: 'row' }, act('Save', async () => {
    const changes = {}, marks = [...state.marks];
    for (const [path, i] of inputs) { if (i.value === '') throw new Error('Fill in every measurement'); if (path.startsWith('mark')) marks[+path[4]] = +i.value; else changes[path] = +i.value; }
    if (state.cameras.side.enabled) changes.side_marks_ft = marks;
    state = await api('PATCH', '', changes); localStorage.setItem('snapshot.room', 'yes'); drawSteps(); note.className = 'note good';
    note.textContent = 'Saved.' + (inUse().some((c) => state.cameras[c].calibrated === 'stale') ? ' The picture or marks changed, so calibrate again.' : '');
  }, note, 'main'), measureLag), note);
}

function cameras(page) {
  const note = noteLine(), list = el('div', { className: 'cams' }); let found = null;
  const choose = async (c, index) => { state = await api('PATCH', '', { [`cameras.${c}.index`]: index, ...(c !== 'tarp' && { [`cameras.${c}.enabled`]: true }) }); drawSteps(); show(); };
  const show = () => {
    list.replaceChildren(...found.map((f) => el('figure', {}, el('img', { src: f.picture, alt: `Picture from camera ${f.index}` }), el('figcaption', {}, `Camera ${f.index}, ${f.size.join(' x ')}`,
      el('div', { className: 'row' }, ...['tarp', 'side', 'stick'].map((c) => { const on = state.cameras[c].enabled && state.cameras[c].index === f.index; return act(on ? `${label(c)} ✓` : `Use as ${label(c).toLowerCase()}`, () => choose(c, f.index), note, on ? 'main' : ''); }))))));
    hide();
  };
  const offs = ['side', 'stick'].map((c) => [c, act(`Play without a ${c} camera`, async () => { state = await api('PATCH', '', { [`cameras.${c}.enabled`]: false }); drawSteps(); if (found) show(); else hide(); }, note)]);
  const hide = () => { for (const [c, b] of offs) b.hidden = !state.cameras[c].enabled; }; hide();
  page.append(el('p', { textContent: 'This turns on every camera for a moment, including a built-in webcam, and shows what each one sees. Choose the one that will watch the tarp. The other two are optional: a side camera measures speed better, and a stick camera, looking down at your shooting pad, lets the goalie react to your stickhandling. After adding one, go back to Room for its measurements.' }),
    el('div', { className: 'row' }, act('Find cameras', async () => { note.textContent = 'Looking. This takes a few seconds...'; found = await api('POST', '/find', {}); note.textContent = found.length ? '' : 'No cameras found. Check the USB cable, and close other programs that use the camera.'; show(); }, note, 'main'), ...offs.map(([, b]) => b)), note, list);
}

function lens(page) {
  const note = noteLine(), bar = el('progress', { max: 20, value: 0 }), text = el('p', { className: 'big' }); let name = 'tarp';
  const pick = el('select', { on: { change: () => { name = pick.value; } } }, ...inUse().map((c) => el('option', { value: c, textContent: label(c) })));
  page.append(el('p', { textContent: 'Do this once per camera, before mounting it, with the IR filter off. It is what makes speed possible with one camera.' }),
    el('p', { textContent: 'Open the board full screen on a flat screen, then move the camera slowly around it: near and far, tilted each way, with the board reaching every part of the view. The board page counts along with you.' }),
    el('div', { className: 'row' }, inUse().length > 1 ? pick : '', act('Start, and open the board', async () => { const w = window.open('/lens.html', 'board'); await camera(name, 'lens'); if (!w) note.textContent = 'Your browser blocked the board. Open localhost:8000/lens.html yourself.'; }, note, 'main'), act('Stop', () => camera(name, null), note)),
    text, bar, liveView((b, over) => {
      const on = b.task === 'lens'; bar.hidden = !on; bar.value = b.views; text.textContent = !on ? '' : b.state === 'working' ? 'Working it out...' : ['done', 'failed'].includes(b.state) ? b.message : `${b.views} of ${b.needed} views`; text.className = 'big ' + (b.state === 'done' ? 'good' : b.state === 'failed' ? 'bad' : '');
      over.replaceChildren(...(on ? b.found : []).map(([x, y]) => svg('ellipse', { cx: x * 1000, cy: y * 1000, rx: 4, ry: 7, fill: '#feb81c' })));
    }), note);
}

function calibrate(page) {
  const note = noteLine(), text = el('p', { className: 'big' }), view = liveView((b, over) => {
    if (b.task === 'auto') { text.textContent = b.state === 'running' ? 'Looking for the pattern. Keep everything still...' : b.state === 'opening' ? 'Starting the camera...' : b.message; text.className = 'big ' + (b.state === 'done' ? 'good' : b.state === 'failed' ? 'bad' : ''); if (!['running', 'opening'].includes(b.state)) closeFull(); }
    else if (marks) text.textContent = marks.length < 4 ? `Click the ${state.cameras[name].clicks[marks.length]}` : 'Check the four marks, then save.'; else text.textContent = '';
    const k = marks || []; over.replaceChildren(...(k.length > 1 ? [svg('polyline', { points: [...k, ...(k.length === 4 ? [k[0]] : [])].map(([x, y]) => `${x * 1000},${y * 1000}`).join(' '), fill: 'none', stroke: '#feb81c', 'stroke-width': 3 })] : []), ...k.map(([x, y]) => svg('ellipse', { cx: x * 1000, cy: y * 1000, rx: 6, ry: 10, fill: '#feb81c' })));
    hand.hidden = !marks; save.disabled = marks?.length !== 4 || !b.size;
  });
  let marks = null, name = 'tarp';
  view.addEventListener('click', (e) => { if (!marks || marks.length > 3 || !state.bench.size) return; const r = view.getBoundingClientRect(); marks.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]); });
  const byHand = async (c) => { name = c; marks = []; view.classList.add('mark'); await camera(c, 'view'); text.className = 'big'; };
  const auto = async (show) => { marks = null; view.classList.remove('mark'); await camera('tarp', 'auto', show); };
  const save = act('Save', async () => { state = await api('POST', '/points', { camera: name, points: marks }); marks = null; view.classList.remove('mark'); drawSteps(); note.className = 'note good'; note.textContent = `${label(name)} calibrated.`; await camera(name, null); }, note, 'main');
  const hand = el('div', { className: 'row', hidden: true }, save, act('Undo last mark', async () => { marks?.pop(); }, note));
  page.append(el('p', { textContent: 'Mount the cameras where they will stay. The tarp camera must see the whole picture, plus a foot or two of floor. Then let it find a pattern on the tarp. Take the IR filter off for this, and put it back without moving the camera.' }),
    el('div', { className: 'row' },
      act('Show the pattern on the game screen', async () => { if (!state.games) throw new Error('The game isn\'t open. Open it on the projector, full screen, then try again.'); await auto(true); }, note, 'main'),
      act('Show it on this screen', async () => { openFull(); try { await auto(false); } catch (e) { closeFull(); throw e; } }, note)),
    el('p', { textContent: 'Can\'t take the filter off? Tape the four corners of the picture so the camera can see them, and mark them by hand.' }),
    el('div', { className: 'row' }, ...inUse().map((c) => act(c === 'tarp' ? 'Mark the corners by hand' : c === 'side' ? 'Mark the side camera\'s four points' : 'Mark the shooting pad\'s corners', () => byHand(c), note))),
    el('p', { textContent: 'When this is done, put tape on the tarp at the picture\'s four corners and leave it there. If only the projector moves, you don\'t need this page: press L in the game and put the picture back on the tape.' }), text, hand, view, note);
  if (state.cameras.tarp.calibrated === 'stale') { note.className = 'note bad'; note.textContent = 'The picture size or lens has changed since the last calibration. Calibrate again.'; }
}
/** The pattern over this whole screen, for when the projector mirrors it. */
function openFull() {
  $('fulltext').textContent = 'Click to cancel'; $('full').hidden = false; layFull(); document.documentElement.requestFullscreen?.().catch(() => {});
}
const layFull = () => { if (!$('full').hidden) lay($('full').firstElementChild, state.venue.image_width_ft / state.venue.image_height_ft, state.screen); };
addEventListener('resize', layFull);
function closeFull() { if ($('full').hidden) return; $('full').hidden = true; if (document.fullscreenElement) document.exitFullscreen(); }
$('full').addEventListener('click', () => { closeFull(); camera('tarp', null).catch(() => {}); });

function brightness(page) {
  const note = noteLine(), text = el('p', { className: 'big' }); let name = 'tarp', timer;
  const slider = el('input', { type: 'range', min: -13, max: -1, step: 1 }), out = el('output'), limit = el('input', { type: 'range', min: 10, max: 120, step: 5, value: state.threshold }), limitOut = el('output', { textContent: state.threshold });
  const load = () => { const x = state.cameras[name].exposure; if (x > 0) Object.assign(slider, { min: 1, max: 500 }); slider.value = x; out.textContent = x; };
  const go = async () => { note.textContent = ''; try { await camera(name, 'play'); } catch (e) { note.className = 'note bad'; note.textContent = e.message; } };
  const later = (path, input) => { clearTimeout(timer); timer = setTimeout(async () => { try { state = await api('PATCH', '', { [path()]: +input.value }); await go(); } catch (e) { note.className = 'note bad'; note.textContent = e.message; } }, 350); };
  slider.addEventListener('input', () => { out.textContent = slider.value; later(() => `cameras.${name}.exposure`, slider); }); limit.addEventListener('input', () => { limitOut.textContent = limit.value; later(() => 'tracking.threshold', limit); });
  const pick = el('select', { on: { change: () => { name = pick.value; load(); go(); } } }, ...inUse().map((c) => el('option', { value: c, textContent: label(c) })));
  page.append(el('p', { textContent: 'Refit the IR filter and turn on the IR lights. Shorter exposure keeps a fast puck sharp but makes the picture darker. Go as short as you can while the puck still stands out black against a grey tarp.' }),
    el('div', { className: 'row' }, inUse().length > 1 ? pick : '', el('label', { htmlFor: 'exposure', textContent: 'Exposure: shorter' }), Object.assign(slider, { id: 'exposure' }), 'longer', out),
    el('div', { className: 'row' }, el('label', { htmlFor: 'darkness', textContent: 'How much darker the puck must be' }), Object.assign(limit, { id: 'darkness' }), limitOut, el('small', { textContent: 'Lower if shots are missed, higher for false shots. Normally 45.' })),
    text, liveView((b) => {
      if (b.state !== 'running') { text.textContent = ''; return; }
      const want = state.cameras[name].fps, slowFps = b.fps && b.fps < 0.85 * want, dark = b.light < state.threshold + 25;
      text.className = 'big ' + (slowFps || dark || b.light > 235 ? 'bad' : 'good');
      text.textContent = !b.fps ? '' : `${b.fps} pictures a second. ${slowFps ? `It should be ${want}: use a USB 3 port, or a shorter exposure.` : dark ? 'Too dark to see a black puck. Add IR light, or use a longer exposure.' : b.light > 235 ? 'Too bright. Use a shorter exposure.' : 'Speed and light look good.'}`;
    }), note);
  load(); go();
}

function clickerStep(page) {
  const body = el('tbody'), seen = noteLine(); seen.className = 'big';
  page.append(el('p', { textContent: 'Plug in the presentation clicker\'s USB receiver and press each button. You\'ll see what it does in the game. The game\'s window has to be the active one: click it once after opening it.' }), seen, el('table', {}, body),
    el('p', { textContent: 'With a menu open, Next moves the highlight and Back chooses. The laser and volume buttons don\'t reach the game.' }));
  for (const [cmd, text] of [['next', 'In play: get on with it. Ready early, skip a replay, play again. In free shoot: the next shooter. In H-O-R-S-E: call a different corner.'], ['back', 'In play: open the menu, to change game or player.'], ['menu', 'Open or close the menu.']]) body.append(el('tr', {}, el('td', {}, el('kbd', { textContent: { next: 'Next ▶', back: '◀ Back', menu: 'Black screen or Play' }[cmd] })), el('td', { textContent: text })));
  const listen = (e) => { const c = command(e); if (c) e.preventDefault(); if (['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return; seen.textContent = c ? `${KEYS[c]}: that works.` : `That button sends "${e.key === ' ' ? 'Space' : e.key}", which isn't a clicker command.`; if (c) { localStorage.setItem('snapshot.clicker', 'yes'); drawSteps(); } };
  addEventListener('keydown', listen); clean.push(() => removeEventListener('keydown', listen));
}

function test(page) {
  const note = noteLine(), v = state.venue, W = v.image_width_ft, H = v.image_height_ft, k = 600 / W, X = (m) => (m / 0.3048 + W / 2) * k, Y = (m) => (H + v.image_bottom_ft - m / 0.3048) * k;
  const net = svg('svg', { viewBox: `0 0 600 ${H * k}`, class: 'net' }), last = noteLine(); last.className = 'big';
  const draw = () => {
    net.replaceChildren(svg('rect', { width: 600, height: H * k, fill: '#0a3a23' }), svg('path', { d: `M${X(-0.915)} ${Y(0)}V${Y(1.22)}H${X(0.915)}V${Y(0)}`, fill: 'none', stroke: '#d4404c', 'stroke-width': 6 }), ...shots.filter((s) => s.type === 'shot').slice(-15).flatMap((s, i, all) => [svg('circle', { cx: X(s.x), cy: Y(s.y), r: 8, fill: i === all.length - 1 ? '#feb81c' : '#7d9b8a' }), svg('text', { x: X(s.x) + 12, y: Y(s.y) + 4 }, s.speed ? `${Math.round(s.speed / 0.44704)}` : '')]));
    const s = shots.at(-1); last.textContent = !s ? (state.source === 'cameras' ? 'Cameras are on. Take a shot.' : '') : s.type === 'unseen' ? 'A shot left your stick, but its landing wasn\'t seen. Check the tarp camera\'s view.' : `${s.speed ? `${Math.round(s.speed / 0.44704)} mph` : 'No speed'}, ${Math.abs(s.x / 0.3048).toFixed(1)} ft ${s.x < 0 ? 'left' : 'right'} of centre, ${(s.y / 0.3048).toFixed(1)} ft up`;
    on.textContent = state.source === 'cameras' ? 'Turn the cameras off' : 'Turn the cameras on';
  };
  const on = act('', async () => { state = await api('POST', '/source', { source: state.source === 'cameras' ? 'mouse' : 'cameras' }); shots = []; draw(); drawSteps(); }, note, 'main');
  page.append(el('p', { textContent: 'Turn the cameras on and take a few shots at known spots, such as each corner and the middle. The marks should land where the puck did, with speeds that make sense.' }), el('div', { className: 'row' }, on, el('a', { href: '/', textContent: 'Go to the game' })), note, last, net,
    el('p', { textContent: 'Next time, start with "python -m snapshot play" to have the cameras on from the beginning.' }));
  if (state.cameras.stick.enabled) { // the pad from above, with the puck on it
    const q = state.pad_ft, s = 400 / q.width, pad = svg('svg', { viewBox: `0 0 400 ${(q.near - q.far) * s}`, class: 'net' }), dot = svg('circle', { r: 0.125 * s, fill: '#111', visibility: 'hidden' }), say = noteLine(); say.textContent = 'The stick camera: move a puck on the pad and the dot should follow it. The tarp is at the top.';
    pad.append(svg('rect', { width: 400, height: (q.near - q.far) * s, fill: '#dfe9e4' }), dot); page.append(say, pad);
    onPuck = (m) => { dot.setAttribute('visibility', m.x === null ? 'hidden' : 'visible'); if (m.x !== null) { dot.setAttribute('cx', (m.x / 0.3048 - q.centre + q.width / 2) * s); dot.setAttribute('cy', (m.z / 0.3048 - q.far) * s); } };
  }
  onShot = draw; clean.push(() => { onShot = onPuck = null; }); draw();
}

const every = (f) => inUse().every(f);
const STEPS = [
  ['Room', room, () => localStorage.getItem('snapshot.room') === 'yes'], ['Cameras', cameras, () => null], ['Lens', lens, () => every((c) => state.cameras[c].lens)],
  ['Calibrate', calibrate, () => every((c) => state.cameras[c].calibrated === 'yes')], ['Light and speed', brightness, () => null], ['Clicker', clickerStep, () => localStorage.getItem('snapshot.clicker') === 'yes' || null], ['Test shots', test, () => (state.source === 'cameras' && shots.some((s) => s.type === 'shot')) || null],
];
function drawSteps() {
  [...$('steps').children].forEach((b, i) => { const d = STEPS[i][2](), mark = b.firstElementChild; mark.textContent = d ? '✓' : d === false ? '•' : ''; mark.className = d === false ? 'todo' : ''; mark.title = d ? 'Done' : d === false ? 'Still to do' : ''; if (i === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  $('status').textContent = { cameras: 'Cameras on', mouse: 'Cameras off', synthetic: 'Simulated cameras', replay: 'Replaying a clip' }[state.source] + (state.games ? ', game open' : '');
}
async function open(i) {
  if (i === step) return;
  for (const f of clean) f(); clean = []; const had = state.bench.state !== 'off'; step = i; location.hash = i + 1;
  if (had) try { state = await camera('tarp', null); } catch { /* the step itself will say */ }
  const page = $('page'); page.replaceChildren(el('h2', { textContent: STEPS[i][0] })); STEPS[i][1](page);
  if (i < STEPS.length - 1) page.append(el('div', { className: 'row' }, el('button', { textContent: `Next: ${STEPS[i + 1][0]}`, on: { click: () => open(i + 1) } })));
  drawSteps();
}
STEPS.forEach(([name], i) => $('steps').append(el('button', { on: { click: () => open(i) } }, el('i'), name)));

(function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws?page=setup`);
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.type === 'hello') { state.source = m.source; drawSteps(); onShot?.(); } else if (['shot', 'unseen'].includes(m.type)) { shots.push(m); onShot?.(); drawSteps(); } else if (m.type === 'puck') onPuck?.(m); };
  ws.onclose = () => { $('status').textContent = 'Snapshot stopped'; setTimeout(connect, 1500); };
})();
open(Math.min(STEPS.length, Math.max(1, +location.hash.slice(1) || 1)) - 1);

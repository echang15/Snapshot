import * as THREE from 'three';
import { FT, MPH, G, NET, PUCK, PRESETS, DIALS, SPOTS, RUSHES, spotPlace, makeRush, toRoom, toRink, makeShot, setStance, planSave, poseAt, resolveShot, settleTime, points, levelFor, dialsOf, goalieId, saveRate } from './sim.js';
import { buildRink, bounce } from './rink.js';
import { Broadcast } from './post.js';
import { Effects } from './effects.js';
import { Goalie, loadSkater } from './goalie.js';
import { play, setVolume, unlock } from './audio.js';
import { Players } from './players.js';

const $ = (id) => document.getElementById(id);
const venue = await fetch('/api/venue').then((r) => r.json());
const SPOT_KEYS = Object.keys(SPOTS), ROUND = 60;
const ATTEMPTS = 5, GET_SET = 6; // shootout and rush: tries per round, seconds to line up the next puck
const store = (k, v) => { try { return v === undefined ? JSON.parse(localStorage.getItem('snapshot.' + k)) : localStorage.setItem('snapshot.' + k, JSON.stringify(v)); } catch { return null; } };
const settings = { spot: 'front', muted: false, volume: 1, ...store('settings') };
const goalies = store('goalies') || {}; // each player's difficulty, by player id
if (!SPOTS[settings.spot]) settings.spot = 'front';

// ---- Rendering. The tarp is treated as a window into the rink, seen from the
// low behind the puck, so whatever is at the tarp plane (the goalie, by default) is life-size.
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
const eye = new THREE.Vector3(venue.puckX, venue.viewHeight, venue.puckToTarp);
camera.position.copy(eye);
const tv = new Broadcast(renderer, scene, camera);
const rink = buildRink(scene, renderer);
const goalie = await Goalie.load(renderer.capabilities.getMaxAnisotropy()); scene.add(goalie.group);
const skater = await loadSkater(); scene.add(skater);
const effects = new Effects(scene), puck = effects.puck;

let detail = 1, slow = 0; // on a computer that can't keep up, draw fewer pixels
function resize() {
  const a = venue.imageWidth / venue.imageHeight, w = Math.min(innerWidth, innerHeight * a), h = w / a;
  Object.assign($('stage').style, { width: w + 'px', height: h + 'px' }); $('stage').style.setProperty('--u', w / 100 + 'px');
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * detail); renderer.setSize(w, h, false);
  const n = 0.1, k = n / eye.z, L = -venue.imageWidth / 2, B = venue.imageBottom;
  camera.projectionMatrix.makePerspective((L - eye.x) * k, (-L - eye.x) * k, (B + venue.imageHeight - eye.y) * k, (B - eye.y) * k, n, 90, camera.coordinateSystem, camera.reversedDepth);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert(); tv.resize();
}
addEventListener('resize', resize); resize();

// ---- Game state
let spotLayout, stance, live = null, trip = null, // trip: the current skate toward the net
  mode = 'free', round = null, lamp = 0, bannerTimer;
const padSpot = new THREE.Vector3(venue.puckX, 0, venue.puckToTarp); // where the real puck waits
let easeFrom = null, easeT = 0, shownPose = null, wasDown = 0;
let input = 'mouse', noticeTimer; // input: where shots come from, as the server reports it
let shots = []; // this session's shots, all players; the full history is on the server
const goalieOf = (player) => { const g = goalies[player?.id ?? 'guest']; return g && dialsOf(g) ? g : 'college'; };
const level = () => levelFor(goalieOf(players.current));
const paused = () => players.isOpen || !$('difficulty').hidden; // someone is at the keyboard, not shooting

/** The rink as it is drawn right now. */
const layoutNow = () => (trip ? trip.run.at(trip.t) : spotLayout);

function reposition() {
  spotLayout = spotPlace(venue, SPOTS[settings.spot]);
  $('level').textContent = level().label; $('spot').textContent = SPOTS[settings.spot].label;
  store('settings', settings); players.showBests(); live = null; puck.visible = false; stance = setStance(level());
}

/** A shot from the cameras or the mouse. x, y: metres on the tarp. age: seconds since it hit. */
function takeShot({ x, y, speed, flightSpeed, age = 0, simulated }) {
  if (paused()) return;
  if (round && round.state !== 'running') return;
  $('stage').classList.remove('menu');
  let placeAt = () => spotLayout, elapsed = 0;
  if (trip) {
    if (live) return; // one shot per trip
    // You shot at the picture as it was when the puck left your stick: go back by the flight, the
    // time since impact, and the projector's own delay.
    if (!simulated) elapsed = makeShot(spotLayout, x, y, flightSpeed || speed).tarpTime + age + venue.displayLag;
    const from = trip.t - elapsed, run = trip.run;
    if (from < 0 || from > run.end) return;
    placeAt = (t) => run.at(from + t); trip.from = from;
  } else if (live) { if (!live.done) finish(live); live = null; stance = setStance(level()); }
  const shot = makeShot(placeAt(0), x, y, flightSpeed || speed), plan = planSave(level(), stance, placeAt, shot);
  const outcome = resolveShot(shot, plan, stance, placeAt);
  // A real puck has already reached the tarp, so pick the action up from there. If the goalie's
  // move began before that, start at the beginning of the move so it can be seen.
  const t = simulated ? 0 : trip ? elapsed : Math.min(shot.tarpTime, plan.react, outcome.t);
  live = { shot, plan, outcome, placeAt, speed, simulated, player: players.current, t, done: false, pos: null, vel: null };
}

function finish(s) {
  s.done = true;
  const { result, part, net } = s.outcome;
  play(part === 'traffic' ? 'save' : result === 'save' && part === 'glove' ? 'glove' : result);
  if (result === 'goal') { lamp = 1; rink.cheer(); callGoal(s.speed); }
  { const { x, y, z } = s.outcome.point; if (result !== 'goal') effects.spray([x, y, z + 0.12], [0, 0.5, 1.2], part === 'glove' ? 6 : 26, 1.3, 0.03); }
  const labels = { goal: 'Goal!', save: { glove: 'Glove save', blocker: 'Blocker save', pads: 'Pad save', stick: 'Stick save', skate: 'Skate save', mask: 'Off the mask' }[part] || 'Body save', post: 'Off the post', miss: part === 'traffic' ? 'Blocked in front' : 'Missed the net' };
  showResult(labels[result], result === 'goal' ? 'goal' : result === 'save' ? 'save' : 'none', s.speed);
  {
    const source = s.simulated ? 'mouse' : input;
    const row = { source, mode, goalie: goalieOf(s.player), spot: trip ? 'rush' : settings.spot, distance: Math.round(s.placeAt(0).dist / FT), x: +net.x.toFixed(3), y: +net.y.toFixed(3), mph: s.speed ? +(s.speed / MPH).toFixed(1) : null, result, part: part || '' };
    shots.push({ ...row, player: s.player?.id });
    players.save(s.player, 'shots', row).then((saved) => {
      if (!saved) return;
      const { before, after } = saved, streak = players.best(after, 'free');
      if (before.hardest && after.hardest > before.hardest) notice(`Hardest shot yet: ${Math.round(after.hardest)} mph`);
      else if (streak > 2 && streak > players.best(before, 'free')) notice(`Best goal streak: ${streak}`);
    });
    if (round) {
      round.streak = result === 'goal' ? round.streak + 1 : 0; round.goals += result === 'goal'; round.shots++; if (s.simulated) round.source = 'mouse'; // one mouse shot makes it a mouse round
      round.score += points(result, round.streak, s.speed);
      $('score').textContent = round.score; $('streak').textContent = round.streak > 1 ? `${Math.min(round.streak, 3)}x streak` : '';
    }
  }
  drawStats();
  // From here the puck is loose on the rink, so it is tracked in rink coordinates.
  const o = s.outcome, place = s.placeAt(o.t), r = () => Math.random() - 0.5;
  const before = s.shot.at(o.t - 0.01), [x, z] = toRink(place, o.point.x, o.point.z), [x1, z1] = toRink(place, before.x, before.z);
  const v = { x: (x - x1) / 0.01, y: (o.point.y - before.y) / 0.01, z: (z - z1) / 0.01 };
  s.pos = new THREE.Vector3(x, o.point.y, z);
  if (part === 'glove') s.vel = null;
  else if (part) { // off his gear, or off the teammate
    const pace = Math.hypot(v.x, v.z), k = (2.2 + Math.random() * 2.5) / pace;
    s.vel = new THREE.Vector3(-v.x * k + r() * 4, 0.6 + Math.random(), -v.z * k + r() * 1.5); s.pos.addScaledVector(s.vel, 0.16 / Math.hypot(s.vel.x, s.vel.z));
  } else if (result === 'post') s.vel = new THREE.Vector3(Math.sign(net.x) * 3 + r() * 4, 1 + Math.random() * 2, 4);
  else s.vel = new THREE.Vector3(v.x, v.y, v.z);
}

function movePuck(s, dt) {
  if (!s.vel) return; // in his glove
  s.vel.y -= G * dt; s.pos.addScaledVector(s.vel, dt);
  if (s.pos.y < PUCK.halfH) { s.pos.y = PUCK.halfH; s.vel.y = Math.abs(s.vel.y) > 0.6 ? -s.vel.y * 0.3 : 0; s.vel.x *= 0.995; s.vel.z *= 0.995; }
  if (s.outcome.result === 'goal') { // the net catches it
    const depth = -0.9 + 0.38 * Math.min(s.pos.y / NET.h, 1), side = NET.halfW - 0.1;
    if (s.pos.z < depth) { if (s.vel.z < -3) rink.hitNet(s.pos); s.pos.z = depth; s.vel.set(s.vel.x * 0.05, Math.min(s.vel.y, 0) * 0.2, 0.5); }
    if (s.pos.z < -0.05 && Math.abs(s.pos.x) > side) { s.pos.x = Math.sign(s.pos.x) * side; s.vel.x = 0; }
  } else bounce(s.pos, s.vel);
}

/** Where to draw the puck, in room coordinates. */
function puckInRoom(s, place, pose) {
  if (!s.done) return s.shot.at(s.t);
  if (!s.vel) return { x: place.goalieX + pose.x + pose.glove[0] * pose.size, y: pose.glove[1] * pose.size, z: place.goalieZ + 0.03 };
  const [x, z] = toRoom(place, s.pos.x, s.pos.z); return { x, y: s.pos.y, z };
}

// ---- Modes
function banner(html, ms) { $('center').innerHTML = html; $('center').hidden = false; clearTimeout(bannerTimer); if (ms) bannerTimer = setTimeout(() => { $('center').hidden = true; }, ms); }
function setMode(m) {
  mode = m; clearTimeout(bannerTimer); $('center').hidden = true; $('game').hidden = m === 'free';
  live = null; trip = null; puck.visible = false; stance = setStance(level());
  round = m === 'free' ? null : { state: 'countdown', left: m === 'timed' ? 3.999 : GET_SET, attempt: 1, score: 0, goals: 0, shots: 0, streak: 0, shown: null, source: input, player: players.current };
  if (m in RUSHES) startTrip();
  $('score').textContent = 0; $('streak').textContent = ''; $('unit').textContent = m === 'timed' ? 'sec' : `of ${ATTEMPTS}`; $('clock').textContent = m === 'timed' ? ROUND : 1;
}
function startTrip() { trip = { run: makeRush(mode, venue, level()), t: 0, pace: 1, stride: 0 }; stance = setStance(level()); live = null; puck.visible = false; }

function tickRound(dt) {
  if (!round || round.state === 'over' || paused()) return;
  if (mode in RUSHES) return tickTrip(dt);
  round.left -= dt;
  if (round.state === 'countdown') {
    const c = Math.floor(round.left);
    if (c !== round.shown && c > 0) { round.shown = c; banner(c); play('beep'); }
    if (round.left <= 1) { round.state = 'running'; round.left = ROUND; banner('Shoot!', 700); }
    return;
  }
  $('clock').textContent = Math.max(0, Math.ceil(round.left));
  if (round.left <= 0 && !(live && !live.done)) endRound(); // a shot already in the air at the buzzer still counts
}

function tickTrip(dt) {
  if (round.state === 'countdown') {
    round.left -= dt; const c = Math.ceil(round.left);
    if (c !== round.shown && c > 0) { round.shown = c; banner(`${c}<small>${RUSHES[mode]}, attempt ${round.attempt} of ${ATTEMPTS}</small><small>Puck on the pad. Shoot whenever you see an opening.</small>`); }
    if (round.left <= 0) { round.state = 'running'; $('center').hidden = true; play('whistle'); }
    return;
  }
  if (live && !live.done) trip.t = trip.from + live.t; // the shot and the skating share one clock
  else {
    if (live?.done || trip.t > trip.run.end) trip.pace = Math.max(0, trip.pace - dt * 1.8); // glide to a stop
    trip.t = Math.min(trip.t + dt * trip.pace, Math.max(trip.t, trip.run.end + 0.25));
  }
  if (!live && trip.t < trip.run.end && (trip.stride -= dt) < 0) { trip.stride = 0.38; play('stride'); }
  // Allow for a puck that left the stick in time but hasn't been reported yet.
  trip.over = !live && trip.t >= trip.run.end ? (trip.over || 0) + dt : 0;
  if (trip.over > 0.9 && !trip.missed) { trip.missed = true; round.streak = 0; showResult('No shot', 'none', null); }
  if (trip.over > 2.2 || (live?.done && live.t > live.outcome.t + 2.2)) nextTrip();
}
function nextTrip() {
  if (round.attempt === ATTEMPTS) return endRound();
  round.attempt++; $('clock').textContent = round.attempt; round.state = 'countdown'; round.left = GET_SET; round.shown = null; startTrip();
}

function endRound() {
  round.state = 'over';
  const { player, score, goals, shots: n, source } = round, old = player && source === input ? players.best(player, mode) : null;
  const line = !n ? 'No shots taken' : !player ? 'Playing as a guest, so not saved' : score > (old || 0) ? 'New personal best' : `Personal best: ${old || 0}`;
  const key = { timed: 2, shootout: 3, rush: 4 }[mode];
  banner(`${score} points<small>${goals} goals on ${n} shots</small><small>${line}</small><small>${key}: play again &nbsp; N: next player &nbsp; 1: free shoot</small>`);
  if (n) players.save(player, 'rounds', { source, mode, goalie: goalieOf(player), spot: mode in RUSHES ? 'rush' : settings.spot, distance: Math.round(spotLayout.dist / FT), score, goals, shots: n });
  play('miss');
}

// ---- Difficulty panel
const openDifficulty = () => { $('dwho').textContent = players.current?.name ?? 'Guest'; $('difficulty').hidden = false; drawDifficulty(); };
const closeDifficulty = () => { $('difficulty').hidden = true; document.activeElement?.blur(); };
function setGoalie(id) {
  if (id !== goalieOf(players.current)) { goalies[players.current?.id ?? 'guest'] = id; store('goalies', goalies); leaveRound(); reposition(); }
  drawDifficulty();
}
function drawDifficulty() {
  const id = goalieOf(players.current), dials = dialsOf(id);
  for (const b of $('presets').children) b.setAttribute('aria-pressed', b.dataset.id === id);
  [...$('dials').children].forEach((row, i) => { row.children[1].value = dials[i]; row.children[2].textContent = dials[i] + DIALS[i].unit; });
  // What it means for this player, at the speed they shoot.
  const mine = shots.filter((q) => q.player === players.current?.id && q.mph).map((q) => q.mph), hardest = players.current?.hardest;
  const mph = mine.length ? mine.reduce((a, b) => a + b) / mine.length : hardest ? hardest * 0.8 : 40;
  const rate = (m) => Math.round(saveRate(venue, level(), mph * MPH, settings.spot, m) * 10);
  $('expect').textContent = `At ${Math.round(mph)} mph${mine.length || hardest ? '' : ' (no shots measured yet)'}, he stops about ${rate(null)} in 10 shots on net from here (${SPOTS[settings.spot].label.toLowerCase()}) and ${rate('shootout')} in 10 in a shootout. Aim well and you'll beat that.`;
}
for (const [id, p] of Object.entries(PRESETS)) { const b = document.createElement('button'); b.textContent = p.label; b.dataset.id = id; b.addEventListener('click', () => setGoalie(id)); $('presets').append(b); }
DIALS.forEach((d, i) => {
  const row = document.createElement('label'), slider = document.createElement('input');
  Object.assign(slider, { type: 'range', min: d.min, max: d.max, step: d.step });
  slider.addEventListener('input', () => { const v = dialsOf(goalieOf(players.current)); v[i] = +slider.value; setGoalie(goalieId(v)); });
  const name = document.createElement('span'); name.textContent = d.name;
  row.append(name, slider, document.createElement('output')); $('dials').append(row);
});
$('dclose').addEventListener('click', closeDifficulty);

// ---- Panels
let callTimer;
/** The broadcast graphic that sweeps in after a goal. */
function callGoal(speed) {
  $('call').innerHTML = `<b>Goal</b><span>${speed ? `${Math.round(speed / MPH)} mph` : ''}</span>`;
  $('call').hidden = true; void $('call').offsetWidth; $('call').hidden = false; clearTimeout(callTimer); callTimer = setTimeout(() => { $('call').hidden = true; }, 2300);
}
function showResult(text, kind, speed) {
  $('result').textContent = text; $('result').className = kind; $('speed').textContent = speed ? Math.round(speed / MPH) : '--';
}
function notice(text, bad) {
  $('notice').textContent = text; $('notice').className = bad ? 'bad' : ''; $('notice').hidden = false;
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
}
const players = new Players({
  spot: () => settings.spot, goalieOf, onNotice: notice, onDifficulty: () => openDifficulty(),
  onRemove: (p) => { delete goalies[p.id]; store('goalies', goalies); },
  onChange: () => { reposition(); if (round?.state === 'over') setMode(mode); drawStats(); showResult('Ready', '', null); },
});
function drawStats() {
  const s = shots.filter((q) => q.player === players.current?.id), goals = s.filter((q) => q.result === 'goal').length, mph = s.map((q) => q.mph).filter(Boolean);
  $('goals').textContent = goals; $('shots').textContent = s.length; $('onnet').textContent = goals + s.filter((q) => q.result === 'save').length;
  $('avg').textContent = mph.length ? Math.round(mph.reduce((a, b) => a + b) / mph.length) : '--'; $('top').textContent = mph.length ? Math.round(Math.max(...mph)) : '--';
  const c = $('chart'), g = c.getContext('2d'), k = 250 / (NET.halfW * 2), X = (x) => 150 + x * k, Y = (y) => 214 - y * k;
  g.clearRect(0, 0, 300, 236);
  g.strokeStyle = '#d4404c'; g.lineWidth = 6; g.strokeRect(X(-NET.halfW), Y(NET.h), 250, NET.h * k);
  g.clearRect(0, 217.5, 300, 20); g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(X(0), Y(NET.h) + 3); g.lineTo(X(0), Y(0)); g.moveTo(X(-NET.halfW) + 3, Y(NET.h / 2)); g.lineTo(X(NET.halfW) - 3, Y(NET.h / 2)); g.stroke();
  for (const q of s.slice(-60)) {
    g.fillStyle = { goal: '#5fe08a', save: '#feb81c' }[q.result] || '#7d8b97';
    g.beginPath(); g.arc(Math.min(293, Math.max(7, X(q.x))), Math.max(7, Y(q.y)), 6, 0, 7); g.fill();
  }
  g.font = '600 21px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.strokeStyle = '#0a1118'; g.lineWidth = 5;
  for (const sx of [-1, 1]) for (const hi of [1, 0]) { // goals / shots on net in each quarter
    const z = s.filter((q) => (q.result === 'goal' || q.result === 'save') && (q.x >= 0) === (sx > 0) && (q.y >= NET.h / 2) === !!hi);
    if (z.length) { const t = `${z.filter((q) => q.result === 'goal').length}/${z.length}`, a = [t, X(sx * NET.halfW / 2), Y(NET.h * (hi ? 0.75 : 0.25)) + 7]; g.strokeText(...a); g.fillText(...a); }
  }
}
// ---- Input
const cycle = (list, v, by = 1) => list[(list.indexOf(v) + by + list.length) % list.length];
const leaveRound = () => { if (round) setMode('free'); };
const changeSpot = (by) => { if (!midRound()) { settings.spot = cycle(SPOT_KEYS, settings.spot, by); leaveRound(); reposition(); } };
const exportCsv = () => { const a = document.createElement('a'); a.href = '/api/shots.csv'; a.download = ''; a.click(); };
const midRound = () => round && round.state !== 'over'; // no changing the goalie halfway through a scored round
const applySound = () => { setVolume(settings.muted ? 0 : settings.volume); $('sound').textContent = settings.muted ? 'Sound off' : settings.volume < 1 ? `Sound ${Math.round(settings.volume * 100)}%` : 'Sound on'; };
const changeSound = (to) => { Object.assign(settings, to); store('settings', settings); applySound(); notice($('sound').textContent); };
const changeVolume = (by) => { changeSound({ muted: false, volume: Math.min(1, Math.max(0.2, Math.round((settings.volume + by) * 5) / 5)) }); play('beep'); };
applySound();
const actions = {
  mute: () => changeSound({ muted: !settings.muted }), louder: () => changeVolume(0.2), quieter: () => changeVolume(-0.2),
  players: () => { if (!midRound()) players.open(); },
  next: () => { if (!midRound()) players.next(); },
  free: () => setMode('free'), timed: () => setMode('timed'), shootout: () => setMode('shootout'), rush: () => setMode('rush'),
  level: () => { if (!midRound()) openDifficulty(); },
  spot: () => changeSpot(1), spotBack: () => changeSpot(-1),
  go: () => { if (trip && round.state === 'countdown') round.left = Math.min(round.left, 1); }, // ready early
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
  export: exportCsv,
  reset: () => { shots = shots.filter((q) => q.player !== players.current?.id); drawStats(); showResult('Ready', '', null); },
};
const keys = { 1: 'free', 2: 'timed', 3: 'shootout', 4: 'rush', g: 'level', s: 'spot', a: 'spotBack', ' ': 'go', f: 'full', e: 'export', r: 'reset', p: 'players', n: 'next', m: 'mute', '-': 'quieter', '=': 'louder', '+': 'louder' };
addEventListener('keydown', (e) => { unlock(); if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$('difficulty').hidden) { if (e.key === 'Escape' || e.key.toLowerCase() === 'g') closeDifficulty(); return; }
  if (players.isOpen) { if (e.key === 'Escape' || (e.key.toLowerCase() === 'p' && e.target.tagName !== 'INPUT')) players.close(); return; }
  const a = keys[e.key.toLowerCase()]; if (a) { e.preventDefault(); actions[a](); } });
$('menu').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { actions[b.dataset.act](); b.blur(); } });
let idle; const wake = (e) => {
  // The menu opens from the top edge, above the crossbar, so it never blocks a mouse shot.
  if (e) { const b = $('view').getBoundingClientRect(); $('stage').classList.toggle('menu', (e.clientY - b.top) / b.height < 0.055); }
  $('stage').classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => $('stage').classList.add('idle'), 6000); };
addEventListener('mousemove', wake); wake(); $('stage').classList.add('menu');

// Mouse shots: hold to charge, release to shoot at the pointer.
let charge = null;
const power = () => 30 + 60 * Math.min(1, (performance.now() - charge) / 900);
$('view').addEventListener('pointerdown', () => { unlock(); charge = performance.now(); $('power').hidden = false; });
addEventListener('pointerup', (e) => {
  if (charge === null) return;
  const b = $('view').getBoundingClientRect(), mph = power(); charge = null; $('power').hidden = true;
  takeShot({ x: ((e.clientX - b.left) / b.width - 0.5) * venue.imageWidth, y: venue.imageBottom + (1 - (e.clientY - b.top) / b.height) * venue.imageHeight, speed: mph * MPH, simulated: true });
});

function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`), link = $('link');
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'hello') { input = m.source === 'cameras' ? 'camera' : m.source; players.load(input); link.className = ''; link.textContent = { mouse: 'Mouse mode: hold, aim, release', synthetic: 'Simulated cameras', cameras: 'Cameras on', replay: 'Replaying a clip' }[m.source]; }
    else if (m.type === 'shot') takeShot({ x: m.x, y: m.y, speed: m.speed, flightSpeed: m.flight_speed, age: m.age });
    else if (m.type === 'unseen') showResult('Shot not located', 'none', m.speed);
  };
  ws.onclose = () => { link.className = 'bad'; link.textContent = 'Tracker disconnected'; setTimeout(connect, 1500); };
}

reposition(); drawStats(); connect();

// ---- Main loop
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const took = now - last, dt = Math.min(0.05, took / 1000); last = now;
  if (took < 250) slow = Math.max(0, slow + (took > 24 ? 1 : -1)); // longer gaps are a hidden tab, not slow drawing
  if (slow > 90 && detail > 0.55) { detail *= 0.8; slow = 0; resize(); }
  tickRound(dt);
  if (charge !== null) $('power').firstElementChild.style.width = (power() - 30) / 0.6 + '%';
  if (live) {
    const s = live; s.t += dt;
    if (!s.done && s.t >= s.outcome.t) finish(s);
    if (s.done) movePuck(s, dt);
    if (!trip && s.t > s.outcome.t + 2.2) { live = null; stance = setStance(level()); easeFrom = shownPose; easeT = 0; }
  }
  const place = layoutNow();
  let pose = poseAt(live?.plan, stance, live ? Math.min(live.t, settleTime(live.outcome, live.plan)) : 0, place.spread);
  if (easeFrom && !live && easeT < 0.6) { // skate back to the set position
    easeT += dt; const u = Math.min(1, easeT / 0.6), e = u * u * (3 - 2 * u), out = {};
    for (const k in pose) out[k] = Array.isArray(pose[k]) ? pose[k].map((v, i) => easeFrom[k][i] + (v - easeFrom[k][i]) * e) : easeFrom[k] + (pose[k] - easeFrom[k]) * e;
    pose = out;
  }
  shownPose = pose;
  if (pose.butterfly > 0.55 && wasDown <= 0.55) for (const s of [-1, 1]) effects.spray([place.goalieX + pose.x + s * 0.5 * pose.size, 0.02, place.goalieZ + 0.12], [s * 1.5, 0.9, 0.7], 55, 0.9, 0.22); // his pads hit the ice
  wasDown = pose.butterfly;
  if (live) {
    const p = puckInRoom(live, place, pose); puck.position.set(p.x, p.y, p.z);
    // Until a real puck reaches the tarp plane there is nothing virtual to draw.
    puck.visible = live.simulated || live.done || p.z < 0;
    puck.rotation.y = live.t * 22; puck.rotation.x = live.done && live.vel ? Math.sin(live.t * 15) * Math.min(0.9, live.pos.y * 2) : 0.12 * Math.sin(live.t * 30);
  } else puck.visible = false;
  rink.group.position.set(place.goalX, 0, place.goalZ); rink.group.rotation.y = place.turn;
  skater.visible = place.trafficZ !== undefined;
  if (skater.visible) { skater.position.set(place.trafficX + stance.traffic, 0, place.trafficZ); skater.rotation.y = Math.sin(now / 900) * 0.03; }
  $('stage').classList.toggle('clear', !!trip && round.state === 'running' && !live && !trip.missed); // nothing in front of the net while you look for a hole
  $('where').textContent = `${trip ? RUSHES[mode] : SPOTS[settings.spot].label}, ${Math.round(place.dist / FT)} ft`;
  goalie.update(pose, place.goalieX, place.goalieZ, now / 1000, puck.visible ? puck.position : padSpot);
  lamp = Math.max(0, lamp - dt / 3); rink.setLamp(lamp > 0 ? Math.min(1, lamp * 3) * (0.6 + 0.4 * Math.sin(now / 60)) : 0);
  const s = live, fast = s && (s.done ? s.vel?.length() > 6 : true);
  effects.update(dt, renderer.domElement.height, !fast ? null : !s.done ? (ago) => (s.t > ago ? s.shot.at(s.t - ago) : null) : (ago) => { const [x, z] = toRoom(place, s.pos.x - s.vel.x * ago, s.pos.z - s.vel.z * ago); return { x, y: s.pos.y - s.vel.y * ago, z }; });
  tv.goal = lamp * (0.5 + 0.5 * Math.sin(now / 60)); rink.update(now / 1000, dt);
  tv.render(now / 1000, place.dist);
});

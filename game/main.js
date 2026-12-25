import * as THREE from 'three';
import { FT, MPH, G, NET, PUCK, PRESETS, DIALS, SPOTS, RUSHES, spotPlace, makeRush, toRoom, toRink, makeShot, setStance, planSave, poseAt, resolveShot, settleTime, points, levelFor, dialsOf, goalieId, saveRate } from './sim.js';
import { buildRink, bounce } from './rink.js';
import { Broadcast } from './post.js';
import { Effects } from './effects.js';
import { Goalie, loadSkater } from './goalie.js';
import { play, setVolume, setTension, unlock } from './audio.js';
import { Players } from './players.js';
import { Replay } from './replay.js';
import { Report } from './report.js';
import { reaction, react, Habits } from './moves.js';
import { ZONES, TARGET, summarize, nextTarget, judge, describe } from './feedback.js';

const $ = (id) => document.getElementById(id);
const venue = await fetch('/api/venue').then((r) => r.json());
const SPOT_KEYS = Object.keys(SPOTS), ROUND = 60;
const ATTEMPTS = 5, GET_SET = 6; // shootout and rush: tries per round, seconds to line up the next puck
const store = (k, v) => { try { return v === undefined ? JSON.parse(localStorage.getItem('snapshot.' + k)) : localStorage.setItem('snapshot.' + k, JSON.stringify(v)); } catch { return null; } };
const settings = { spot: 'front', muted: false, volume: 1, ...store('settings') };
const PICTURE = { brightness: 100, contrast: 100, colour: 100, shadows: 0 }; // the picture as designed, on a monitor
settings.picture = { ...PICTURE, ...settings.picture };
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
const ring = new THREE.Group(); { // marks the target on the net, in front of everything
  const glow = (geo, opacity) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfeb81c).multiplyScalar(1.5), transparent: true, opacity, depthTest: false, depthWrite: false })); m.renderOrder = 20; ring.add(m); };
  glow(new THREE.RingGeometry(TARGET.r - 0.022, TARGET.r, 64), 1); glow(new THREE.CircleGeometry(TARGET.r - 0.022, 64), 0.16); glow(new THREE.CircleGeometry(0.03, 32), 0.9);
  ring.visible = false; rink.group.add(ring);
}

let detail = 1, slow = 0; // on a computer that can't keep up, draw fewer pixels
function resize() {
  const a = venue.imageWidth / venue.imageHeight, w = Math.min(innerWidth, innerHeight * a), h = w / a;
  Object.assign($('stage').style, { width: w + 'px', height: h + 'px' }); $('stage').style.setProperty('--u', w / 100 + 'px');
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * detail); renderer.setSize(w, h, false); tv.resize(); tarpView();
}
/** Draws from the shooter's eye, through the tarp. Replays use their own camera. */
function tarpView() {
  camera.position.copy(eye); camera.quaternion.identity();
  const n = 0.1, k = n / eye.z, L = -venue.imageWidth / 2, B = venue.imageBottom;
  camera.projectionMatrix.makePerspective((L - eye.x) * k, (-L - eye.x) * k, (B + venue.imageHeight - eye.y) * k, (B - eye.y) * k, n, 90, camera.coordinateSystem, camera.reversedDepth);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
addEventListener('resize', resize); resize();

// ---- Game state
let spotLayout, stance, live = null, trip = null, // trip: the current skate toward the net
  mode = 'free', round = null, lamp = 0, bannerTimer;
const padSpot = new THREE.Vector3(venue.puckX, 0, venue.puckToTarp); // where the real puck waits
let easeFrom = null, easeT = 0, shownPose = null, wasDown = 0, waited = 0;
let replay = null, wipeTimer; // replay: the goal being shown again
const habits = new Habits();
let input = 'mouse', noticeTimer; // input: where shots come from, as the server reports it
let shots = []; // this session's shots, all players; the full history is on the server
const goalieOf = (player) => { const g = goalies[player?.id ?? 'guest']; return g && dialsOf(g) ? g : 'college'; };
const level = () => levelFor(goalieOf(players.current));
const paused = () => players.isOpen || ['difficulty', 'picture', 'report'].some((id) => !$(id).hidden); // someone is at the keyboard, not shooting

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
  if (replay || (mode === 'target' && (live || !round.target))) return;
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
  live = { shot, plan, outcome, placeAt, speed, simulated, player: players.current, t, done: false, pos: null, vel: null, path: [], reaction: reaction(outcome) };
}

function finish(s) {
  s.done = true;
  const { result, part, net } = s.outcome;
  const near = result === 'miss' && Math.abs(net.x) < NET.halfW + 0.25 && net.y < NET.h + 0.25;
  if (result === 'goal') { play('net'); play('horn', { delay: 0.12 }); play('cheer', { delay: 0.05 }); }
  else if (result === 'miss' && part !== 'traffic') play('boards', { delay: 0.12 });
  else play(result === 'post' ? 'post' : { glove: 'glove', stick: 'stick', skate: 'stick', blocker: 'stick' }[part] || 'save');
  if (result === 'post' || near || (result === 'save' && Math.random() < 0.4)) { play('ohh', { delay: 0.15, gain: result === 'save' ? 0.6 : 1 }); rink.gasp(); }
  if (result === 'goal') { lamp = 1; rink.cheer(); callGoal(s.speed); }
  { const { x, y, z } = s.outcome.point; if (result !== 'goal') effects.spray([x, y, z + 0.12], [0, 0.5, 1.2], part === 'glove' ? 6 : 26, 1.3, 0.03); }
  const labels = { goal: 'Goal!', save: { glove: 'Glove save', blocker: 'Blocker save', pads: 'Pad save', stick: 'Stick save', skate: 'Skate save', mask: 'Off the mask' }[part] || 'Body save', post: 'Off the post', miss: part === 'traffic' ? 'Blocked in front' : 'Missed the net' };
  const aim = round?.target && judge(round.target, net.x, net.y);
  showResult(labels[result], result === 'goal' ? 'goal' : result === 'save' ? 'save' : 'none', s.speed, aim ? aim.text : describe(s.outcome));
  {
    const source = s.simulated ? 'mouse' : input;
    const row = { source, mode, goalie: goalieOf(s.player), spot: trip ? 'rush' : settings.spot, distance: Math.round(s.placeAt(0).dist / FT), x: +net.x.toFixed(3), y: +net.y.toFixed(3), mph: s.speed ? +(s.speed / MPH).toFixed(1) : null, result, part: part || '' };
    shots.push({ ...row, time: new Date().toISOString(), player: s.player?.id });
    players.save(s.player, 'shots', row).then((saved) => {
      if (!saved) return;
      const { before, after } = saved, streak = players.best(after, 'free');
      if (before.hardest && after.hardest > before.hardest) notice(`Hardest shot yet: ${Math.round(after.hardest)} mph`);
      else if (streak > 2 && streak > players.best(before, 'free')) notice(`Best goal streak: ${streak}`);
    });
    if (round) {
      const won = aim ? aim.hit : result === 'goal';
      round.streak = won ? round.streak + 1 : 0; round.hits += won; round.goals += result === 'goal'; round.shots++; if (s.simulated) round.source = 'mouse'; // one mouse shot makes it a mouse round
      round.score += aim ? (aim.hit ? 100 + 50 * (result === 'goal') : 0) : points(result, round.streak, s.speed);
      if (aim) banner(aim.hit ? 'Hit!' : `<small>${aim.text}</small>`, 1100);
      $('score').textContent = round.score; $('streak').textContent = round.streak < 2 ? '' : aim ? `${round.streak} in a row` : `${Math.min(round.streak, 3)}x streak`;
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
    if (s.pos.z < depth) { if (s.vel.z < -3) { rink.hitNet(s.pos); s.netAt = { t: s.t, at: s.pos.clone() }; } s.pos.z = depth; s.vel.set(s.vel.x * 0.05, Math.min(s.vel.y, 0) * 0.2, 0.5); }
    if (s.pos.z < -0.05 && Math.abs(s.pos.x) > side) { s.pos.x = Math.sign(s.pos.x) * side; s.vel.x = 0; }
  } else bounce(s.pos, s.vel);
}

/** Where to draw the puck, in room coordinates. */
function puckInRoom(s, place, pose) {
  if (!s.done) return s.shot.at(s.t);
  if (!s.vel) return { x: place.goalieX + pose.x + pose.glove[0] * pose.size, y: pose.glove[1] * pose.size, z: place.goalieZ + 0.03 };
  const [x, z] = toRoom(place, s.pos.x, s.pos.z); return { x, y: s.pos.y, z };
}

/** The same in rink coordinates, for the replay. */
const puckOnRink = (s) => { if (s.vel) return s.pos.clone(); const place = layoutNow(), p = puckInRoom(s, place, shownPose), [x, z] = toRink(place, p.x, p.z); return new THREE.Vector3(x, p.y, z); };
const toRoomPoint = (place, p) => { const [x, z] = toRoom(place, p.x, p.z); return { x, y: p.y, z }; };

// ---- Modes
function banner(html, ms) { $('center').innerHTML = html; $('center').hidden = false; clearTimeout(bannerTimer); if (ms) bannerTimer = setTimeout(() => { $('center').hidden = true; }, ms); }
function setMode(m) {
  mode = m; clearTimeout(bannerTimer); stopReplay(); $('center').hidden = true; $('game').hidden = m === 'free';
  live = null; trip = null; puck.visible = false; stance = setStance(level());
  round = m === 'free' ? null : { state: 'countdown', left: m in RUSHES ? GET_SET : 3.999, attempt: 1, score: 0, goals: 0, hits: 0, target: null, known: null, shots: 0, streak: 0, shown: null, source: input, player: players.current };
  if (m in RUSHES) startTrip();
  if (m === 'target' && players.current) { const r = round; players.history().then((old) => { r.known = summarize(old); }, () => {}); } // so it can favour your weak spots
  $('score').textContent = 0; $('streak').textContent = ''; $('unit').textContent = m === 'timed' ? 'sec' : `of ${m === 'target' ? TARGET.shots : ATTEMPTS}`; $('clock').textContent = m === 'timed' ? ROUND : 1;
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
  if (mode === 'target') {
    if (live || round.target) return;
    if (round.shots >= TARGET.shots) return endRound();
    round.target = nextTarget(round.known || summarize(mine()), round.last); round.last = round.target; $('clock').textContent = round.shots + 1; return;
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
  if (live?.done && live.outcome.result === 'goal') { // show it again first
    if (!trip.shown && live.t > live.outcome.t + 1.7) { trip.shown = true; const s = live, from = trip.from; wipe(() => { replay = new Replay(s, from); $('call').hidden = true; $('stage').classList.add('replay'); }); }
    return;
  }
  if (trip.over > 2.2 || (live?.done && live.t > live.outcome.t + 2.2)) nextTrip();
}
function nextTrip() {
  if (round.attempt === ATTEMPTS) return endRound();
  round.attempt++; $('clock').textContent = round.attempt; round.state = 'countdown'; round.left = GET_SET; round.shown = null; startTrip();
}

/** Sweeps the team colours across the screen, and changes the picture behind them. */
function wipe(change) {
  clearTimeout(wipeTimer); $('wipe').hidden = true; void $('wipe').offsetWidth; $('wipe').hidden = false;
  wipeTimer = setTimeout(() => { change(); wipeTimer = setTimeout(() => { $('wipe').hidden = true; }, 420); }, 330);
}
function stopReplay() { clearTimeout(wipeTimer); $('wipe').hidden = true; $('stage').classList.remove('replay'); if (replay) { replay = null; tarpView(); } }
function endReplay() { if (!replay || replay.leaving) return; replay.leaving = true; wipe(() => { replay = null; $('stage').classList.remove('replay'); tarpView(); nextTrip(); }); }

function endRound() {
  round.state = 'over';
  const { player, score, goals, shots: n, source } = round, old = player && source === input ? players.best(player, mode) : null;
  const line = !n ? 'No shots taken' : !player ? 'Playing as a guest, so not saved' : score > (old || 0) ? 'New personal best' : `Personal best: ${old || 0}`;
  const key = { timed: 2, shootout: 3, rush: 4, target: 5 }[mode];
  banner(`${score} points<small>${mode === 'target' ? `${round.hits} of ${n} on target` : `${goals} goals on ${n} shots`}</small><small>${line}</small><small>${key}: play again &nbsp; N: next player &nbsp; 1: free shoot</small>`);
  if (n) players.save(player, 'rounds', { source, mode, goalie: goalieOf(player), spot: mode in RUSHES ? 'rush' : settings.spot, distance: Math.round(spotLayout.dist / FT), score, goals, shots: n });
  play('buzzer');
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

// ---- Picture panel
const applyPicture = () => tv.setPicture(settings.picture);
applyPicture();
const PICTURE_DIALS = [['brightness', 'Brightness', 40, 250, 5], ['contrast', 'Contrast', 60, 160, 5], ['colour', 'Colour', 0, 180, 5], ['shadows', 'Shadow detail', 0, 100, 5]];
const drawPicture = () => PICTURE_DIALS.forEach(([k], i) => { const row = $('looks').children[i]; row.children[1].value = settings.picture[k]; row.children[2].textContent = settings.picture[k] + '%'; });
const setPicture = (to) => { Object.assign(settings.picture, to); store('settings', settings); applyPicture(); drawPicture(); };
for (const [k, name, min, max, step] of PICTURE_DIALS) {
  const row = document.createElement('label'), slider = document.createElement('input'), label = document.createElement('span'); label.textContent = name;
  Object.assign(slider, { type: 'range', min, max, step }); slider.addEventListener('input', () => setPicture({ [k]: +slider.value }));
  row.append(label, slider, document.createElement('output')); $('looks').append(row);
}
$('standard').addEventListener('click', () => setPicture(PICTURE));
$('projector').addEventListener('click', () => setPicture({ brightness: 130, contrast: 105, colour: 115, shadows: 30 }));
drawPicture();

// ---- Panels
let callTimer;
/** The broadcast graphic that sweeps in after a goal. */
function callGoal(speed) {
  $('call').innerHTML = `<b>Goal</b><span>${speed ? `${Math.round(speed / MPH)} mph` : ''}</span>`;
  $('call').hidden = true; void $('call').offsetWidth; $('call').hidden = false; clearTimeout(callTimer); callTimer = setTimeout(() => { $('call').hidden = true; }, 2300);
}
function showResult(text, kind, speed, detail = '') {
  $('detail').textContent = detail;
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
const mine = () => shots.filter((q) => q.player === players.current?.id);
const report = new Report({ session: mine, history: async () => (players.current ? players.history() : null), name: () => players.current?.name ?? 'Guest' });
function drawStats() {
  const s = mine(), goals = s.filter((q) => q.result === 'goal').length, mph = s.map((q) => q.mph).filter(Boolean);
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
  free: () => setMode('free'), timed: () => setMode('timed'), shootout: () => setMode('shootout'), rush: () => setMode('rush'), target: () => setMode('target'),
  picture: () => { $('picture').hidden = false; }, report: () => { if (!midRound()) report.open(); },
  level: () => { if (!midRound()) openDifficulty(); },
  spot: () => changeSpot(1), spotBack: () => changeSpot(-1),
  go: () => { if (replay) return endReplay(); if (trip && round.state === 'countdown') round.left = Math.min(round.left, 1); }, // ready early
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
  export: exportCsv,
  reset: () => { shots = shots.filter((q) => q.player !== players.current?.id); drawStats(); showResult('Ready', '', null); },
};
const keys = { 1: 'free', 2: 'timed', 3: 'shootout', 4: 'rush', 5: 'target', b: 'picture', h: 'report', g: 'level', s: 'spot', a: 'spotBack', ' ': 'go', f: 'full', e: 'export', r: 'reset', p: 'players', n: 'next', m: 'mute', '-': 'quieter', '=': 'louder', '+': 'louder' };
addEventListener('keydown', (e) => { unlock(); if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$('difficulty').hidden) { if (e.key === 'Escape' || e.key.toLowerCase() === 'g') closeDifficulty(); return; }
  for (const [id, key] of [['picture', 'b'], ['report', 'h']]) if (!$(id).hidden) { if (e.key === 'Escape' || e.key.toLowerCase() === key) closePanel(id); return; }
  if (players.isOpen) { if (e.key === 'Escape' || (e.key.toLowerCase() === 'p' && e.target.tagName !== 'INPUT')) players.close(); return; }
  const a = keys[e.key.toLowerCase()]; if (a) { e.preventDefault(); actions[a](); } });
const closePanel = (id) => { $(id).hidden = true; document.activeElement?.blur(); };
for (const id of ['picture', 'report']) $(id).querySelector('.close').addEventListener('click', () => closePanel(id));
$('menu').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { actions[b.dataset.act](); b.blur(); } });
let idle; const wake = (e) => {
  // The menu opens from the top edge, above the crossbar, so it never blocks a mouse shot.
  if (e) { const b = $('view').getBoundingClientRect(); const open = $('stage').classList.contains('menu') && !!e.target.closest?.('#menu'); $('stage').classList.toggle('menu', open || (e.clientY - b.top) / b.height < 0.055); }
  $('stage').classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => $('stage').classList.add('idle'), 6000); };
addEventListener('mousemove', wake); wake(); $('stage').classList.add('menu');

// Mouse shots: hold to charge, release to shoot at the pointer.
let charge = null;
const power = () => 30 + 60 * Math.min(1, (performance.now() - charge) / 900);
$('view').addEventListener('pointerdown', () => { unlock(); if (replay) return endReplay(); charge = performance.now(); $('power').hidden = false; });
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
  if (replay) { replay.tick(dt); if (replay.done) endReplay(); } else tickRound(dt);
  if (charge !== null) $('power').firstElementChild.style.width = (power() - 30) / 0.6 + '%';
  if (live && !replay) {
    const s = live; s.t += dt;
    if (!s.done && s.t >= s.outcome.t) finish(s);
    if (s.done) { movePuck(s, dt); s.path.push({ t: s.t, trip: trip?.t, at: puckOnRink(s) }); }
    if (!trip && s.t > s.outcome.t + 2.2) { live = null; if (round) round.target = null; stance = setStance(level()); easeFrom = shownPose; easeT = 0; }
  }
  // A replay shows an earlier moment, more slowly; everything below draws whichever moment this is.
  const seen = replay?.now(), place = replay ? trip.run.at(seen.trip) : layoutNow(), at = replay ? replay.t : live?.t, step = replay ? replay.dt : dt;
  const decided = live && at > live.outcome.t, before = live && Math.min(at, settleTime(live.outcome, live.plan));
  let pose = poseAt(live?.plan, stance, live ? Math.max(0, before) : 0, place.spread);
  if (easeFrom && !live && easeT < 0.6) { // skate back to the set position
    easeT += dt; const u = Math.min(1, easeT / 0.6), e = u * u * (3 - 2 * u), out = {};
    for (const k in pose) out[k] = Array.isArray(pose[k]) ? pose[k].map((v, i) => easeFrom[k][i] + (v - easeFrom[k][i]) * e) : easeFrom[k] + (pose[k] - easeFrom[k]) * e;
    pose = out;
  }
  if (decided) {
    pose = react(pose, live.reaction, at - live.outcome.t);
    if (live.reaction === 'slam' && !live.slammed && at > live.outcome.t + 0.85) { live.slammed = true; play('stick'); }
  }
  shownPose = pose;
  waited = live || trip || paused() || easeT < 0.6 && easeFrom ? 0 : waited + dt;
  pose = habits.apply(pose, waited, () => play('stick', { gain: 0.35 }));
  if (pose.butterfly > 0.55 && wasDown <= 0.55) for (const s of [-1, 1]) effects.spray([place.goalieX + pose.x + s * 0.5 * pose.size, 0.02, place.goalieZ + 0.12], [s * 1.5, 0.9, 0.7], 55, 0.9, 0.22), s > 0 && play('stop', { gain: 0.8, rate: replay ? 0.5 : 1 }); // his pads hit the ice
  wasDown = pose.butterfly;
  if (live) {
    const p = seen ? { ...toRoomPoint(place, seen.puck) } : puckInRoom(live, place, pose); puck.position.set(p.x, p.y, p.z);
    // Until a real puck reaches the tarp plane there is nothing virtual to draw.
    puck.visible = live.simulated || live.done || p.z < 0;
    puck.rotation.y = at * 22; puck.rotation.x = decided && live.vel ? Math.sin(at * 15) * Math.min(0.9, p.y * 2) : 0.12 * Math.sin(at * 30);
    if (replay && live.netAt && !replay.hit && at >= live.netAt.t) { replay.hit = true; rink.hitNet(live.netAt.at); play('net', { rate: 0.5, gain: 1.5 }); }
  } else puck.visible = false;
  rink.group.position.set(place.goalX, 0, place.goalZ); rink.group.rotation.y = place.turn;
  skater.visible = place.trafficZ !== undefined;
  if (skater.visible) { skater.position.set(place.trafficX + stance.traffic, 0, place.trafficZ); skater.rotation.y = Math.sin(now / 900) * 0.03; }
  $('stage').classList.toggle('clear', !!trip && round.state === 'running' && !live && !trip.missed); // nothing in front of the net while you look for a hole
  $('where').textContent = `${trip ? RUSHES[mode] : SPOTS[settings.spot].label}, ${Math.round(place.dist / FT)} ft`;
  goalie.update(pose, place.goalieX, place.goalieZ, now / 1000, puck.visible ? puck.position : padSpot);
  lamp = Math.max(0, lamp - dt / 3); rink.setLamp(lamp > 0 ? Math.min(1, lamp * 3) * (0.6 + 0.4 * Math.sin(now / 60)) : 0);
  const s = live, fast = s && !replay && (s.done ? s.vel?.length() > 6 : true);
  effects.update(step, renderer.domElement.height, !fast ? null : !s.done ? (ago) => (s.t > ago ? s.shot.at(s.t - ago) : null) : (ago) => { const [x, z] = toRoom(place, s.pos.x - s.vel.x * ago, s.pos.z - s.vel.z * ago); return { x, y: s.pos.y - s.vel.y * ago, z }; });
  tv.goal = lamp * (0.5 + 0.5 * Math.sin(now / 60)); rink.update(now / 1000, step);
  ring.visible = !!round?.target && round.state === 'running' && !live?.done;
  if (ring.visible) { const z = ZONES[round.target]; ring.position.set(z.x, z.y, 0.02); ring.scale.setScalar(1 + 0.03 * Math.sin(now / 160)); }
  if ($('aim').hidden === ring.visible) $('aim').hidden = !ring.visible; if (ring.visible) $('aim').textContent = ZONES[round.target].label;
  setTension(replay ? 0.5 : trip && round.state === 'running' ? Math.max(0, 1 - (place.dist / FT - 19) / 65) : mode === 'timed' && round.state === 'running' && round.left < 10 ? 1 : 0);
  tv.render(now / 1000, replay ? replay.shoot(camera, place, seen.puck) : place.dist);
});

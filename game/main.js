import * as THREE from 'three';
import { FT, MPH, G, NET, PUCK, LEVELS, layout, makeShot, setStance, planSave, poseAt, resolveShot, settleTime, points } from './sim.js';
import { buildRink } from './rink.js';
import { Goalie } from './goalie.js';
import { play, unlock } from './audio.js';
import { Players } from './players.js';

const $ = (id) => document.getElementById(id);
const venue = await fetch('/api/venue').then((r) => r.json());
const LEVEL_KEYS = Object.keys(LEVELS), DISTANCES = [18, 25, 35], ROUND = 60;
const store = (k, v) => { try { return v === undefined ? JSON.parse(localStorage.getItem('snapshot.' + k)) : localStorage.setItem('snapshot.' + k, JSON.stringify(v)); } catch { return null; } };
const settings = { level: 'college', distance: 18, ...store('settings') };

// ---- Rendering. The tarp is treated as a window into the rink, seen from the
// low behind the puck, so whatever is at the tarp plane (the goalie, by default) is life-size.
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
const eye = new THREE.Vector3(venue.puckX, venue.viewHeight, venue.puckToTarp);
camera.position.copy(eye);
const rink = buildRink(scene, renderer);
const goalie = await Goalie.load(renderer.capabilities.getMaxAnisotropy()); scene.add(goalie.group);
const puck = new THREE.Mesh(new THREE.CylinderGeometry(PUCK.r, PUCK.r, PUCK.halfH * 2, 28), new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.6 }));
puck.castShadow = true; puck.visible = false; scene.add(puck);

function resize() {
  const a = venue.imageWidth / venue.imageHeight, w = Math.min(innerWidth, innerHeight * a), h = w / a;
  Object.assign($('stage').style, { width: w + 'px', height: h + 'px' }); $('stage').style.setProperty('--u', w / 100 + 'px');
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false);
  const n = 0.1, k = n / eye.z, L = -venue.imageWidth / 2, B = venue.imageBottom;
  camera.projectionMatrix.makePerspective((L - eye.x) * k, (-L - eye.x) * k, (B + venue.imageHeight - eye.y) * k, (B - eye.y) * k, n, 60, camera.coordinateSystem, camera.reversedDepth);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
addEventListener('resize', resize); resize();

// ---- Game state
let place, stance, live = null, mode = 'free', round = null, lamp = 0, bannerTimer;
const padSpot = new THREE.Vector3(venue.puckX, 0, venue.puckToTarp); // where the real puck waits
let easeFrom = null, easeT = 0, shownPose = null;
let input = 'mouse', noticeTimer; // input: where shots come from, as the server reports it
let shots = []; // this session's shots, all players; the full history is on the server
const level = () => LEVELS[settings.level];

function reposition() {
  place = layout(venue, settings.distance * FT);
  rink.group.position.z = place.goalZ;
  $('level').textContent = level().label; $('distance').textContent = settings.distance + ' ft';
  store('settings', settings); players.showBests(); live = null; puck.visible = false; stance = setStance(level(), place);
}

/** A shot from the cameras or the mouse. x, y: metres on the tarp. */
function takeShot({ x, y, speed, flightSpeed, simulated }) {
  if (players.isOpen) return; // someone is choosing who shoots next
  if (round && round.state !== 'running') return;
  if (live) { if (!live.done) finish(live); live = null; stance = setStance(level(), place); }
  $('stage').classList.remove('menu');
  const shot = makeShot(place, x, y, flightSpeed || speed), plan = planSave(level(), stance, place, shot);
  const outcome = resolveShot(shot, plan, stance, place);
  // A real puck has already reached the tarp, so pick the action up from there. If the goalie's
  // move began before that, start at the beginning of the move so it can be seen.
  const t = simulated ? 0 : Math.min(shot.tarpTime, Math.max(level().react, 0), outcome.t);
  live = { shot, plan, outcome, speed, simulated, player: players.current, t, done: false, pos: null, vel: null };
}

function finish(s) {
  s.done = true;
  const { result, part, net } = s.outcome, inPlay = !round || round.state === 'running';
  play(result === 'save' && part === 'glove' ? 'glove' : result);
  if (result === 'goal') lamp = 1;
  const labels = { goal: 'Goal!', save: { glove: 'Glove save', blocker: 'Blocker save', pads: 'Pad save', stick: 'Stick save', skate: 'Skate save', mask: 'Off the mask' }[part] || 'Body save', post: 'Off the post', miss: 'Missed the net' };
  showResult(labels[result], result === 'goal' ? 'goal' : result === 'save' ? 'save' : 'none', s.speed);
  if (inPlay) {
    const source = s.simulated ? 'mouse' : input;
    const row = { source, mode, goalie: settings.level, distance: settings.distance, x: +net.x.toFixed(3), y: +net.y.toFixed(3), mph: s.speed ? +(s.speed / MPH).toFixed(1) : null, result, part: part || '' };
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
  const { shot, outcome: o } = s, r = () => Math.random() - 0.5;
  s.pos = new THREE.Vector3(o.point.x, o.point.y, o.point.z + (result === 'save' ? 0.16 : 0));
  const v = shot.vel;
  if (result === 'save') s.vel = part === 'glove' ? null : new THREE.Vector3(v.x * 0.2 + r() * 3 + Math.sign(o.point.x - stance.x) * 1.2, 0.6 + Math.random(), 2.2 + Math.random() * 2.5);
  else if (result === 'post') s.vel = new THREE.Vector3(Math.sign(o.point.x) * 3 + r() * 4, 1 + Math.random() * 2, 4);
  else s.vel = new THREE.Vector3(v.x, (o.point.y - shot.at(o.t - 0.01).y) / 0.01, v.z);
}

function movePuck(s, dt) {
  const { result, part } = s.outcome;
  if (result === 'save' && part === 'glove') { // stays in the glove
    const pose = poseAt(s.plan, stance, Math.min(s.t, settleTime(s.outcome, s.plan.level)));
    return s.pos.set(pose.x + pose.glove[0], pose.glove[1], place.goalieZ + 0.03);
  }
  if (!s.vel) return;
  s.vel.y -= G * dt; s.pos.addScaledVector(s.vel, dt);
  if (s.pos.y < PUCK.halfH) { s.pos.y = PUCK.halfH; s.vel.y = Math.abs(s.vel.y) > 0.6 ? -s.vel.y * 0.3 : 0; s.vel.x *= 0.995; s.vel.z *= 0.995; }
  if (result === 'goal') { // the net catches it
    const depth = place.goalZ - 0.9 + 0.38 * Math.min(s.pos.y / NET.h, 1);
    if (s.pos.z < depth) { s.pos.z = depth; s.vel.set(s.vel.x * 0.05, Math.min(s.vel.y, 0) * 0.2, 0.5); }
    const side = NET.halfW - 0.1; if (Math.abs(s.pos.x) > side) { s.pos.x = Math.sign(s.pos.x) * side; s.vel.x = 0; }
  } else if (s.pos.z < place.goalZ + rink.back + 0.1) { s.pos.z = place.goalZ + rink.back + 0.1; s.vel.set(s.vel.x * 0.4, s.vel.y * 0.5, Math.abs(s.vel.z) * 0.25); }
}

// ---- Modes
function banner(html, ms) { $('center').innerHTML = html; $('center').hidden = false; clearTimeout(bannerTimer); if (ms) bannerTimer = setTimeout(() => { $('center').hidden = true; }, ms); }
function setMode(m) {
  mode = m; clearTimeout(bannerTimer); $('center').hidden = true; $('game').hidden = m !== 'timed';
  round = m === 'timed' ? { state: 'countdown', left: 3.999, score: 0, goals: 0, shots: 0, streak: 0, shown: null, source: input, player: players.current } : null;
  $('score').textContent = 0; $('streak').textContent = ''; $('clock').textContent = ROUND;
}
function tickRound(dt) {
  if (!round || round.state === 'over') return;
  round.left -= dt;
  const n = Math.ceil(round.left);
  if (round.state === 'countdown') {
    const c = Math.floor(round.left);
    if (c !== round.shown && c > 0) { round.shown = c; banner(c); play('beep'); }
    if (round.left <= 1) { round.state = 'running'; round.left = ROUND; banner('Shoot!', 700); }
    return;
  }
  $('clock').textContent = Math.max(0, n);
  // A shot already in the air at the buzzer still counts.
  if (round.left <= 0 && !(live && !live.done)) {
    round.state = 'over';
    const { player, score, goals, shots: n, source } = round, old = player && source === input ? players.best(player, 'timed') : null;
    const line = !n ? 'No shots taken' : !player ? 'Playing as a guest, so not saved' : score > (old || 0) ? 'New personal best' : `Personal best: ${old || 0}`;
    banner(`${score} points<small>${goals} goals on ${n} shots</small><small>${line}</small><small>2: play again &nbsp; N: next player &nbsp; 1: free shoot</small>`);
    if (n) players.save(player, 'rounds', { source, mode: 'timed', goalie: settings.level, distance: settings.distance, score, goals, shots: n });
    play('miss');
  }
}

// ---- Panels
function showResult(text, kind, speed) {
  $('result').textContent = text; $('result').className = kind; $('speed').textContent = speed ? Math.round(speed / MPH) : '--';
}
function notice(text, bad) {
  $('notice').textContent = text; $('notice').className = bad ? 'bad' : ''; $('notice').hidden = false;
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
}
const players = new Players({
  setup: () => ({ goalie: settings.level, distance: settings.distance }), onNotice: notice,
  onChange: () => { if (round?.state === 'over') setMode('timed'); drawStats(); showResult('Ready', '', null); },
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
    g.fillStyle = { goal: '#5fe08a', save: '#ffb35c' }[q.result] || '#7d8b97';
    g.beginPath(); g.arc(Math.min(293, Math.max(7, X(q.x))), Math.max(7, Y(q.y)), 6, 0, 7); g.fill();
  }
  g.font = '600 21px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.strokeStyle = '#0a1118'; g.lineWidth = 5;
  for (const sx of [-1, 1]) for (const hi of [1, 0]) { // goals / shots on net in each quarter
    const z = s.filter((q) => (q.result === 'goal' || q.result === 'save') && (q.x >= 0) === (sx > 0) && (q.y >= NET.h / 2) === !!hi);
    if (z.length) { const t = `${z.filter((q) => q.result === 'goal').length}/${z.length}`, a = [t, X(sx * NET.halfW / 2), Y(NET.h * (hi ? 0.75 : 0.25)) + 7]; g.strokeText(...a); g.fillText(...a); }
  }
}
// ---- Input
const cycle = (list, v) => list[(list.indexOf(v) + 1) % list.length];
const exportCsv = () => { const a = document.createElement('a'); a.href = '/api/shots.csv'; a.download = ''; a.click(); };
const midRound = () => round && round.state !== 'over'; // no changing the goalie halfway through a scored round
const actions = {
  players: () => { if (!midRound()) players.open(); },
  next: () => { if (!midRound()) players.next(); },
  free: () => setMode('free'), timed: () => setMode('timed'),
  level: () => { if (!midRound()) { settings.level = cycle(LEVEL_KEYS, settings.level); reposition(); } },
  distance: () => { if (!midRound()) { settings.distance = cycle(DISTANCES, settings.distance); reposition(); } },
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
  export: exportCsv,
  reset: () => { shots = shots.filter((q) => q.player !== players.current?.id); drawStats(); showResult('Ready', '', null); },
};
const keys = { 1: 'free', 2: 'timed', g: 'level', d: 'distance', f: 'full', e: 'export', r: 'reset', p: 'players', n: 'next' };
addEventListener('keydown', (e) => { unlock(); if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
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
    else if (m.type === 'shot') takeShot({ x: m.x, y: m.y, speed: m.speed, flightSpeed: m.flight_speed });
    else if (m.type === 'unseen') showResult('Shot not located', 'none', m.speed);
  };
  ws.onclose = () => { link.className = 'bad'; link.textContent = 'Tracker disconnected'; setTimeout(connect, 1500); };
}

reposition(); drawStats(); connect();

// ---- Main loop
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  tickRound(dt);
  if (charge !== null) $('power').firstElementChild.style.width = (power() - 30) / 0.6 + '%';
  if (live) {
    const s = live; s.t += dt;
    if (!s.done && s.t >= s.outcome.t) finish(s);
    if (s.done) movePuck(s, dt); else s.pos = s.shot.at(s.t);
    // Until a real puck reaches the tarp plane there is nothing virtual to draw.
    puck.visible = s.simulated || s.done || s.pos.z < 0; puck.position.copy(s.pos);
    if (s.t > s.outcome.t + 2.2) { live = null; puck.visible = false; stance = setStance(level(), place); easeFrom = shownPose; easeT = 0; }
  }
  let pose = poseAt(live?.plan, stance, live ? Math.min(live.t, settleTime(live.outcome, live.plan.level)) : 0);
  if (easeFrom && !live && easeT < 0.6) { // skate back to the set position
    easeT += dt; const u = Math.min(1, easeT / 0.6), e = u * u * (3 - 2 * u), out = {};
    for (const k in pose) out[k] = Array.isArray(pose[k]) ? pose[k].map((v, i) => easeFrom[k][i] + (v - easeFrom[k][i]) * e) : easeFrom[k] + (pose[k] - easeFrom[k]) * e;
    pose = out;
  }
  shownPose = pose; goalie.update(pose, place.goalieZ, now / 1000, puck.visible ? puck.position : padSpot);
  lamp = Math.max(0, lamp - dt / 1.8); rink.setLamp(lamp > 0 ? 0.6 + 0.4 * Math.sin(now / 60) : 0);
  renderer.render(scene, camera);
});

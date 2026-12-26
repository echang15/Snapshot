import * as THREE from 'three';
import { FT, MPH, G, NET, PUCK, PRESETS, DIALS, SPOTS, RUSHES, WINGS, HANDS_MODE, sideFor, spotPlace, makeRush, makeOneTimer, toRoom, toRink, makeShot, guarded, setStance, adaptStance, reboundStance, planSave, poseAt, resolveShot, settleTime, points, levelFor, dialsOf, goalieId, saveRate } from './sim.js';
import { buildRink, bounce } from './rink.js';
import { Broadcast } from './post.js';
import { Effects } from './effects.js';
import { Goalie, loadSkater, loadFaces } from './goalie.js';
import { Skater, screening } from './skater.js';
import { gloveOut } from './rig.js';
import { loadMotion } from './motion.js';
import { play, setVolume, setTension, soundDelay, unlock, audioRunning } from './audio.js';
import { Players, PHOTO } from './players.js';
import { Replay, isBigSave } from './replay.js';
import { Report } from './report.js';
import { reaction, react, Habits } from './moves.js';
import { ZONES, TARGET, summarize, nextTarget, judge, describe, releasePoints, takeaway } from './feedback.js';
import { Match, GAMES } from './match.js';
import { Wardrobe } from './avatar.js';
import { Intro, Fitting, LaunchIntro } from './intro.js';
import { lay, fits, plain } from './screen.js';
import * as announcer from './announcer.js';
import { welcome, score, snap, finalScore, personalBest } from './calls.js';
import { joined, upNext, lately, byRecent } from './turns.js';
import { Guard, withGuard } from './guard.js';
import { ShowLights } from './lights.js';
import { lookOf, FACES, SKINS, VISORS } from './profile.js';
import { makePlan, progress, PLAN_SHOTS } from './plans.js';
import { arrows, command, steer, steerGroups } from './clicker.js';
import { Pace } from './pace.js';
import { Awake } from './awake.js';
import { Check } from './check.js';
import { FreeSkate } from './skate.js';
import { iceMap } from './icemap.js';
import { MODES, roundOf, sessionOf, careerOf, matchOf, controlOf, leaderboardOf } from './onair.js';

const $ = (id) => document.getElementById(id);
const venue = await fetch('/api/venue').then((r) => r.json());
const SPOT_KEYS = Object.keys(SPOTS), ROUND = 60;
const GET_SET = 6; // shootout and rush: seconds to line up the next puck
// What each mode has you do. Practice plans run several of these in a row, and matches take turns at one.
const DRILLS = {
  timed: { drill: 'timed' },
  shootout: { drill: 'skate', kind: 'shootout', of: 5 },
  rush: { drill: 'skate', kind: 'rush', of: 5 },
  oneTimer: { drill: 'oneTimer', kind: 'oneTimer', of: 5 },
  rebound: { drill: 'rebound', of: 5 },
  target: { drill: 'aim', of: TARGET.shots },
  corners: { drill: 'corners', of: Infinity },
  ladder: { drill: 'ladder', of: Infinity },
  quick: { drill: 'quick', of: 10 },
};
const CORNERS_ORDER = ['highBlocker', 'highGlove', 'lowBlocker', 'lowGlove'];
const TOO_SOON = 0.1, TOO_SLOW = 4; // quick release: seconds after the signal
const store = (k, v) => { try { return v === undefined ? JSON.parse(localStorage.getItem('snapshot.' + k)) : localStorage.setItem('snapshot.' + k, JSON.stringify(v)); } catch { return null; } };
const settings = { spot: 'front', side: 'random', hand: 'regular', adaptive: false, saveReplay: true, muted: false, volume: 1, announcer: 'am_fenrir', ...store('settings') };
if (!Object.hasOwn(announcer.VOICES, settings.announcer)) settings.announcer = 'am_fenrir';
announcer.setVoice(settings.announcer);
const PICTURE = { brightness: 100, contrast: 100, colour: 100, shadows: 0 }; // the picture as designed, on a monitor
settings.picture = { ...PICTURE, ...settings.picture };
const EFFECTS = { post: 'Post-processing', shadows: 'Shadows', blur: 'Background blur', occlusion: 'Contact shadows', glow: 'Glow', reflection: 'Ice reflection', crowd: 'Crowd', show: 'Light show', smoothing: 'Smooth edges' }; // all on as designed
settings.effects = { ...Object.fromEntries(Object.keys(EFFECTS).map((k) => [k, true])), ...settings.effects };
const GRAPHICS = { shadowSize: 4096, capDpr: false, minDetail: 0.55, maxLines: 0, lightCrowd: false, lightIce: false }; // maxLines: the most lines of pixels to draw, 0 for no limit
const BALANCED = { ...GRAPHICS, shadowSize: 2048, maxLines: 1080, lightCrowd: true, lightIce: true }; // for a laptop, with all the effects but the blur
settings.graphics = { ...GRAPHICS, ...settings.graphics };
const goalies = store('goalies') || {}; // each player's difficulty, by player id
if (!SPOTS[settings.spot]) settings.spot = 'front';
if (!Object.hasOwn(WINGS, settings.side)) settings.side = 'random';
if (!Object.hasOwn(HANDS_MODE, settings.hand)) settings.hand = 'regular';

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
const wardrobe = new Wardrobe(...await Promise.all([loadSkater(), goalie.part.mask, loadFaces()])), skater = wardrobe.dress({ number: 17, face: 0, skin: 0, visor: 'clear' }, 'black'); scene.add(skater);
const screenSkater = new Skater(skater);
const effects = new Effects(scene), puck = effects.puck;
const ring = new THREE.Group(); { // marks the target on the net, in front of everything
  const glow = (geo, opacity) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfeb81c).multiplyScalar(1.5), transparent: true, opacity, depthTest: false, depthWrite: false })); m.renderOrder = 20; ring.add(m); };
  glow(new THREE.RingGeometry(TARGET.r - 0.022, TARGET.r, 64), 1); glow(new THREE.CircleGeometry(TARGET.r - 0.022, 64), 0.16); glow(new THREE.CircleGeometry(0.03, 32), 0.9);
  ring.visible = false; rink.group.add(ring);
}

let fit = venue.screen, picture = null; // fit: how the picture is bent onto the tarp's marks. picture: its size, and where the mouse is on it
const pace = new Pace(); let fps = 0; // pace: draws fewer pixels on a computer that can't keep up. fps: how many frames a second we manage
function resize() {
  const a = venue.imageWidth / venue.imageHeight, { w, h } = picture = lay($('stage'), a, fit);
  $('stage').style.setProperty('--u', w / 100 + 'px');
  const g = settings.graphics;
  renderer.setPixelRatio(Math.min(devicePixelRatio, g.capDpr ? 1 : 2, g.maxLines ? g.maxLines / h : Infinity) * pace.detail); renderer.setSize(w, h, false); tv.resize(); camera.aspect = a; tarpView();
}
/** Draws from the shooter's eye, through the tarp. Replays use their own camera. */
function tarpView() {
  camera.position.copy(eye); camera.quaternion.identity();
  const n = 0.1, k = n / eye.z, L = -venue.imageWidth / 2, B = venue.imageBottom;
  camera.projectionMatrix.makePerspective((L - eye.x) * k, (-L - eye.x) * k, (B + venue.imageHeight - eye.y) * k, (B - eye.y) * k, n, 90, camera.coordinateSystem, camera.reversedDepth);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
addEventListener('resize', () => { resize(); if (!$('align').hidden) openAlign(); }); resize();

// ---- Game state
let spotLayout, stance, live = null, trip = null, // trip: the current skate or one-timer toward the net
  mode = 'free', round = null, match = null, // round: the game being played. match: the rules and score of a head-to-head
  lamp = 0, bannerTimer;
const padSpot = new THREE.Vector3(venue.puckX, 0, venue.puckToTarp); // where the real puck waits
const onStick = () => (!live && guard.puck && guard.now - guard.puck.t < 0.4 ? new THREE.Vector3(guard.puck.x, 0, guard.puck.z) : padSpot); // what he looks at
let easeFrom = null, easeT = 0, shownPose = null, wasDownL = 0, wasDownR = 0, waited = 0;
let replay = null, lastFinished = null, wipeTimer, covered = false; // replay: the shot being shown again
let show = null; // the match intro or the avatar fitting, while it has the arena
await loadMotion();
const habits = new Habits(), guard = new Guard(); // guard: how he plays the puck on your stick
let skate = null; const pushing = new Set(); // skate: where you are on the ice, in free skate. pushing: the arrow keys held down
const rinkMap = iceMap((x, z) => { if (skate && !paused()) skate.go(x, z); }); $('rinkmap').append(rinkMap.el);
let handling = null; // mouse mode: where Shift and the mouse have put the puck, [x, z]
let input = 'mouse', noticeTimer; // input: where shots come from, as the server reports it
let shots = []; // this session's shots, all players; the full history is on the server
let lastShot = { seq: 0 }; // the result shown last, for the monitor page
const goalieOf = (player) => { const g = goalies[player?.id ?? 'guest']; return g && dialsOf(g) ? g : 'college'; };
const level = () => levelFor(goalieOf(players.current));
const PANELS = { question: null, session: 'w', players: 'p', difficulty: 'g', picture: 'b', report: 'h', matchup: '7', planner: '8', avatar: 'v', align: 'l', go: null, start: null, lastshot: 'j', check: null }; // panel: the key that closes it again
const openPanel = () => Object.keys(PANELS).find((id) => !$(id).hidden);
const paused = () => !!openPanel() || !$('pattern').hidden || !$('whole').hidden || !$('flash').hidden; // someone is at the keyboard, not shooting

/** The rink as it is drawn right now, and how the goalie stands in it. */
const plainLayout = () => (trip ? trip.run.at(trip.t) : spotLayout);
const stanceNow = () => (live ? stance : withGuard(stance, guard.s));
const layoutNow = () => guarded(plainLayout(), stanceNow(), live ? live.t : 0);
const kneels = () => !trip && !skate && !!SPOTS[settings.spot].down;
const newStance = () => {
  stance = setStance(level(), Math.random, kneels(), settings.hand);
  if (settings.adaptive && !round?.rebound) {
    const recent = mine().slice(-6).map((q) => ({ net: { x: q.x, y: q.y }, result: q.result }));
    stance = adaptStance(stance, recent, level());
  }
  guard.reset();
};

function reposition() {
  spotLayout = skate ? skate.place(venue) : spotPlace(venue, SPOTS[settings.spot]);
  $('level').textContent = level().label; $('spot').textContent = SPOTS[settings.spot].label;
  store('settings', settings); players.showBests(); live = null; puck.visible = false; newStance();
}

/** A shot from the cameras or the mouse. x, y: metres on the tarp. age: seconds since it hit. from: where it left the stick, [x, z], if that was seen. */
function takeShot({ x, y, speed, flightSpeed, age = 0, simulated, from: start }) {
  awake.touch(); if (check.testing) return check.landed({ x, y, speed });
  if (openPanel() === 'start' && !show) closePanel('start'); // they are already shooting: free shoot it is
  if (paused() || show) return;
  if (round && round.state !== 'running') return;
  const aimed = round?.drill === 'aim' || round?.drill === 'corners' || round?.drill === 'ladder';
  if (replay || (aimed && (live || !round.target)) || (round?.drill === 'quick' && live)) return;
  const isRebound = round?.drill === 'rebound' && !!round.rebound;
  if (round?.drill === 'rebound' && live && !isRebound) return;
  $('stage').classList.remove('menu');
  const here = spotLayout; let placeAt = () => here, elapsed = 0, release = null;
  if (round?.drill === 'quick') { // from the signal to the puck leaving the stick
    const flown = simulated ? 0 : makeShot(spotLayout, x, y, flightSpeed || speed, start).tarpTime + age;
    release = round.signalAt === null ? -1 : performance.now() / 1000 - flown - round.signalAt;
    if (release < TOO_SOON) return noRelease('Too soon', 'Wait for the signal');
    if (!simulated && !speed) release = null; // without a speed, when it left the stick is a guess
  }
  if (isRebound) {
    if (live && !live.done) finish(live);
    stance = round.rebound.stance; round.rebound = null; $('center').hidden = true; live = null;
  } else if (trip) {
    if (live) return; // one shot per trip
    // You shot at the picture as it was when the puck left your stick: go back by the flight, the
    // time since impact, and the projector's own delay.
    if (!simulated) elapsed = makeShot(spotLayout, x, y, flightSpeed || speed, start).tarpTime + age + venue.displayLag;
    const from = trip.t - elapsed, run = trip.run;
    if (from < 0 || from > run.end) return;
    placeAt = (t) => run.at(from + t); trip.from = from;
  } else if (live) { if (!live.done) finish(live); live = null; newStance(); }
  // He carries on from what he was doing when the puck left, as you saw it.
  const ago = simulated ? 0 : makeShot(spotLayout, x, y, flightSpeed || speed, start).tarpTime + age + venue.displayLag, open = placeAt;
  if (!isRebound) stance = withGuard(stance, guard.at(performance.now() / 1000 - ago));
  guard.reset(); handling = null; placeAt = (t) => guarded(open(t), stance, t);
  const shot = makeShot(placeAt(0), x, y, flightSpeed || speed, start), plan = planSave(level(), stance, placeAt, shot);
  const outcome = resolveShot(shot, plan, stance, placeAt);
  // A real puck has already reached the tarp, so pick the action up from there. If the goalie's
  // move began before that, start at the beginning of the move so it can be seen.
  const t = simulated ? 0 : trip ? elapsed : Math.min(shot.tarpTime, plan.react, outcome.t);
  live = { shot, plan, outcome, placeAt, speed, simulated, release, isRebound, player: players.current, t, done: false, pos: null, vel: null, path: [], reaction: reaction(outcome) };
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
  const labels = { goal: s.isRebound ? 'Rebound goal!' : 'Goal!', save: { glove: 'Glove save', blocker: 'Blocker save', pads: 'Pad save', stick: 'Stick save', skate: 'Skate save', mask: 'Off the mask' }[part] || 'Body save', post: 'Off the post', miss: part === 'traffic' ? 'Blocked in front' : 'Missed the net' };
  const targetR = round?.drill === 'ladder' ? round.targetR : TARGET.r;
  const aim = round?.target && judge(round.target, net.x, net.y, targetR);
  showResult(labels[result], result === 'goal' ? 'goal' : result === 'save' ? 'save' : 'none', s.speed, aim ? aim.text : round?.drill === 'quick' ? (s.release === null ? 'No speed, so no time' : `${s.release.toFixed(2)} s release`) : stance.fooled && result === 'goal' ? `He bit on the ${stance.fooled === 'side' ? 'deke' : 'fake shot'}` : describe(s.outcome));
  {
    const source = s.simulated ? 'mouse' : input;
    const row = { source, mode, goalie: goalieOf(s.player), spot: trip ? (trip.run.kind === 'oneTimer' ? 'oneTimer' : 'rush') : skate ? 'skate' : settings.spot, distance: Math.round(s.placeAt(0).dist / FT), x: +net.x.toFixed(3), y: +net.y.toFixed(3), mph: s.speed ? +(s.speed / MPH).toFixed(1) : null, result, part: part || '', release: s.release === null ? null : +s.release.toFixed(3) };
    const q = { ...row, time: new Date().toISOString(), player: s.player?.id, scored: !!round }; shots.push(q); if (s.player) steppedUp(s.player.id);
    if (cleared?.player === s.player?.id) cleared = null;
    if (result !== 'goal') cheered = false;
    round?.list.push({ ...row, target: round.target, hit: !!aim?.hit });
    q.saving = players.save(s.player, 'shots', row, (id) => { q.id = id; }); q.saving.then((saved) => {
      if (!saved) return;
      const { before, after } = saved, streak = players.best(after, 'free');
      if (before.hardest && Math.round(after.hardest) > Math.round(before.hardest)) celebrate('hardest', Math.round(after.hardest), result === 'goal');
      else if (streak > 2 && streak > players.best(before, 'free')) { if (cheered) notice(`Best goal streak: ${streak}`); else celebrate('streak', streak, true); cheered = true; }
    });
    if (round) {
      const quick = round.drill === 'quick', corners = round.drill === 'corners', ladder = round.drill === 'ladder', reb = round.drill === 'rebound';
      const won = aim ? aim.hit : quick ? result === 'goal' || result === 'save' : result === 'goal';
      round.won = won; round.n++; round.shots++; round.goals += result === 'goal'; if (s.simulated) round.source = 'mouse';
      if (corners) {
        round.streak = won ? round.streak + 1 : 0; round.hits += won; round.score = round.shots;
        if (won) round.remaining = round.remaining.filter((z) => z !== round.target);
      } else if (ladder) {
        round.streak = won ? round.streak + 1 : 0; round.hits += won; round.score = round.hits;
        if (won) round.targetR = Math.max(0.08, round.targetR * 0.88); else round.missedLadder = true;
      } else if (reb) {
        round.streak = won ? round.streak + 1 : 0; round.hits += won;
        round.score += points(result, round.streak, s.speed) + (won && s.isRebound ? 50 : 0);
        const rb = !s.isRebound && result === 'save' ? reboundStance(s.outcome, shownPose || poseAt(s.plan, stance, s.outcome.t), stance) : null;
        if (rb) { round.rebound = { left: 1.85, stance: rb }; banner('REBOUND!<small>Quick follow-up!</small>', 1700); play('beep'); }
        else round.attemptDone = true;
      } else {
        round.streak = won ? round.streak + 1 : 0; round.hits += won;
        round.score += mode === 'plan' ? +won : quick ? releasePoints(s.release, result) : aim ? (aim.hit ? 100 + 50 * (result === 'goal') : 0) : points(result, round.streak, s.speed);
      }
      if (match) { const after = Object.assign(new Match(match.game, match.people), structuredClone({ ...match })), b = snap(after); after.play(round.won); announcer.prepare(score(after, b)); } // so the score is ready to be read out
      if (aim) banner(aim.hit ? (ladder ? `Hit! <small>Next ring: ${Math.round(round.targetR * 2 / 0.0254)} in</small>` : corners ? `${4 - round.remaining.length} of 4!` : 'Hit!') : `<small>${aim.text}</small>`, 1100);
      $('score').textContent = round.score; $('streak').textContent = round.streak < 2 ? '' : aim || quick || mode === 'plan' ? `${round.streak} in a row` : `${Math.min(round.streak, 3)}x streak`;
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
  lastFinished = { shot: s, from: trip?.from || 0, run: trip?.run || null, stance: { ...stance } };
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
  if (!s.vel) return { x: place.goalieX + pose.x + pose.glove[0] * pose.size, y: pose.glove[1] * pose.size, z: place.goalieZ + gloveOut(pose) - 0.02 };
  const [x, z] = toRoom(place, s.pos.x, s.pos.z); return { x, y: s.pos.y, z };
}

/** The same in rink coordinates, for the replay. */
const puckOnRink = (s) => { if (s.vel) return s.pos.clone(); const place = layoutNow(), p = puckInRoom(s, place, shownPose), [x, z] = toRink(place, p.x, p.z); return new THREE.Vector3(x, p.y, z); };
const toRoomPoint = (place, p) => { const [x, z] = toRoom(place, p.x, p.z); return { x, y: p.y, z }; };

// ---- Modes
function banner(html, ms) { $('center').innerHTML = html; $('center').hidden = false; clearTimeout(bannerTimer); if (ms) bannerTimer = setTimeout(() => { $('center').hidden = true; }, ms); }
const esc = (text) => { const e = document.createElement('i'); e.textContent = text; return e.innerHTML; };
/** Starts a game. extra: `steps` for a practice plan, or `practice`, the one corner to aim at. */
function setMode(m, extra = {}) {
  mode = m; clearTimeout(bannerTimer); endShow(); stopReplay(); $('center').hidden = true; $('game').hidden = m === 'free' || m === 'skate';
  if (m !== 'match') match = null;
  $('right').classList.toggle('vs', m === 'match'); $('versus').hidden = m !== 'match';
  for (const e of document.querySelectorAll('#right [data-m]')) e.hidden = m !== 'free' && e.dataset.m !== m; // in a game, only its own record
  if (m !== 'skate') skate = null; else if (!skate) { const s = SPOTS[settings.spot]; skate = new FreeSkate(s.side * FT, s.out * FT); }
  pushing.clear(); spotLayout = skate ? skate.place(venue) : spotPlace(venue, SPOTS[settings.spot]);
  live = null; trip = null; puck.visible = false; newStance();
  round = m === 'free' || m === 'skate' ? null : { score: 0, goals: 0, hits: 0, known: null, list: [], shots: 0, streak: 0, source: input, player: players.current, step: 0, ...extra };
  $('score').textContent = 0; $('scoreunit').textContent = m === 'plan' ? `of ${PLAN_SHOTS}` : m === 'corners' ? 'shots' : m === 'ladder' ? 'hits' : 'pts'; $('streak').textContent = '';
  if ((m === 'target' || m === 'ladder') && players.current && !extra.practice) { const r = round; players.history().then((old) => { r.known = summarize(old); }, () => {}); } // so it can favour your weak spots
  if (round) beginDrill(m === 'plan' ? extra.steps[0] : m === 'match' ? turnDrill() : { ...DRILLS[m], zone: extra.practice });
}
function beginDrill({ drill, kind, of, zone }) {
  const skating = drill === 'skate' || drill === 'oneTimer';
  Object.assign(round, {
    drill, kind, of, zone, n: 0, attempt: 1, won: false, target: null, signalAt: null,
    remaining: drill === 'corners' ? [...CORNERS_ORDER] : null, targetR: TARGET.r, missedLadder: false, rebound: null, attemptDone: false,
    wait: 1.5 + Math.random() * 3, state: 'countdown', shown: null,
    left: drill === 'oneTimer' ? 3.5 : skating ? GET_SET : mode === 'plan' ? 6.999 : 3.999,
  });
  live = null; trip = null; puck.visible = false; if (skating) startTrip();
  $('unit').textContent = drill === 'timed' ? 'sec' : drill === 'corners' ? 'of 4' : drill === 'ladder' ? 'level' : `of ${of}`;
  $('clock').textContent = drill === 'timed' ? ROUND : 1;
}
function startTrip() {
  const run = round.drill === 'oneTimer'
    ? makeOneTimer(venue, level(), sideFor(settings.side, round.attempt))
    : makeRush(round.kind, venue, level(), Math.random, round.kind === 'rush' ? sideFor(settings.side, round.attempt) : null);
  trip = { run, t: 0, pace: 1, stride: 0, arrived: false }; newStance(); live = null; puck.visible = false;
}
/** What is about to happen, for the countdown. */
function introduce() {
  if (match) return match.game === 'horse' ? `<small>${esc(match.current.name)} calls first</small>` : `${round.said ? `<small>${esc(round.said)}</small>` : ''}<small>${esc(match.current.name)}${match.sudden ? ', sudden death' : `, attempt ${match.current.taken + 1} of 5`}</small>`;
  const step = mode === 'plan' ? round.steps[round.step] : null, lead = step ? `<small>Step ${round.step + 1} of ${round.steps.length}: ${step.label}, ${step.of} shots, ${step.goal}</small>` : '';
  if (round.drill === 'oneTimer') return lead + `<small>One-timer, attempt ${round.attempt} of ${round.of} — pass from the ${trip.run.side} wing</small>`;
  if (round.drill === 'rebound') return lead + '<small>5 shots — if he leaves a rebound, bury the follow-up fast!</small>';
  if (round.drill === 'corners') return lead + '<small>Hit all 4 corners in the fewest shots</small>';
  if (round.drill === 'ladder') return lead + '<small>Target shrinks 12% every hit — keep the streak alive</small>';
  return lead + (round.drill === 'skate' ? `<small>${RUSHES[round.kind]}, attempt ${round.attempt} of ${round.of}${round.kind === 'rush' ? `, from the ${trip.run.side}` : ''}</small>${round.kind === 'rush' && round.attempt === 1 ? `<small>Side: ${WINGS[settings.side]} (D changes it)</small>` : ''}` : round.drill === 'quick' ? '<small>Wait for green, then shoot as fast as you can</small>' : '');
}

function tickRound(dt) {
  if (!round || round.state === 'over' || paused()) return;
  if (round.drill === 'skate' || round.drill === 'oneTimer') return tickTrip(dt);
  round.left -= dt;
  if (round.state === 'countdown') {
    const c = Math.floor(round.left);
    if (c !== round.shown && c > 0) { round.shown = c; banner(c + introduce()); play('beep'); }
    if (round.left <= 1) { round.state = 'running'; round.left = ROUND; if (round.drill === 'quick') $('center').hidden = true; else banner('Shoot!', 700); }
    return;
  }
  if (round.drill === 'timed') {
    $('clock').textContent = Math.max(0, Math.ceil(round.left));
    if (round.left <= 0 && !(live && !live.done)) endRound(); // a shot already in the air at the buzzer still counts
    return;
  }
  if (round.drill === 'rebound') {
    if (round.rebound) {
      round.rebound.left -= dt;
      if (round.rebound.left <= 0) { round.rebound = null; round.attemptDone = true; }
      return;
    }
    if (live) return;
    if (round.attemptDone) {
      if (round.attempt >= round.of) return drillDone();
      round.attempt++; round.attemptDone = false; $('clock').textContent = round.attempt;
    }
    return;
  }
  if (live) return;
  if (round.drill === 'corners') {
    if (!round.remaining.length) return drillDone();
    if (!round.target) { round.target = round.remaining[0]; $('clock').textContent = round.hits + 1; }
    return;
  }
  if (round.drill === 'ladder') {
    if (round.missedLadder) return drillDone();
    if (!round.target) { round.target = nextTarget(round.known || summarize(mine()), round.last); round.last = round.target; $('clock').textContent = round.hits + 1; }
    return;
  }
  if (round.n >= round.of) return drillDone();
  if (round.drill === 'quick') return tickSignal(dt);
  if (round.target) return;
  round.target = match ? match.zone : round.zone || nextTarget(round.known || summarize(mine()), round.last); round.last = round.target; $('clock').textContent = round.n + 1;
}
function tickSignal(dt) {
  const now = performance.now() / 1000;
  if (round.signalAt === null) {
    $('clock').textContent = round.n + 1;
    if ((round.wait -= dt) > 0) return;
    // Your time starts when you could first hear or see it, not when it was sent.
    const heard = soundDelay(); play('go'); round.signalAt = now + (input === 'mouse' ? 0 : Math.min(heard, venue.displayLag));
  } else if (now > round.signalAt + TOO_SLOW + 0.6) noRelease('Too slow', `More than ${TOO_SLOW} seconds`); // the extra is for a puck still being tracked
}
function noRelease(text, why) { round.n++; round.shots++; round.streak = 0; $('streak').textContent = ''; showResult(text, 'none', null, why); banner(`<small>${text}</small>`, 1300); nextSignal(); }
function nextSignal() { round.signalAt = null; round.wait = 4 + Math.random() * 3; } // time to put the next puck down
function drillDone() {
  if (mode !== 'plan' || round.step === round.steps.length - 1) return endRound();
  beginDrill(round.steps[++round.step]);
}

function tickTrip(dt) {
  const isOneTimer = round.drill === 'oneTimer';
  if (round.state === 'countdown') {
    round.left -= dt; const c = Math.ceil(round.left);
    if (c !== round.shown && c > 0) { round.shown = c; banner(`${c}${introduce()}<small>${isOneTimer ? 'Watch the cross-ice pass and hammer it while he slides.' : 'Puck on the pad. Shoot whenever you see an opening.'}</small>`); }
    if (round.left <= 0) { round.state = 'running'; $('center').hidden = true; play(isOneTimer ? 'stick' : 'whistle'); }
    return;
  }
  if (live && !live.done) trip.t = trip.from + live.t; // the shot and the play share one clock
  else {
    if (live?.done || trip.t > trip.run.end) trip.pace = Math.max(0, trip.pace - dt * 1.8); // glide to a stop
    trip.t = Math.min(trip.t + dt * trip.pace, Math.max(trip.t, trip.run.end + 0.25));
  }
  if (isOneTimer && !live && !trip.arrived && trip.t >= trip.run.passTime) { trip.arrived = true; play('stick', { gain: 0.7 }); }
  if (!isOneTimer && !live && trip.t < trip.run.end && (trip.stride -= dt) < 0) { const ramp = Math.min(1, trip.t / 1.6); trip.stride = (0.31 + 0.13 * ramp) / Math.max(0.6, level().pace); play('stride'); }
  // Allow for a puck that left the stick in time but hasn't been reported yet.
  trip.over = !live && trip.t >= trip.run.end ? (trip.over || 0) + dt : 0;
  if (trip.over > 0.9 && !trip.missed) { trip.missed = true; round.streak = 0; showResult('No shot', 'none', null); }
  const autoReplay = live?.done && (live.outcome.result === 'goal' || (settings.saveReplay && isBigSave(live.outcome, live.plan)));
  if (autoReplay) { // show goals and dazzling saves again
    if (!trip.shown && live.t > live.outcome.t + 1.55) { trip.shown = true; startReplay({ shot: live, from: trip.from, run: trip.run, stance: { ...stance } }, true); }
    return;
  }
  if (trip.over > 2.2 || (live?.done && live.t > live.outcome.t + 2.2)) nextTrip();
}
function nextTrip() {
  if (match) return nextTurn();
  if (round.attempt >= round.of) return drillDone();
  round.attempt++; $('clock').textContent = round.attempt; round.state = 'countdown'; round.left = round.drill === 'oneTimer' ? 3.5 : GET_SET; round.shown = null; startTrip();
}

// ---- Head to head
const turnDrill = () => (match.game === 'duel' ? { drill: 'skate', kind: 'shootout', of: 1 } : { drill: 'aim', of: Infinity });
function startMatch(game, ids, rematch) {
  const people = ids.map((id) => players.list.find((p) => p.id === id)).filter(Boolean); if (people.length < 2) return;
  for (const p of people) steppedUp(p.id);
  const begin = () => { match = new Match(game, people); step(match.current); setMode('match'); drawVersus(); };
  announcer.hush(); if (people.length > 2) { begin(); return announcer.say(...people.map((p) => welcome(p.name, lookOf(p).number))); }
  setMode('free');
  const games = players.versus(...people).catch(() => null);
  show = new Intro(theatre, { people, label: GAMES[game].label, games, box: $('intro'), play, effects, brief: rematch, game, voice: announcer }); show.begin = begin; $('stage').classList.add('show');
}
const theatre = { scene, camera, rink, goalie, skater, puck, ring, wardrobe, stage: new ShowLights(scene) };
/** The intro is over, or someone wants to get on with it. */
function leaveIntro() { if (show.leaving) return; const { begin } = show; show.leaving = true; wipe(begin); }
function endShow() { if (!show) return; announcer.hush(); show.end(); show = null; $('stage').classList.remove('show'); tarpView(); }
const step = (person) => { const p = players.list.find((q) => q.id === person.id); if (p) players.select(p); };
/** The shooter's attempt is over: score it and bring up whoever is next. */
function nextTurn() {
  const before = snap(match), said = match.play(round.won); round.won = false; announcer.say(score(match, before)); round.said = said; drawVersus();
  if (match.winner) return endMatch(said);
  step(match.current); drawVersus();
  if (match.game === 'duel') beginDrill(turnDrill()); else { round.streak = 0; banner(`<small>${esc(said)}</small>`, 2600); }
}
function drawVersus() {
  $('versus').replaceChildren(...match.people.map((p) => {
    const row = document.createElement('div'), name = document.createElement('b'), score = document.createElement('b'), marks = document.createElement('small'); row.className = p.out ? 'out' : p === match.current && !match.winner ? 'on' : '';
    name.textContent = p.name; score.textContent = match.game === 'duel' ? p.goals : ''; marks.textContent = match.game === 'duel' ? p.marks.map((m) => (m ? '●' : '○')).join('') : match.letters(p) || '-'; row.append(name, score, marks); return row;
  }));
}
/** For a match between two: who the other was, so their record against each other can be kept. */
const versus = (p) => { const [a, b] = match.people, q = p === a ? b : a; return match.people.length === 2 ? { game: match.game, opponent: q.id, against: q.goals } : {}; };
function endMatch(said) {
  round.state = 'over'; round.target = null; const { source } = round;
  banner(`${esc(match.winner.name)} wins!<small>${esc(said)}</small><small>${match.people.map((p) => `${esc(p.name)} ${match.game === 'duel' ? p.goals : match.letters(p) || 'no letters'}`).join(' &nbsp; ')}</small><small>Next or Space: rematch &nbsp; 1: free shoot</small>`);
  for (const p of match.people) players.save(players.list.find((q) => q.id === p.id), 'rounds', { source, mode, goalie: goalieOf(p), spot: match.game === 'duel' ? 'rush' : settings.spot, distance: Math.round(spotLayout.dist / FT), score: +(p === match.winner), goals: p.goals, shots: p.taken, ...versus(p) });
  play('horn'); play('cheer'); rink.cheer();
}

/** Sweeps the team colours across the screen, and changes the picture behind them. */
function wipe(change) {
  clearTimeout(wipeTimer); $('wipe').hidden = true; void $('wipe').offsetWidth; $('wipe').hidden = false;
  wipeTimer = setTimeout(() => { covered = true; change(); covered = false; wipeTimer = setTimeout(() => { $('wipe').hidden = true; }, 420); }, 330);
}
/** A round against the clock, which a replay would hold up. */
const timing = () => !!round && round.state !== 'over' && ['timed', 'quick'].includes(round.drill);
function startReplay(entry, auto = false) {
  if (!entry || replay) return;
  wipe(() => {
    replay = new Replay(entry.shot, entry.from);
    replay.entry = entry; replay.auto = auto;
    $('replay').firstElementChild.textContent = replay.label;
    $('call').hidden = true; $('stage').classList.add('replay');
  });
}
function stopReplay() { if (!covered) { clearTimeout(wipeTimer); $('wipe').hidden = true; } $('stage').classList.remove('replay'); effects.setArc(null); if (replay) { replay = null; tarpView(); } }
function endReplay() {
  if (!replay || replay.leaving) return;
  const wasAutoTrip = replay.auto && !!trip;
  replay.leaving = true;
  wipe(() => {
    replay = null; $('stage').classList.remove('replay'); effects.setArc(null); tarpView();
    if (wasAutoTrip) nextTrip();
    else if (!trip && live?.done) {
      live = null;
      if (round && round.state !== 'over') { round.target = null; if (round.drill === 'quick') nextSignal(); else if (match) nextTurn(); }
      newStance(); easeFrom = shownPose; easeT = 0;
    }
  });
}

function endRound() {
  round.state = 'over';
  const { player, score, goals, shots: n, source } = round, old = player && source === input ? mode === 'plan' ? round.beat : players.best(player, mode) : null;
  const better = mode === 'corners' ? (old ? score < old : true) : score > (old || 0);
  const best = n && mode !== 'plan' && !round.practice && !!player && source === input && better, lesson = n ? takeaway(round.list) : null;
  round.next = lesson?.zone ?? null;
  const line = round.practice ? 'Practice, so not counted as a record' : mode === 'plan' && player && n ? (old === null ? 'Your mark to beat next week' : score > old ? `You beat last time's ${old}!` : `Last time: ${old}. Try again before Monday`) : !n ? 'No shots taken' : !player ? 'Playing as a guest, so not saved' : best ? `New personal best${old ? (mode === 'corners' ? `, ${old - score} fewer shots` : `, up ${score - old}`) : ''}!` : `Personal best: ${old || 0}`;
  round.final = line;
  const key = { timed: 2, shootout: 3, rush: 4, target: 5, quick: 6, plan: 8, oneTimer: 9, rebound: 0, corners: 'Q', ladder: 'Z' }[mode];
  const headline = mode === 'plan' ? `${score} of ${PLAN_SHOTS}` : mode === 'corners' ? `4 corners in ${score} shots` : mode === 'ladder' ? `${score} consecutive hit${score === 1 ? '' : 's'}` : `${score} points`;
  const sub = mode === 'quick' ? `${round.hits} of ${n} on net in time, ${goals} goals` : mode === 'plan' ? round.steps.map((q) => q.label).join(', ') : mode === 'target' ? `${round.hits} of ${n} on target` : mode === 'ladder' ? `Smallest ring: ${Math.round(round.targetR * 2 / 0.0254)} in` : `${goals} goals on ${n} shots`;
  banner(`${headline}<small>${sub}</small><small${best ? ' class="best"' : ''}>${line}</small>${lesson ? `<small class="lesson">${lesson.text}</small>` : ''}<small>Next or ${key}: play again &nbsp; N: next player &nbsp; 1: free shoot</small>${round.next ? `<button data-practice>${practiceName()} (T)</button>` : ''}`);
  if (best) { play('cheer'); rink.cheer(); }
  if (n) announcer.say(finalScore(score, best));
  if (n && !round.practice) players.save(player, 'rounds', { source, mode, goalie: goalieOf(player), spot: mode in RUSHES ? 'rush' : mode === 'oneTimer' ? 'oneTimer' : settings.spot, distance: Math.round(spotLayout.dist / FT), score, goals, shots: n });
  play('buzzer');
}

/** Ten shots at the corner the last round went worst in. */
const practiceName = () => `Practise: ${ZONES[round.next].label.toLowerCase()}`;
const practise = () => { if (round?.state === 'over' && round.next) setMode('target', { practice: round.next }); };
$('center').addEventListener('click', (e) => { if (e.target.closest('[data-practice]')) practise(); });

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

// ---- Lining the picture up with the tarp's marks, by hand or with the camera
let quad = null, corner = 0, big = true, saving, finding = null; // finding: the camera's task while it looks for the pattern
const ASPECT = venue.imageWidth / venue.imageHeight, SIDES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
async function setup(path, body) {
  const r = await fetch('/api/setup' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Snapshot had a problem'); return data;
}
function openAlign(say) {
  if (!document.fullscreenElement && innerHeight < screen.height - 2) say = 'Press F for full screen first. The fit only counts for the screen it was made on.';
  quad = structuredClone(fits(fit, innerWidth, innerHeight) ? fit.quad : plain(ASPECT, innerWidth, innerHeight));
  $('align').hidden = $('frame').hidden = false; $('alsay').textContent = say || 'Move each corner of the gold frame onto its tape mark on the tarp: arrow keys, the buttons below, or drag it with the mouse.'; drawAlign();
}
function drawAlign() {
  [...$('alcorner').children].forEach((b, i) => b.setAttribute('aria-pressed', i === corner)); [...$('frame').children].forEach((e, i) => { e.className = i === corner ? 'on' : ''; }); $('alstep').textContent = big ? 'Big steps' : 'Small steps';
}
/** Moves a corner to a place on the projector's screen, given as shares of it. */
function moveCorner(i, x, y) {
  const next = structuredClone(quad), turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); next[i] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
  if (next.some((p, k) => turn(p, next[(k + 1) % 4], next[(k + 2) % 4]) < 0.05)) return; // it would fold over
  if (x < 0 || x > 1 || y < 0 || y > 1) $('alsay').textContent = 'That\'s as far as the projector\'s light goes. Move the projector back a little, then carry on.';
  quad = next; fit = { quad, size: [innerWidth, innerHeight] }; resize(); clearTimeout(saving); saving = setTimeout(saveFit, 400);
}
function saveFit() { clearTimeout(saving); saving = null; setup('/screen', fit || { quad: null }).catch((e) => notice(`Not saved: ${e.message}`, true)); }
const nudge = (dx, dy, step = big ? 0.01 : 0.001) => moveCorner(corner, quad[corner][0] + dx * step, quad[corner][1] + dy * step * innerWidth / innerHeight);
SIDES.forEach((name, i) => { const b = document.createElement('button'); b.textContent = name; b.addEventListener('click', () => { corner = i; drawAlign(); }); $('alcorner').append(b); });
for (const b of $('almove').querySelectorAll('[data-by]')) b.addEventListener('click', () => nudge(...b.dataset.by.split(',').map(Number)));
$('alstep').addEventListener('click', () => { big = !big; drawAlign(); });
$('alreset').addEventListener('click', () => { fit = null; resize(); saveFit(); openAlign(); });
$('alfind').addEventListener('click', () => find('align')); $('alcam').addEventListener('click', () => find('auto'));
/** Shows the pattern and waits for the camera. align: fit the picture to the tarp. auto: calibrate the camera from the picture. */
async function find(task) {
  const cameras = input === 'camera', say = (text) => { $('finding').textContent = `${text} Esc cancels.`; }; let end = ''; if (saving) saveFit();
  finding = task; $('finding').hidden = false; say('Starting the camera...');
  try {
    await setup('/camera', { camera: 'tarp', task, show: true, size: [innerWidth, innerHeight] });
    for (let i = 0; finding; i++) {
      const { bench: b, screen: s } = await setup('');
      if (b.state === 'done') { if (task === 'align') { fit = s; resize(); end = 'Lined up. Check that the gold frame touches all four marks. If it doesn\'t, the camera has moved: line it up by hand, then set the camera from it.'; } else end = b.message; break; }
      if (b.state === 'failed' || b.state === 'off') throw new Error(b.message || 'The camera stopped.');
      if (b.message) say(b.message); else if (b.state === 'running') say(i > 25 ? 'Can\'t find the pattern. Is the IR filter off, and can the camera see the whole picture?' : 'Looking for the pattern. Keep everything still.');
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch (e) { end = e.message; }
  finding = null; $('finding').hidden = true;
  try { await (cameras ? setup('/source', { source: 'cameras' }) : setup('/camera', { task: null })); } catch (e) { end += ` The cameras didn't start again: ${e.message}`; }
  if (!$('align').hidden) openAlign(end);
}

// ---- Taking turns
const today = { get: () => { try { return JSON.parse(sessionStorage.getItem('snapshot.group')) || []; } catch { return []; } }, set: (g) => sessionStorage.setItem('snapshot.group', JSON.stringify(g)) }; // kept while the window is open
function steppedUp(id) { today.set(joined(today.get(), id, Date.now())); store('lately', lately(store('lately') || [], id)); }
/** Hands over to whoever shoots after this player, or asks who that is. */
function nextShooter() {
  if (midRound() || (live && !live.done)) return; // a shot in the air is still theirs
  const id = upNext(today.get(), players.current?.id, players.list.map((p) => p.id), Date.now());
  if (id === null) { if (!$('go').hidden) closePanel('go'); return openSession(true); }
  players.select(players.list.find((p) => p.id === id)); notice(`Now shooting: ${players.current.name}`); play('beep');
}

// ---- Who's shooting: asked when a session starts
let starting = null; // the panel after which to offer a quick start, when a session begins
function openStart() {
  $('startwho').textContent = players.current?.name ?? 'Guest'; $('start').hidden = false; $('starts').firstElementChild.focus({ focusVisible: true });
}
for (const [id, name, about] of [['free', 'Free shoot', 'No clock. Just shoot.'], ['timed', '60 seconds', 'Score all you can.'], ['match', 'Match', 'Take on a friend.']]) {
  const b = document.createElement('button'), title = document.createElement('b'), text = document.createElement('span'); b.dataset.id = id; title.textContent = name; text.textContent = about; b.append(title, text);
  b.addEventListener('click', () => { closePanel('start'); if (id !== 'free') actions[id](); }); $('starts').append(b);
}
function card(name, number, picture, on, run) {
  picture ||= PHOTO; const b = document.createElement('button'), face = document.createElement('img'), label = document.createElement('span'), n = document.createElement('b');
  Object.assign(face, { src: picture, alt: '' }); n.textContent = number; label.append(n, name); b.append(face, label); if (on) b.setAttribute('aria-current', 'true'); b.addEventListener('click', run); return b;
}
/** other: start on someone who isn't shooting now. */
function openSession(other) { $('session').hidden = false; $('localerror').textContent = ''; $('session').querySelector('.close').textContent = players.current ? `Carry on as ${players.current.name}` : 'Play as a guest'; drawSession(); ((!other && $('cards').querySelector('[aria-current]')) || $('cards').querySelector('button:not([aria-current])') || $('cards').querySelector('button') || $('localname')).focus({ focusVisible: true }); }
function drawSession() {
  const here = players.list.map((p) => ({ id: p.id, name: p.name, number: lookOf(p).number, picture: p.picture, roster: p.roster, on: p.id === players.current?.id, run: () => shooter(p) }));
  const all = [...here, ...players.waiting.map((m) => ({ ...m, roster: m.slug, run: async () => { const p = await players.join(m); if (p) shooter(p); else if (!$('session').hidden) openSession(); } }))];
  all.sort((a, b) => !a.roster - !b.roster || a.number - b.number || a.name.localeCompare(b.name));
  const { recent, rest } = byRecent(all, store('lately') || []), title = (text) => { const h = document.createElement('h2'); h.textContent = text; return h; }, cards = (list) => list.map((c) => card(c.name, c.number, c.picture, c.on, c.run));
  $('cards').replaceChildren(...(recent.length ? [title('Played lately'), ...cards(recent), ...(rest.length ? [title('Everyone else')] : [])] : []), ...cards(rest));
}
function shooter(p) { players.select(p); steppedUp(p.id); closePanel('session'); announcer.hush(); announcer.say(welcome(p.name, lookOf(p).number)); }
$('newlocal').addEventListener('submit', async (e) => { e.preventDefault(); if (await players.add($('localname').value)) { $('localname').value = ''; steppedUp(players.current.id); if (starting) starting = 'avatar'; closePanel('session'); announcer.hush(); announcer.say(welcome(players.current.name, lookOf(players.current).number)); openAvatar(); } else $('localerror').textContent = $('error').textContent; });

// ---- Avatar panel: tried on in the arena, beside the panel
function openAvatar() {
  const who = players.current; if (!who) return notice('Add yourself as a player first (P)', true);
  leaveRound(); live = null; $('awho').textContent = who.name; $('avatar').hidden = false; $('stage').classList.add('show'); show = new Fitting(theatre, lookOf(who)); drawAvatar();
}
function setLook(to) { const look = { ...lookOf(players.current), ...to }; players.setLook(players.current, look); show.wear(look); drawAvatar(); }
function drawAvatar() { const look = lookOf(players.current); $('anumber').textContent = look.number; for (const b of $('avatar').querySelectorAll('[data-k]')) b.setAttribute('aria-pressed', String(look[b.dataset.k]) === b.dataset.v); }
for (const b of $('avatar').querySelectorAll('[data-by]')) b.addEventListener('click', () => setLook({ number: (lookOf(players.current).number + +b.dataset.by + 100) % 100 }));
for (const [box, k, options] of [['aface', 'face', Array.from({ length: FACES }, (_, i) => [i, i + 1])], ['askin', 'skin', Array.from({ length: SKINS }, (_, i) => [i, i + 1])], ['avisor', 'visor', Object.entries(VISORS)]])
  for (const [v, name] of options) { const b = document.createElement('button'); b.textContent = name; b.dataset.k = k; b.dataset.v = v; b.addEventListener('click', () => setLook({ [k]: v })); $(box).append(b); }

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

// Effects that cost the most to draw, for a computer that can't keep up. Switching one off starts again at full resolution.
function applyEffects() {
  const on = settings.effects, g = settings.graphics;
  tv.setDirect(!on.post); Object.assign(tv.on, { blur: on.blur, occlusion: on.occlusion, glow: on.glow }); tv.setSmoothing(on.smoothing);
  rink.setShadows(on.shadows); rink.setShadowSize(g.shadowSize); rink.setReflection(on.reflection, g.lightIce); rink.setCrowd(on.crowd, g.lightCrowd); theatre.stage.on = on.show;
  for (const b of $('fx').children) b.setAttribute('aria-pressed', String(on[b.dataset.k]));
  drawGraphics();
}
const SHADOW_SIZES = [4096, 2048, 1024, 512];
const setGraphics = (to) => { Object.assign(settings.graphics, to); store('settings', settings); applyEffects(); pace.start(); resize(); };
function drawGraphics() {
  const g = settings.graphics, [sh, dpr, minD] = $('gfx').children;
  if (!sh) return;
  sh.textContent = `Shadow map: ${g.shadowSize}`;
  dpr.setAttribute('aria-pressed', String(g.capDpr));
  minD.textContent = `Min detail: ${Math.round(g.minDetail * 100)}%`;
}
{
  const sh = document.createElement('button'), dpr = document.createElement('button'), minD = document.createElement('button');
  sh.addEventListener('click', () => setGraphics({ shadowSize: SHADOW_SIZES[(SHADOW_SIZES.indexOf(settings.graphics.shadowSize) + 1) % SHADOW_SIZES.length] }));
  dpr.textContent = 'Cap pixel ratio (1×)'; dpr.addEventListener('click', () => setGraphics({ capDpr: !settings.graphics.capDpr }));
  minD.addEventListener('click', () => setGraphics({ minDetail: settings.graphics.minDetail > 0.4 ? 0.35 : 0.55 }));
  $('gfx').append(sh, dpr, minD);
}
const setEffects = (to) => { Object.assign(settings.effects, to); store('settings', settings); applyEffects(); pace.start(); resize(); };
for (const [k, name] of Object.entries(EFFECTS)) { const b = document.createElement('button'); b.textContent = name; b.dataset.k = k; b.addEventListener('click', () => setEffects({ [k]: !settings.effects[k] })); $('fx').append(b); }
const allEffects = (v) => setEffects(Object.fromEntries(Object.keys(EFFECTS).map((k) => [k, v])));
$('fxall').addEventListener('click', () => { setGraphics(GRAPHICS); allEffects(true); });
$('fxmid').addEventListener('click', () => { setGraphics(BALANCED); setEffects({ ...Object.fromEntries(Object.keys(EFFECTS).map((k) => [k, true])), blur: false }); });
$('fxlow').addEventListener('click', () => { setGraphics({ ...BALANCED, shadowSize: 512, capDpr: true, minDetail: 0.35 }); allEffects(false); });
$('fxnone').addEventListener('click', () => allEffects(false));
setInterval(() => { if (!$('picture').hidden) $('fps').textContent = `${Math.round(fps)} frames a second, at ${Math.round(pace.detail * 100)}% detail`; }, 250);
$('projector').addEventListener('click', () => setPicture({ brightness: 130, contrast: 105, colour: 115, shadows: 30 }));
drawPicture(); applyEffects();

// ---- Panels
let callTimer;
/** The broadcast graphic that sweeps in after a goal. */
function callGoal(speed) {
  $('call').innerHTML = `<b>Goal</b><span>${speed ? `${Math.round(speed / MPH)} mph` : ''}</span>`;
  $('call').hidden = true; void $('call').offsetWidth; $('call').hidden = false; clearTimeout(callTimer); callTimer = setTimeout(() => { $('call').hidden = true; }, 2300);
}
let bestTimer, cheered = false; // cheered: this run of goals has had its fanfare
/** A new personal best: its own graphic, once a goal's has gone, and a word from the announcer. */
function celebrate(kind, value, wait) {
  clearTimeout(bestTimer); $('best').hidden = true;
  bestTimer = setTimeout(() => {
    if (show) return;
    $('best').innerHTML = `<b>Personal best</b><span>${kind === 'hardest' ? `${value} mph` : `${value} in a row`}</span>`; $('best').hidden = false; $('notice').hidden = true; play('cheer', { gain: 0.7 }); rink.cheer();
    bestTimer = setTimeout(() => { $('best').hidden = true; }, 3400);
  }, wait ? 1500 : 300);
  if (!round) announcer.say(personalBest(kind, value)); // in a round he has the score to call
}
function showResult(text, kind, speed, detail = '') {
  $('detail').textContent = detail;
  $('result').textContent = text; $('result').className = kind; $('speed').textContent = speed ? Math.round(speed / MPH) : '--';
  lastShot = { text, kind, mph: speed ? Math.round(speed / MPH) : null, detail, seq: lastShot.seq + 1 };
}
let said = { seq: 0 }; // the last notice, for the monitor
function notice(text, bad, ms = 3500) {
  said = { text, bad: !!bad, seq: said.seq + 1 };
  $('notice').textContent = text; $('notice').className = bad ? 'bad' : ''; $('notice').hidden = false;
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, ms);
}
const players = new Players({
  spot: () => settings.spot, goalieOf, onNotice: notice, onDifficulty: () => openDifficulty(), onAvatar: () => openAvatar(),
  onRemove: (p) => { delete goalies[p.id]; store('goalies', goalies); },
  onChange: () => { reposition(); if (round?.state === 'over') setMode(DRILLS[mode] ? mode : 'free'); drawStats(); showResult('Ready', '', null); },
});
const awake = new Awake(); for (const e of ['keydown', 'pointerdown']) addEventListener(e, () => awake.touch());

// ---- Putting the last shot right: it wasn't one, or someone else took it
const latest = () => shots.reduce((a, b) => (!a || b.time >= a.time ? b : a), null); // clearing and restoring stats can leave them out of order
const nameOf = (id) => players.list.find((p) => p.id === id)?.name ?? 'Guest';
const shotText = (q) => `${{ goal: 'Goal', save: 'Save', post: 'Post', miss: 'Miss' }[q.result]}${q.mph ? `, ${Math.round(q.mph)} mph` : ''}, by ${nameOf(q.player)}`;
/** to: the player who took it, null for a guest, or nothing to remove it. */
async function fixShot(q, to) {
  if (q.fixing || !shots.includes(q)) return; q.fixing = true;
  try {
    await q.saving;
    if (q.id) { await players.fixShot(q.id, to); if (!to) q.id = null; }
    else if (to) { const { id, saving, fixing, ...row } = q; await players.save(to, 'shots', row, (n) => { q.id = n; }); if (!q.id) return; } // it was a guest's. A failure has been shown
    if (to === undefined) shots = shots.filter((p) => p !== q); else q.player = to?.id;
    await players.load(input); drawStats(); showResult(to === undefined ? 'Shot removed' : 'Shot moved', 'none', null);
    notice(`${to === undefined ? 'Shot removed' : `That shot is now ${to?.name ?? 'a guest'}'s`}${q.scored ? '. The game\'s score stays as it was' : ''}`, false, 5000);
  } catch (e) { notice(`Not changed: ${e.message}`, true); } finally { q.fixing = false; }
}
function openLastShot() {
  const q = latest(); if (!q || (live && !live.done)) return notice(q ? 'Wait for this shot to finish' : 'No shots yet');
  const others = [...players.list].sort((a, b) => today.get().some((g) => g.id === b.id) - today.get().some((g) => g.id === a.id)).filter((p) => p.id !== q.player).slice(0, 11);
  const button = (text, to) => { const b = document.createElement('button'); b.textContent = text; b.addEventListener('click', () => { closePanel('lastshot'); fixShot(q, to); }); return b; };
  $('lastsay').textContent = shotText(q); $('dropshot').onclick = () => { closePanel('lastshot'); fixShot(q); };
  $('lastwho').replaceChildren(...others.map((p) => button(p.name, p)), ...(q.player ? [button('Guest (not saved)', null)] : [])); $('lastshot').hidden = false; $('lastshot').querySelector('.close').focus({ focusVisible: true });
}

// ---- Ready for real pucks?
const isFull = () => !!document.fullscreenElement || innerHeight >= screen.height - 2;
const check = new Check({
  setup: (path, body) => setup(path, body),
  local: () => ({ full: isFull(), lined: !!fit, fits: !!fit && fits(fit, innerWidth, innerHeight), sound: settings.muted ? 'muted' : audioRunning() ? 'on' : 'waiting', awake: awake.on }),
  fixes: { setup: () => actions.setup(), full: () => actions.full(), align: () => { closePanel('check'); actions.align(); }, beep: () => { unlock(); play('beep'); }, unmute: () => { actions.mute(); play('beep'); } },
  place: (x, y) => [x / venue.imageWidth + 0.5, 1 - (y - venue.imageBottom) / venue.imageHeight],
});
$('checktest').addEventListener('click', () => check.test(true)); $('checkagain').addEventListener('click', () => check.test(true)); $('checkback').addEventListener('click', () => { check.test(false); $('checktest').focus({ focusVisible: true }); });
$('checkyes').addEventListener('click', () => check.answer('yes')); $('checkno').addEventListener('click', () => check.answer('no'));
let trouble = ''; // what is wrong with the cameras
function camerasAre(health) {
  const was = trouble; trouble = Object.values(health).map((h) => h.text).filter(Boolean).join('. '); $('trouble').textContent = trouble; $('trouble').hidden = !trouble;
  if (was && !trouble && Object.keys(health).length) notice('The cameras are working again');
}

const mine = () => shots.filter((q) => q.player === players.current?.id);
const report = new Report({ session: mine, history: async () => (players.current ? players.history() : null), name: () => players.current?.name ?? 'Guest', catchSide: () => stance?.catchSide ?? 1 });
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
const changeSpot = (by) => { if (!midRound()) { settings.spot = cycle(SPOT_KEYS, settings.spot, by); leaveRound(); if (skate) setMode('free'); reposition(); } };
const exportCsv = () => { const a = document.createElement('a'); a.href = '/api/shots.csv'; a.download = ''; a.click(); };
const midRound = () => round && round.state !== 'over'; // no changing the goalie halfway through a scored round
const applySound = () => { setVolume(settings.muted ? 0 : settings.volume); $('sound').textContent = settings.muted ? 'Sound off' : settings.volume < 1 ? `Sound ${Math.round(settings.volume * 100)}%` : 'Sound on'; };
const changeSound = (to) => { Object.assign(settings, to); store('settings', settings); applySound(); notice($('sound').textContent); };
const changeVolume = (by) => { changeSound({ muted: false, volume: Math.min(1, Math.max(0.2, Math.round((settings.volume + by) * 5) / 5)) }); play('beep'); };
applySound();
const announcerName = () => (settings.announcer === 'off' ? 'off' : `voice ${announcer.VOICES[settings.announcer]}`);
let leaving = { id: null, at: 0 };
/** Another game from the keyboard. Once a round has begun it takes a second press, so a stray key can't throw it away. */
function startGame(m) {
  const begun = midRound() && (match || round.shots || round.attempt > 1 || round.step), now = performance.now();
  if (begun && !(leaving.id === m && now - leaving.at < 3000)) { leaving = { id: m, at: now }; return notice(`Press ${Object.keys(keys).find((k) => keys[k] === m)} again to leave this game`, true, 3000); }
  leaving = { id: null, at: 0 }; $('notice').hidden = true; setMode(m);
}
const setSide = (to) => { settings.side = to; store('settings', settings); if (trip && (round.kind === 'rush' || round.drill === 'oneTimer') && round.state === 'countdown') { startTrip(); round.shown = null; } notice(`Wing: ${WINGS[to]}`); };
const setHand = (to) => { settings.hand = to; store('settings', settings); if (!live) newStance(); notice(`Goalie catches: ${HANDS_MODE[to]}`); };
const setAdaptive = (on) => { settings.adaptive = !!on; store('settings', settings); if (!live) newStance(); notice(`Adaptive goalie: ${settings.adaptive ? 'on' : 'off'}`); };
const setSaveReplay = (on) => { settings.saveReplay = !!on; store('settings', settings); notice(`Big-save replays: ${settings.saveReplay ? 'on' : 'off'}`); };
let cleared = null; // the stats just cleared, until that player's next shot
const canRestore = () => !!cleared && cleared.player === players.current?.id;
const actions = {
  menu: () => openGo(),
  mute: () => changeSound({ muted: !settings.muted }), louder: () => changeVolume(0.2), quieter: () => changeVolume(-0.2),
  announcer: () => { const all = Object.keys(announcer.VOICES); settings.announcer = cycle(all, settings.announcer); store('settings', settings); announcer.setVoice(settings.announcer); notice(`Announcer: ${announcerName()}`); announcer.say('Welcome to the home of your Delaware Knights!'); },
  players: () => { if (!midRound()) players.open(); },
  next: () => nextShooter(), practise,
  free: () => startGame('free'), timed: () => startGame('timed'), shootout: () => startGame('shootout'), rush: () => startGame('rush'),
  skate: () => startGame('skate'),
  oneTimer: () => startGame('oneTimer'), rebound: () => startGame('rebound'),
  target: () => startGame('target'), corners: () => startGame('corners'), ladder: () => startGame('ladder'), quick: () => startGame('quick'),
  match: () => { if (!midRound()) openMatchup(); }, plan: () => { if (!midRound()) openPlanner(); }, setup: () => window.open('/setup.html', 'setup'),
  session: () => { if (!midRound()) { leaveRound(); openSession(); } },
  align: () => { if (!midRound()) { leaveRound(); if (!document.fullscreenElement && innerHeight < screen.height - 2) actions.full(); openAlign(); } },
  picture: () => { $('picture').hidden = false; }, avatar: () => { if (!midRound()) openAvatar(); }, report: () => { if (!midRound()) report.open(); },
  level: () => { if (!midRound()) openDifficulty(); }, lastshot: () => openLastShot(), check: () => { if (!midRound()) { leaveRound(); check.open(); } },
  hand: () => { if (!midRound()) setHand(cycle(Object.keys(HANDS_MODE), settings.hand)); },
  adaptive: () => setAdaptive(!settings.adaptive),
  saveReplay: () => setSaveReplay(!settings.saveReplay),
  replayLast: () => { if (timing()) notice('No replays while the clock is running'); else if (!replay && lastFinished && !paused() && !show) startReplay(lastFinished, false); else if (!lastFinished) notice('Take a shot first to replay it'); },
  side: () => { // before a rush or one-timer sets off, it changes that one too
    setSide(cycle(Object.keys(WINGS), settings.side));
  },
  spot: () => changeSpot(1), spotBack: () => changeSpot(-1),
  go: () => { // get on with it: skip the replay, start early, call another corner, or play again
    if (replay) endReplay();
    else if (skate) skate.next();
    else if (round?.state === 'over') again();
    else if (trip && round.state === 'countdown') round.left = Math.min(round.left, 1);
    else if (match?.calling && round.state === 'running' && !live) { match.callNext(); round.target = match.zone; }
  },
  // Where the browser allows it, Escape is kept for the menu, because some clickers send it. Hold it to leave full screen.
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().then(() => navigator.keyboard?.lock?.(['Escape'])).catch(() => {})),
  export: exportCsv,
  monitor: () => window.open('/monitor.html', 'snapshot-monitor', 'popup,width=1280,height=720'), // drag it to the second screen, then click it for full screen
  reset: () => { // and the same again to undo it
    const player = players.current?.id;
    if (canRestore()) { shots = [...cleared.shots, ...shots]; cleared = null; drawStats(); return notice('Session stats are back'); }
    if (!mine().length) return notice('No session stats to clear');
    cleared = { player, shots: mine() }; shots = shots.filter((q) => q.player !== player); drawStats(); showResult('Ready', '', null); notice('Session stats cleared. Press R again to undo', false, 6000);
  },
};
const keys = { 1: 'free', 2: 'timed', 3: 'shootout', 4: 'rush', 5: 'target', 6: 'quick', 7: 'match', 8: 'plan', 9: 'oneTimer', 0: 'rebound', x: 'skate', q: 'corners', z: 'ladder', u: 'hand', i: 'adaptive', y: 'replayLast', j: 'lastshot', c: 'setup', b: 'picture', v: 'avatar', l: 'align', w: 'session', h: 'report', g: 'level', s: 'spot', d: 'side', a: 'spotBack', ' ': 'go', f: 'full', o: 'monitor', e: 'export', r: 'reset', t: 'practise', p: 'players', n: 'next', m: 'mute', k: 'announcer', '-': 'quieter', '=': 'louder', '+': 'louder' };
const ALWAYS = ['mute', 'louder', 'quieter', 'full'];
const ARROWS = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }; // in free skate: [right, forward]
addEventListener('keyup', (e) => pushing.delete(e.key.toLowerCase())); addEventListener('blur', () => pushing.clear());
addEventListener('keydown', (e) => { const wasSilent = !audioRunning(); unlock(); if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (finding) { if (e.key === 'Escape' || command(e)) { e.preventDefault(); finding = null; } return; }
  const skipKey = e.key === ' ' || e.key === 'Escape' || e.key === 'Enter';
  if (show && !openPanel() && !ALWAYS.includes(keys[e.key.toLowerCase()])) { e.preventDefault(); if (show.isLaunch && wasSilent && !skipKey) return; return leaveIntro(); } // any other key skips the intro
  const id = openPanel(), key = e.key.toLowerCase(), typing = e.target.tagName === 'INPUT' && e.target.type !== 'range', cmd = command(e);
  if (cmd && !(typing && key === '.')) { e.preventDefault(); return clicker(cmd); }
  if (id === 'align') {
    const by = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]; if (by) { e.preventDefault(); return nudge(...by); }
    if (key === 'f') { e.preventDefault(); return actions.full(); }
  }
  if (id === 'go' && !typing) { // the menu shows each key, so they work from it too
    if (arrows($(id), key)) return e.preventDefault();
    const b = $(id).querySelector(`[data-id="${keys[key]}"]`); if (b && key !== ' ') { e.preventDefault(); if (!b.disabled) b.click(); return; }
  }
  if (id === 'start') { const b = $(id).querySelector(`[data-id="${keys[key]}"]`); if (b && key !== ' ') { e.preventDefault(); return b.click(); } }
  if (id) { if (key === 'escape' || (key === PANELS[id] && !typing)) closePanel(id); return; }
  if (key === 'escape') return openGo();
  if (skate && ARROWS[key]) { e.preventDefault(); return void pushing.add(key); }
  const a = keys[key]; if (a) { e.preventDefault(); actions[a](); } });
/** A press on the presentation clicker. */
function clicker(cmd) {
  localStorage.setItem('snapshot.clicker', 'yes');
  const id = openPanel(); $('stage').classList.remove('menu'); if (show && !id) return leaveIntro();
  if (id) return cmd === 'menu' ? closePanel(id) : id === 'go' ? steerGroups($(id), cmd) : steer($(id), cmd);
  if (cmd !== 'next') openGo(); else if (round || replay || skate) actions.go(); else nextShooter();
}
function again() { if (match) startMatch(match.game, match.people.map((p) => p.id), true); else if (mode === 'plan') openPlanner(); else setMode(mode, round?.practice ? { practice: round.practice } : {}); }

// ---- The menu: [action, name] in groups. An action's key comes from `keys`. STAYS: leave the menu open afterwards.
const MENU = {
  Play: [['free', 'Free shoot'], ['skate', 'Free skate'], ['timed', '60 seconds'], ['shootout', 'Shootout'], ['rush', 'Rush'], ['oneTimer', 'One-timer'], ['rebound', 'Rebounds'], ['side', () => `Wing: ${WINGS[settings.side]}`], ['match', 'Match']],
  Practice: [['target', 'Targets'], ['corners', '4 Corners'], ['ladder', 'Shrinking target'], ['quick', 'Quick release'], ['plan', 'Weekly plan'], ['report', 'My shots']],
  Player: [['session', 'Who\'s shooting'], ['next', 'Next player'], ['lastshot', 'Fix last shot'], ['players', 'Players and records'], ['avatar', 'Avatar'], ['spot', () => `From: ${SPOTS[settings.spot].label}`], ['level', () => `Goalie: ${level().label}`], ['hand', () => `Catches: ${HANDS_MODE[settings.hand]}`], ['adaptive', () => `Adaptive goalie: ${settings.adaptive ? 'on' : 'off'}`]],
  Settings: [['check', 'Pre-game check'], ['replayLast', 'Replay last shot'], ['saveReplay', () => `Save replays: ${settings.saveReplay ? 'on' : 'off'}`], ['align', 'Line up picture'], ['mute', () => $('sound').textContent], ['announcer', () => `Announcer: ${announcerName()}`], ['picture', 'Picture'], ['full', 'Full screen'], ['monitor', 'TV monitor'], ['setup', 'Cameras and setup'], ['export', 'Export shots'], ['reset', () => (canRestore() ? 'Undo clearing stats' : 'Clear session stats')]],
};
const STAYS = ['side', 'next', 'spot', 'hand', 'adaptive', 'saveReplay', 'mute', 'announcer', 'full'];
function openGo() { $('go').hidden = false; drawGo(); $('gotop').firstElementChild.focus({ focusVisible: true }); }
function drawGo(focus) {
  const button = (id, text, run, cls = '') => { const b = document.createElement('button'), k = Object.keys(keys).find((q) => keys[q] === id); b.dataset.id = id; b.className = cls; b.textContent = text; if (k) { const key = document.createElement('kbd'); key.textContent = k.toUpperCase(); b.append(key); } b.addEventListener('click', run); return b; };
  const then = (f) => () => { closePanel('go'); f(); }, busy = midRound();
  $('gotitle').textContent = players.current?.name ?? 'Guest';
  $('gotop').replaceChildren(...(busy ? [button('keep', 'Keep playing', then(() => {}), 'gold'), button('end', 'End this game', then(() => setMode('free')))] : [...(round ? [button('again', 'Play again', then(again), 'gold')] : []), ...(round?.next ? [button('practise', practiceName(), then(practise))] : []), button('close', round ? 'Close' : 'Back to shooting', then(() => {}))]));
  $('groups').replaceChildren(...Object.entries(MENU).map(([title, items]) => {
    const group = document.createElement('section'), head = button(title, title, () => group.querySelector('.items button:not(:disabled)')?.focus({ focusVisible: true }), 'group'), list = document.createElement('div'); list.className = 'items';
    list.append(...items.map(([id, name]) => {
      const b = button(id, typeof name === 'function' ? name() : name, STAYS.includes(id) ? () => { if (id === 'next' && round) setMode('free'); actions[id](); if (!$('go').hidden) drawGo(id); } : then(actions[id]));
      b.disabled = busy && !['mute', 'announcer', 'full', 'picture', 'saveReplay', 'adaptive', 'lastshot'].includes(id); if (id === mode) b.setAttribute('aria-current', 'true'); return b;
    }));
    head.disabled = !list.querySelector('button:not(:disabled)'); group.append(head, list); return group;
  }));
  if (focus) $('groups').querySelector(`[data-id="${focus}"]`).focus({ focusVisible: true });
}

// ---- Match and practice panels
let lineup = [], game = 'duel';
function openMatchup() { lineup = lineup.filter((id) => players.list.some((p) => p.id === id)); $('matchup').hidden = false; drawMatchup(); }
function drawMatchup() {
  const button = (text, on, run) => { const b = document.createElement('button'); b.textContent = text; b.setAttribute('aria-pressed', on); b.addEventListener('click', () => { const box = b.parentElement, i = [...box.children].indexOf(b); run(); drawMatchup(); $(box.id).children[i]?.focus(); }); return b; };
  $('games').replaceChildren(...Object.entries(GAMES).map(([id, g]) => button(g.label, id === game, () => { game = id; }))); $('rules').textContent = GAMES[game].about;
  $('lineup').replaceChildren(...players.list.map((p) => { const at = lineup.indexOf(p.id); return button(at < 0 ? p.name : `${at + 1}. ${p.name}`, at >= 0, () => { lineup = at < 0 ? [...lineup, p.id] : lineup.filter((id) => id !== p.id); }); }),
    ...players.waiting.map((m) => { const b = document.createElement('button'); b.textContent = m.name; b.className = 'waiting'; b.addEventListener('click', async () => { const p = await players.join(m); if (p && !lineup.includes(p.id)) lineup = [...lineup, p.id]; drawMatchup(); $('startmatch').disabled ? $('lineup').firstElementChild.focus() : $('startmatch').focus({ focusVisible: true }); }); return b; }));
  if (players.list.length + players.waiting.length < 2) $('lineup').textContent = 'Add at least two players first (P).';
  $('startmatch').disabled = lineup.length < 2;
}
$('startmatch').addEventListener('click', () => { closePanel('matchup'); startMatch(game, lineup); });

let plan = null;
async function openPlanner() {
  const who = players.current; plan = null; $('planner').hidden = false; $('startplan').disabled = true; $('planwho').textContent = who?.name ?? 'Guest'; $('plansteps').replaceChildren(); $('planpast').replaceChildren(); $('planbeat').textContent = 'Loading...';
  let old = mine(), rounds = [];
  try { if (who) [old, rounds] = await Promise.all([players.history(), players.rounds('plan')]); } catch (e) { $('planbeat').textContent = `Saved shots couldn't be loaded: ${e.message}`; return; }
  if (players.current !== who) return;
  const { best, beat, weeks } = progress(rounds, goalieOf(who), settings.spot); plan = { steps: makePlan(old), beat };
  $('plansteps').replaceChildren(...plan.steps.map((s) => { const li = document.createElement('li'), b = document.createElement('b'); b.textContent = s.label; li.append(b, `: ${s.of} shots, ${s.goal}`); return li; }));
  $('planbeat').textContent = !who ? 'Add yourself as a player (P) to keep your results.' : beat === null ? (best === null ? `Set your first mark out of ${PLAN_SHOTS}.` : `Best this week: ${best} of ${PLAN_SHOTS}. That's the mark to beat next week.`) : `To beat: ${beat} of ${PLAN_SHOTS}.${best === null ? '' : ` Best this week: ${best}.${best > beat ? ' Done!' : ''}`}`;
  $('planpast').replaceChildren(...weeks.map((w) => { const d = document.createElement('div'), b = document.createElement('b'); b.textContent = w.score; d.append(b, `week of ${w.week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`); return d; }));
  $('startplan').disabled = false; $('startplan').focus({ focusVisible: true });
}
$('startplan').addEventListener('click', () => { if (!plan) return; const { steps, beat } = plan; closePanel('planner'); setMode('plan', { steps, beat }); });
const closePanel = (id) => { if (id === 'question') return players.unask(); $(id).hidden = true; if (id === 'session') sessionStorage.setItem('snapshot.asked', 1); if (id === 'avatar') endShow(); if (id === 'check') check.stop(); if (id === 'align') { $('frame').hidden = true; if (saving) saveFit(); } document.activeElement?.blur(); if (starting === id) { starting = null; openStart(); } };
for (const id of ['session', 'picture', 'align', 'avatar', 'report', 'matchup', 'planner', 'start', 'lastshot', 'check']) $(id).querySelector('.close').addEventListener('click', () => closePanel(id));
$('menu').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (show && !ALWAYS.includes(b.dataset.act)) { if (openPanel()) closePanel('avatar'); else return leaveIntro(); } actions[b.dataset.act](); b.blur(); });
let idle; const wake = (e) => {
  // The menu opens from the top edge, above the crossbar, so it never blocks a mouse shot.
  if (e) { const [, y] = picture.at(e.clientX, e.clientY); const open = $('stage').classList.contains('menu') && !!e.target.closest?.('#menu'); $('stage').classList.toggle('menu', open || y < 0.055); }
  $('stage').classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => $('stage').classList.add('idle'), 6000); };
addEventListener('mousemove', wake); wake(); $('stage').classList.add('menu');

// Stickhandling with the mouse, for trying it without the stick camera: hold Shift and move. The puck stays there until you shoot.
const HANDS = [0.8, 0.6]; // m each way from the pad's middle
addEventListener('mousemove', (e) => {
  if (!e.shiftKey || input !== 'mouse' || live || show || paused()) return;
  const [u, v] = picture.at(e.clientX, e.clientY), at = (w) => Math.max(-1, Math.min(1, w * 2 - 1)); handling = [venue.puckX + at(u) * HANDS[0], venue.puckToTarp + at(v) * HANDS[1]];
});

// Mouse shots: hold to charge, release to shoot at the pointer.
let charge = null;
const power = () => 30 + 60 * Math.min(1, (performance.now() - charge) / 900);
let drag = null; // lining up: the corner being dragged, and how far from it the mouse took hold
addEventListener('pointerdown', (e) => {
  if ($('align').hidden || finding || e.target.closest?.('#align')) return;
  const x = e.clientX / innerWidth, y = e.clientY / innerHeight, far = quad.map((q) => Math.hypot(q[0] - x, q[1] - y)); corner = far.indexOf(Math.min(...far)); drag = [quad[corner][0] - x, quad[corner][1] - y]; drawAlign();
});
addEventListener('pointermove', (e) => { if (drag) moveCorner(corner, e.clientX / innerWidth + drag[0], e.clientY / innerHeight + drag[1]); });
addEventListener('pointerup', () => { drag = null; });
$('view').addEventListener('pointerdown', () => { if (!$('align').hidden) return; const wasSilent = !audioRunning(); unlock(); if (show) { if (show.isLaunch && wasSilent) return; return openPanel() ? undefined : leaveIntro(); } if (replay) return endReplay(); charge = performance.now(); $('power').hidden = false; });
addEventListener('pointerup', (e) => {
  if (charge === null) return;
  const [u, v] = picture.at(e.clientX, e.clientY), mph = power(); charge = null; $('power').hidden = true;
  takeShot({ x: (u - 0.5) * venue.imageWidth, y: venue.imageBottom + (1 - v) * venue.imageHeight, speed: mph * MPH, simulated: true, from: handling || undefined });
});

let playersReady = false;
function maybeOpenSession() { if (playersReady && !show && !sessionStorage.getItem('snapshot.asked') && !openPanel()) { starting = 'session'; openSession(); } }
function startLaunchIntro() {
  show = new LaunchIntro(theatre, { box: $('intro'), play, effects, brief: !!sessionStorage.getItem('snapshot.intro') }); // in full once, then just the title
  show.isLaunch = true;
  show.begin = () => { sessionStorage.setItem('snapshot.intro', 1); endShow(); maybeOpenSession(); };
  $('stage').classList.add('show');
}

/** Fills the picture with the calibration pattern or flash screen while setup runs a camera task. */
function showPattern(what) {
  for (const [id, when] of [['pattern', 'pattern'], ['whole', 'whole']]) { const p = $(id); if (what === when && !p.src.endsWith('.png')) p.src = '/api/pattern.png'; p.hidden = what !== when; }
  const flash = what === 'flash_dark' || what === 'flash_white';
  $('flash').hidden = !flash; $('flash').classList.toggle('white', what === 'flash_white');
}
// ---- Told what to do by the monitor page (manage.js)
/** Closes whatever is open and skips an intro, so the game can change. */
function clearWay() {
  starting = null; for (let id; (id = openPanel());) closePanel(id);
  if (show?.isLaunch) { for (const k of ['intro', 'asked']) sessionStorage.setItem('snapshot.' + k, 1); clearTimeout(wipeTimer); endShow(); }
}
const byId = (id) => players.list.find((p) => p.id === id);
const free = () => { if (midRound()) { notice('End the game first', true); return false; } clearWay(); return true; };
const managed = {
  play({ mode: m }) { if (m !== 'free' && m !== 'skate' && !Object.hasOwn(DRILLS, m)) return; clearWay(); setMode(m); },
  async plan() { clearWay(); setMode('free'); await openPlanner(); if (plan) $('startplan').click(); },
  match({ game: g, ids }) { if (!Object.hasOwn(GAMES, g) || !Array.isArray(ids)) return; clearWay(); game = g; lineup = [...new Set(ids)].filter(byId); startMatch(g, lineup); },
  go() { if (show && !openPanel()) leaveIntro(); else actions.go(); },
  end() { clearWay(); setMode('free'); },
  again() { if (round?.state === 'over') { clearWay(); again(); } },
  practise() { clearWay(); practise(); },
  pause() { if (!openPanel() && !show) openGo(); else if (openPanel() === 'go') closePanel('go'); },
  next() { if (free()) { if (upNext(today.get(), players.current?.id, players.list.map((p) => p.id), Date.now()) === null) notice('Nobody else has shot yet. Pick someone'); else nextShooter(); } },
  async shooter({ id, slug }) {
    if (!free()) return;
    const member = players.waiting.find((m) => m.slug === slug), p = member ? await players.join(member) : byId(id) ?? null; if ((member && !p) || !free()) return;
    players.select(p); if (p) steppedUp(p.id); notice(`Now shooting: ${p?.name ?? 'Guest'}`);
  },
  async add({ name }) { if (!free()) return; if (await players.add(String(name))) { steppedUp(players.current.id); notice(`Now shooting: ${players.current.name}`); } else notice($('error').textContent, true); },
  rename({ id, name }) { if (byId(id)) return players.rename(byId(id), String(name)); },
  look({ id, look }) { const p = byId(id); if (p && look && typeof look === 'object') return players.setLook(p, { ...lookOf(p), ...look }); },
  level({ id, goalie: g }) {
    if (typeof g !== 'string' || !dialsOf(g)) return; if (id === (players.current?.id ?? null)) { if (midRound()) return void free(); return setGoalie(g); }
    if (byId(id)) { goalies[id] = g; store('goalies', goalies); }
  },
  async remove({ id }) { const p = byId(id); if (!p || !free()) return; players.arming = p.id; await players.remove(p); if (!byId(id)) notice(`${p.name} deleted`); },
  spot({ spot }) { if (!Object.hasOwn(SPOTS, spot) || !free()) return; settings.spot = spot; leaveRound(); if (skate) setMode('free'); reposition(); },
  skate({ x, z }) { if (skate && Number.isFinite(x) && Number.isFinite(z) && !paused()) skate.go(x, z); },
  side({ side }) { if (Object.hasOwn(WINGS, side)) setSide(side); },
  hand({ hand }) { if (Object.hasOwn(HANDS_MODE, hand) && !midRound()) setHand(hand); },
  adaptive({ on }) { if (typeof on === 'boolean') setAdaptive(on); },
  saveReplay({ on }) { if (typeof on === 'boolean') setSaveReplay(on); },
  replayLast() { actions.replayLast(); },
  /** at: when the shot they mean was taken, in case another has come in since. to: whose it is, null for a guest; left out to remove it. */
  fixshot({ at, to }) { const q = latest(); if (!q || q.time !== at) return notice('Another shot came in. Look again', true); if (to === undefined || to === null) return fixShot(q, to); if (byId(to)) return fixShot(q, byId(to)); },
  check() { if (free()) { leaveRound(); check.open(); } },
  sound({ muted, volume }) { if (typeof muted === 'boolean') changeSound({ muted }); else if (volume >= 0.2 && volume <= 1) changeSound({ muted: false, volume }); },
  voice({ voice }) { if (Object.hasOwn(announcer.VOICES, voice)) { settings.announcer = voice; store('settings', settings); announcer.setVoice(voice); announcer.say('Welcome to the home of your Delaware Knights!'); } },
  reset() { actions.reset(); },
  picture({ to }) { if (to && Object.entries(to).every(([k, v]) => PICTURE_DIALS.some(([d, , lo, hi]) => d === k && v >= lo && v <= hi))) setPicture(to); },
  align({ open, corner: c, by, big: b, reset, find: task }) {
    if (open === false) return finding ? void (finding = null) : $('align').hidden || closePanel('align');
    if (open) { if (free()) { leaveRound(); openAlign(); } return; }
    if ($('align').hidden || finding) return;
    if (c in SIDES) { corner = +c; drawAlign(); } if (typeof b === 'boolean') { big = b; drawAlign(); } if (Array.isArray(by)) nudge(Math.sign(by[0]) || 0, Math.sign(by[1]) || 0);
    if (reset) $('alreset').click(); if (['align', 'auto'].includes(task)) find(task);
  },
  answer({ n }) { $('question').querySelectorAll('button')[n]?.click(); },
};
function manage(m) { if (Object.hasOwn(managed, m.act) && (!finding || m.act === 'align')) managed[m.act](m); }

// ---- The monitor page (monitor.html): what is happening, sent a few times a second when it changes
let wire = null, aired = '', airedAt = 0;
function onAir() {
  const p = players.current;
  return {
    player: { id: p?.id ?? null, name: p?.name ?? 'Guest', number: p ? lookOf(p).number : null, picture: p?.picture || PHOTO, level: level().label, where: $('where').textContent },
    skate: skate && [skate.x, skate.z].map((v) => +v.toFixed(1)), mode, modeLabel: match ? GAMES[match.game].label : MODES[mode], source: input, replay: !!replay, intro: !!show, trouble,
    round: roundOf(round, mode, { timed: ROUND, planShots: PLAN_SHOTS }), match: matchOf(match, match && GAMES[match.game].label),
    last: lastShot, session: sessionOf(mine()), career: careerOf(p, (m) => players.best(p, m)), leaderboard: leaderboardOf(shots, players.list, lookOf),
    net: { halfW: NET.halfW, h: NET.h }, catchSide: stance?.catchSide ?? 1, reading: stance?.reading?.text ?? null,
    control: controlOf({
      list: players.list, waiting: players.waiting, recent: store('lately') || [], here: today.get().map((g) => g.id), goalieOf, lookOf, current: p?.id ?? null, goalie: goalieOf(p),
      spot: skate ? null : settings.spot, side: settings.side, hand: settings.hand, adaptive: settings.adaptive, saveReplay: settings.saveReplay, canReplay: !!lastFinished && !replay && !timing(), latest: ((q) => q && { at: q.time, text: shotText(q), who: q.player ?? null })(latest()),
      busy: !!midRound(), panel: openPanel() ?? null, launch: !!show?.isLaunch, calling: !!match?.calling, practise: round?.state === 'over' && round.next ? practiceName() : null, restore: canRestore(),
      muted: settings.muted, volume: settings.volume, voice: settings.announcer, voices: announcer.VOICES, picture: settings.picture, align: $('align').hidden ? null : { corner, big, say: $('alsay').textContent }, finding: finding ? $('finding').textContent : null, question: players.question ?? null, said,
    }),
  };
}
function sendOnAir(now) {
  if (wire?.readyState !== WebSocket.OPEN || now - airedAt < 200) return;
  airedAt = now; const text = JSON.stringify({ type: 'onair', state: onAir() });
  if (text !== aired) { aired = text; wire.send(text); }
}
function connect() {
  const ws = wire = new WebSocket(`ws://${location.host}/ws`), link = $('link');
  ws.onopen = () => { aired = ''; };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'hello') { showPattern(m.show); const was = input; handling = null; input = m.source === 'cameras' ? 'camera' : m.source; if (was !== input) leaveRound(); players.load(input).then(() => { playersReady = true; maybeOpenSession(); }); link.className = ''; link.textContent = { mouse: 'Mouse mode: hold, aim, release. Shift + move: stickhandle', synthetic: 'Simulated cameras', cameras: 'Cameras on', replay: 'Replaying a clip' }[m.source]; }
    else if (m.type === 'shot') takeShot({ x: m.x, y: m.y, speed: m.speed, flightSpeed: m.flight_speed, age: m.age, from: m.from });
    else if (m.type === 'puck') { if (!live && !replay && !paused()) guard.see(performance.now() / 1000 - m.age, m.x, m.z); }
    else if (m.type === 'do') manage(m);
    else if (m.type === 'show') showPattern(m.what);
    else if (m.type === 'screen') { if ($('align').hidden || finding) { fit = m.screen; resize(); } }
    else if (m.type === 'venue') location.reload(); // the room was measured again in setup
    else if (m.type === 'cameras') camerasAre(m.cameras);
    else if (m.type === 'unseen' && check.testing) check.unseen();
    else if (m.type === 'unseen') showResult('Shot not located', 'none', m.speed);
  };
  ws.onclose = () => { camerasAre({}); link.className = 'bad'; link.textContent = 'Tracker disconnected'; setTimeout(connect, 1500); };
}

reposition(); drawStats(); connect(); startLaunchIntro();
if (fit && !fits(fit, innerWidth, innerHeight)) notice('Press F for full screen, so the picture lands on the tarp\'s marks');

// ---- The controls, along the bottom until the first few shots have been taken
function drawHint() {
  const on = (skate ? !skate.moved : shots.length < 3) && !round && !show && !openPanel() && !live; $('hint').classList.toggle('on', on); if (!on) return;
  const clicker = input === 'camera' || localStorage.getItem('snapshot.clicker'), text = skate ? `${clicker ? 'Next \u25B6 skate to another spot \u2022 ' : ''}Arrow keys or the map to skate \u2022 ${input === 'mouse' ? 'Hold the mouse button, aim and let go to shoot' : 'shoot whenever you like'}` : `${input === 'mouse' ? 'Hold the mouse button, aim and let go to shoot \u2022 ' : ''}${clicker ? 'Next \u25B6 new shooter \u2022 \u25C0 Back menu' : 'N new shooter \u2022 Esc menu'}`;
  if ($('hint').textContent !== text) $('hint').textContent = text;
}
setInterval(drawHint, 200);

/** Free skate: moves you, and the rink with you. A shot is seen through first, unless you're off again once it's decided. */
function tickSkate(dt) {
  const push = [0, 0]; for (const k of pushing) { push[0] += ARROWS[k][0]; push[1] += ARROWS[k][1]; }
  if (live && !((push[0] || push[1] || skate.goal) && live.done && live.t > live.outcome.t + 0.7)) return;
  if (live) { live = null; newStance(); easeFrom = shownPose; easeT = 0; }
  skate.tick(dt, push, level().lag); spotLayout = skate.place(venue);
  skate.stride = skate.moving ? (skate.stride || 0) - dt : 0; if (skate.stride < 0) { skate.stride = 0.4; play('stride', { gain: 0.7 }); }
}

// ---- Main loop
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const took = now - last, dt = Math.max(0, Math.min(0.05, took / 1000)); last = now; // the first frame can be stamped before the page was ready
  if (pace.frame(took, settings.graphics.minDetail, !live && !replay && !trip && !show)) resize();
  if (took < 250) fps += (1000 / took - fps) * 0.05;
  if (show) {
    show.frame(dt); if (show.done) leaveIntro();
    setTension(0.6); tv.goal = 0; effects.update(dt, renderer.domElement.height, null); rink.update(now / 1000, dt); tv.render(now / 1000, show.focus); sendOnAir(now); return;
  }
  if (replay) { replay.tick(dt); if (replay.done) endReplay(); } else tickRound(dt);
  if (charge !== null) $('power').firstElementChild.style.width = (power() - 30) / 0.6 + '%';
  if (live && !replay) {
    const s = live; s.t += dt;
    if (!s.done && s.t >= s.outcome.t) finish(s);
    if (s.done) { movePuck(s, dt); s.path.push({ t: s.t, trip: trip?.t || 0, at: puckOnRink(s) }); }
    if (!trip && !round?.rebound && s.t > s.outcome.t + 2.2) {
      live = null;
      if (round && round.state !== 'over') { round.target = null; if (round.drill === 'quick') nextSignal(); else if (match) nextTurn(); }
      newStance(); easeFrom = shownPose; easeT = 0;
    }
  }
  if (skate && !replay && !paused()) tickSkate(dt);
  if (!live && !replay && !paused()) {
    const was = guard.bite?.began; if (handling) guard.see(now / 1000, ...handling); guard.tick(now / 1000, level(), plainLayout(), kneels());
    if (guard.bite?.began && !was && guard.bite.kind === 'side') play('stop', { gain: 0.5 }); // his skates dig in
  }
  // A replay shows an earlier moment, more slowly; everything below draws whichever moment this is.
  const rShot = replay ? replay.shot : live, rStance = replay ? replay.entry.stance : stanceNow();
  const seen = replay?.now(), place = replay ? (replay.entry.run ? guarded(replay.entry.run.at(seen.trip), rStance, Math.max(0, replay.t)) : rShot.placeAt(Math.max(0, replay.t))) : layoutNow();
  const at = replay ? replay.t : live?.t, step = replay ? replay.dt : dt;
  const decided = rShot && at > rShot.outcome.t, before = rShot && Math.min(at, settleTime(rShot.outcome, rShot.plan));
  let pose = poseAt(rShot?.plan, rStance, rShot ? Math.max(0, before) : 0, place.spread);
  if (easeFrom && !rShot && easeT < 0.6) { // skate back to the set position
    easeT += dt; const u = Math.min(1, easeT / 0.6), e = u * u * (3 - 2 * u), out = {};
    for (const k in pose) { const from = easeFrom[k] ?? pose[k]; out[k] = Array.isArray(pose[k]) ? pose[k].map((v, i) => from[i] + (v - from[i]) * e) : from + (pose[k] - from) * e; }
    pose = out;
  }
  if (decided) {
    pose = react(pose, rShot.reaction, at - rShot.outcome.t, rShot.outcome);
    if (!replay && rShot.reaction === 'slam' && !rShot.slammed && at > rShot.outcome.t + 0.85) { rShot.slammed = true; play('stick'); }
  }
  shownPose = pose;
  waited = rShot || trip || guard.busy || paused() || easeT < 0.6 && easeFrom ? 0 : waited + dt;
  pose = habits.apply(pose, waited, replay ? step : dt, !!rShot && !decided, () => play('stick', { gain: 0.35 }));
  const hitL = pose.downL > 0.55 && wasDownL <= 0.55, hitR = pose.downR > 0.55 && wasDownR <= 0.55;
  if (hitL || hitR) {
    for (const [hit, s] of [[hitL, -1], [hitR, 1]]) if (hit) effects.spray([place.goalieX + pose.x + s * 0.5 * pose.size, 0.02, place.goalieZ + 0.12], [s * 1.5, 0.9, 0.7], 55, 0.9, 0.22);
    play('stop', { gain: hitL && hitR ? 0.8 : 0.6, rate: replay ? 0.5 : 1 });
  }
  wasDownL = pose.downL; wasDownR = pose.downR;
  effects.setArc(replay ? replay.arc(place) : null, rShot?.outcome?.result === 'goal' ? 0xf59e0b : 0x38bdf8);
  if (rShot) {
    const p = seen ? (seen.caught ? puckInRoom(rShot, place, pose) : { ...toRoomPoint(place, seen.puck) }) : puckInRoom(rShot, place, pose);
    puck.position.set(p.x, p.y, p.z);
    // Until a real puck reaches the tarp plane there is nothing virtual to draw.
    puck.visible = replay || rShot.simulated || rShot.done || p.z < 0;
    puck.rotation.y = at * 22; puck.rotation.x = decided && rShot.vel ? Math.sin(at * 15) * Math.min(0.9, p.y * 2) : 0.12 * Math.sin(at * 30);
    if (replay && rShot.netAt && !replay.hit && at >= rShot.netAt.t) { replay.hit = true; rink.hitNet(rShot.netAt.at); play('net', { rate: 0.5, gain: 1.5 }); }
  } else if (trip?.run.kind === 'oneTimer' && round?.state === 'running' && trip.t <= trip.run.passTime + 0.25) {
    const pass = trip.run.passAt(trip.t);
    puck.position.set(pass.x, pass.y, pass.z); puck.rotation.set(0, trip.t * 14, 0); puck.visible = true;
  } else puck.visible = false;
  rink.group.position.set(place.goalX, 0, place.goalZ); rink.group.rotation.y = place.turn;
  skater.visible = place.trafficZ !== undefined;
  if (skater.visible) {
    skater.position.set(place.trafficX + rStance.traffic, 0, place.trafficZ);
    const tip = rShot && rShot.shot ? Math.max(0, 1 - Math.abs(rShot.shot.at(Math.max(0, at)).z - place.trafficZ) / 1.4) * (decided ? 0.35 : 1) : 0;
    const lookX = puck.visible ? Math.max(-0.45, Math.min(0.45, (puck.position.x - skater.position.x) * 0.4)) : 0;
    screenSkater.pose(screening(now / 1000, lookX, tip), now / 1000, 0);
    skater.rotation.y = Math.sin(now / 1400) * 0.04;
  }
  $('stage').classList.toggle('clear', !!trip && round.state === 'running' && !live && !trip.missed); // nothing in front of the net while you look for a hole
  const spotLabel = trip ? (trip.run.kind === 'oneTimer' ? 'One-timer' : RUSHES[round.kind]) : skate ? 'Free skate' : SPOTS[settings.spot].label;
  $('where').textContent = `${spotLabel}, ${Math.round(place.dist / FT)} ft${stance?.reading ? ` • ${stance.reading.text}` : ''}`;
  goalie.update(pose, place.goalieX, place.goalieZ, now / 1000, puck.visible ? puck.position : onStick());
  $('rinkmap').hidden = !skate; if (skate) rinkMap.show([skate.x, skate.z], skate.goal);
  $('hands').hidden = !handling; if (handling) { $('hands').firstElementChild.style.left = `${50 + (handling[0] - venue.puckX) / HANDS[0] * 50}%`; $('hands').firstElementChild.style.top = `${50 + (handling[1] - venue.puckToTarp) / HANDS[1] * 50}%`; }
  lamp = Math.max(0, lamp - dt / 3); rink.setLamp(lamp > 0 ? Math.min(1, lamp * 3) * (0.6 + 0.4 * Math.sin(now / 60)) : 0);
  const s = live, fast = s && !replay && (s.done ? s.vel?.length() > 6 : true);
  effects.update(step, renderer.domElement.height, !fast ? null : !s.done ? (ago) => (s.t > ago ? s.shot.at(s.t - ago) : null) : (ago) => { const [x, z] = toRoom(place, s.pos.x - s.vel.x * ago, s.pos.z - s.vel.z * ago); return { x, y: s.pos.y - s.vel.y * ago, z }; });
  tv.goal = lamp * (0.5 + 0.5 * Math.sin(now / 60)); rink.update(now / 1000, step);
  ring.visible = !!round?.target && round.state === 'running' && !live?.done;
  if (ring.visible) {
    const z = ZONES[round.target], scaleR = round.drill === 'ladder' ? round.targetR / TARGET.r : 1;
    ring.position.set(z.x, z.y, 0.02); ring.scale.setScalar(scaleR * (1 + 0.03 * Math.sin(now / 160)));
  }
  const signal = round?.drill === 'quick' && round.state === 'running' && !live ? (round.signalAt === null ? 'wait' : 'go') : '';
  $('light').hidden = !signal; $('light').className = $('aim').className = signal; $('aim').hidden = !ring.visible && !signal;
  if (signal) $('aim').textContent = signal === 'go' ? 'Shoot!' : 'Get set';
  else if (ring.visible) $('aim').textContent = `${match ? `${match.current.name} ${match.calling ? 'calls' : 'must hit'}: ` : round.drill === 'corners' ? `Corner ${round.hits + 1}/4: ` : round.drill === 'ladder' ? `Ring ${Math.round(round.targetR * 2 / 0.0254)} in: ` : ''}${ZONES[round.target].label}`;
  setTension(replay ? 0.5 : trip && round.state === 'running' ? Math.max(0, 1 - (place.dist / FT - 19) / 65) : mode === 'timed' && round?.state === 'running' && round.left < 10 ? 1 : 0);
  tv.render(now / 1000, replay ? replay.shoot(camera, place, seen.puck) : place.dist);
  sendOnAir(now);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { checks, landing } from '../game/check.js';
import { Awake } from '../game/awake.js';

const cam = (calibrated = 'yes', enabled = true) => ({ enabled, calibrated }), ready = { full: true, lined: true, fits: true, sound: 'on', awake: true };
const marks = (server, local = {}) => Object.fromEntries(checks(server, { ...ready, ...local }).map((r) => [r.id, r.mark]));

test('all green when everything is ready', () => {
  const server = { source: 'cameras', cameras: { tarp: cam(), side: cam(), stick: cam('no', false) }, health: { tarp: { state: 'ok', fps: 100 }, side: { state: 'ok', fps: 99 } } };
  assert.deepEqual(marks(server), { tarp: 'good', side: 'good', picture: 'good', sound: 'good', awake: 'good' });
  server.health.side = { state: 'lost', text: 'gone' }; server.health.tarp = { state: 'slow', text: 'slow' };
  assert.deepEqual([marks(server).tarp, marks(server).side], ['warn', 'bad']);
});

test('it says what is missing', () => {
  const off = { source: 'mouse', cameras: { tarp: cam(), side: cam('stale'), stick: cam('no', false) }, health: {} };
  assert.deepEqual(marks(off, { full: false, sound: 'muted', awake: false }), { cameras: 'bad', tarp: 'warn', side: 'bad', picture: 'bad', sound: 'warn', awake: 'warn' });
  assert.equal(marks(off, { lined: false, fits: false }).picture, 'warn'); assert.equal(marks(off, { fits: false }).picture, 'bad');
  assert.equal(marks(null).cameras, 'warn');
});

test('where a shot landed, in words', () => {
  assert.equal(landing({ x: -0.6096, y: 0.9144, speed: 26.82 }), '2.0 ft left of the middle, 3.0 ft up, 60 mph');
  assert.match(landing({ x: 0, y: -0.01, speed: null }), /^in the middle, 0.0 ft up, but/);
});

test('the screen is kept on while someone plays, and let go afterwards', async () => {
  let held = 0; const doc = { visibilityState: 'visible', addEventListener() {} };
  const nav = { wakeLock: { request: async () => { held++; const l = { released: false, release() { held--; l.released = true; } }; return l; } } };
  const a = new Awake(60, nav, doc); await null; await null; assert.ok(a.on); assert.equal(held, 1);
  a.used -= 61 * 60e3; await a.check(); assert.equal(a.on, false); assert.equal(held, 0);
  a.touch(); await null; await null; assert.ok(a.on);
  const none = new Awake(60, {}, doc); await null; assert.equal(none.on, false);
});

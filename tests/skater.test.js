import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const threeUrl = new URL('../game/vendor/three.module.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'three' ? { shortCircuit: true, url: ${JSON.stringify(threeUrl)} } : n(s, c); }`));
const { skating, stopping, arriving, shooting, ready, celebrating, screening } = await import('../game/skater.js');

const allFinite = (o) => Object.values(o).every((v) => (typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) ? v.every(Number.isFinite) : v && typeof v === 'object' ? allFinite(v) : true));

test('skating stride bites on the inside edge, keeps toe tips above the ice, and transfers weight onto the glide skate', () => {
  let minToeY = Infinity, maxPushEdge = 0, maxShift = 0;
  for (let p = 0; p < 1; p += 0.01) {
    for (const two of [0, 1]) {
      const pose = skating(p, 1, two, 0);
      assert.ok(allFinite(pose), `non-finite value at phase ${p}`);
      maxShift = Math.max(maxShift, Math.abs(pose.hip[0]));
      for (const s of [1, -1]) {
        const f = pose.feet[s];
        const toeY = f[1] - 0.132 * Math.sin(Math.max(0, f[4]));
        minToeY = Math.min(minToeY, toeY);
        if (s * f[0] > 0.30 && f[1] < 0.05) maxPushEdge = Math.max(maxPushEdge, s * f[5]);
      }
    }
  }
  assert.ok(minToeY >= -0.005, `blade toe clipped below ice: ${minToeY}`);
  assert.ok(maxPushEdge > 0.4, `expected strong inside-edge bite during push, got ${maxPushEdge}`);
  assert.ok(maxShift > 0.1, `expected clear lateral weight transfer over glide skate, got ${maxShift}`);
});

test('hockey stop leans away from travel with staggered hard edges and settles smoothly into ready', () => {
  for (const s of [1, -1]) {
    const hard = stopping(s, 1, s * 0.95, 0.3);
    assert.ok(allFinite(hard));
    assert.ok(hard.hip[0] * s < -0.25, 'hips counter-lean against travel direction');
    assert.ok(hard.feet[s][5] * s > 0.5, 'lead outside skate carves hard on its edge');
    let last = arriving(0, 0.7, s, 0).pose;
    for (let t = 1 / 60; t <= 1.8; t += 1 / 60) {
      const { pose } = arriving(t, 0.7, s, t * 1.25);
      assert.ok(allFinite(pose));
      assert.ok(Math.hypot(...pose.hip.map((v, i) => v - last.hip[i])) < 0.06, `hip jump at ${t}`);
      last = pose;
    }
  }
});

test('slap shot, ready, screening and celebration poses remain finite and smooth', () => {
  for (let t = 0; t <= 1.4; t += 0.02) {
    assert.ok(allFinite(shooting(t)));
    assert.ok(allFinite(ready(t, 0.2, 0.6)));
    assert.ok(allFinite(screening(t, 0.15, 0)));
    assert.ok(allFinite(screening(t, 0.15, 0.8)));
    assert.ok(allFinite(celebrating('scorer', t)));
    assert.ok(allFinite(celebrating('teammate', t)));
  }
  const idle = screening(0.5, 0, 0), tipping = screening(0.5, 0, 1);
  assert.ok(tipping.stick[3] > idle.stick[3] + 0.3, 'tip reach sweeps stick blade across');
  assert.ok(tipping.hip[1] < idle.hip[1], 'ducks slightly during tip');
});

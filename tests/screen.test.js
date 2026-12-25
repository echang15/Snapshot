import test from 'node:test';
import assert from 'node:assert/strict';
import { fits, inverse, plain, through, toQuad } from '../game/screen.js';

const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} is not ${b}`));

test('the picture reaches its four corners, and the mouse finds its way back', () => {
  const quad = [[0.08, 0.05], [0.93, 0.11], [0.97, 0.9], [0.02, 0.96]], m = toQuad(quad);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach((p, i) => near(through(m, p), quad[i]));
  near(through(inverse(m), through(m, [0.3, 0.7])), [0.3, 0.7]);
});

test('without a fit the picture is centred, and a fit only counts on its own screen', () => {
  near(plain(16 / 9, 1600, 1200).flat(), [0, 0.125, 1, 0.125, 1, 0.875, 0, 0.875]);
  const fit = { quad: [], size: [1920, 1080] };
  assert.deepEqual([fits(fit, 1920, 1080), fits(fit, 1920, 950), fits(null, 1920, 1080)], [true, false, false]);
});

// The goalie's 3D skeleton for a 2D pose from sim.js. Used by the game and by
// tools/build_goalie.py, so the model is built in the same pose it is animated from.
const UPPER = 0.34, FORE = 0.31;
export const SHOULDER = 0.225, REACH = 0.64; // half the width between his shoulders; shoulder to hand, m

/** How far he holds the glove out in front of him, m: more when he catches close to his body, so it clears his chest, but never past his arm's length. */
export function gloveOut(pose) {
  const [x, y] = pose.glove, [nx, ny] = pose.neck, near = Math.min(1, Math.max(0, (0.48 - Math.abs(x - nx)) / 0.14));
  const room = Math.sqrt(Math.max(0, ((UPPER + FORE) * 0.99) ** 2 - (x - nx - SHOULDER) ** 2 - (y - ny + 0.06) ** 2));
  return Math.max(0.085, Math.min(0.085 + 0.15 * near, room));
}

export function skeleton(pose) {
  const neck = [pose.neck[0], pose.neck[1], 0.0], hip = [pose.hip[0], pose.hip[1], -0.13];
  const arm = (hand, s) => {
    const sh = [neck[0] + s * SHOULDER, pose.neck[1] - 0.06, -0.035], h = [pose[hand][0], pose[hand][1], hand === 'glove' ? gloveOut(pose) - 0.035 : 0.05];
    const d = h.map((v, i) => v - sh[i]), len = Math.hypot(...d), reach = Math.min(len, (UPPER + FORE) * 0.995);
    const wrist = sh.map((v, i) => v + d[i] / len * reach);
    // Elbow: out to the side, a little down and back, at the distance the arm bones allow.
    const a = (UPPER ** 2 - FORE ** 2 + reach ** 2) / (2 * reach), bend = Math.sqrt(Math.max(0, UPPER ** 2 - a ** 2));
    const u = d.map((v) => v / len), hint = [s * 1, -0.35, -0.55], along = hint.reduce((t, v, i) => t + v * u[i], 0);
    const side = hint.map((v, i) => v - along * u[i]), n = Math.hypot(...side) || 1;
    return { shoulder: sh, elbow: sh.map((v, i) => v + u[i] * a + side[i] / n * bend), wrist };
  };
  const leg = (top, toe, s, b = pose.butterfly || 0) => ({ // b: how far this leg is down
    down: b,
    top: [top[0], top[1], 0.05], toe: [toe[0], toe[1], 0.05 + 0.05 * (1 - b)],
    hip: [hip[0] + s * 0.145, pose.hip[1] - 0.02, -0.155], knee: [top[0] - s * 0.01, top[1] - 0.21 * (1 - b), -0.05 - 0.03 * (1 - b)],
  });
  return { neck, hip, head: [pose.head[0], pose.head[1], 0.05], blocker: arm('blocker', -1), glove: arm('glove', 1),
    left: leg(pose.lPadTop, pose.lPadToe, -1, pose.downL), right: leg(pose.rPadTop, pose.rPadToe, 1, pose.downR) };
}

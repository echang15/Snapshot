// The goalie's 3D skeleton for a 2D pose from sim.js. Used by the game and by
// tools/build_goalie.py, so the model is built in the same pose it is animated from.
const UPPER = 0.34, FORE = 0.31;
/** The exact pose the current jersey.glb was sewn in. Must not change unless jersey.glb is rebuilt. */
export const SEWN = {
  neck: [0, 1.05], hip: [0, 0.74], head: [0, 1.235],
  blocker: [-0.51, 0.70], glove: [0.57, 0.68], wrist: [0.54, 0.78], sewn: true,
};
export const SHOULDER = 0.225, REACH = 0.64; // half the width between his shoulders; shoulder to hand, m

/** The nearest point to p that a hand can get to: as far as his arm is long. */
export function withinReach(hand, pose, p) {
  const cs = pose.catchSide ?? 1, s = (hand === 'glove' ? 1 : -1) * cs, shoulder = [pose.neck[0] + s * SHOULDER * Math.cos(pose.twist || 0), pose.neck[1] - 0.06];
  for (let i = 0; i < 6; i++) { // the glove turns as it moves, which moves his wrist, so it takes a few goes
    const w = hand === 'glove' ? gloveHand({ ...pose, glove: p }) : p, dx = w[0] - shoulder[0], dy = w[1] - shoulder[1], d = Math.hypot(dx, dy);
    if (d <= REACH + 1e-4) break;
    p = [p[0] - dx * (1 - REACH / d), p[1] - dy * (1 - REACH / d)];
  }
  return p;
}

/** How far he holds the glove out in front of him, m: projected forward in front of his body/pads, never past his arm's length. */
export function gloveOut(pose) {
  if (pose.sewn) return 0.085;
  const cs = pose.catchSide ?? 1, [x, y] = gloveHand(pose), [nx, ny] = pose.neck, near = Math.min(1, Math.max(0, (0.50 - Math.abs(pose.glove[0] - nx)) / 0.18));
  const turn = pose.twist || 0, lean = pose.forward || 0, sx = nx + cs * SHOULDER * Math.cos(turn), sz = lean - 0.035 - cs * SHOULDER * Math.sin(turn);
  const span = Math.sqrt(Math.max(0, ((UPPER + FORE) * 0.99) ** 2 - (x - sx) ** 2 - (y - ny + 0.06) ** 2));
  const want = Math.max(0.05, 0.145 + 0.10 * near + (pose.glovePunch || 0));
  return Math.max(sz + 0.035 - span, Math.min(want, sz + 0.035 + span));
}

/** How far he holds the blocker out in front of him, m: projected forward in stance, punches out on shots, never past his arm's length. */
export function blockerOut(pose) {
  if (pose.sewn) return 0.085;
  const cs = pose.catchSide ?? 1, [x, y] = pose.blocker, [nx, ny] = pose.neck, turn = pose.twist || 0, lean = pose.forward || 0;
  const sx = nx - cs * SHOULDER * Math.cos(turn), sz = lean - 0.035 + cs * SHOULDER * Math.sin(turn);
  const span = Math.sqrt(Math.max(0, ((UPPER + FORE) * 0.99) ** 2 - (x - sx) ** 2 - (y - ny + 0.06) ** 2));
  const want = Math.max(0.05, 0.155 + (pose.blockerPunch || 0));
  return Math.max(sz + 0.035 - span, Math.min(want, sz + 0.035 + span));
}

/** How far the glove is turned in the plane of the net. In his stance the cuff points up his forearm to the elbow, with the
 * fingers down and out. As he reaches up it swings round past his body until the fingers are up, as they are when he catches across his chest. */
export const gloveTurn = (pose) => (pose.catchSide ?? 1) * (cuffAngle(pose) - 360 + 108) * Math.PI / 180; // it is modelled pointing down, a little to his body's side
/** Where his wrist is. pose.glove is the pocket, which is past the end of his arm. */
export function gloveHand(pose) { const cs = pose.catchSide ?? 1, a = cuffAngle(pose) * Math.PI / 180; return [pose.glove[0] + cs * 0.10 * Math.cos(a), pose.glove[1] + 0.10 * Math.sin(a)]; }
/** Where the cuff points, in degrees anticlockwise from his glove side. */
function cuffAngle(pose) {
  const ease = (v, a, b) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
  const out = Math.abs(pose.glove[0] - pose.neck[0]), up = pose.glove[1] - pose.neck[1];
  const wide = Math.min(260, 130 + 130 * ease(up, -0.38, 0.18) + 35 * ease(out, 0.50, 0.78) * ease(up, -0.42, -0.15)), across = 130 + 160 * ease(up, -0.58, -0.22);
  return across + (wide - across) * ease(out, 0.16, 0.45);
}

export function skeleton(pose) {
  // twist: his chest turned, forward: leaning toward the shooter. Only for show, so sim.js never shifts his 2D outline with them.
  const cs = pose.catchSide ?? 1, turn = pose.twist || 0, lean = pose.forward || 0, neck = [pose.neck[0], pose.neck[1], lean], hip = [pose.hip[0], pose.hip[1], -0.13];
  const arm = (hand, s) => {
    const sh = [neck[0] + s * SHOULDER * Math.cos(turn), pose.neck[1] - 0.06, lean - 0.035 - s * SHOULDER * Math.sin(turn)];
    const z = hand === 'glove' ? gloveOut(pose) - 0.035 : blockerOut(pose) - 0.035;
    const h = [...(hand === 'glove' ? pose.wrist || gloveHand(pose) : pose[hand]), z];
    const d = h.map((v, i) => v - sh[i]), len = Math.hypot(...d), reach = Math.min(len, (UPPER + FORE) * 0.995);
    const wrist = sh.map((v, i) => v + d[i] / len * reach);
    // Elbow: tucked down beside the ribs and slightly back, rather than flared out horizontally.
    const a = (UPPER ** 2 - FORE ** 2 + reach ** 2) / (2 * reach), bend = Math.sqrt(Math.max(0, UPPER ** 2 - a ** 2));
    const u = d.map((v) => v / len), hint = pose.sewn ? [s * 1, -0.35, -0.55] : [s * 0.45, -0.85, -0.45], along = hint.reduce((t, v, i) => t + v * u[i], 0);
    const side = hint.map((v, i) => v - along * u[i]), n = Math.hypot(...side) || 1;
    return { shoulder: sh, elbow: sh.map((v, i) => v + u[i] * a + side[i] / n * bend), wrist };
  };
  const leg = (top, toe, s, b = pose.butterfly || 0) => ({ // b: how far this leg is down
    down: b,
    top: [top[0], top[1], 0.05], toe: [toe[0], toe[1], 0.05 + 0.05 * (1 - b)],
    hip: [hip[0] + s * 0.132, pose.hip[1] - 0.02, -0.155], knee: [top[0] + s * (0.055 * b - 0.005), top[1] - 0.14 * (1 - b) + 0.05 * b, -0.075 - 0.08 * b],
  });
  return { neck, hip, head: [pose.head[0], pose.head[1], 0.05 + lean * 1.2], blocker: arm('blocker', -cs), glove: arm('glove', cs),
    left: leg(pose.lPadTop, pose.lPadToe, -1, pose.downL), right: leg(pose.rPadTop, pose.rPadToe, 1, pose.downR) };
}

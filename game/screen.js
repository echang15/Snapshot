// Where the picture goes on the projector's screen. The projector may stand somewhere else every time, so the picture is
// bent to land on the same four marks on the tarp. A fit is { quad, size }: the picture's corners (top-left, top-right,
// bottom-right, bottom-left) as shares of the window, and the window it was made in.

/** The 3x3 matrix, row by row, taking the unit square to four corners. */
export function toQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, ax = x1 - x2, bx = x3 - x2, ay = y1 - y2, by = y3 - y2, d = ax * by - bx * ay;
  const g = (sx * by - bx * sy) / d, h = (ax * sy - sx * ay) / d;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export const through = ([a, b, c, d, e, f, g, h, i], [x, y]) => { const w = g * x + h * y + i; return [(a * x + b * y + c) / w, (d * x + e * y + f) / w]; };
export const inverse = ([a, b, c, d, e, f, g, h, i]) => [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];

/** A fit belongs to one screen: in a smaller window the corners would be in the wrong places. */
export const fits = (fit, w, h) => !!fit && Math.abs(fit.size[0] - w) <= 2 && Math.abs(fit.size[1] - h) <= 2;

/** The corners of a picture of this shape, centred and as large as the window allows. */
export function plain(aspect, W, H) { const w = Math.min(W, H * aspect) / W / 2, h = Math.min(H, W / aspect) / H / 2; return [[0.5 - w, 0.5 - h], [0.5 + w, 0.5 - h], [0.5 + w, 0.5 + h], [0.5 - w, 0.5 + h]]; }

/** Lays an element out as the picture. Returns its size before bending, and `at`: window position -> share of the picture. */
export function lay(e, aspect, fit) {
  const W = innerWidth, H = innerHeight, w = Math.min(W, H * aspect), h = w / aspect, m = toQuad((fits(fit, W, H) ? fit.quad : plain(aspect, W, H)).map(([x, y]) => [x * W, y * H])), back = inverse(m);
  const [a, b, c, d, f, g, p, q] = [m[0] / w, m[1] / h, m[2], m[3] / w, m[4] / h, m[5], m[6] / w, m[7] / h];
  Object.assign(e.style, { position: 'fixed', inset: '0 auto auto 0', margin: 0, width: w + 'px', height: h + 'px', transformOrigin: '0 0', transform: `matrix3d(${[a, d, 0, p, b, f, 0, q, 0, 0, 1, 0, c, g, 0, 1].map((v) => +v.toFixed(12)).join(',')})` });
  return { w, h, at: (x, y) => through(back, [x, y]) };
}

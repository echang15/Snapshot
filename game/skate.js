// Free skate: the shooter goes anywhere in the attacking end, always facing the net. No rendering in here.
// Positions are in rink coordinates, metres: x to the right as you look at the net from centre ice, z out from the goal line.
import { FT, SPOTS, layout } from './sim.js';

/** The drawn end of the rink (the same boards as in boards.js), and the red line. */
export const ICE = { half: 12.95, back: -3.35, corner: 8.53, centre: 89 * FT };
/** The tarp is 15 ft from the puck, and the goalie needs 3 ft in front of the net, so this is as near as you can get. */
export const NEAREST = 18 * FT;
const EDGE = 0.6, LINE = 1 * FT, PACE = 22 * FT, FAST = 34 * FT; // room left at the boards and the goal line, m. How fast you go by hand and across the map, m/s
/** Where Next takes you on the clicker, one after another. */
export const STOPS = ['front', 'leftCircle', 'slot', 'rightCircle', 'rightPoint', 'highSlot', 'leftPoint'].map((k) => [SPOTS[k].side * FT, SPOTS[k].out * FT]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The nearest place to (x, z) you can shoot from. */
export function onIce(x, z) {
  z = clamp(z, LINE, ICE.centre); x = clamp(x, EDGE - ICE.half, ICE.half - EDGE);
  const cx = ICE.half - ICE.corner, cz = ICE.back + ICE.corner, dx = Math.abs(x) - cx, r = ICE.corner - EDGE;
  if (z < cz && dx > 0 && Math.hypot(dx, z - cz) > r) x = Math.sign(x) * (cx + Math.sqrt(r * r - (z - cz) ** 2));
  const d = Math.hypot(x, z); if (d < NEAREST) { x *= NEAREST / d; z *= NEAREST / d; }
  return [x, z];
}

/** How far off the goal centre he plays: further out for long shots, back on his post at a sharp angle. */
export function depthFor(x, z) {
  const d = Math.hypot(x, z) / FT, out = d < 35 ? 3 + (d - 18) / 17 : 4 + Math.min(0.5, (d - 35) / 60);
  return out * (1 - 0.42 * Math.abs(x) / Math.hypot(x, z)) * FT;
}
const square = (x, z) => { const k = depthFor(x, z) / Math.hypot(x, z); return [x * k, z * k]; };

export class FreeSkate {
  constructor(x, z) { [this.x, this.z] = onIce(x, z); this.vx = this.vz = 0; this.goal = null; this.stop = -1; this.moved = false; this.keeper = square(this.x, this.z); }

  get moving() { return !!this.goal || Math.hypot(this.vx, this.vz) > 0.3; }

  /** Skate to a place on the map. */
  go(x, z) { this.goal = onIce(x, z); this.moved = true; }
  /** And to the next of the usual places. */
  next() { do this.stop = (this.stop + 1) % STOPS.length; while (Math.hypot(STOPS[this.stop][0] - this.x, STOPS[this.stop][1] - this.z) < 0.5); this.go(...STOPS[this.stop]); }

  /** push: [right, forward] from the arrow keys, each -1, 0 or 1, as you see it. lag: how late the goalie follows, s. */
  tick(dt, push = [0, 0], lag = 0.1) {
    const d = Math.hypot(this.x, this.z), rx = this.x / d, rz = this.z / d; // out from the net
    let wx = 0, wz = 0;
    if (push[0] || push[1]) {
      this.goal = null; this.moved = true; const n = PACE / Math.hypot(...push);
      wx = (rz * push[0] - rx * push[1]) * n; wz = (-rx * push[0] - rz * push[1]) * n;
    } else if (this.goal) {
      let gx = this.goal[0] - this.x, gz = this.goal[1] - this.z; const far = Math.hypot(gx, gz);
      if (far < 0.06) { [this.x, this.z] = this.goal; this.goal = null; this.vx = this.vz = 0; } else {
        gx /= far; gz /= far;
        const near = clamp(-(this.x * gx + this.z * gz), 0, far); // how far along the straight line passes closest to the net
        if (d < NEAREST + 0.3 && Math.hypot(this.x + gx * near, this.z + gz * near) < NEAREST - 0.1) { // the net is in the way: go round it, on the side away from the goal line
          const side = gx * rz - gz * rx, s = Math.abs(side) > 0.05 ? Math.sign(side) : rx > 0 ? -1 : 1; gx = rz * s; gz = -rx * s;
        }
        const pace = Math.min(FAST, 2.5 * far + 0.4); wx = gx * pace; wz = gz * pace;
      }
    }
    const e = 1 - Math.exp(-dt / 0.12); this.vx += (wx - this.vx) * e; this.vz += (wz - this.vz) * e;
    if (!wx && !wz && Math.hypot(this.vx, this.vz) < 0.05) this.vx = this.vz = 0;
    [this.x, this.z] = onIce(this.x + this.vx * dt, this.z + this.vz * dt);
    const [kx, kz] = square(this.x, this.z), k = 1 - Math.exp(-dt / (0.06 + lag)); this.keeper[0] += (kx - this.keeper[0]) * k; this.keeper[1] += (kz - this.keeper[1]) * k;
  }

  /** The rink as you see it from here. */
  place(venue) { const p = layout(venue, this.x, this.z, 0, this.keeper); p.goalieZ = Math.min(0, p.goalieZ); return p; }
}

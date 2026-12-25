// Slow-motion replays of goals in the shootout and rush, from a camera on the ice, above the net or
// chasing the puck. Everything is drawn as it was, only slower and from somewhere else.
import * as THREE from 'three';
import { NET, toRoom, toRink } from './sim.js';

const ANGLES = ['corner', 'above', 'chase'], LEAD = 0.12, AFTER = 0.75; // seconds shown before the shot and after the goal
let last = null;

export class Replay {
  /** shot: the finished shot, with `path`: where the loose puck went, as { t, trip, at } in rink coordinates. */
  constructor(shot, from) {
    this.shot = shot; this.from = from; this.t = Math.max(-LEAD, -from); this.goal = shot.outcome.t; this.end = Math.min(this.goal + AFTER, shot.path.at(-1).t); this.real = 0;
    const list = ANGLES.filter((a) => a !== last); this.angle = last = list[Math.random() * list.length | 0];
    this.side = Math.sign(shot.outcome.net.x) || 1; this.aim = null;
  }

  get done() { return this.t >= this.end; }

  tick(dt) {
    const near = this.t - this.goal; // to the goal line
    this.dt = dt * (near < -0.28 ? 0.45 : near < 0.16 ? 0.14 : 0.35); this.t = Math.min(this.end, this.t + this.dt); this.real += dt;
  }

  /** Skating time at the moment shown, and where the puck was, in rink coordinates. */
  now() {
    const { shot: s, t } = this;
    if (t <= this.goal) { const trip = this.from + t, place = s.placeAt(t), p = s.shot.at(Math.max(0, t)), [x, z] = toRink(place, p.x, p.z); return { trip, puck: new THREE.Vector3(x, p.y, z) }; }
    let i = 1; while (i < s.path.length - 1 && s.path[i].t < t) i++;
    const a = s.path[i - 1], b = s.path[i], u = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1;
    return { trip: a.trip + (b.trip - a.trip) * u, puck: a.at.clone().lerp(b.at, u) };
  }

  /** Points the camera. place: how the rink lies in the room right now. Returns its distance from the net. */
  shoot(camera, place, puck) {
    const drift = this.real * 0.05, s = this.side, [gx, gz] = toRink(place, place.goalieX, place.goalieZ); // he may be well out from the net
    let at, to, fov;
    if (this.angle === 'corner') { at = [s * (4.1 + gz * 0.5 - drift), 0.75, 1.9 + gz * 0.9 - drift]; to = [gx * 0.5, 0.56, gz * 0.42]; fov = 33; }
    else if (this.angle === 'above') { at = [s * 0.5, 4.0 + gz * 0.4 - drift, 2.6 + gz * 0.9 - drift]; to = [gx * 0.4, 0.2, gz * 0.5]; fov = 40; }
    else { // follows the puck in, then holds in front of the goalie
      const z = Math.max(puck.z + 1.7, gz + 2.4); at = [puck.x + (puck.z > 1 ? 0.25 : 0) * s, Math.max(0.85, puck.y + 0.45), z]; to = [puck.x * 0.4 + gx * 0.3, 0.5, 0]; fov = 42;
      this.seat = this.seat ? this.seat.lerp(new THREE.Vector3(...at), 0.12) : new THREE.Vector3(...at); at = this.seat.toArray();
    }
    const [x, z] = toRoom(place, at[0], at[2]), [tx, tz] = toRoom(place, to[0], to[2]);
    camera.position.set(x, at[1], z); camera.lookAt(tx, to[1], tz); camera.fov = fov; camera.near = 0.1; camera.far = 90; camera.updateProjectionMatrix();
    return Math.hypot(at[0], at[1] - NET.h / 2, at[2]);
  }
}

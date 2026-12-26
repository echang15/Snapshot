// The introduction to a two-player match: the lights go down, each player skates in, then they face off. Also the
// launch intro for Knights Snap Shot, and the place where you try on an avatar.
import * as THREE from 'three';
import { introduction } from './calls.js';
import { career, rivalry, lookOf } from './profile.js';
import { playMusic, stopMusic, audioRunning } from './audio.js';
import { Skater, blend, ready, skating, stopping, arriving, shooting, celebrating, SHOT_HIT, SHOT_PUCK } from './skater.js';

const Z = 11; // where they stand: open ice, well out from the goal line
const BEAT = 0.6, TITLE = 3 * BEAT, SKATES = 2 * BEAT, FACE = 2 * BEAT, STATS = 7 * BEAT, EACH = SKATES + FACE + STATS, FACEOFF = 10 * BEAT;
const ease = (u) => { u = Math.max(0, Math.min(1, u)); return 1 - (1 - u) ** 3; };
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
// Shares of the arena's normal lighting (see setHouse in rink.js), and how strong the light show is.
const LIGHTS = { title: { key: 0.05, rim: 1.6, fill: 0.1, air: 0.10, arena: 0.22, show: 0.75 }, star: { key: 0.85, rim: 1.7, fill: 0.9, air: 0.6, arena: 0.55, show: 1 }, fitting: { key: 0.9, rim: 1.4, fill: 1.1, air: 0.75, arena: 0.6, show: 0.45 }, party: { key: 1, rim: 1, fill: 1, air: 1, arena: 0.9, show: 0.8 } };

const clampWind = (v) => Math.max(0, Math.min(1, v));
/** How far he still has to go at t, if he comes in at full speed and digs in to stop just after `hit`. */
const run = (t, hit, speed = 6) => { const dig = 0.42, left = hit + dig / 2 - t; return left > dig ? speed * (left - dig / 2) : left > 0 ? speed * left * left / (2 * dig) : 0; };

class Show {
  /** set: { scene, camera, rink, goalie, skater, puck, ring, wardrobe, stage } from the game. */
  constructor(set) {
    this.set = set; this.t = 0; this.figures = []; this.skaters = []; this.focus = 5;
    set.rink.group.position.set(0, 0, 0); set.rink.group.rotation.y = 0; set.rink.setLamp(0);
    for (const o of [set.goalie.group, set.rink.net.group, set.skater, set.puck, set.ring]) o.visible = false;
  }
  add(look, sweater) { const f = this.set.wardrobe.dress(look, sweater); this.set.scene.add(f); this.figures.push(f); this.skaters.push(new Skater(f)); return f; }
  look(from, to, fov) { const c = this.set.camera; c.position.set(from[0], from[1], Z + from[2]); c.lookAt(to[0], to[1], Z + (to[2] || 0)); c.fov = fov; c.near = 0.1; c.far = 90; c.updateProjectionMatrix(); this.focus = Math.hypot(from[0], from[2]) + 0.5; const f = this.figures.find((o) => o.visible)?.position; this.set.stage.run(this.t, this.shine, f ? [f.x, 1.1, f.z] : [0, 0, Z]); }
  light(name) { this.shine = LIGHTS[name].show; this.set.rink.setHouse(this.set.stage.on ? LIGHTS[name] : null, Z); } // without the light show, the house lights stay up
  end() { this.set.stage.off(); for (const f of this.figures) f.userData.discard(); this.figures = []; this.skaters = []; this.set.goalie.group.visible = this.set.rink.net.group.visible = true; this.set.rink.setHouse(null); }
}

/** Trying on an avatar: it turns slowly while you change it. */
export class Fitting extends Show {
  constructor(set, look) { super(set); this.light('fitting'); this.wear(look); }
  wear(look) { for (const f of this.figures) f.userData.discard(); this.figures = []; this.skaters = []; this.add(look, 'green'); }
  frame(dt) { this.t += dt; this.skaters[0].pose(ready(this.t, Math.sin(this.t * 0.7) * -0.25), this.t); this.figures[0].position.set(0, 0, Z); this.figures[0].rotation.y = Math.sin(this.t * 0.7) * 0.45; this.look([-0.35, 1.25, 3.5], [-0.62, 1.12], 34); }
}

export class Intro extends Show {
  /** people: the two players' records, in shooting order. games: promise of their past matches, or of null. brief: only the face-off, for a rematch. */
  constructor(set, { people, label, games, box, play, effects, brief, game, voice }) {
    super(set); Object.assign(this, { people, label, box, play, effects, scene: null, beat: -1, clock: 0, held: 0, voice, games: undefined });
    this.looks = people.map(lookOf); this.looks.forEach((l, i) => this.add({ ...l, name: people[i].name.trim().split(/\s+/).pop() }, i ? 'black' : 'green'));
    this.t = brief ? TITLE + 2 * EACH : 0; this.length = TITLE + 2 * EACH + FACEOFF;
    playMusic({ offset: brief ? 7.5 : 0, gain: 0.68, loop: true, loopStart: 7.5, loopEnd: 22.5, fadeIn: 0.25 });
    const words = (g) => introduction(people, this.looks, game, g); this.words = words(null);
    if (!brief) voice.prepare(this.words.title, ...this.words.stars.flat());
    games.then((g) => { this.games = g; this.words = words(g); voice.prepare(this.words.faceoff); if (this.scene === 'faceoff') this.record(); });
    for (const p of people) if (p.picture) new Image().src = p.picture; // so they are ready in time
    box.replaceChildren(); box.hidden = false;
  }

  get done() { return this.t >= this.length; }
  end() { stopMusic(0.55); super.end(); this.box.hidden = true; this.box.replaceChildren(); }

  /** Scenes wait for the announcer to finish, though not forever. */
  advance(dt) {
    const ends = [TITLE, TITLE + EACH, TITLE + 2 * EACH, this.length], end = ends.find((e) => this.t < e), to = this.t + dt;
    if (to >= end && this.voice.busy() && this.held < 7) { this.held += dt; this.t = end - 1e-4; return; }
    if (to >= end) this.held = 0;
    this.t = to;
  }

  frame(dt) {
    this.advance(dt); this.clock += dt;
    const t = this.t - TITLE;
    if (t < 0) return this.title(this.t);
    if (t < 2 * EACH) return this.star(Math.floor(t / EACH), t % EACH);
    this.faceoff(t - 2 * EACH);
  }

  /** Whether this is the first frame of a scene. */
  enter(name) { if (this.scene === name) return false; this.scene = name; return true; }
  show(...parts) { this.box.replaceChildren(...parts); }

  title(t) {
    if (this.enter('title')) { this.light('title'); this.play('boom'); this.voice.say(this.words.title); const d = el('div', undefined, 'title'); d.append(el('b', 'Head to head'), el('span', this.label)); this.show(d); }
    this.figures.forEach((f, i) => { f.visible = true; f.position.set(i ? 0.62 : -0.62, 0, Z); f.rotation.y = i ? -0.25 : 0.25; this.skaters[i].pose(ready(t + i * 2, 0, 0.6), t); });
    this.look([0, 0.45, 6.4 - t * 0.35], [0, 0.95], 27);
  }

  star(i, t) {
    const f = this.figures[i], s = i ? 1 : -1; // he stands on this side of the picture, with his numbers on the other
    this.figures[1 - i].visible = false; f.visible = true; f.position.set(0, 0, Z);
    const hit = SKATES * 0.62, ph = t * 1.25, { pose, turn } = arriving(t, hit, s, ph, 0, 0.16); this.skaters[i].pose(pose, this.clock, clampWind(1 - (t - hit) * 2)); f.rotation.y = turn; // he ends half turned, looking at you
    if (t < SKATES) { // skates in and stops hard
      if (this.enter('skates' + i)) { this.light('star'); this.play('boom'); this.play('stride'); this.play('stride', { delay: 0.35 }); this.voice.say(...this.words.stars[i]); this.show(this.name(i, 'big')); this.stopped = false; this.push = -1; }
      f.position.z = Z - run(t, hit);
      if (t < hit - 0.18) { const p = Math.floor(ph * 2 + 0.14); if (p !== this.push) { this.push = p; const side = p % 2 ? 1 : -1; this.effects.spray([f.position.x + side * 0.40, 0.02, f.position.z - 0.30], [side * 0.85, 0.65, -1.3], 24, 0.65, 0.12); } }
      if (!this.stopped && t > hit - 0.08) { this.stopped = true; this.play('stop'); for (const e of [-1, 1]) this.effects.spray([e * 0.3, 0.02, Z + 0.15], [s * -1.2, 1.5, 2.0], 220, 1.4, 0.35, 0.45); }
      this.look([-s * 0.75, 0.22, 2.6], [-s * 0.15, 0.80], 46);
    } else if (t < SKATES + FACE) {
      if (this.enter('face' + i)) { this.play('boom', { gain: 0.7 }); if (this.people[i].picture) this.show(this.portrait(i, 'behind'), this.portrait(i, 'full'), this.name(i, 'big')); }
      const u = (t - SKATES) / FACE; this.look([-s * (0.42 - 0.1 * u), 1.50, 1.45 - 0.12 * u], [-s * 0.10, 1.50, 0.12], 27);
    } else {
      if (this.enter('stats' + i)) { this.play('boom'); this.play('cheer', { gain: 0.5 }); this.set.rink.cheer(); this.show(this.card(i), ...(this.people[i].picture ? [this.portrait(i, i ? 'side r' : 'side l')] : [])); }
      if (this.people[i].picture) f.visible = false; // the picture takes his place
      const u = (t - SKATES - FACE) / STATS; this.look([-s * (0.15 + 0.3 * u), 0.85, 4.1 - 0.45 * u], [-s * 0.98, 0.98], 29);
      for (const e of this.box.querySelectorAll('[data-n]')) e.textContent = Math.round(e.dataset.n * ease((t - SKATES - FACE - 0.15) / 1.0)); // counts up
    }
  }

  faceoff(t) {
    if (this.enter('faceoff')) {
      this.light('star'); this.play('boom'); this.play('horn', { gain: 0.6 }); this.play('cheer'); this.set.rink.cheer(); this.faceStopped = false;
      const d = el('div', undefined, 'faceoff'); d.append(this.name(0, 'l'), this.middle = el('div', undefined, 'record'), this.name(1, 'r')); this.show(el('div', 'VS', 'vs'), d); this.record(); this.voice.say(this.words.faceoff);
    }
    const u = ease(t / 0.9), dig = Math.sin(Math.min(1, t / 0.85) * Math.PI) * 0.65, settle = ease((t - 0.48) / 0.65), crouch = ease((t - 0.65) / 1.15);
    if (!this.faceStopped && t > 0.35) {
      this.faceStopped = true; this.play('stop', { gain: 0.45 });
      for (const s of [-1, 1]) this.effects.spray([s * 1.15, 0.02, Z + 0.08], [-s * 1.4, 0.9, 0.4], 75, 0.9, 0.20, 0.35);
    }
    this.figures.forEach((f, i) => {
      const s = i ? 1 : -1; f.visible = true; f.position.set(s * (2.6 - 1.55 * u), 0, Z); f.rotation.y = -s * (0.42 + 0.28 * u);
      const stop = stopping(-s, dig, s * 0.25, (1 - u) * 0.4), pose = blend(stop, ready(t + i * 1.7, s * 0.25, crouch), settle);
      this.skaters[i].pose(pose, this.clock, 1 - u);
    });
    this.look([0, 0.9, 5.3 - 0.07 * t], [0, 0.80], 29);
  }

  portrait(i, cls) { return Object.assign(el('img', undefined, cls), { src: this.people[i].picture, alt: '' }); }

  name(i, cls) { const d = el('div', undefined, 'name ' + cls); const b = el('b', this.people[i].name); if (this.people[i].name.length > 11) b.className = 'long'; if (cls.length === 1 && this.people[i].picture) d.append(this.portrait(i, '')); d.append(el('i', this.looks[i].number), b); return d; }

  card(i) {
    const p = this.people[i], d = el('div', undefined, `card ${i ? 'l' : 'r'}`), list = el('dl'), rows = career(p, this.people[1 - i]); d.append(this.name(i, ''));
    for (const s of rows) { const dd = el('dd', undefined, s.lead ? 'lead' : ''), n = el('span', 0); n.dataset.n = s.value; dd.append(n, el('small', s.unit)); list.append(el('dt', s.label), dd); }
    d.append(rows.length ? list : el('p', 'Career debut')); [...list.children].forEach((e, k) => { e.style.animationDelay = `${0.1 + Math.floor(k / 2) * 0.12}s`; });
    return d;
  }

  /** What has happened between them, once the server has answered. */
  record() {
    if (!this.games) { if (this.games === null) this.middle.replaceChildren(el('small', 'Their record couldn\'t be loaded')); return; }
    const r = rivalry(this.games, ...this.people.map((p) => p.name)); this.middle.replaceChildren(el('b', r.headline));
    if (this.games.length) this.middle.append(el('strong', `${r.wins} \u2013 ${r.losses}`), el('small', r.last));
  }
}

const DROP = 7.5; // when the title lands, on the beat
/** Game launch intro video for Knights Snap Shot, synced to the 128 BPM arena anthem. */
export class LaunchIntro extends Show {
  /** brief: only the title, for when the page is loaded again. */
  constructor(set, { box, play, effects, brief }) {
    super(set);
    Object.assign(this, { box, play, effects, t: brief ? DROP : 0, length: brief ? DROP + 2 : 12.5, scene: null, stopped: false, fired: false, lamp: 0 });
    this.add({ number: 11, face: 4, skin: 0, visor: 'clear' }, 'green');
    this.add({ number: 19, face: 2, skin: 0, visor: 'clear' }, 'green');
    for (const f of this.figures) f.visible = false;
    this.hint = el('div', '', 'launch-hint');
    this.stage = el('div', '', 'launch-stage');
    this.early = this.hero(); this.early.style.filter = 'opacity(0.004)'; // drawn once unseen, or the browser stops for a moment when it first appears
    box.replaceChildren(this.early, this.stage, this.hint); box.hidden = false;
    playMusic({ offset: this.t, gain: 0.78, loop: false, fadeIn: 0.1 });
  }

  hero() {
    const hero = el('div', undefined, 'launch-hero'), crest = el('img', undefined, ''); crest.src = 'assets/knights.png'; crest.alt = '';
    hero.append(crest, el('b', 'Knights'), el('strong', 'Snap Shot'), el('span', 'Delaware Knights Hockey')); return hero;
  }

  get done() { return this.t >= this.length; }
  end() { stopMusic(0.5); this.set.rink.setLamp(0); super.end(); this.box.hidden = true; this.box.replaceChildren(); }
  enter(name) { if (this.scene === name) return false; this.scene = name; return true; }
  show(...parts) { this.stage.replaceChildren(...parts); }

  frame(dt) {
    this.t += dt;
    this.hint.textContent = audioRunning() ? 'Space or click to skip' : 'Click anywhere for sound  \u2022  Space to skip';
    const { puck, rink } = this.set, [f0, f1] = this.figures;

    const [s0, s1] = this.skaters, phase = this.t * 1.2, puckOn = (p, f) => { // the puck on the blade of his stick
      const [,,, x, , z] = p.stick, c = Math.cos(f.rotation.y), n = Math.sin(f.rotation.y), a = x - 0.12, b = z + 0.10; puck.visible = true; puck.position.set(f.position.x + a * c + b * n, 0.014, f.position.z - a * n + b * c); puck.rotation.set(0, this.t * 5, 0);
    };
    const kick = (f, ph, k) => { // snow off the pushing inside edge right at peak drive
      const p = Math.floor(ph * 2 + 0.14), s = p % 2 ? 1 : -1;
      if (this['kick' + k] !== p) { this['kick' + k] = p; this.effects.spray([f.position.x + s * 0.42, 0.02, f.position.z - 0.30], [s * 0.95, 0.72, -1.45], 28, 0.72, 0.12); if (!k) this.play('stride', { gain: 0.8 }); }
    };

    if (this.t < 1.875) { // ice level: the puck, and a skater coming out of the dark
      if (this.enter('reveal')) {
        this.light('title'); this.play('boom');
        const k = el('div', undefined, 'launch-kicker');
        k.append(el('img', undefined, ''), el('span', 'Delaware Knights Hockey'));
        k.firstChild.src = 'assets/knights.png'; k.firstChild.alt = '';
        this.show(k);
      }
      f1.visible = rink.net.group.visible = false;
      f0.visible = true; f0.position.set(0.55, 0, Z - 10.4 + this.t * 6.2); f0.rotation.y = 0; s0.pose(skating(phase, 1, 0), this.t, 1); kick(f0, phase, 0);
      puck.visible = true; puck.position.set(-0.1, 0.014, Z); puck.rotation.set(0, this.t * 0.6, 0);
      this.look([-0.45 + this.t * 0.10, 0.13, 1.9], [0.12, 0.52, -1.5], 36);
    } else if (this.t < 5.625) {
      const u = this.t - 1.875; rink.net.group.visible = true; f0.visible = f1.visible = true;
      if (this.enter('rush')) { this.light('star'); this.play('boom'); this.show(el('div', 'Step On The Ice', 'launch-tag')); }
      if (u < 2.5) { // flat out, side by side; then in close
        const near = u > 1.45, p0 = skating(phase, 1, 1, 0.05), ph1 = phase * 1.06 + 0.35, z = 2.2 + 5.6 * u;
        f0.position.set(-0.50, 0, z); f1.position.set(0.72, 0, z - 1.35); f0.rotation.y = f1.rotation.y = 0;
        s0.pose(p0, this.t, 1); s1.pose(skating(ph1, 1, 0, -0.05), this.t + 3, 1); puckOn(p0, f0); kick(f0, phase, 0); kick(f1, ph1, 1);
        if (near) { const w = u - 1.45; this.look([-1.42 + 0.35 * w, 1.05, z - Z + 1.75], [-0.38, 1.10, z - Z + 0.1], 33); }
        else this.look([-0.55 + 0.42 * u, 0.30 + 0.12 * u, z - Z + 3.5 - 0.25 * u], [0.08, 0.62, z - Z - 0.2], 44);
      } else { // and stop, in a wall of snow
        const w = u - 2.5, hit = 0.42;
        [[f0, s0, 1, 0], [f1, s1, -1, 0.10]].forEach(([f, sk, side, late], i) => {
          const { pose, turn } = arriving(w - late, hit, -side, phase + i * 0.4); f.position.set(-side * 0.88, 0, Z - 0.3 - i * 0.35 - run(w - late, hit)); f.rotation.y = turn; sk.pose(pose, this.t, clampWind(1 - (w - hit) * 2));
          const key = 'dug' + i; if (!this[key] && w - late > hit - 0.10) { this[key] = true; this.play('stop', { gain: 1 - 0.3 * i }); }
          if (this[key] && w - late < hit + 0.22) { const n = (this[key + 'n'] || 0) + dt * 2600; this[key + 'n'] = n % 1; for (const [up, on, fine] of [[2.1, 2.7, 0.35], [1.2, 1.6, 0.85]]) this.effects.spray([f.position.x, 0.04, f.position.z + 0.15], [side * -0.4, up, on], Math.floor(n / 2), 1.5, 0.42, fine); }
        });
        puck.visible = false; this.look([-0.10 + 0.1 * w, 0.34 + 0.10 * w, 3.35 - 0.12 * w], [0, 0.66, -0.3], 44);
      }
    } else if (this.t < DROP) {
      const u = this.t - 5.625, hitAt = 1.12, FLY = 0.46;
      if (this.enter('shot')) { this.play('boom', { gain: 0.7 }); this.show(el('div', 'Light The Lamp', 'launch-tag')); f1.visible = false; rink.net.group.visible = true; }
      // He stands side-on to the net, which is on his left.
      const glide = 0.9 * Math.max(0, hitAt - u); f0.visible = true; f0.rotation.y = Math.PI / 2; f0.position.set(-SHOT_PUCK[2], 0, 5.2 + SHOT_PUCK[0] + glide);
      s0.pose(shooting(u - hitAt + SHOT_HIT), this.t, 0.35);
      const s = (u - hitAt) / FLY; puck.visible = true;
      if (s < 0) { puck.position.set(0, 0.014, 5.2 + glide); puck.rotation.set(0, u * 3, 0); } else {
        if (!this.fired) { this.fired = true; this.play('stick', { gain: 1 }); this.play('boom', { gain: 0.5 }); this.effects.spray([0, 0.02, 5.2], [0.2, 1.1, -2.6], 95, 0.9, 0.14); }
        const k = Math.min(1, s); puck.position.set(0.62 * k, 0.02 + 0.94 * k, 5.2 - 5.15 * k); puck.rotation.set(0.4, k * 18, 0);
      }
      if (s < 0.42) this.look([2.75 - 0.35 * u, 0.62 + 0.1 * u, 5.9 - Z + 0.2 * u], [-0.75, 0.68, 5.0 - Z], 42);
      else this.look([-0.35, 0.55, 3.4 - Z - 0.5 * s], [0.25, 0.62, -Z], 40);
    } else {
      const u = this.t - DROP;
      if (this.enter('drop')) {
        this.light('party'); rink.net.group.visible = true;
        rink.hitNet(new THREE.Vector3(0.62, 0.96, 0.05));
        this.play('net', { gain: 1.1 }); this.play('horn', { gain: 0.55 }); this.play('cheer', { gain: 0.8 });
        rink.cheer(); this.lamp = 1;
        f0.visible = f1.visible = true;
        this.show(this.hero()); this.early.remove();
      }
      this.lamp = Math.max(0, this.lamp - dt * 0.22);
      rink.setLamp(this.lamp > 0 ? 0.5 + 0.5 * Math.sin(this.t * 14) : 0);
      puck.visible = true; puck.position.set(0.62, 0.03, -0.35); const g = ease(u / 3.6); // gliding out from the net, slower and slower
      f0.position.set(-1.98 + 0.22 * g, 0, 0.1 + 1.2 * g); f0.rotation.y = 0.16 + 0.16 * g; s0.pose(celebrating('scorer', u), this.t, 0.7 * (1 - g));
      f1.position.set(1.95 - 0.13 * g, 0, 0.3 + 0.6 * g); f1.rotation.y = -0.22 - 0.16 * g; s1.pose(celebrating('teammate', u), this.t, 0.5 * (1 - g));
      this.look([0.12 * Math.sin(u * 0.5), 1.05 + 0.05 * u, 5.7 - Z + 0.14 * u], [0, 1.05, -Z], 33);
    }
    if (this.t < 0.12) for (const o of [f0, f1, rink.net.group]) o.visible = true; // still dark: get everything ready to draw, so no later scene has to wait
  }
}

// The introduction to a two-player match: the lights go down, each player skates in, then they face off. Also the
// launch intro for Knights Snap Shot, and the place where you try on an avatar.
import * as THREE from 'three';
import { introduction } from './calls.js';
import { career, rivalry, lookOf } from './profile.js';
import { playMusic, stopMusic, audioRunning } from './audio.js';

const Z = 11; // where they stand: open ice, well out from the goal line
const BEAT = 0.6, TITLE = 3 * BEAT, SKATES = 2 * BEAT, FACE = 2 * BEAT, STATS = 7 * BEAT, EACH = SKATES + FACE + STATS, FACEOFF = 10 * BEAT;
const ease = (u) => { u = Math.max(0, Math.min(1, u)); return 1 - (1 - u) ** 3; };
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const LIGHTS = { title: { key: 0.02, rim: 2.6, fill: 0, air: 0.05, arena: 0.10 }, star: { key: 0.85, rim: 2.2, fill: 0.5, air: 0.4, arena: 0.24 }, fitting: { key: 0.9, rim: 1.6, fill: 1, air: 0.7, arena: 0.5 } };

class Show {
  /** set: { scene, camera, rink, goalie, skater, puck, ring, wardrobe } from the game. */
  constructor(set) {
    this.set = set; this.t = 0; this.figures = []; this.focus = 5;
    set.rink.group.position.set(0, 0, 0); set.rink.group.rotation.y = 0; set.rink.setLamp(0);
    for (const o of [set.goalie.group, set.rink.net.group, set.skater, set.puck, set.ring]) o.visible = false;
  }
  add(look, sweater) { const f = this.set.wardrobe.dress(look, sweater); this.set.scene.add(f); this.figures.push(f); return f; }
  look(from, to, fov) { const c = this.set.camera; c.position.set(from[0], from[1], Z + from[2]); c.lookAt(to[0], to[1], Z + (to[2] || 0)); c.fov = fov; c.near = 0.1; c.far = 90; c.updateProjectionMatrix(); this.focus = Math.hypot(from[0], from[2]) + 0.5; }
  light(name) { this.set.rink.setHouse(LIGHTS[name], Z); }
  end() { for (const f of this.figures) f.userData.discard(); this.figures = []; this.set.goalie.group.visible = this.set.rink.net.group.visible = true; this.set.rink.setHouse(null); }
}

/** Trying on an avatar: it turns slowly while you change it. */
export class Fitting extends Show {
  constructor(set, look) { super(set); this.light('fitting'); this.wear(look); }
  wear(look) { for (const f of this.figures) f.userData.discard(); this.figures = []; this.add(look, 'green'); }
  frame(dt) { this.t += dt; this.figures[0].position.set(0, 0, Z); this.figures[0].rotation.y = Math.sin(this.t * 0.7) * 0.45; this.look([-0.35, 1.25, 3.5], [-0.62, 1.12], 34); }
}

export class Intro extends Show {
  /** people: the two players' records, in shooting order. games: promise of their past matches, or of null. brief: only the face-off, for a rematch. */
  constructor(set, { people, label, games, box, play, effects, brief, game, voice }) {
    super(set); Object.assign(this, { people, label, box, play, effects, scene: null, beat: -1, clock: 0, held: 0, voice, games: undefined });
    this.looks = people.map(lookOf); this.looks.forEach((l, i) => this.add(l, i ? 'black' : 'green'));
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
    this.figures.forEach((f, i) => { f.visible = true; f.position.set(i ? 0.62 : -0.62, 0, Z); f.rotation.y = i ? -0.25 : 0.25; });
    this.look([0, 0.45, 6.4 - t * 0.35], [0, 0.95], 27);
  }

  star(i, t) {
    const f = this.figures[i], s = i ? 1 : -1; // he stands on this side of the picture, with his numbers on the other
    this.figures[1 - i].visible = false; f.visible = true; f.rotation.y = -s * 0.16; f.position.set(0, 0, Z);
    if (t < SKATES) { // skates in and stops hard
      if (this.enter('skates' + i)) { this.light('star'); this.play('boom'); this.play('stride'); this.play('stride', { delay: 0.35 }); this.voice.say(...this.words.stars[i]); this.show(this.name(i, 'big')); this.stopped = false; }
      const u = ease(t / (SKATES * 0.8)); f.position.z = Z - 4.2 * (1 - u);
      if (!this.stopped && t > SKATES * 0.55) { this.stopped = true; this.play('stop'); for (const e of [-1, 1]) this.effects.spray([e * 0.3, 0.02, Z + 0.15], [s * -1.2, 1.3, 1.9], 110, 1.2, 0.2); }
      this.look([-s * 0.75, 0.22, 2.6], [-s * 0.15, 0.80], 46);
    } else if (t < SKATES + FACE) {
      if (this.enter('face' + i)) { this.play('boom', { gain: 0.7 }); if (this.people[i].picture) this.show(this.portrait(i, 'behind'), this.portrait(i, 'full'), this.name(i, 'big')); }
      const u = (t - SKATES) / FACE; f.rotation.y = 0; this.look([-s * (0.42 - 0.1 * u), 1.56, 1.35 - 0.12 * u], [-s * 0.10, 1.57], 27);
    } else {
      if (this.enter('stats' + i)) { this.play('boom'); this.play('cheer', { gain: 0.5 }); this.set.rink.cheer(); this.show(this.card(i), ...(this.people[i].picture ? [this.portrait(i, i ? 'side r' : 'side l')] : [])); }
      if (this.people[i].picture) f.visible = false; // the picture takes his place
      const u = (t - SKATES - FACE) / STATS; this.look([-s * (0.15 + 0.3 * u), 0.85, 4.1 - 0.45 * u], [-s * 0.98, 0.98], 29);
      for (const e of this.box.querySelectorAll('[data-n]')) e.textContent = Math.round(e.dataset.n * ease((t - SKATES - FACE - 0.15) / 1.0)); // counts up
    }
  }

  faceoff(t) {
    if (this.enter('faceoff')) {
      this.light('star'); this.play('boom'); this.play('horn', { gain: 0.6 }); this.play('cheer'); this.set.rink.cheer();
      const d = el('div', undefined, 'faceoff'); d.append(this.name(0, 'l'), this.middle = el('div', undefined, 'record'), this.name(1, 'r')); this.show(el('div', 'VS', 'vs'), d); this.record(); this.voice.say(this.words.faceoff);
    }
    const u = ease(t / 0.9);
    this.figures.forEach((f, i) => { const s = i ? 1 : -1; f.visible = true; f.position.set(s * (2.6 - 1.55 * u), 0, Z); f.rotation.y = -s * 0.5; });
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

/** Game launch intro video for Knights Snap Shot, synced to the 128 BPM arena anthem. */
export class LaunchIntro extends Show {
  constructor(set, { box, play, effects }) {
    super(set);
    Object.assign(this, { box, play, effects, length: 12.5, scene: null, stopped: false, fired: false, lamp: 0 });
    this.add({ number: 19, face: 0, skin: 0, visor: 'clear' }, 'green');
    this.add({ number: 27, face: 1, skin: 1, visor: 'tinted' }, 'green');
    for (const f of this.figures) f.visible = false;
    this.hint = el('div', '', 'launch-hint');
    this.stage = el('div', '', 'launch-stage');
    box.replaceChildren(this.stage, this.hint); box.hidden = false;
    playMusic({ offset: 0, gain: 0.78, loop: false, fadeIn: 0.1 });
  }

  get done() { return this.t >= this.length; }
  end() { stopMusic(0.5); this.set.rink.setLamp(0); super.end(); this.box.hidden = true; this.box.replaceChildren(); }
  enter(name) { if (this.scene === name) return false; this.scene = name; return true; }
  show(...parts) { this.stage.replaceChildren(...parts); }

  frame(dt) {
    this.t += dt;
    this.hint.textContent = audioRunning() ? 'Space or click to skip' : 'Click anywhere for sound  \u2022  Space to skip';
    const { puck, rink } = this.set, [f0, f1] = this.figures;

    if (this.t < 1.875) {
      if (this.enter('reveal')) {
        this.light('title'); this.play('boom');
        const k = el('div', undefined, 'launch-kicker');
        k.append(el('img', undefined, ''), el('span', 'Delaware Knights Hockey'));
        k.firstChild.src = 'assets/knights.png'; k.firstChild.alt = '';
        this.show(k);
      }
      puck.visible = true; puck.position.set(0, 0.014, Z); puck.rotation.set(0, this.t * 2.4, 0);
      this.look([-1.05 + this.t * 0.55, 0.22 + this.t * 0.16, 2.7 - this.t * 0.55], [0, 0.10, 0], 32);
    } else if (this.t < 5.625) {
      const u = this.t - 1.875;
      if (this.enter('rush')) {
        this.light('star'); this.play('boom'); this.play('stride'); this.play('stride', { delay: 0.38 }); this.play('stride', { delay: 0.76 });
        this.show(el('div', 'Step On The Ice', 'launch-tag'));
      }
      puck.visible = false; rink.net.group.visible = true;
      f0.visible = true; f1.visible = true;
      const p0 = ease(u / 2.2), p1 = ease((u - 0.35) / 2.3);
      f0.position.set(-0.35 + 0.35 * p0, 0, Z - 5.2 * (1 - p0)); f0.rotation.y = 0.28 * (1 - p0) - 0.18;
      f1.position.set(1.25 - 0.45 * p1, 0, Z - 5.6 * (1 - p1)); f1.rotation.y = -0.35;
      if (!this.stopped && u > 1.75) {
        this.stopped = true; this.play('stop');
        for (const e of [-1, 1]) this.effects.spray([e * 0.28, 0.02, Z + 0.15], [-1.3, 1.35, 1.8], 120, 1.2, 0.2);
      }
      this.look([-1.15 + 0.35 * ease(u / 3.75), 0.32 + 0.35 * ease(u / 3.75), 2.9 - 0.4 * ease(u / 3.75)], [0.15, 0.85, -0.5], 42);
    } else if (this.t < 7.5) {
      const u = (this.t - 5.625) / 1.875;
      if (this.enter('shot')) {
        this.play('boom', { gain: 0.7 });
        this.show(el('div', 'Light The Lamp', 'launch-tag'));
        f0.visible = f1.visible = false; rink.net.group.visible = true;
      }
      puck.visible = true;
      if (u < 0.72) {
        const w = u / 0.72;
        puck.position.set(0, 0.014, 5.2); puck.rotation.set(0, w * 4, 0);
        this.look([-0.65 + 0.45 * w, 0.26 + 0.2 * w, 6.9 - Z - 0.6 * w], [0, 0.25, 4.2 - Z], 34);
      } else {
        if (!this.fired) {
          this.fired = true; this.play('stick', { gain: 1 });
          this.effects.spray([0, 0.02, 5.2], [0.4, 0.9, -1.8], 95, 0.9, 0.14);
        }
        const s = Math.min(1, (u - 0.72) / 0.28);
        puck.position.set(0.62 * s, 0.02 + 0.94 * s, 5.2 - 5.15 * s);
        puck.rotation.set(0.4, s * 18, 0);
        this.look([-0.2 + 0.2 * s, 0.46 + 0.35 * s, 6.3 - Z - 3.0 * s], [0.3 * s, 0.65 * s + 0.2, -Z], 34);
      }
    } else {
      const u = this.t - 7.5;
      if (this.enter('drop')) {
        rink.setHouse(null); rink.net.group.visible = true;
        rink.hitNet(new THREE.Vector3(0.62, 0.96, 0.05));
        this.play('net', { gain: 1.1 }); this.play('horn', { gain: 0.55 }); this.play('cheer', { gain: 0.8 });
        rink.cheer(); this.lamp = 1;
        f0.visible = f1.visible = true;
        const hero = el('div', undefined, 'launch-hero');
        const crest = el('img', undefined, ''); crest.src = 'assets/knights.png'; crest.alt = '';
        hero.append(crest, el('b', 'Knights'), el('strong', 'Snap Shot'), el('span', 'Delaware Knights Hockey'));
        this.show(hero);
      }
      this.lamp = Math.max(0, this.lamp - dt * 0.22);
      rink.setLamp(this.lamp > 0 ? 0.5 + 0.5 * Math.sin(this.t * 14) : 0);
      puck.visible = true; puck.position.set(0.62, 0.03, -0.35);
      f0.position.set(-1.35, 0, 5.5); f0.rotation.y = 0.35;
      f1.position.set(1.45, 0, 5.8); f1.rotation.y = -0.4;
      this.look([0.12 * Math.sin(u * 0.5), 1.05 + 0.1 * u, 3.6 - Z + 0.65 * u], [0, 0.72, -Z], 32);
    }
  }
}

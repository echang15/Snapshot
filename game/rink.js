// The arena: puts together the ice, boards, stands, net and lights.
import * as THREE from 'three';
import { NET } from './sim.js';
import { ARENA, HOUSE } from './post.js';
import { HALF, BACK, CORNER, ADS, LOGO, paint, wall, along, tiled, LETTERS, boardTexture, glassTexture } from './boards.js';
import { buildIce, REFLECT } from './ice.js';
import { buildCrowd } from './crowd.js';

/** Keeps a loose puck inside the boards. p and v are in rink coordinates. */
export function bounce(p, v) {
  const cx = HALF - CORNER, cz = BACK + CORNER; let nx = 0, nz = 0, over = 0;
  if (p.z < cz && Math.abs(p.x) > cx) { const dx = p.x - Math.sign(p.x) * cx, dz = p.z - cz, d = Math.hypot(dx, dz); over = d - CORNER + 0.05; nx = dx / d; nz = dz / d; }
  else if (p.z < BACK + 0.05) { over = BACK + 0.05 - p.z; nz = -1; }
  else if (Math.abs(p.x) > HALF - 0.05) { over = Math.abs(p.x) - HALF + 0.05; nx = Math.sign(p.x); }
  if (over <= 0) return;
  p.x -= nx * over; p.z -= nz * over;
  const into = v.x * nx + v.z * nz; if (into > 0) { v.x = (v.x - 1.3 * into * nx) * 0.6; v.z = (v.z - 1.3 * into * nz) * 0.6; v.y *= 0.5; }
}

/** What the gear reflects: rows of lamps in a dark roof, dim stands, and bright ice below. */
function arenaLight() {
  const s = new THREE.Scene(), glow = (v, tint = 0xffffff) => new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(v), side: THREE.DoubleSide });
  const flat = (w, d, y, m, x = 0, z = 0) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); p.rotation.x = -Math.PI / 2; p.position.set(x, y, z); s.add(p); };
  flat(90, 90, -1, glow(0.75, 0xd6e6f4));
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(34, 28, 16, 40, 1, true), glow(0.035, 0x7f95c0)); bowl.position.y = 7; s.add(bowl);
  const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(33, 33, 1.2, 40, 1, true), glow(1.2, 0x4ac080)); ribbon.position.y = 9; s.add(ribbon);
  flat(80, 90, 15, glow(0.012));
  for (let x = -12; x <= 12; x += 6) for (let z = -24; z <= 32; z += 7) flat(1.3, 2.6, 13, glow(58, 0xfffaf2), x, z);
  return s;
}

function buildStands() {
  const seats = [], group = new THREE.Group(), basic = (color, map = null) => new THREE.MeshBasicMaterial({ color, map });
  const chairs = tiled(paint(256, 64, (g, w, h) => { // a row of folded seats
    const v = g.createLinearGradient(0, 0, 0, h); v.addColorStop(0, '#0f5a35'); v.addColorStop(1, '#04140c'); g.fillStyle = '#05070c'; g.fillRect(0, 0, w, h);
    g.fillStyle = v; for (let i = 0; i < 4; i++) { g.beginPath(); g.roundRect(i * 64 + 5, 6, 54, h, 12); g.fill(); }
  }));
  const ROWS = 15, out = (i) => 1.15 + i * 0.84, floor = (i) => 0.25 + i * 0.36 + i * i * 0.010;
  for (let i = 0; i < ROWS; i++) {
    const dim = 0.75 * 0.93 ** i, y = floor(i), next = i + 1 < ROWS ? floor(i + 1) : y + 0.5;
    group.add(wall(out(i) - 0.42, y, out(i) + 0.42, y, 1, basic(new THREE.Color(0x0a0d14).multiplyScalar(dim))));
    group.add(wall(out(i) + 0.30, y + 0.42, out(i) + 0.36, y + 0.86, 2.24, basic(new THREE.Color(0xffffff).multiplyScalar(dim), chairs)));
    group.add(wall(out(i) + 0.42, y, out(i) + 0.42, next, 1, basic(new THREE.Color(0x141a26).multiplyScalar(dim))));
    for (const [x, z, face, d] of along(out(i), 0.56)) {
      const aisle = Math.abs(((d / (1 + i * 0.03) + 5.5) % 11 + 11) % 11 - 0.6) < 0.62;
      if (!aisle && Math.random() > 0.06 + i * 0.004) seats.push([x + (Math.random() - 0.5) * 0.06, y, z + (Math.random() - 0.5) * 0.06, face + (Math.random() - 0.5) * 0.5]);
    }
  }
  // The scrolling light ribbon round the upper deck, and the dark above it.
  const words = (text, back, ink) => tiled(paint(2048, 128, (g, w, h) => {
    const v = g.createLinearGradient(0, 0, w, 0); v.addColorStop(0, back[0]); v.addColorStop(0.5, back[1]); v.addColorStop(1, back[0]); g.fillStyle = v; g.fillRect(0, 0, w, h);
    g.fillStyle = ink; g.textBaseline = 'middle'; g.font = `italic 800 ${h * 0.86}px ${LETTERS}`;
    const n = text.length, step = w / n; text.forEach((t, i) => { const m = g.measureText(t).width; g.fillText(t, i * step + (step - m) / 2, h * 0.54); });
    g.fillStyle = 'rgba(0,0,0,.35)'; for (let x = 0; x < w; x += 4) g.fillRect(x, 0, 1, h); for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  }));
  const calm = words(['LET\u2019S GO KNIGHTS', 'DELAWARE KNIGHTS', 'MAKE SOME NOISE'], ['#04301b', '#0a7a42'], '#ffffff'), loud = words(['GOAL!', 'GOAL!', 'GOAL!', 'GOAL!'], ['#d99a00', '#ffc83c'], '#06331d');
  const o = out(ROWS) - 1.0, y = floor(ROWS) - 0.9, ribbon = wall(o, y, o, y + 0.85, 14, basic(0xffffff, calm)); ribbon.material.color.setScalar(1.5);
  group.add(ribbon, wall(o, y + 0.85, o + 0.05, y + 14, 1, basic(0x05070c)), wall(o, y - 1.2, o, y, 1, basic(0x07090f)));
  const near = ([x, , z]) => Math.hypot(x, (z - BACK) * 1.6); seats.sort((a, b) => near(a) - near(b)); // the seats you see behind the net
  const crowd = buildCrowd(seats, 330); group.add(...crowd.objects);
  return { group, crowd, uniforms: crowd.uniforms, update(time, excite) {
    const m = ribbon.material; m.map = excite > 0.15 ? loud : calm; m.map.offset.x = excite > 0.15 ? 0 : time * 0.03; m.color.setScalar(excite > 0.15 ? 1.2 + 1.6 * (Math.sin(time * 18) > 0) : 1.5);
  } };
}

// Retired numbers, hung from the roof over the stands behind the net: [number, name], left to right.
const RETIRED = [[7, 'DAKIN'], [11, 'CHANG'], [41, 'MERRITT']];
const BANNER = { w: 1.3, h: 2.6, bottom: 4.4, out: 6.5, gap: 4.8 }; // metres. out: behind the end boards. gap: between their middles

/** A banner: crest, number and name on green, edged in gold and white, cut to a point at the bottom. */
function banner(number, name) {
  const map = paint(512, 1024, (g, w, h) => {
    const notch = h * 0.9, shape = (inset) => { g.beginPath(); g.moveTo(inset, inset); g.lineTo(w - inset, inset); g.lineTo(w - inset, notch - inset * 0.6); g.lineTo(w / 2, h - inset * 1.6); g.lineTo(inset, notch - inset * 0.6); g.closePath(); };
    shape(0); g.fillStyle = '#feb81c'; g.fill(); shape(16); g.fillStyle = '#ffffff'; g.fill(); shape(28);
    const v = g.createLinearGradient(0, 0, w, 0); v.addColorStop(0, '#034f2a'); v.addColorStop(0.5, '#077a42'); v.addColorStop(1, '#034f2a'); g.fillStyle = v; g.fill();
    const s = w * 0.46; g.drawImage(LOGO, (w - s) / 2, h * 0.07, s, s * LOGO.height / LOGO.width);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
    g.font = `italic 800 ${h * 0.36}px ${LETTERS}`; g.lineWidth = 22; g.strokeStyle = '#feb81c'; g.strokeText(number, w / 2, h * 0.66); g.fillStyle = '#ffffff'; g.fillText(number, w / 2, h * 0.66);
    g.font = `italic 800 ${h * 0.1}px ${LETTERS}`; g.fillStyle = '#feb81c'; g.fillText(name, w / 2, h * 0.79, w * 0.8);
  });
  map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter;
  const { w, h, bottom } = BANNER, cloth = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, color: new THREE.Color(0xffffff).multiplyScalar(0.85), alphaTest: 0.5, side: THREE.DoubleSide }));
  cloth.position.y = bottom + h / 2;
  const iron = new THREE.MeshBasicMaterial({ color: 0x15181d }), rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, w + 0.16, 8), iron); rod.rotation.z = Math.PI / 2; rod.position.y = bottom + h + 0.02;
  const group = new THREE.Group(); group.add(cloth, rod);
  for (const sx of [-1, 1]) { const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 16, 4), iron); wire.position.set(sx * w * 0.42, bottom + h + 8, 0); group.add(wire); } // up into the dark roof
  return group;
}

function buildBanners() {
  const group = new THREE.Group(), z = BACK - BANNER.out;
  RETIRED.forEach(([number, name], i) => { const b = banner(number, name); b.position.set((i - (RETIRED.length - 1) / 2) * BANNER.gap, 0, z); group.add(b); });
  return group;
}

/** The cage: posts and crossbar, the white base, and twine that gives when a puck hits it. */
function buildNet() {
  const net = new THREE.Group(), cast = (m) => { m.castShadow = m.receiveShadow = true; net.add(m); return m; };
  const red = new THREE.MeshPhysicalMaterial({ color: 0xa80d18, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18 }), white = new THREE.MeshStandardMaterial({ color: 0xe4e8ea, roughness: 0.55 });
  const r = NET.post, N = NET.halfW + r, H = NET.h + r, topBack = -0.5, botBack = -1.0; // pipe centres sit one radius outside the 6 x 4 ft opening
  const bar = (len) => new THREE.CylinderGeometry(r, r, len, 32);
  for (const s of [-1, 1]) {
    cast(new THREE.Mesh(bar(H), red)).position.set(s * N, H / 2, 0); cast(new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), red)).position.set(s * N, H, 0);
  }
  const top = cast(new THREE.Mesh(bar(2 * N), red)); top.rotation.z = Math.PI / 2; top.position.y = H;
  const pipe = (pts, rad) => cast(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.25), 90, rad, 14), white));
  pipe([[-N, 0.035, -0.03], [-N * 0.97, 0.035, botBack * 0.55], [-N * 0.62, 0.035, botBack], [N * 0.62, 0.035, botBack], [N * 0.97, 0.035, botBack * 0.55], [N, 0.035, -0.03]], 0.036);
  pipe([[-N, H, -0.02], [-N * 0.93, H, topBack * 0.8], [-N * 0.75, H, topBack], [N * 0.75, H, topBack], [N * 0.93, H, topBack * 0.8], [N, H, -0.02]], 0.017);

  const cord = paint(128, 128, (g, w) => { // knotted diamonds, lit from above
    for (const [color, wide, dy] of [['#6f7780', 15, 3], ['#e9edf0', 11, 0], ['#ffffff', 4, -2]]) {
      g.strokeStyle = color; g.lineWidth = wide; g.beginPath();
      for (const o of [-w, 0, w]) { g.moveTo(o - 8, w / 2 + dy + 8); g.lineTo(o + w / 2 + 8, -8 + dy); g.moveTo(o - 8, w / 2 + dy - 8); g.lineTo(o + w / 2 + 8, w + 8 + dy); g.moveTo(o + w / 2 - 8, -8 + dy); g.lineTo(o + w + 8, w / 2 + 8 + dy); g.moveTo(o + w / 2 - 8, w + 8 + dy); g.lineTo(o + w + 8, w / 2 - 8 + dy); }
      g.stroke();
    }
    g.fillStyle = '#f4f7f9'; for (const [x, y] of [[0, 64], [128, 64], [64, 0], [64, 128]]) { g.beginPath(); g.arc(x, y, 12, 0, 7); g.fill(); }
  });
  cord.wrapS = cord.wrapT = THREE.RepeatWrapping;
  const ripple = { hit: { value: new THREE.Vector3() }, since: { value: 99 } };
  const twine = new THREE.MeshStandardMaterial({ map: cord, transparent: true, side: THREE.DoubleSide, roughness: 0.85, depthWrite: false });
  twine.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, ripple);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float slack; uniform vec3 hit; uniform float since;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float near = distance(position, hit);
        transformed.z -= slack * (0.045 + 0.20 * exp(-near * near * 9.0) * exp(-since * 5.0) * cos(since * 26.0) + 0.035 * exp(-since * 2.6) * sin(since * 21.0 - near * 9.0));`);
  };
  const panel = (a, b, c, d) => { // corners in order around the quad
    const q = [a, b, c, d].map((p) => new THREE.Vector3(...p)), n = 24, pos = [], uv = [], slack = [], idx = [];
    const wide = q[0].distanceTo(q[1]), tall = q[1].distanceTo(q[2]);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n, v = j / n; pos.push(...q[0].clone().lerp(q[1], u).lerp(q[3].clone().lerp(q[2], u), v));
      uv.push((u - 0.5) * THREE.MathUtils.lerp(wide, q[3].distanceTo(q[2]), v) / 0.052, v * tall / 0.052); slack.push(Math.sin(u * Math.PI) ** 0.6 * Math.sin(v * Math.PI) ** 0.6);
      if (i && j) { const k = j * (n + 1) + i; idx.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('slack', new THREE.Float32BufferAttribute(slack, 1));
    g.setIndex(idx); g.computeVertexNormals(); net.add(new THREE.Mesh(g, twine));
  };
  const tx = N * 0.75, bx = N * 0.62;
  panel([-bx, 0.04, botBack], [bx, 0.04, botBack], [tx, H, topBack], [-tx, H, topBack]);
  panel([-N, H, 0], [N, H, 0], [tx, H, topBack], [-tx, H, topBack]);
  for (const s of [-1, 1]) panel([s * N, 0.04, 0], [s * bx, 0.04, botBack], [s * tx, H, topBack], [s * N, H, 0]);
  return { group: net, ripple };
}

export function buildRink(scene, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(arenaLight(), 0.008, 0.1, 100).texture;
  scene.environmentIntensity = 0.62;

  const rink = new THREE.Group(); scene.add(rink); // origin: middle of the goal line
  const [mirror, ice] = buildIce(); rink.add(mirror, ice);
  const net = buildNet(); rink.add(net.group);

  // Everything behind the play.
  const arena = new THREE.Group(), std = (color, roughness = 0.5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness }); rink.add(arena);
  const stands = buildStands(); arena.add(stands.group, buildBanners());
  arena.add(wall(0, 0.2, 0, 1.12, ADS, new THREE.MeshPhysicalMaterial({ map: boardTexture(), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.12 })));
  arena.add(wall(-0.012, 0, -0.012, 0.2, 1, std(0xb8860f, 0.45)), wall(-0.02, 1.10, -0.02, 1.16, 1, std(0x06502b, 0.35)), wall(-0.02, 1.16, 0.12, 1.16, 1, std(0x0a6a3a, 0.35)), wall(0.13, 1.16, 0.6, 0.25, 1, std(0x07090d)));
  const pane = wall(0.06, 1.16, 0.06, 3.5, 2.44, new THREE.MeshBasicMaterial({ map: glassTexture(), color: new THREE.Color(0.55, 0.62, 0.7), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })); pane.renderOrder = 2; arena.add(pane);
  const edge = wall(0.05, 3.48, 0.07, 3.5, 1, new THREE.MeshBasicMaterial({ color: 0x7fa6b8 })); arena.add(edge);
  const at = along(0.06, 1.22), posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.022, 2.34, 0.05), std(0xc3cad0, 0.28, 0.9), at.length);
  at.forEach(([x, z, a], i) => posts.setMatrixAt(i, new THREE.Matrix4().makeRotationY(a).setPosition(x, 2.33, z))); posts.frustumCulled = false; arena.add(posts);
  // Goal lights behind the glass.
  const bulb = new THREE.MeshBasicMaterial({ color: 0x3a0406 }), beacons = [-1.35, 1.35].map((x) => {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.10, 6, 20), bulb); b.position.set(x, 1.80, BACK - 0.32); arena.add(b);
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.7, 20), std(0x15181d, 0.4)); stand.position.set(x, 1.34, BACK - 0.32); arena.add(stand);
    const l = new THREE.PointLight(0xff1a12, 0, 9); l.position.set(x, 2.0, BACK + 0.5); rink.add(l); return l;
  });
  arena.traverse((o) => o.layers.set(o.userData.layer ?? ARENA));

  // Lights: one hard key above and in front, cool light from behind on both sides to draw a bright edge
  // round the players, and a little fill. The ice and stands do the rest through the environment.
  const lights = [], sun = (color, power, from, to = [0, 0.4, 0.6]) => { const l = new THREE.DirectionalLight(color, power); l.position.set(...from); l.target.position.set(...to); l.layers.enable(ARENA); rink.add(l, l.target); lights.push({ l, power, z: from[2], to: to[2] }); return l; };
  const key = sun(0xfff4e4, 3.6, [-3.2, 7.5, 7.5]);
  key.castShadow = true; key.shadow.mapSize.set(4096, 4096); key.shadow.radius = 4; key.shadow.normalBias = 0.015; key.shadow.bias = -0.0002;
  Object.assign(key.shadow.camera, { left: -3.5, right: 3.5, top: 4.5, bottom: -4.5, near: 1, far: 18 });
  sun(0xcfe2ff, 3.6, [6.5, 6, -6]); sun(0xe4eeff, 2.8, [-7, 6, -5]); sun(0xe6f0ff, 1.5, [4.5, 3.6, 9]);
  let excite = 0;
  return {
    group: rink, net,
    /** A goal: v is the strength of the flashing light. */
    setLamp(v) { bulb.color.setRGB(0.05 + v * 9, 0.004 + v * 0.10, 0.005 + v * 0.08); for (const l of beacons) l.intensity = v * 26; stands.uniforms.beacon.value.setRGB(v * 0.35, v * 0.02, v * 0.02); },
    /** Turns the arena down for a show at `z`. Each is a share of its normal strength: key, rim, fill, air (light from all round) and arena. null: lights up. */
    setHouse(h, z = 0) {
      const on = h || { key: 1, rim: 1, fill: 1, air: 1, arena: 1 }; HOUSE.value = on.arena; scene.environmentIntensity = 0.62 * on.air;
      [on.key, on.rim, on.rim, on.fill].forEach((v, i) => { const { l, power, z: from, to } = lights[i]; l.intensity = power * v; l.position.z = from + z; l.target.position.z = to + z; });
    },
    /** Effects that can be switched off on a slow computer. Changing shadows rebuilds the shaders, so the picture stops for a moment. */
    setShadows(on) { key.castShadow = on; },
    setShadowSize(size) {
      if (key.shadow.mapSize.x === size) return;
      key.shadow.mapSize.set(size, size);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    },
    /** light: drawn with a quarter of the pixels. */
    setReflection(on, light = false) { mirror.visible = on; REFLECT.value = on ? 1 : 0; const t = mirror.getRenderTarget(), w = light ? 640 : 1280; if (t.width !== w) t.setSize(w, w * 9 / 16); },
    setCrowd(on, light = false) { stands.crowd.show(on, light); },
    hitNet(p) { net.ripple.hit.value.copy(p); net.ripple.since.value = 0; },
    cheer() { this.cheering = 4.2; },
    /** A near miss: some of them jump up. */
    gasp() { this.gasping = 0.9; },
    update(time, dt) {
      this.cheering = Math.max(0, (this.cheering || 0) - dt); this.gasping = Math.max(0, (this.gasping || 0) - dt);
      const want = this.cheering > 0 ? 1 : this.gasping > 0 ? 0.42 : 0; excite += (want - excite) * Math.min(1, dt * (want > excite ? 5 : 1.4));
      stands.uniforms.time.value = time % 1000; stands.uniforms.excite.value = excite; stands.update(time, excite); net.ripple.since.value += dt;
    },
  };
}

// The goalie. The gear is modelled by tools/build_goalie.py; here each piece is placed on
// the skeleton of the current pose, which comes from the same joints the scoring uses.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { poseAt } from './sim.js';
import { skeleton, gloveOut, blockerOut, gloveTurn, SEWN } from './rig.js';

const FILES = ['padLeft', 'padRight', 'skateLeft', 'skateRight', 'glove', 'blocker', 'stick', 'blade', 'mask', 'pants', 'collar', 'jersey'];
const SKULL = new THREE.Vector3(0, -0.046, -0.025); // where the skull sits on the spine, from the middle of the mask
const PAD = [0.98, 0.96, 0.96], THIGH = 0.94, WAIST = [0.92, 0.96, 0.94], GLOVE = 0.90, COLLAR = [0.95, 0.84, 0.95];
const UP = new THREE.Vector3(0, 1, 0), vec = (a) => new THREE.Vector3(...a);

/** Skin lets light through: it carries on past the shadow edge, redder as it goes. */
function skin(m) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace('vec3 irradiance = dotNL * directLight.color;',
      `float facing = dot( geometryNormal, directLight.direction );
      vec3 through = vec3( 0.38, 0.16, 0.09 ), soft = clamp( ( facing + through ) / ( 1.0 + through ), 0.0, 1.0 );
      reflectedLight.directDiffuse += max( soft * soft - dotNL, 0.0 ) * directLight.color * BRDF_Lambert( material.diffuseColor );
      vec3 irradiance = dotNL * directLight.color;`));
  };
}

/** The teammate who stands in front of the net on point shots. */
export const loadSkater = () => loadPerson('skater');
/** More heads for him; see Wardrobe. */
export const loadFaces = () => loadPerson('faces');
async function loadPerson(file) {
  const { scene } = await new GLTFLoader().loadAsync(`assets/${file}.glb`);
  scene.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = !o.material.transparent; if (/Skin$/.test(o.material.name)) skin(o.material); } });
  return scene;
}

export class Goalie {
  static async load(maxAnisotropy = 8) {
    const g = new Goalie(), loader = new GLTFLoader();
    g.group = new THREE.Group(); g.part = {};
    // Soft contact shadow, where the pads and skates block the arena light from the ice.
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), v = x.createRadialGradient(64, 64, 6, 64, 64, 64);
    v.addColorStop(0, 'rgba(10,18,30,.85)'); v.addColorStop(0.5, 'rgba(14,24,38,.42)'); v.addColorStop(1, 'rgba(18,30,44,0)'); x.fillStyle = v; x.fillRect(0, 0, 128, 128);
    g.contact = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = 0.002; g.group.add(m); return m; });
    const files = await Promise.all(FILES.map((f) => loader.loadAsync(`assets/${f}.glb`)));
    files.forEach(({ scene }, i) => {
      scene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
          if (o.material.map) o.material.map.anisotropy = maxAnisotropy;
          if (/^(pad|blockerBoard|stickShaft|gloveShell)/.test(o.material.name)) o.material.color.setScalar(1.22); // gear is brighter than cloth
          if (/Skin$/.test(o.material.name)) skin(o.material);
          if (o.material.metalness > 0.5) o.material.envMapIntensity = 1.6;
        }
        if (o.isBone) g.part[o.name] = o;
      });
      if (FILES[i] === 'jersey') { g.jersey = scene; g.group.add(scene); }
      else for (const node of [...scene.children]) { g.part[node.name] = node; g.group.add(node); }
    });
    // Adult NHL proportions: 11" pads wider than thighs, trim pants, regulation catching glove, low-profile neck guard. SIZE in sim.js matches.
    for (const side of ['Left', 'Right']) { g.part['pad' + side].scale.set(...PAD); g.part['thigh' + side].scale.set(THIGH, 1, THIGH); }
    g.part.waist.scale.set(...WAIST); g.part.glove.scale.setScalar(GLOVE); g.part.collar.scale.set(...COLLAR);
    // The head is modelled with a neck fixed to it, which the teammate uses. The goalie's moves by itself.
    const stiff = g.part.mask.getObjectByName('goalieNeck'), neck = stiff.clone(); stiff.visible = false; neck.visible = true;
    neck.geometry = stiff.geometry.clone().translate(-SKULL.x, -SKULL.y, -SKULL.z).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -0.10, -0.02).normalize(), new THREE.Vector3(0, -1, 0)));
    g.part.neck = neck; g.group.add(neck);
    // Remember how each jersey bone lay in the exact pose jersey.glb was sewn in.
    g.jersey.updateMatrixWorld(true);
    const rest = g.bones(skeleton({ ...poseAt(null, { x: 0, gloveY: 0, blockerY: 0 }, 0), ...SEWN }));
    g.rest = Object.entries(rest).map(([name, [a, b]]) => {
      const bone = g.part[name], d = vec(b).sub(vec(a));
      return { name, bone, a: vec(a), len: d.length(), dir: d.normalize(), inverseParent: bone.parent.matrixWorld.clone().invert(), world: bone.matrixWorld.clone() };
    });
    return g;
  }

  bones(k, cs = 1) {
    const left = cs > 0 ? k.blocker : k.glove, right = cs > 0 ? k.glove : k.blocker;
    return { torso: [k.hip, k.neck], upperBlocker: [left.shoulder, left.elbow], foreBlocker: [left.elbow, left.wrist],
      upperGlove: [right.shoulder, right.elbow], foreGlove: [right.elbow, right.wrist] };
  }

  /** x, z: where he stands in the room. look: the point he watches, in the room. */
  update(pose, x, z, time, look) {
    const P = this.part, b = pose.butterfly, cs = pose.catchSide ?? 1, clamp = THREE.MathUtils.clamp; // moves.js also sets nod, yaw, roll, twist, forward, gloveSnap, punch and tilt
    const breath = Math.sin(time * 1.7) * 0.004 * (1 - b);
    x += pose.x;
    this.group.position.set(x, 0, z); this.group.scale.setScalar(pose.size);
    // Track crease movement for authentic goalie skating (C-cuts backing in, T-pushes/shuffles laterally, butterfly slide push edge).
    const rawDt = clamp(time - (this.last ?? time), 0, 0.1);
    const tr = this.track ??= { x, z, vx: 0, vz: 0, cut: 0 };
    if (rawDt > 1e-4) {
      const dx = x - tr.x, dz = z - tr.z, a = 1 - Math.exp(-rawDt / 0.08);
      if (Math.hypot(dx, dz) > 0.6) { tr.vx *= 1 - a; tr.vz *= 1 - a; }
      else { tr.vx += (dx / rawDt - tr.vx) * a; tr.vz += (dz / rawDt - tr.vz) * a; }
    }
    tr.x = x; tr.z = z;
    const stand = 1 - b, back = clamp(-tr.vz / 1.5, 0, 1) * stand;
    const lat = clamp(tr.vx / 1.2, -1, 1) * stand, latDir = Math.sign(lat), latMag = Math.abs(lat);
    const slideLat = clamp(tr.vx / 1.1, -1, 1) * b;
    tr.cut += rawDt * (3.0 + 3.8 * back);
    const cutWave = Math.sin(tr.cut), kneePump = -0.012 * back * Math.abs(cutWave);
    // Small restless movements while he waits. Under a centimetre, so they never matter to a result.
    const sway = (f, p) => Math.sin(time * f + p) * 0.007 * stand;
    pose = { ...pose, glove: [pose.glove[0] + sway(1.3, 0), pose.glove[1] + sway(2.1, 1)], blocker: [pose.blocker[0] + sway(1.1, 2), pose.blocker[1] + sway(1.8, 3)] };
    // Where he looks. Head, chest, and save snaps have weight: they accelerate and settle organically instead of snapping linearly.
    const eye = new THREE.Vector3(x + pose.head[0] * pose.size, pose.head[1] * pose.size, z + 0.05);
    const aim = look ? look.clone().sub(eye) : new THREE.Vector3(0, -1, 4.5), ahead = Math.max(aim.z, 0.4);
    const yaw = clamp(Math.atan2(aim.x, ahead), -0.55, 0.55), want = {
      yaw: clamp(yaw + (pose.yaw || 0), -0.95, 0.95), nod: clamp(clamp(Math.atan2(-aim.y, Math.hypot(aim.x, ahead)), -0.2, 0.34) + (pose.nod || 0), -0.4, 0.7),
      roll: (pose.roll || 0) - pose.head[0] * 1.6 - lat * 0.06, twist: clamp(yaw * 0.2 + (pose.twist || 0) + lat * 0.07, -0.42, 0.42),
      forward: (pose.forward || 0) + 0.018 * back, glove: gloveTurn(pose),
      glovePunch: pose.glovePunch || 0, blockerPunch: pose.blockerPunch || 0, blockerTilt: pose.blockerTilt || 0, gloveSnap: pose.gloveSnap || 0,
    };
    const m = this.moving ??= { ...want, speed: {} };
    if (this.cs !== undefined && this.cs !== cs) { m.glove = want.glove; m.speed.glove = 0; }
    this.cs = cs;
    for (let left = rawDt; left > 0; left -= 1 / 120) {
      const dt = Math.min(left, 1 / 120);
      for (const n in want) {
        const f = n === 'twist' ? 12 : n === 'glove' || n === 'gloveSnap' ? 26 : n === 'glovePunch' || n === 'blockerPunch' || n === 'blockerTilt' ? 24 : 20;
        m.speed[n] = (m.speed[n] || 0) + ((want[n] - m[n]) * f * f - 2 * f * (m.speed[n] || 0)) * dt; m[n] += m.speed[n] * dt;
      }
    }
    this.last = time;
    const pose3D = { ...pose, twist: m.twist, forward: m.forward, glovePunch: m.glovePunch, blockerPunch: m.blockerPunch };
    const k = skeleton(pose3D);

    for (const [side, s, leg] of [['Left', -1, k.left], ['Right', 1, k.right]]) {
      const bLeg = leg.down, standLeg = 1 - bLeg;
      // Alternating C-cut stride while backing in; leading/pushing footwork during lateral T-pushes and shuffles.
      const cutPush = Math.max(0, s * cutWave) * back * standLeg;
      const isLead = s === latDir ? latMag * standLeg : 0, isTrail = s === -latDir ? latMag * standLeg : 0;
      const zOff = (-0.032 * cutPush - 0.028 * isTrail + 0.015 * isLead);
      const top = vec(leg.top), toe = vec(leg.toe);
      toe.z += zOff; top.z += zOff * 0.45;
      const up = top.clone().sub(toe).normalize(), pad = P['pad' + side];
      pad.position.copy(top).add(toe).multiplyScalar(0.5);
      // Turn the pad face out slightly when standing, angle into lateral pushes/C-cuts, square flat to the shooter when down.
      const padYaw = s * 0.16 * standLeg + s * 0.14 * cutPush + lat * 0.14 * standLeg;
      pad.quaternion.setFromUnitVectors(UP, up).multiply(new THREE.Quaternion().setFromAxisAngle(UP, padYaw));
      const skate = P['skate' + side];
      const slidePush = s === -Math.sign(slideLat) ? Math.abs(slideLat) * bLeg : 0;
      skate.position.set(leg.toe[0] + s * (0.015 + 0.10 * bLeg), 0.0, -0.01 - 0.10 * bLeg + zOff);
      const skateYaw = s * (0.30 + 0.95 * bLeg) + s * (0.24 * cutPush + 0.34 * isLead - 0.14 * isTrail);
      const skateRoll = s * (-0.25 * bLeg + 0.14 * cutPush - 0.24 * isTrail + 0.26 * slidePush);
      skate.rotation.set(0.06 * slidePush, skateYaw, skateRoll);
      const under = this.contact[s < 0 ? 0 : 1];
      under.position.set((toe.x + top.x * bLeg) / (1 + bLeg), 0.002, 0.02 + zOff * 0.5); under.scale.set(0.70 + 0.75 * bLeg, 0.95, 1);
      const hipPos = vec(leg.hip), kneePos = vec(leg.knee); hipPos.y += kneePump; kneePos.z += zOff * 0.4;
      this.span(P['thigh' + side], hipPos, kneePos, 0.26);
    }
    P.waist.position.set(k.hip[0], k.hip[1] - 0.01 + kneePump, k.hip[2] + 0.015);

    P.collar.position.set(k.neck[0], k.neck[1] + breath * 0.5 + kneePump * 0.4, k.neck[2]);
    P.collar.rotation.set(0.12 + m.forward * 1.4, m.twist, -Math.atan2(k.head[0] - k.neck[0], k.head[1] - k.neck[1]) * 0.5 - lat * 0.05, 'YXZ');
    // His head turns on the top of his spine, not on the middle of the mask.
    P.mask.rotation.set(m.nod, m.yaw, m.roll, 'YXZ');
    P.mask.position.copy(SKULL).applyQuaternion(P.mask.quaternion).negate().add(SKULL).add(new THREE.Vector3(k.head[0], k.head[1] + breath + kneePump * 0.25, k.head[2]));
    // The neck joins the two: its foot stays in his collar and its top under his skull, however he looks.
    const top = SKULL.clone().applyQuaternion(P.mask.quaternion).add(P.mask.position), foot = new THREE.Vector3(k.neck[0], k.neck[1] + kneePump * 0.4, k.neck[2] - 0.022);
    const along = top.clone().sub(foot), tall = along.length();
    P.neck.position.copy(top); P.neck.quaternion.setFromUnitVectors(UP, along.divideScalar(tall)).multiply(new THREE.Quaternion().setFromAxisAngle(UP, (m.yaw + m.twist) / 2)); P.neck.scale.set(1, tall / 0.139, 1);

    const gOut = gloveOut(pose3D), bOut = blockerOut(pose3D);
    P.glove.scale.set(cs * GLOVE, GLOVE, GLOVE);
    P.glove.position.set(pose.glove[0], pose.glove[1], gOut);
    P.glove.rotation.set(-0.10 - m.gloveSnap * 0.42, cs * (-0.12 + m.gloveSnap * 0.34), m.glove + cs * m.gloveSnap * 0.26);
    P.blocker.scale.set(cs, 1, 1);
    P.blocker.position.set(pose.blocker[0], pose.blocker[1], bOut);

    const heel = new THREE.Vector3(pose.bladeA[0], pose.bladeA[1] - 0.045, 0.185), grip = new THREE.Vector3(pose.blocker[0] + 0.005 * cs, pose.blocker[1], bOut - 0.030);
    const lie = grip.clone().sub(heel).normalize();
    P.stick.position.copy(heel); P.stick.quaternion.setFromUnitVectors(UP, lie);
    P.blade.scale.set(cs, 1, 1);
    P.blade.position.copy(heel); P.blade.rotation.set(-0.12, cs * (0.05 - m.blockerTilt * 0.24), 0);
    P.blocker.rotation.set(-0.05 - m.blockerPunch * 0.75, cs * (0.10 - m.blockerTilt * 0.85), Math.atan2(-lie.x, lie.y) * 0.45 + cs * m.blockerTilt * 0.32);

    const now = this.bones(k, cs);
    for (const r of this.rest) {
      const [a, e] = now[r.name].map(vec); if (r.name !== 'torso') a.y += breath * 0.5 + kneePump * 0.4;
      const seg = e.sub(a), len = seg.length(), turn = new THREE.Quaternion().setFromUnitVectors(r.dir, seg.divideScalar(len));
      if (r.name === 'torso') turn.multiply(new THREE.Quaternion().setFromAxisAngle(r.dir, m.twist));
      const move = new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(a).multiply(new THREE.Matrix4().makeTranslation(r.a.clone().negate()));
      move.multiply(r.world).premultiply(r.inverseParent).decompose(r.bone.position, r.bone.quaternion, r.bone.scale);
      if (r.name === 'torso') r.bone.scale.y *= len / r.len;
    }
  }

  span(o, a, b, natural) {
    const d = b.clone().sub(a), len = d.length();
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(UP, d.divideScalar(len).negate()); // modelled hip-end up
    o.scale.y = Math.max(0.75, len / natural);
  }
}

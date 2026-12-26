// The goalie. The gear is modelled by tools/build_goalie.py; here each piece is placed on
// the skeleton of the current pose, which comes from the same joints the scoring uses.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { poseAt } from './sim.js';
import { skeleton, gloveOut, gloveTurn, SEWN } from './rig.js';

const FILES = ['padLeft', 'padRight', 'skateLeft', 'skateRight', 'glove', 'blocker', 'stick', 'blade', 'mask', 'pants', 'collar', 'jersey'];
const SKULL = new THREE.Vector3(0, -0.046, -0.025); // where the skull sits on the spine, from the middle of the mask
const PAD = [0.90, 0.85, 0.92], THIGH = 1.24;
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
    // His pads are modelled a little big and his thighs a little thin. SIZE in sim.js has the same proportions.
    for (const side of ['Left', 'Right']) { g.part['pad' + side].scale.set(...PAD); g.part['thigh' + side].scale.set(THIGH, 1, THIGH); }
    // The head is modelled with a neck fixed to it, which the teammate uses. The goalie's moves by itself.
    const stiff = g.part.mask.getObjectByName('goalieNeck'), neck = stiff.clone(); stiff.visible = false; neck.visible = true;
    neck.geometry = stiff.geometry.clone().translate(-SKULL.x, -SKULL.y, -SKULL.z).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -0.10, -0.02).normalize(), new THREE.Vector3(0, -1, 0)));
    g.part.neck = neck; g.group.add(neck);
    // Remember how each jersey bone lay in the pose the jersey was sewn in.
    g.jersey.updateMatrixWorld(true);
    const rest = g.bones(skeleton({ ...poseAt(null, { x: 0, gloveY: 0, blockerY: 0 }, 0), ...SEWN }));
    g.rest = Object.entries(rest).map(([name, [a, b]]) => {
      const bone = g.part[name];
      return { name, bone, a: vec(a), dir: vec(b).sub(vec(a)).normalize(), inverseParent: bone.parent.matrixWorld.clone().invert(), world: bone.matrixWorld.clone() };
    });
    return g;
  }

  bones(k) {
    return { torso: [k.hip, k.neck], upperBlocker: [k.blocker.shoulder, k.blocker.elbow], foreBlocker: [k.blocker.elbow, k.blocker.wrist],
      upperGlove: [k.glove.shoulder, k.glove.elbow], foreGlove: [k.glove.elbow, k.glove.wrist] };
  }

  /** x, z: where he stands in the room. look: the point he watches, in the room. */
  update(pose, x, z, time, look) {
    const P = this.part, b = pose.butterfly; // his reactions and habits (moves.js) also set nod, yaw and roll for his head, and twist and forward for his chest
    const breath = Math.sin(time * 1.7) * 0.004 * (1 - b);
    x += pose.x;
    this.group.position.set(x, 0, z); this.group.scale.setScalar(pose.size);
    // Small restless movements while he waits. Under a centimetre, so they never matter to a result.
    const sway = (f, p) => Math.sin(time * f + p) * 0.007 * (1 - b);
    pose = { ...pose, glove: [pose.glove[0] + sway(1.3, 0), pose.glove[1] + sway(2.1, 1)], blocker: [pose.blocker[0] + sway(1.1, 2), pose.blocker[1] + sway(1.8, 3)] };
    // Where he looks. Head and chest have weight: they speed up and settle instead of jumping, and the chest follows the head a little.
    const eye = new THREE.Vector3(x + pose.head[0] * pose.size, pose.head[1] * pose.size, z + 0.05), clamp = THREE.MathUtils.clamp;
    const aim = look ? look.clone().sub(eye) : new THREE.Vector3(0, -1, 4.5), ahead = Math.max(aim.z, 0.4);
    const yaw = clamp(Math.atan2(aim.x, ahead), -0.55, 0.55), want = {
      yaw: clamp(yaw + (pose.yaw || 0), -0.95, 0.95), nod: clamp(clamp(Math.atan2(-aim.y, Math.hypot(aim.x, ahead)), -0.2, 0.34) + (pose.nod || 0), -0.4, 0.7),
      roll: (pose.roll || 0) - pose.head[0] * 1.6, twist: clamp(yaw * 0.2 + (pose.twist || 0), -0.35, 0.35), forward: pose.forward || 0, glove: gloveTurn(pose) };
    const m = this.moving ??= { ...want, speed: {} };
    for (let left = clamp(time - (this.last ?? time), 0, 0.1); left > 0; left -= 1 / 120) {
      const dt = Math.min(left, 1 / 120);
      for (const n in want) { const f = n === 'twist' ? 11 : n === 'glove' ? 26 : 20; m.speed[n] = (m.speed[n] || 0) + ((want[n] - m[n]) * f * f - 2 * f * (m.speed[n] || 0)) * dt; m[n] += m.speed[n] * dt; }
    }
    this.last = time;
    const k = skeleton({ ...pose, twist: m.twist, forward: m.forward });

    for (const [side, s, leg] of [['Left', -1, k.left], ['Right', 1, k.right]]) {
      const top = vec(leg.top), toe = vec(leg.toe), up = top.clone().sub(toe).normalize(), pad = P['pad' + side], b = leg.down;
      pad.position.copy(top).add(toe).multiplyScalar(0.5);
      // Turn the face out a touch when standing, square to the shooter when down.
      pad.quaternion.setFromUnitVectors(UP, up).multiply(new THREE.Quaternion().setFromAxisAngle(UP, s * 0.16 * (1 - b)));
      const skate = P['skate' + side];
      skate.position.set(leg.toe[0] + s * (0.015 + 0.10 * b), 0.0, -0.01 - 0.10 * b);
      skate.rotation.set(0, s * (0.30 + 0.95 * b), s * -0.25 * b);
      const under = this.contact[s < 0 ? 0 : 1];
      under.position.set((toe.x + top.x * b) / (1 + b), 0.002, 0.02); under.scale.set(0.70 + 0.75 * b, 0.95, 1);
      this.span(P['thigh' + side], vec(leg.hip), vec(leg.knee), 0.21);
    }
    P.waist.position.set(k.hip[0], k.hip[1] - 0.01, k.hip[2] + 0.015);

    P.collar.position.set(k.neck[0], k.neck[1] + breath * 0.5, k.neck[2]); P.collar.rotation.set(0.12, m.twist, -Math.atan2(k.head[0] - k.neck[0], k.head[1] - k.neck[1]) * 0.5, 'YXZ');
    // His head turns on the top of his spine, not on the middle of the mask.
    P.mask.rotation.set(m.nod, m.yaw, m.roll, 'YXZ');
    P.mask.position.copy(SKULL).applyQuaternion(P.mask.quaternion).negate().add(SKULL).add(new THREE.Vector3(k.head[0], k.head[1] + breath, k.head[2]));
    // The neck joins the two: its foot stays in his collar and its top under his skull, however he looks.
    const top = SKULL.clone().applyQuaternion(P.mask.quaternion).add(P.mask.position), foot = new THREE.Vector3(k.neck[0], k.neck[1], k.neck[2] - 0.022);
    const along = top.clone().sub(foot), tall = along.length();
    P.neck.position.copy(top); P.neck.quaternion.setFromUnitVectors(UP, along.divideScalar(tall)).multiply(new THREE.Quaternion().setFromAxisAngle(UP, (m.yaw + m.twist) / 2)); P.neck.scale.set(1, tall / 0.139, 1);

    P.glove.position.set(pose.glove[0], pose.glove[1], gloveOut(pose));
    P.glove.rotation.set(-0.10, -0.12, m.glove);
    P.blocker.position.set(pose.blocker[0], pose.blocker[1], 0.085);

    const heel = new THREE.Vector3(pose.bladeA[0], pose.bladeA[1] - 0.045, 0.185), grip = new THREE.Vector3(pose.blocker[0] + 0.005, pose.blocker[1], 0.055);
    const lie = grip.clone().sub(heel).normalize();
    P.stick.position.copy(heel); P.stick.quaternion.setFromUnitVectors(UP, lie);
    P.blade.position.copy(heel); P.blade.rotation.set(-0.12, 0.05, 0);
    P.blocker.rotation.set(-0.05, 0.10, Math.atan2(-lie.x, lie.y) * 0.45);

    const now = this.bones(k);
    for (const r of this.rest) {
      const [a, e] = now[r.name].map(vec); if (r.name !== 'torso') a.y += breath * 0.5;
      const turn = new THREE.Quaternion().setFromUnitVectors(r.dir, e.sub(a).normalize());
      if (r.name === 'torso') turn.multiply(new THREE.Quaternion().setFromAxisAngle(r.dir, m.twist));
      const move = new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(a).multiply(new THREE.Matrix4().makeTranslation(r.a.clone().negate()));
      move.multiply(r.world).premultiply(r.inverseParent).decompose(r.bone.position, r.bone.quaternion, r.bone.scale);
    }
  }

  span(o, a, b, natural) {
    const d = b.clone().sub(a), len = d.length();
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(UP, d.divideScalar(len).negate()); // modelled hip-end up
    o.scale.y = Math.max(0.75, len / natural);
  }
}

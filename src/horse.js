import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { damp, clamp, lerp } from './noise.js';

const COAT = new THREE.MeshLambertMaterial({ color: 0x6b4426 });
const COAT_DARK = new THREE.MeshLambertMaterial({ color: 0x3b2314 });
const COAT_LIGHT = new THREE.MeshLambertMaterial({ color: 0x7d5330 });
const MANE = new THREE.MeshLambertMaterial({ color: 0x1f1410 });
const HOOF = new THREE.MeshLambertMaterial({ color: 0x171210 });
const LEATHER = new THREE.MeshLambertMaterial({ color: 0x4a3524 });
const BLANKET = new THREE.MeshLambertMaterial({ color: 0x7a3b2c });
const WHITE = new THREE.MeshLambertMaterial({ color: 0xe6ddcd });

function part(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * A bay horse built from primitives with a three-joint leg chain and a
 * gait that blends four-beat walk -> trot -> rocking gallop. Faces +Z.
 */
export class PrimitiveHorse {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'horse';
    this.root.rotation.order = 'YXZ';
    // Saddle seat, in body space, for the rider to sit on.
    this.seatPoint = new THREE.Vector3(0, 0.505, -0.02);

    /* ---------------- body ---------------- */
    const body = new THREE.Group();
    body.position.y = 1.18;
    this.root.add(body);
    this.body = body;

    const barrel = part(new THREE.CapsuleGeometry(0.42, 1.2, 6, 14), COAT);
    barrel.rotation.x = Math.PI / 2;
    barrel.scale.set(1, 1, 0.94);
    body.add(barrel);

    const belly = part(new THREE.SphereGeometry(0.38, 12, 10), COAT, 0, -0.12, 0.02);
    belly.scale.set(0.95, 0.85, 1.5);
    body.add(belly);

    const chest = part(new THREE.SphereGeometry(0.43, 14, 12), COAT, 0, -0.02, 0.62);
    chest.scale.set(0.94, 1.0, 0.86);
    body.add(chest);

    const shoulderL = part(new THREE.SphereGeometry(0.19, 10, 8), COAT_LIGHT, -0.24, -0.14, 0.44);
    body.add(shoulderL);
    const shoulderR = shoulderL.clone();
    shoulderR.position.x = 0.24;
    body.add(shoulderR);

    const rump = part(new THREE.SphereGeometry(0.44, 14, 12), COAT, 0, 0.02, -0.62);
    rump.scale.set(1, 1.0, 0.92);
    body.add(rump);

    const haunchL = part(new THREE.SphereGeometry(0.22, 10, 8), COAT_LIGHT, -0.24, -0.06, -0.5);
    body.add(haunchL);
    const haunchR = haunchL.clone();
    haunchR.position.x = 0.24;
    body.add(haunchR);

    const withers = part(new THREE.SphereGeometry(0.2, 10, 8), COAT, 0, 0.28, 0.34);
    withers.scale.set(0.9, 0.7, 1.2);
    body.add(withers);

    /* ---------------- saddle ---------------- */
    body.add(part(new THREE.BoxGeometry(0.82, 0.06, 0.86), BLANKET, 0, 0.36, -0.02));
    body.add(part(new THREE.BoxGeometry(0.52, 0.13, 0.66), LEATHER, 0, 0.44, -0.02));
    body.add(part(new THREE.BoxGeometry(0.22, 0.14, 0.09), LEATHER, 0, 0.51, 0.3));
    body.add(part(new THREE.BoxGeometry(0.26, 0.16, 0.09), LEATHER, 0, 0.52, -0.34));

    // Saddle bags behind the cantle, and a breast collar across the chest.
    for (const sx of [-1, 1]) {
      body.add(part(new THREE.BoxGeometry(0.16, 0.26, 0.34), LEATHER, sx * 0.42, 0.2, -0.42));
    }
    body.add(part(new THREE.BoxGeometry(0.62, 0.05, 0.06), LEATHER, 0, 0.12, 0.86));

    for (const sx of [-1, 1]) {
      body.add(part(new THREE.BoxGeometry(0.04, 0.46, 0.06), LEATHER, sx * 0.36, 0.22, 0.0));
      const stirrup = part(new THREE.TorusGeometry(0.065, 0.018, 5, 9), LEATHER, sx * 0.36, -0.03, 0.0);
      stirrup.rotation.y = Math.PI / 2;
      body.add(stirrup);
    }

    /* ---------------- neck ---------------- */
    const neck = new THREE.Group();
    neck.position.set(0, 0.2, 0.66);
    neck.rotation.x = 0.78;
    body.add(neck);
    this.neck = neck;

    const neckMesh = part(new THREE.CylinderGeometry(0.15, 0.27, 0.92, 12), COAT, 0, 0.42, 0);
    neck.add(neckMesh);

    // mane running up the crest, in overlapping tufts
    this.mane = [];
    for (let i = 0; i < 5; i++) {
      const t = i / 4;
      const tuft = part(
        new THREE.BoxGeometry(0.07, 0.22, 0.1 + t * 0.05),
        MANE,
        0,
        0.12 + t * 0.72,
        -0.14 - t * 0.03
      );
      tuft.rotation.x = -0.25;
      neck.add(tuft);
      this.mane.push(tuft);
    }

    /* ---------------- head ---------------- */
    const head = new THREE.Group();
    head.position.set(0, 0.9, 0.03);
    head.rotation.x = -0.68;
    neck.add(head);
    this.head = head;

    head.add(part(new THREE.BoxGeometry(0.21, 0.25, 0.3), COAT, 0, 0.02, 0.05));
    head.add(part(new THREE.SphereGeometry(0.105, 10, 8), COAT_DARK, -0.085, -0.03, 0.03));
    head.add(part(new THREE.SphereGeometry(0.105, 10, 8), COAT_DARK, 0.085, -0.03, 0.03));
    head.add(part(new THREE.BoxGeometry(0.15, 0.16, 0.3), COAT, 0, -0.03, 0.33));
    head.add(part(new THREE.BoxGeometry(0.15, 0.11, 0.08), COAT_DARK, 0, -0.04, 0.5));
    head.add(part(new THREE.BoxGeometry(0.13, 0.09, 0.2), COAT_DARK, 0, -0.12, 0.14));

    // white blaze down the face
    head.add(part(new THREE.BoxGeometry(0.055, 0.2, 0.015), WHITE, 0, 0.04, 0.202));
    head.add(part(new THREE.BoxGeometry(0.05, 0.12, 0.015), WHITE, 0, -0.02, 0.482));

    // Bridle: browband, cheek pieces and a noseband.
    head.add(part(new THREE.BoxGeometry(0.235, 0.035, 0.03), LEATHER, 0, 0.09, 0.16));
    for (const sx of [-1, 1]) {
      head.add(part(new THREE.BoxGeometry(0.025, 0.17, 0.025), LEATHER, sx * 0.1, 0.0, 0.16));
    }
    head.add(part(new THREE.BoxGeometry(0.17, 0.035, 0.03), LEATHER, 0, -0.09, 0.45));

    // Nostrils.
    for (const sx of [-1, 1]) {
      head.add(part(new THREE.SphereGeometry(0.022, 6, 5), HOOF, sx * 0.045, -0.05, 0.53));
    }

    this.ears = [];
    for (const sx of [-1, 1]) {
      const ear = part(new THREE.ConeGeometry(0.045, 0.16, 6), COAT_DARK, sx * 0.075, 0.2, -0.03);
      ear.rotation.z = sx * 0.24;
      ear.rotation.x = -0.12;
      head.add(ear);
      this.ears.push(ear);

      head.add(part(new THREE.SphereGeometry(0.032, 8, 6), HOOF, sx * 0.105, 0.055, 0.15));
    }
    head.add(part(new THREE.BoxGeometry(0.12, 0.16, 0.1), MANE, 0, 0.15, -0.03));

    // Forelock falling between the ears.
    const forelock = part(new THREE.BoxGeometry(0.1, 0.2, 0.07), MANE, 0, 0.16, 0.06);
    forelock.rotation.x = 0.35;
    head.add(forelock);

    /* ---------------- legs (3 joints each) ---------------- */
    this.legs = [];
    const legDefs = [
      { x: -0.24, z: 0.56, front: true, id: 'LF' },
      { x: 0.24, z: 0.56, front: true, id: 'RF' },
      { x: -0.26, z: -0.6, front: false, id: 'LH' },
      { x: 0.26, z: -0.6, front: false, id: 'RH' },
    ];

    for (const def of legDefs) {
      const hip = new THREE.Group();
      hip.position.set(def.x, 1.08, def.z);
      this.root.add(hip);

      const upper = part(new THREE.CapsuleGeometry(0.09, 0.28, 4, 8), def.front ? COAT : COAT_LIGHT, 0, -0.23, 0);
      upper.scale.set(1, 1, 1.2);
      hip.add(upper);

      const knee = new THREE.Group();
      knee.position.y = -0.46;
      hip.add(knee);

      const cannon = part(new THREE.CapsuleGeometry(0.058, 0.24, 4, 8), COAT_DARK, 0, -0.19, 0);
      knee.add(cannon);

      const fetlock = new THREE.Group();
      fetlock.position.y = -0.38;
      knee.add(fetlock);

      fetlock.add(part(new THREE.CapsuleGeometry(0.052, 0.09, 4, 8), COAT_DARK, 0, -0.06, 0));
      fetlock.add(part(new THREE.CylinderGeometry(0.072, 0.088, 0.12, 8), HOOF, 0, -0.2, 0.008));

      this.legs.push({ hip, knee, fetlock, front: def.front, id: def.id });
    }

    /* ---------------- tail ---------------- */
    const tail = new THREE.Group();
    tail.position.set(0, 0.2, -1.0);
    tail.rotation.x = -0.5;
    body.add(tail);
    this.tail = tail;

    this.tailSegs = [];
    let parent = tail;
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Group();
      seg.position.y = i === 0 ? 0 : -0.19;
      parent.add(seg);
      const r = 0.075 - i * 0.014;
      seg.add(part(new THREE.CapsuleGeometry(r, 0.15, 4, 7), MANE, 0, -0.09, 0));
      this.tailSegs.push(seg);
      parent = seg;
    }

    /* ---------------- animation state ---------------- */
    this.phase = 0;
    this.idleTime = 0;
    this.graze = 0;
    this.bob = 0;
    this.pitchExtra = 0;
    this.bankRoll = 0;
    this.earFlick = 0;
  }

  /**
   * @param {number} dt
   * @param {number} speed forward speed (m/s)
   * @param {number} turnRate radians/second of heading change
   * @param {boolean} mounted
   */
  update(dt, speed, turnRate, mounted) {
    const absSpeed = Math.abs(speed);
    const gallop = clamp((absSpeed - 3.2) / 7.0, 0, 1);
    const moving = absSpeed > 0.12;

    const cycle = 6.4 + absSpeed * 0.92;
    if (moving) {
      this.phase += dt * cycle * (speed < 0 ? -1 : 1);
      this.idleTime = 0;
    } else {
      this.idleTime += dt;
    }

    const TAU = Math.PI * 2;

    // Four-beat walk blending into a rocking gallop.
    const offsets = {
      LF: lerp(0.0, 0.02, gallop),
      RF: lerp(0.5, 0.13, gallop),
      LH: lerp(0.26, 0.52, gallop),
      RH: lerp(0.76, 0.62, gallop),
    };

    const stride = lerp(0.32, 0.66, gallop) * Math.min(1, absSpeed / 1.2 + 0.25);
    const fold = lerp(0.75, 1.25, gallop) * Math.min(1, absSpeed / 1.2 + 0.2);

    for (const leg of this.legs) {
      const ph = this.phase + offsets[leg.id] * TAU;
      const sw = Math.sin(ph);
      const lift = Math.max(0, Math.sin(ph));

      if (!moving) {
        const breathe = Math.sin(this.idleTime * 1.1 + (leg.front ? 0 : 1.7)) * 0.012;
        leg.hip.rotation.x = breathe;
        leg.knee.rotation.x = 0.05 + Math.abs(breathe) * 1.4;
        leg.fetlock.rotation.x = 0.08;
        continue;
      }

      leg.hip.rotation.x = -sw * stride * (leg.front ? 1 : 0.92);

      // Front knee folds back, hind hock folds forward — mirrored, as in life.
      const sign = leg.front ? 1 : -1;
      leg.knee.rotation.x = lift * fold * sign;
      leg.fetlock.rotation.x = lift * fold * 0.55 * sign - 0.06;
    }

    // Body bob and pitch.
    const bobRate = lerp(2.0, 1.0, gallop);
    const bobAmp = lerp(0.03, 0.085, gallop) * Math.min(1, absSpeed / 2.2);
    const bobTarget = Math.sin(this.phase * bobRate) * bobAmp;
    const pitchTarget =
      Math.sin(this.phase * bobRate + 0.6) * lerp(0.02, 0.08, gallop) * Math.min(1, absSpeed / 3);

    this.bob += (bobTarget - this.bob) * damp(18, dt);
    this.pitchExtra += (pitchTarget - this.pitchExtra) * damp(14, dt);

    this.body.position.y = 1.18 + this.bob;
    this.body.rotation.x = this.pitchExtra;

    // Neck and head.
    const grazeTarget = this.idleTime > 4.5 && !moving && !mounted ? 1 : 0;
    this.graze += (grazeTarget - this.graze) * damp(1.4, dt);

    const headBob =
      Math.sin(this.phase * bobRate + 1.0) * lerp(0.035, 0.12, gallop) * Math.min(1, absSpeed / 2.5);

    this.neck.rotation.x = 0.78 + headBob + this.graze * 0.66;
    this.head.rotation.x = -0.68 - headBob * 0.6 - this.graze * 0.55;
    this.head.rotation.y = Math.sin(this.idleTime * 0.7) * 0.06 * (1 - Math.min(1, absSpeed));

    // Mane and ears react to motion.
    for (let i = 0; i < this.mane.length; i++) {
      this.mane[i].rotation.x = -0.25 + Math.sin(this.phase * 1.4 + i * 0.6) * 0.12 * Math.min(1, absSpeed / 4);
    }

    this.earFlick += dt;
    const flick = Math.sin(this.earFlick * 0.53) > 0.97 ? 0.3 : 0;
    this.ears[0].rotation.x = -0.12 - flick;
    this.ears[1].rotation.x = -0.12;

    // Tail: streams back at speed, swishes when idle.
    const swish = Math.sin(this.idleTime * 2.1) * 0.24 * (1 - Math.min(1, absSpeed / 3));
    this.tail.rotation.x = -0.5 - Math.min(0.55, absSpeed * 0.055);
    this.tail.rotation.z = swish * 0.6;
    for (let i = 0; i < this.tailSegs.length; i++) {
      this.tailSegs[i].rotation.x =
        Math.sin(this.idleTime * 1.6 - i * 0.5) * 0.07 + Math.min(0.26, absSpeed * 0.032);
      this.tailSegs[i].rotation.z = swish * 0.45;
    }

    // Lean into turns.
    const bankTarget = clamp(-turnRate * absSpeed * 0.028, -0.28, 0.28);
    this.bankRoll += (bankTarget - this.bankRoll) * damp(6, dt);
    this.body.rotation.z = this.bankRoll;
  }
}

/**
 * The saddled horse GLB (Polyfork, CC BY 4.0): 3,000 triangles, a skinned
 * body plus saddle, collar and bridle meshes, and Walk / Idle / Run clips.
 * Faces +Z with the hooves at y = 0, so the root sits on the ground.
 *
 * `body` follows the spine bone, so the rider rides the back instead of
 * floating above it.
 */
export class Horse {
  constructor(gltf) {
    this.root = new THREE.Group();
    this.root.name = 'horse';
    this.root.rotation.order = 'YXZ';

    this.model = gltf.scene;
    this.root.add(this.model);

    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      // Skinned bounds go stale while animating, so never cull the horse.
      o.frustumCulled = false;
      const src = o.material;
      o.material = new THREE.MeshLambertMaterial({
        color: src && src.color ? src.color.clone() : new THREE.Color(0xffffff),
        vertexColors: !!(o.geometry.attributes && o.geometry.attributes.color),
        side: THREE.DoubleSide,
      });
      if (src && src.dispose) src.dispose();
    });

    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const clip of gltf.animations) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      action.setEffectiveWeight(0);
      action.play();
      this.actions[clip.name.toLowerCase()] = action;
    }
    if (this.actions.idle) this.actions.idle.setEffectiveWeight(1);

    this.body = new THREE.Group();
    this.body.name = 'horse-body';
    this.root.add(this.body);
    this.spine = this.model.getObjectByName('Spine');

    // Saddle seat measured off the mesh, relative to the spine bone, plus
    // 0.1 m so the pelvis rests on the leather instead of sinking into it.
    this.seatPoint = new THREE.Vector3(0, 0.566, -0.285);

    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
  }

  static async load(url) {
    const gltf = await new GLTFLoader().loadAsync(url);
    return new Horse(gltf);
  }

  /**
   * @param {number} dt
   * @param {number} speed forward speed (m/s)
   * @param {number} turnRate radians/second of heading change
   * @param {boolean} mounted
   */
  update(dt, speed, turnRate, mounted) {
    const s = Math.abs(speed);
    const loco = clamp(s / 0.7, 0, 1);
    const runBlend = clamp((s - 3.2) / 3.0, 0, 1);

    const w = {
      idle: 1 - loco,
      walk: loco * (1 - runBlend),
      run: loco * runBlend,
    };
    for (const name in w) {
      const action = this.actions[name];
      if (action) action.setEffectiveWeight(w[name]);
    }

    // Match the stride to the ground speed so the hooves do not skate.
    if (this.actions.walk) this.actions.walk.timeScale = clamp(s / 1.07, 0.6, 1.9);
    if (this.actions.run) this.actions.run.timeScale = clamp(s / 5.5, 0.7, 1.9);

    this.mixer.update(dt);

    // Track the spine so the rider's seat rides the back.
    if (this.spine) {
      this.root.updateMatrixWorld(true);
      this._m.copy(this.root.matrixWorld).invert();
      this._v.setFromMatrixPosition(this.spine.matrixWorld).applyMatrix4(this._m);
      this.body.position.copy(this._v);
    }
  }
}

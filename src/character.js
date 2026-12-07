import * as THREE from 'three';
import { damp } from './noise.js';

const MAT = {
  skin: new THREE.MeshLambertMaterial({ color: 0xc08a63 }),
  kind: new THREE.MeshLambertMaterial({ color: 0x2b2420 }),
  coat: new THREE.MeshLambertMaterial({ color: 0x3b2f26 }),
  shirt: new THREE.MeshLambertMaterial({ color: 0x8b5a3a }),
  pants: new THREE.MeshLambertMaterial({ color: 0x46402f }),
  boot: new THREE.MeshLambertMaterial({ color: 0x2a1f18 }),
  hat: new THREE.MeshLambertMaterial({ color: 0x241c16 }),
  band: new THREE.MeshLambertMaterial({ color: 0x8a6a3a }),
  belt: new THREE.MeshLambertMaterial({ color: 0x1d1610 }),
  vest: new THREE.MeshLambertMaterial({ color: 0x4a3a2a }),
  hair: new THREE.MeshLambertMaterial({ color: 0x2a1d14 }),
  wood: new THREE.MeshLambertMaterial({ color: 0x5a3d24 }),
  metal: new THREE.MeshLambertMaterial({ color: 0x8a8378 }),
};

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Low-poly drifter: duster coat, gun belt, wide-brim hat, with a walk/run
 * cycle driven by four joints per leg and a counter-twisting torso.
 * Local origin sits at the soles of the boots.
 */
export class Character {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'player';

    const hips = new THREE.Group();
    hips.position.y = 0.92;
    this.root.add(hips);
    this.hips = hips;
    this.hipHeight = 0.92;

    hips.add(mesh(new THREE.BoxGeometry(0.34, 0.2, 0.24), MAT.pants, 0, 0, 0));
    // Gun belt
    const belt = mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.075, 14), MAT.belt, 0, 0.06, 0);
    hips.add(belt);
    hips.add(mesh(new THREE.BoxGeometry(0.1, 0.09, 0.06), MAT.band, 0.15, 0.05, 0.14));

    // Holstered revolver on the right hip.
    const holster = mesh(new THREE.BoxGeometry(0.085, 0.24, 0.1), MAT.belt, 0.2, -0.05, 0.03);
    holster.rotation.z = 0.14;
    hips.add(holster);
    const grip = mesh(new THREE.BoxGeometry(0.05, 0.09, 0.055), MAT.wood, 0.215, 0.09, 0.04);
    grip.rotation.z = 0.34;
    hips.add(grip);

    // Duster skirt, flared
    const skirt = mesh(
      new THREE.CylinderGeometry(0.21, 0.33, 0.36, 10, 1, true),
      new THREE.MeshLambertMaterial({ color: 0x3b2f26, side: THREE.DoubleSide }),
      0,
      -0.13,
      0
    );
    hips.add(skirt);
    this.skirt = skirt;

    /* ---------------- torso ---------------- */
    const chest = new THREE.Group();
    chest.position.y = 0.09;
    hips.add(chest);
    this.chest = chest;

    chest.add(mesh(new THREE.BoxGeometry(0.42, 0.46, 0.25), MAT.shirt, 0, 0.22, 0));
    // open coat front
    chest.add(mesh(new THREE.BoxGeometry(0.46, 0.44, 0.08), MAT.coat, 0, 0.2, -0.1));
    chest.add(mesh(new THREE.BoxGeometry(0.1, 0.42, 0.2), MAT.coat, -0.19, 0.21, 0.04));
    chest.add(mesh(new THREE.BoxGeometry(0.1, 0.42, 0.2), MAT.coat, 0.19, 0.21, 0.04));
    // Waistcoat showing between the open coat, and a turned-up collar.
    chest.add(mesh(new THREE.BoxGeometry(0.26, 0.36, 0.04), MAT.vest, 0, 0.2, 0.125));
    chest.add(mesh(new THREE.BoxGeometry(0.27, 0.09, 0.2), MAT.coat, 0, 0.43, 0.03));
    chest.add(mesh(new THREE.BoxGeometry(0.34, 0.07, 0.24), MAT.coat, 0, 0.45, 0));
    chest.add(mesh(new THREE.CylinderGeometry(0.053, 0.06, 0.1, 8), MAT.skin, 0, 0.5, 0.01));
    // bandana
    chest.add(mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.09, 8), MAT.band, 0, 0.47, 0.02));

    /* ---------------- head ---------------- */
    const head = new THREE.Group();
    head.position.y = 0.57;
    chest.add(head);
    this.head = head;

    head.add(mesh(new THREE.SphereGeometry(0.125, 14, 12), MAT.skin, 0, 0.05, 0));
    head.add(mesh(new THREE.BoxGeometry(0.21, 0.15, 0.12), MAT.hair, 0, 0.0, -0.06));
    head.add(mesh(new THREE.BoxGeometry(0.13, 0.11, 0.1), MAT.kind, 0, -0.02, 0.05)); // stubble jaw
    head.add(mesh(new THREE.BoxGeometry(0.045, 0.05, 0.05), MAT.skin, 0, 0.03, 0.12)); // nose

    const brim = mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.022, 18), MAT.hat, 0, 0.145, 0);
    head.add(brim);
    const crown = mesh(new THREE.CylinderGeometry(0.132, 0.158, 0.19, 14), MAT.hat, 0, 0.245, 0);
    head.add(crown);
    head.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.032, 14), MAT.band, 0, 0.168, 0));

    /* ---------------- arms ---------------- */
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.265, 0.4, 0);
      chest.add(shoulder);

      shoulder.add(mesh(new THREE.SphereGeometry(0.075, 8, 6), MAT.coat, 0, 0.02, 0));
      shoulder.add(mesh(new THREE.CapsuleGeometry(0.058, 0.2, 4, 8), MAT.coat, 0, -0.15, 0));

      const elbow = new THREE.Group();
      elbow.position.y = -0.3;
      shoulder.add(elbow);

      elbow.add(mesh(new THREE.CapsuleGeometry(0.05, 0.18, 4, 8), MAT.shirt, 0, -0.12, 0));
      elbow.add(mesh(new THREE.SphereGeometry(0.056, 8, 6), MAT.skin, 0, -0.26, 0));

      this.arms.push({ shoulder, elbow, side });
    }

    /* ---------------- legs ---------------- */
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.115, -0.02, 0);
      hips.add(hip);

      hip.add(mesh(new THREE.CapsuleGeometry(0.078, 0.26, 4, 8), MAT.pants, 0, -0.2, 0));

      const knee = new THREE.Group();
      knee.position.y = -0.42;
      hip.add(knee);
      knee.add(mesh(new THREE.CapsuleGeometry(0.066, 0.26, 4, 8), MAT.pants, 0, -0.18, 0));

      const ankle = new THREE.Group();
      ankle.position.y = -0.4;
      knee.add(ankle);
      ankle.add(mesh(new THREE.BoxGeometry(0.135, 0.13, 0.25), MAT.boot, 0, -0.05, 0.045));
      ankle.add(mesh(new THREE.BoxGeometry(0.115, 0.07, 0.08), MAT.boot, 0, -0.09, -0.07));
      ankle.add(mesh(new THREE.TorusGeometry(0.042, 0.011, 4, 8), MAT.metal, 0, -0.1, -0.09));

      this.legs.push({ hip, knee, ankle, side });
    }

    /* ---------------- animation state ---------------- */
    this.phase = 0;
    this.lean = 0;
    this.sitBlend = 0;
    this.bob = 0;
    this.idle = 0;
  }

  setRiding(v, dt) {
    this.sitBlend += (v - this.sitBlend) * damp(10, dt);
  }

  /**
   * @param {number} dt
   * @param {number} speed horizontal speed in m/s
   * @param {boolean} grounded
   * @param {number} verticalVel
   */
  update(dt, speed, grounded, verticalVel = 0) {
    const moving = speed > 0.05;
    const run = Math.min(1, speed / 6.5);
    const sit = this.sitBlend;
    const stand = 1 - sit;

    if (moving && grounded) {
      this.phase += dt * (4.8 + speed * 1.5);
      this.idle = 0;
    } else {
      this.phase += dt * 1.2;
      this.idle += dt;
    }

    const amp = grounded ? Math.min(0.9, 0.16 + speed * 0.12) : 0.2;
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);

    /* ---------------- legs ---------------- */
    for (const leg of this.legs) {
      const dir = leg.side > 0 ? 1 : -1;
      const swing = s * dir * amp;
      const swingNeg = Math.max(0, s * dir);
      const kneeFold = swingNeg * amp * 1.6;
      const ankleRoll = -swing * 0.5 - Math.max(0, -swing) * 0.35;

      // Standing / walking
      let hipX = swing;
      let kneeX = kneeFold;
      let ankleX = ankleRoll - 0.05;

      // Seated: thighs forward, shins down, knees splayed round the barrel.
      hipX = hipX * stand + -1.15 * sit;
      kneeX = kneeX * stand + 1.25 * sit;
      ankleX = ankleX * stand + -0.28 * sit;

      leg.hip.rotation.x = hipX;
      leg.hip.rotation.z = leg.side * 0.7 * sit;
      leg.knee.rotation.x = kneeX;
      leg.ankle.rotation.x = ankleX;
    }

    /* ---------------- arms ---------------- */
    for (const arm of this.arms) {
      const dir = arm.side > 0 ? -1 : 1;
      const swing = s * dir * amp * 0.85;
      const bend = 0.2 + Math.max(0, -s * dir) * 0.5 * amp + run * 0.55;

      let shoulderX = swing - run * 0.12;
      let elbowX = -bend;
      let shoulderZ = arm.side * (0.07 + 0.05 * stand);

      // Riding: hands forward on the reins.
      shoulderX = shoulderX * stand + -0.62 * sit;
      elbowX = elbowX * stand + -1.0 * sit;
      shoulderZ = shoulderZ * stand + arm.side * 0.12 * sit;

      arm.shoulder.rotation.x = shoulderX;
      arm.shoulder.rotation.z = shoulderZ;
      arm.elbow.rotation.x = elbowX;
    }

    /* ---------------- torso ---------------- */
    this.bob = grounded ? Math.abs(c) * 0.05 * amp * 2.2 : 0;
    this.lean += (run * 0.17 - this.lean) * damp(6, dt);

    const breathe = Math.sin(this.idle * 1.6) * 0.012 * (1 - Math.min(1, speed));
    this.hips.position.y = 0.92 - sit * 0.02 + this.bob + breathe;
    this.hips.rotation.x = this.lean * stand + 0.06 * sit;
    this.hips.rotation.z = grounded && moving ? s * 0.04 * amp * stand : 0;

    // Shoulders counter-rotate against the hips.
    this.chest.rotation.y = grounded && moving ? -s * 0.16 * amp * stand : 0;
    this.chest.rotation.x = breathe * 1.5;

    // Head steadies itself.
    this.head.rotation.x = -this.lean * 0.55 * stand - breathe * 2;
    this.head.rotation.z = grounded && moving ? -s * 0.02 * stand : 0;

    // Coat swings with the stride.
    this.skirt.rotation.x = grounded && moving ? -0.05 - run * 0.12 + Math.abs(s) * 0.04 : 0;

    if (!grounded) {
      for (const leg of this.legs) {
        leg.hip.rotation.x = -0.45 * stand + -1.15 * sit;
        leg.knee.rotation.x = 0.9 * stand + 1.25 * sit;
        leg.ankle.rotation.x = 0.15;
      }
      for (const arm of this.arms) {
        arm.shoulder.rotation.x = -0.55;
        arm.elbow.rotation.x = -0.9;
      }
    }
  }
}

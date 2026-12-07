import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clamp, damp } from './noise.js';

/**
 * Skinned rider built from the "Lancer Rider" GLB (Polyfork, CC BY 4.0).
 * The file holds a cavalryman only — no horse — with four clips:
 * Idle, Walk, Run and a seated Ride pose. Faces +Z, feet at y = 0.
 *
 * It exposes the same surface as Character so main.js can use either:
 *   root, update(dt, speed, grounded, vy), setRiding(v, dt), mountOffset.
 */
export class Rider {
  constructor(gltf) {
    this.root = new THREE.Group();
    this.root.name = 'player';
    this.root.rotation.order = 'YXZ';

    this.model = gltf.scene;
    // The raw model is 1.97 m tall; 0.93 puts him at 1.83 m, right for the horse.
    this.model.scale.setScalar(0.93);
    this.root.add(this.model);

    // The GLB carries baked vertex colours and one untextured material.
    // Swap it for the cheap Lambert the rest of the world uses.
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      // Skinned bounds go stale while animating, so never cull the rider.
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

    // Height of the pelvis above the root; the horse uses it to seat him.
    this.hipHeight = 1.243 * 0.93;

    // Knees out a touch so the boots clear the horse's barrel. Each thigh
    // bone gets an identity pivot above it, so the splay is applied outside
    // the animation and the mixer never sees it.
    this.thighs = [];
    for (const [name, sign] of [['LeftUpLeg', 1], ['RightUpLeg', -1]]) {
      const bone = this.model.getObjectByName(name);
      if (!bone || !bone.parent) continue;
      const pivot = new THREE.Group();
      pivot.name = name + 'Pivot';
      bone.parent.add(pivot);
      pivot.add(bone);
      this.thighs.push({ pivot, sign });
    }

    this.sitBlend = 0;
    this.air = 0;
  }

  static async load(url) {
    const gltf = await new GLTFLoader().loadAsync(url);
    return new Rider(gltf);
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
    const s = Math.abs(speed);
    const sit = this.sitBlend;

    this.air += ((grounded ? 0 : 1) - this.air) * damp(9, dt);

    // Idle -> walk -> run, then the seated clip takes over in the saddle.
    const loco = clamp(s / 1.05, 0, 1);
    const runBlend = clamp((s - 1.5) / 2.4, 0, 1);
    const stand = 1 - sit;

    const w = {
      idle: (1 - loco) * stand,
      walk: loco * (1 - runBlend) * stand,
      run: loco * runBlend * stand,
      ride: sit,
    };

    for (const name in w) {
      const action = this.actions[name];
      if (action) action.setEffectiveWeight(w[name]);
    }

    // Match the stride to the ground speed so the feet do not skate.
    if (this.actions.walk) this.actions.walk.timeScale = clamp(s / 1.15, 0.55, 1.9);
    if (this.actions.run) this.actions.run.timeScale = clamp(s / 3.4, 0.7, 1.8);

    this.mixer.update(dt);

    // Splay the thighs outward in the saddle.
    for (const t of this.thighs) {
      t.pivot.rotation.z = t.sign * 0.13 * sit;
    }

    // A little forward lean at a run, and a tuck in the air.
    const lean = clamp(s / 6.2, 0, 1) * 0.12 * stand;
    this.model.rotation.x = lean + this.air * 0.1 * stand;
  }
}

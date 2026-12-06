import * as THREE from 'three';
import { VILLAGES, PATH_HALF, forestDensity } from './terrain.js';
import { CollisionWorld } from './collision.js';
import { makeRng, noise2, smoothstep } from './noise.js';

/* ------------------------------------------------------------------ */
/*  Instancing helper                                                  */
/* ------------------------------------------------------------------ */

class Instancer {
  constructor(geometry, material, { castShadow = true, receiveShadow = true } = {}) {
    this.geometry = geometry;
    this.material = material;
    this.castShadow = castShadow;
    this.receiveShadow = receiveShadow;
    this.matrices = [];
    this.colors = [];
    this._m = new THREE.Matrix4();
  }

  add(position, quaternion, scale, color) {
    this._m.compose(position, quaternion, scale);
    this.matrices.push(this._m.clone());
    this.colors.push(color ?? null);
  }

  build(scene) {
    if (!this.matrices.length) return null;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, this.matrices.length);
    for (let i = 0; i < this.matrices.length; i++) {
      mesh.setMatrixAt(i, this.matrices[i]);
      if (this.colors[i]) mesh.setColorAt(i, this.colors[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = this.receiveShadow;
    scene.add(mesh);
    return mesh;
  }
}

/* ------------------------------------------------------------------ */
/*  Geometry helpers                                                   */
/* ------------------------------------------------------------------ */

/** Gable roof prism, ridge running along X. */
function prismGeometry(w, d, h) {
  const hw = w / 2;
  const hd = d / 2;
  const v = [
    -hw, 0, hd, hw, 0, hd, hw, h, 0,
    -hw, 0, hd, hw, h, 0, -hw, h, 0,
    hw, 0, -hd, -hw, 0, -hd, -hw, h, 0,
    hw, 0, -hd, -hw, h, 0, hw, h, 0,
    -hw, 0, -hd, -hw, 0, hd, -hw, h, 0,
    hw, 0, hd, hw, 0, -hd, hw, h, 0,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Bakes a group of static meshes into one mesh per material, so a village of
 * houses costs a handful of draw calls instead of hundreds.
 */
function mergeGroup(group) {
  group.updateMatrixWorld(true);
  const byMat = new Map();

  group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const list = byMat.get(o.material) || [];
    list.push(g);
    byMat.set(o.material, list);
  });

  const out = new THREE.Group();
  for (const [mat, geos] of byMat) {
    let total = 0;
    for (const g of geos) total += g.attributes.position.count;

    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    let off = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array, off * 3);
      nor.set(g.attributes.normal.array, off * 3);
      off += g.attributes.position.count;
      g.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.computeBoundingSphere();

    const m = new THREE.Mesh(merged, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    out.add(m);
  }
  return out;
}

const MAT = {
  wallA: new THREE.MeshLambertMaterial({ color: 0x9a7b57 }),
  wallB: new THREE.MeshLambertMaterial({ color: 0x7d6247 }),
  wallC: new THREE.MeshLambertMaterial({ color: 0xa8906a }),
  roof: new THREE.MeshLambertMaterial({ color: 0x4a3b33, side: THREE.DoubleSide }),
  roofRed: new THREE.MeshLambertMaterial({ color: 0x6b3f30, side: THREE.DoubleSide }),
  wood: new THREE.MeshLambertMaterial({ color: 0x4b3a29 }),
  dark: new THREE.MeshLambertMaterial({ color: 0x241c17 }),
  trunk: new THREE.MeshLambertMaterial({ color: 0x4a3728 }),
  pine: new THREE.MeshLambertMaterial({ color: 0x2f4a2b }),
  pineLight: new THREE.MeshLambertMaterial({ color: 0x3d5a31 }),
  oak: new THREE.MeshLambertMaterial({ color: 0x4d6330 }),
  // A touch of sheen: bare stone catches the low sun, matte rock does not.
  rock: new THREE.MeshPhongMaterial({ color: 0x6d6357, shininess: 7, specular: 0x2b2721 }),
  bush: new THREE.MeshLambertMaterial({ color: 0x44552a }),
  stone: new THREE.MeshLambertMaterial({ color: 0x8a8175 }),
};

/* ------------------------------------------------------------------ */
/*  Houses                                                             */
/* ------------------------------------------------------------------ */

function makeHouse(rng, terrain, x, z, rotY) {
  const g = new THREE.Group();
  const w = 5.2 + rng() * 2.6;
  const d = 4.8 + rng() * 2.2;
  const wallH = 2.7 + rng() * 0.8;
  const roofH = 1.5 + rng() * 0.8;

  const wallMat = [MAT.wallA, MAT.wallB, MAT.wallC][Math.floor(rng() * 3)];
  const roofMat = rng() > 0.65 ? MAT.roofRed : MAT.roof;

  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), wallMat);
  walls.position.y = wallH / 2;
  walls.castShadow = true;
  walls.receiveShadow = true;
  g.add(walls);

  const base = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.45, d + 0.3), MAT.stone);
  base.position.y = 0.2;
  base.castShadow = true;
  base.receiveShadow = true;
  g.add(base);

  const roof = new THREE.Mesh(prismGeometry(w + 0.9, d + 0.9, roofH), roofMat);
  roof.position.y = wallH;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.9, 0.14), MAT.dark);
  door.position.set(0, 0.95, d / 2 + 0.02);
  g.add(door);

  for (const sx of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.8, 0.12), MAT.dark);
    win.position.set(sx * (w * 0.28), wallH * 0.62, d / 2 + 0.02);
    g.add(win);
  }

  if (rng() > 0.35) {
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.7, 0.62), MAT.stone);
    ch.position.set(w * 0.28, wallH + roofH * 0.5, -d * 0.18);
    ch.castShadow = true;
    g.add(ch);
  }

  if (rng() > 0.5) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.2, 0.16), MAT.wood);
    post.position.set(w * 0.34, 1.1, d / 2 + 0.9);
    post.castShadow = true;
    g.add(post);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 1.9), MAT.wood);
    beam.position.set(w * 0.34, 2.25, d / 2 + 0.55);
    beam.castShadow = true;
    g.add(beam);
  }

  const y = terrain.heightAt(x, z);
  g.position.set(x, y - 0.12, z);
  g.rotation.y = rotY;
  return { group: g, w, d };
}

/* ------------------------------------------------------------------ */
/*  World build                                                        */
/* ------------------------------------------------------------------ */

export function buildScenery(scene, terrain) {
  const rng = makeRng(1337);
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const col = new THREE.Color();

  const collision = new CollisionWorld();
  const isFree = (x, z, pad = 0) => terrain.distanceToVillage(x, z) > pad;

  /* ---------------- Trees ---------------- */
  // Low-poly on purpose: the forest is dense, so each tree must be cheap.
  const trunkGeo = new THREE.CylinderGeometry(0.17, 0.34, 3.0, 5);
  trunkGeo.translate(0, 1.5, 0);
  const pineGeo = new THREE.ConeGeometry(1.7, 4.6, 6);
  pineGeo.translate(0, 4.4, 0);
  const pineTopGeo = new THREE.ConeGeometry(1.15, 3.2, 6);
  pineTopGeo.translate(0, 6.6, 0);
  const oakGeo = new THREE.IcosahedronGeometry(1.9, 0);
  oakGeo.translate(0, 4.0, 0);

  const trunks = new Instancer(trunkGeo, MAT.trunk);
  const pines = new Instancer(pineGeo, MAT.pine);
  const pineTops = new Instancer(pineTopGeo, MAT.pineLight);
  const oaks = new Instancer(oakGeo, MAT.oak);

  const MAP = 2240;
  let treeCount = 0;
  let guard = 0;
  while (treeCount < 6000 && guard < 400000) {
    guard++;
    const x = (rng() - 0.5) * MAP;
    const z = (rng() - 0.5) * MAP;
    if (Math.hypot(x, z) > 1040) continue;

    // Trees crowd into the forest patches and thin out in open country.
    const fd = forestDensity(x, z);
    if (rng() > fd * 0.94 + 0.06) continue;

    const h = terrain.heightAt(x, z);
    const slope = terrain.slopeAt(x, z);
    if (slope > 0.55 || h > 92) continue;
    if (!isFree(x, z, 6)) continue;
    if (terrain.pathDistance(x, z) < PATH_HALF + 3) continue;
    if (Math.hypot(x - 10, z + 18) < 18) continue; // keep the spawn clearing open

    // Deep woods grow taller, so a few trees read as a full canopy.
    const scale = (0.72 + rng() * 0.72) * (1 + fd * 0.3);
    const isPine = h > 16 ? rng() > 0.3 : rng() > 0.62;

    p.set(x, h - 0.2, z);
    q.setFromAxisAngle(up, rng() * Math.PI * 2);
    s.set(scale * (0.9 + rng() * 0.2), scale, scale * (0.9 + rng() * 0.2));
    trunks.add(p, q, s);

    col.setHSL(0.24 + rng() * 0.06, 0.34 + rng() * 0.16, 0.22 + rng() * 0.1);
    if (isPine) {
      pines.add(p, q, s, col);
      pineTops.add(p, q, s, col.clone().multiplyScalar(1.12));
    } else {
      const dry = rng() > 0.75;
      oaks.add(p, q, s, dry ? new THREE.Color(0x6b6a30) : col.clone().setHSL(0.22 + rng() * 0.05, 0.4, 0.26));
    }

    collision.addCircle(x, z, 0.3 + scale * 0.12);
    treeCount++;
  }

  /* ---------------- Rocks ---------------- */
  const rockGeo = new THREE.IcosahedronGeometry(1.0, 0);
  const rocks = new Instancer(rockGeo, MAT.rock);
  for (let i = 0; i < 760; i++) {
    const x = (rng() - 0.5) * MAP;
    const z = (rng() - 0.5) * MAP;
    if (Math.hypot(x, z) > 1060) continue;
    if (terrain.slopeAt(x, z) < 0.08 && rng() > 0.25) continue;
    if (!isFree(x, z, 4)) continue;

    const h = terrain.heightAt(x, z);
    const scale = 0.4 + rng() * 1.9;
    p.set(x, h - scale * 0.32, z);
    q.setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3));
    s.set(scale * (0.8 + rng() * 0.7), scale * (0.55 + rng() * 0.5), scale * (0.8 + rng() * 0.7));
    col.setHSL(0.09, 0.08, 0.3 + rng() * 0.18);
    rocks.add(p, q, s, col);
  }

  /* ---------------- Bushes ---------------- */
  const bushGeo = new THREE.IcosahedronGeometry(0.85, 1);
  bushGeo.translate(0, 0.5, 0);
  const bushes = new Instancer(bushGeo, MAT.bush, { castShadow: false });
  for (let i = 0; i < 3200; i++) {
    const x = (rng() - 0.5) * 2000;
    const z = (rng() - 0.5) * 2000;
    if (Math.hypot(x, z) > 1000) continue;
    if (terrain.slopeAt(x, z) > 0.45) continue;
    if (!isFree(x, z, 3)) continue;
    if (terrain.pathDistance(x, z) < PATH_HALF + 1.5) continue;
    // Thickets gather under the trees.
    if (rng() > forestDensity(x, z) * 0.85 + 0.15) continue;
    const h = terrain.heightAt(x, z);
    const sc = 0.6 + rng() * 1.1;
    p.set(x, h - 0.15, z);
    q.setFromAxisAngle(up, rng() * 6.28);
    s.set(sc * 1.3, sc, sc * 1.3);
    col.setHSL(0.23 + rng() * 0.05, 0.32, 0.2 + rng() * 0.1);
    bushes.add(p, q, s, col);
  }

  /* ---------------- Villages ---------------- */
  const houseGroup = new THREE.Group();
  const postGeo = new THREE.BoxGeometry(0.14, 1.15, 0.14);
  postGeo.translate(0, 0.575, 0);
  const railGeo = new THREE.BoxGeometry(1, 0.09, 0.09);
  const posts = new Instancer(postGeo, MAT.wood);
  const rails = new Instancer(railGeo, MAT.wood);
  const barrelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.95, 10);
  barrelGeo.translate(0, 0.475, 0);
  const barrels = new Instancer(barrelGeo, MAT.wood);

  const qRail = new THREE.Quaternion();
  const sRail = new THREE.Vector3();

  function addFenceLine(ax, az, bx, bz) {
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.round(len / 2.4));
    const dx = (bx - ax) / steps;
    const dz = (bz - az) / steps;
    const ang = Math.atan2(-dz, dx);
    qRail.setFromAxisAngle(up, ang);
    sRail.set(len, 1, 1);

    collision.addSegment(ax, az, bx, bz, 0.22);

    for (let i = 0; i <= steps; i++) {
      const x = ax + dx * i;
      const z = az + dz * i;
      const y = terrain.heightAt(x, z);
      p.set(x, y, z);
      q.setFromAxisAngle(up, ang);
      s.set(1, 1, 1);
      posts.add(p, q, s);

      if (i < steps) {
        const mx = x + dx * 0.5;
        const mz = z + dz * 0.5;
        const my = terrain.heightAt(mx, mz);
        for (const rh of [0.55, 0.95]) {
          p.set(mx, my + rh, mz);
          rails.add(p, qRail, sRail);
        }
      }
    }
  }

  for (const v of VILLAGES) {
    const vRng = makeRng(v.seed);

    for (let i = 0; i < v.houses; i++) {
      const a = (i / v.houses) * Math.PI * 2 + vRng() * 0.5;
      const rad = v.r * (0.42 + vRng() * 0.3);
      const x = v.x + Math.cos(a) * rad;
      const z = v.z + Math.sin(a) * rad;
      const rot = Math.atan2(v.x - x, v.z - z) + (vRng() - 0.5) * 0.25;
      const house = makeHouse(vRng, terrain, x, z, rot);
      houseGroup.add(house.group);
      collision.addBox(x, z, house.w / 2 + 0.1, house.d / 2 + 0.1, rot);
    }

    // Well
    const wellY = terrain.heightAt(v.x, v.z);
    const well = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.9, 12), MAT.stone);
    ring.position.y = 0.45;
    ring.castShadow = true;
    ring.receiveShadow = true;
    well.add(ring);
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.13, 1.9, 0.13), MAT.wood);
    postL.position.set(-0.95, 0.95, 0);
    well.add(postL);
    const postR = postL.clone();
    postR.position.x = 0.95;
    well.add(postR);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.14), MAT.wood);
    beam.position.y = 1.85;
    well.add(beam);
    const wellRoof = new THREE.Mesh(prismGeometry(2.5, 1.9, 0.7), MAT.roof);
    wellRoof.position.y = 1.95;
    wellRoof.castShadow = true;
    well.add(wellRoof);
    well.position.set(v.x, wellY, v.z);
    houseGroup.add(well);
    collision.addCircle(v.x, v.z, 1.35);

    // Barrels
    for (let i = 0; i < 6; i++) {
      const a = vRng() * Math.PI * 2;
      const rad = v.r * (0.18 + vRng() * 0.35);
      const x = v.x + Math.cos(a) * rad;
      const z = v.z + Math.sin(a) * rad;
      const y = terrain.heightAt(x, z);
      p.set(x, y, z);
      q.setFromAxisAngle(up, vRng() * 6.28);
      s.set(1, 1, 1);
      barrels.add(p, q, s);
      collision.addCircle(x, z, 0.42);
    }

    // Paddock fence
    const pad = v.r * 0.95;
    const fx = v.x + pad;
    const fz = v.z - pad * 0.5;
    const w = 18;
    const d = 12;
    addFenceLine(fx - w / 2, fz - d / 2, fx + w / 2, fz - d / 2);
    addFenceLine(fx + w / 2, fz - d / 2, fx + w / 2, fz + d / 2);
    addFenceLine(fx + w / 2, fz + d / 2, fx - w / 2, fz + d / 2);
    addFenceLine(fx - w / 2, fz + d / 2, fx - w / 2, fz - d / 2);
  }

  /* ---------------- Landmark windmill ---------------- */
  const tower = new THREE.Group();
  const towerBody = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.7, 9, 8), MAT.stone);
  towerBody.position.y = 4.5;
  towerBody.castShadow = true;
  towerBody.receiveShadow = true;
  tower.add(towerBody);
  const cap = new THREE.Mesh(prismGeometry(2.6, 2.6, 1.2), MAT.roof);
  cap.position.y = 9;
  cap.castShadow = true;
  tower.add(cap);
  const bladeGroup = new THREE.Group();
  bladeGroup.position.set(0, 8.2, 1.3);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.2, 0.1), MAT.wood);
    blade.position.y = 2.1;
    const arm = new THREE.Group();
    arm.rotation.z = (i / 4) * Math.PI * 2;
    arm.add(blade);
    bladeGroup.add(arm);
  }
  tower.add(bladeGroup);
  const tx = 180;
  const tz = 60;
  tower.position.set(tx, terrain.heightAt(tx, tz), tz);
  // Added live (not merged) so its blades keep turning.
  scene.add(tower);
  collision.addCircle(tx, tz, 1.9);

  /* ---------------- Build ---------------- */
  trunks.build(scene);
  pines.build(scene);
  pineTops.build(scene);
  oaks.build(scene);
  rocks.build(scene);
  bushes.build(scene);
  posts.build(scene);
  rails.build(scene);
  barrels.build(scene);
  scene.add(mergeGroup(houseGroup));

  return {
    houseGroup,
    collision,
    update(dt) {
      bladeGroup.rotation.z += dt * 0.35;
    },
  };
}

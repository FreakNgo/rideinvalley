import * as THREE from 'three';
import { makeRng, smoothstep } from './noise.js';
import { PATH_HALF } from './terrain.js';

const TILE = 24; // world units per grass tile
const PER_SIDE = 5; // 5x5 tiles ring around the player
const BLADES = 3000; // tall blades per tile (~5.2 per m²)
const SHORT = 1300; // low undergrowth blades per tile
const FLOWERS = 280; // meadow flowers per tile
const HALF = Math.floor(PER_SIDE / 2);
const RING_RADIUS = (PER_SIDE * TILE) * 0.5;

/** A single tapered blade: 2 stacked quads, bending in the wind shader. */
function bladeGeometry() {
  const heights = [0.0, 0.45, 1.0];
  const widths = [0.078, 0.055, 0.0];
  const positions = [];
  const blades = [];
  const colors = [];
  const indices = [];

  let vi = 0;
  for (let i = 0; i < heights.length - 1; i++) {
    const y0 = heights[i];
    const y1 = heights[i + 1];
    const w0 = widths[i];
    const w1 = widths[i + 1];
    const c0 = y0 * y0 * 0.12;
    const c1 = y1 * y1 * 0.12;

    positions.push(-w0, y0, c0, w0, y0, c0, w1, y1, c1, -w1, y1, c1);
    blades.push(y0, y0, y1, y1);

    // dark at the root, bright at the tip
    const s0 = 0.52 + y0 * 0.48;
    const s1 = 0.52 + y1 * 0.48;
    colors.push(s0, s0, s0, s0, s0, s0, s1, s1, s1, s1, s1, s1);

    indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    vi += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(blades, 1));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Foliage lighting: a vertical blade has a sideways normal, so at a low sun
 * half of every blade goes black. Point the shading normal straight up (in
 * view space) and skip the double-sided flip, so grass catches the sun the
 * way the ground under it does.
 */
function foliageNormals(material) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);

    shader.vertexShader = shader.vertexShader.replace(
      '#include <defaultnormal_vertex>',
      `#include <defaultnormal_vertex>
       vNormal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `#include <normal_fragment_begin>
       normal = normalize( vNormal );
       nonPerturbedNormal = normal;`
    );
  };
  return material;
}

/** A single low, wide quad that fills the gaps under the tall blades. */
function undergrowthGeometry() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-0.16, 0, 0, 0.16, 0, 0, 0.11, 1, 0.04, -0.11, 1, 0.04], 3)
  );
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute([0, 0, 1, 1], 1));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return geo;
}

/** Two crossed slivers — reads as a flower head from any angle. */
function flowerGeometry() {
  const s = 0.062;
  const h = 0.24;
  const v = [
    -s, 0, 0, s, 0, 0, s, h, 0, -s, 0, 0, s, h, 0, -s, h, 0,
    0, 0, -s, 0, 0, s, 0, h, s, 0, 0, -s, 0, h, s, 0, h, -s,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}

export class Grass {
  constructor(scene, terrain) {
    this.terrain = terrain;
    this.scene = scene;
    this.tiles = new Map(); // "i,j" -> { blades, flowers }
    this.density = 1;

    this.uniforms = {
      uTime: { value: 0 },
      uPushA: { value: new THREE.Vector3(0, -999, 0) },
      uPushB: { value: new THREE.Vector3(0, -999, 0) },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: RING_RADIUS },
    };

    this.geometry = bladeGeometry();
    this.shortGeo = undergrowthGeometry();
    this.flowerGeo = flowerGeometry();

    const material = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    // Wind + trample + edge thinning, injected into the Lambert vertex shader.
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uniforms.uTime;
      shader.uniforms.uPushA = this.uniforms.uPushA;
      shader.uniforms.uPushB = this.uniforms.uPushB;
      shader.uniforms.uCenter = this.uniforms.uCenter;
      shader.uniforms.uRadius = this.uniforms.uRadius;

      shader.vertexShader =
        `uniform float uTime;\nuniform vec3 uPushA;\nuniform vec3 uPushB;\n` +
        `uniform vec3 uCenter;\nuniform float uRadius;\nattribute float aBlade;\n` +
        shader.vertexShader;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 iPos = instanceMatrix[3].xyz;

          // Travelling gust across the meadow plus a faster flutter.
          float phase = iPos.x * 0.34 + iPos.z * 0.26;
          float sway = sin(uTime * 1.25 + phase) * 0.62
                     + sin(uTime * 2.7 + phase * 1.7) * 0.24
                     + sin(uTime * 5.1 + phase * 0.6) * 0.08;

          float bend = aBlade * aBlade;
          transformed.x += sway * bend * 0.52;
          transformed.z += sway * bend * 0.28;

          // Part the grass around the rider and the horse.
          vec2 pa = iPos.xz - uPushA.xz;
          float da = length(pa);
          float wa = (1.0 - smoothstep(0.15, 1.35, da)) * 0.55;
          if (da > 0.001) transformed.xz += (pa / da) * wa * aBlade;

          vec2 pb = iPos.xz - uPushB.xz;
          float db = length(pb);
          float wb = (1.0 - smoothstep(0.15, 1.6, db)) * 0.6;
          if (db > 0.001) transformed.xz += (pb / db) * wb * aBlade;

          // Thin out toward the edge of the ring so there is no hard border.
          float dc = length(iPos.xz - uCenter.xz);
          float edge = 1.0 - smoothstep(uRadius * 0.72, uRadius * 0.99, dc) * 0.68;
          transformed *= edge;
        #endif
        `
      );
    };
    this.material = foliageNormals(material);

    const flowerMat = foliageNormals(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));
    this.flowerMat = flowerMat;

    this.colorA = new THREE.Color(0x4e6b22);
    this.colorB = new THREE.Color(0x8f8b34);
    this.colorC = new THREE.Color(0x2f4a1a);
    this.tmpColor = new THREE.Color();
    this.tmpMatrix = new THREE.Matrix4();
    this.tmpEuler = new THREE.Euler();
    this.tmpQuat = new THREE.Quaternion();
    this.tmpPos = new THREE.Vector3();
    this.tmpScale = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);

    this.flowerPalette = [
      new THREE.Color(0xf3ecd0),
      new THREE.Color(0xf0c94a),
      new THREE.Color(0xd98fb0),
      new THREE.Color(0xa89ae0),
    ];
  }

  makeTile() {
    const blades = new THREE.InstancedMesh(this.geometry, this.material, BLADES);
    blades.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    blades.castShadow = false;
    // Grass takes the tree and house shadows, so the meadow is not lit
    // brighter than the ground it grows out of.
    blades.receiveShadow = true;
    blades.frustumCulled = false;
    this.scene.add(blades);

    const short = new THREE.InstancedMesh(this.shortGeo, this.material, SHORT);
    short.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    short.castShadow = false;
    short.receiveShadow = true;
    short.frustumCulled = false;
    this.scene.add(short);

    const flowers = new THREE.InstancedMesh(this.flowerGeo, this.flowerMat, FLOWERS);
    flowers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    flowers.castShadow = false;
    flowers.receiveShadow = false;
    flowers.frustumCulled = false;
    this.scene.add(flowers);

    return { blades, short, flowers };
  }

  fillTile(tile, ti, tj) {
    const terrain = this.terrain;
    const rng = makeRng(ti * 73856093 ^ tj * 19349663 ^ 0x9e37);
    const originX = ti * TILE;
    const originZ = tj * TILE;
    const s = this.tmpScale;
    const blades = tile.blades;

    // Grass grows in tufts, not an even scatter: pick clump centres and
    // pack a few blades around each one.
    const px = new Float32Array(BLADES);
    const pz = new Float32Array(BLADES);
    const patchOf = new Float32Array(BLADES);
    let bladeIdx = 0;
    let guard = 0;
    while (bladeIdx < BLADES && guard < BLADES * 6) {
      guard++;
      const cx = originX + rng() * TILE;
      const cz = originZ + rng() * TILE;
      const clump = Math.sin(cx * 0.13 + 1.3) * Math.cos(cz * 0.11) * 0.5 + 0.5;
      const count = 1 + Math.floor(rng() * 5 * (0.35 + clump * 0.65));
      for (let k = 0; k < count && bladeIdx < BLADES; k++) {
        const a = rng() * Math.PI * 2;
        const rad = Math.sqrt(rng()) * (0.22 + clump * 0.34);
        px[bladeIdx] = cx + Math.cos(a) * rad;
        pz[bladeIdx] = cz + Math.sin(a) * rad;
        patchOf[bladeIdx] = clump;
        bladeIdx++;
      }
    }

    for (let i = 0; i < BLADES; i++) {
      if (i >= bladeIdx) {
        s.set(0.0001, 0.0001, 0.0001);
        this.tmpPos.set(0, -80, 0);
        this.tmpQuat.identity();
        this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, s);
        blades.setMatrixAt(i, this.tmpMatrix);
        blades.setColorAt(i, this.colorC);
        continue;
      }

      const x = px[i];
      const z = pz[i];
      const y = terrain.heightAt(x, z);
      const slope = terrain.slopeAt(x, z);
      const patch = patchOf[i];

      // Clumps share a height so they read as a tuft.
      const tall = (0.34 + patch * 0.28 + rng() * 0.3) * (0.85 + patch * 0.3);
      const bare = y < terrain.waterLevelAt(x, z) || terrain.pathDistance(x, z) < PATH_HALF - 0.4;
      const scale = bare ? 0 : tall * (1 - smoothstep(0.35, 0.85, slope) * 0.85);

      this.tmpPos.set(x, y - 0.05, z);
      // A little lean in a random direction — perfectly upright blades look fake.
      this.tmpEuler.set((rng() - 0.5) * 0.55, rng() * Math.PI * 2, (rng() - 0.5) * 0.55);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      s.set(0.8 + rng() * 0.55, Math.max(0.001, scale), 0.8 + rng() * 0.55);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, s);
      blades.setMatrixAt(i, this.tmpMatrix);

      const c = this.tmpColor.copy(this.colorA);
      c.lerp(this.colorB, Math.pow(patch, 1.7) * 0.7 + rng() * 0.18);
      c.lerp(this.colorC, (1 - patch) * 0.35 + rng() * 0.14);
      c.multiplyScalar(0.84 + rng() * 0.34);
      blades.setColorAt(i, c);
    }

    blades.instanceMatrix.needsUpdate = true;
    if (blades.instanceColor) blades.instanceColor.needsUpdate = true;
    blades.count = Math.floor(BLADES * this.density);

    // Low undergrowth fills the gaps between tufts so the ground reads as
    // a continuous sward rather than scattered spikes.
    const short = tile.short;
    for (let i = 0; i < SHORT; i++) {
      const x = originX + rng() * TILE;
      const z = originZ + rng() * TILE;
      const y = terrain.heightAt(x, z);
      const slope = terrain.slopeAt(x, z);

      if (slope > 0.5 || y < terrain.waterLevelAt(x, z) || terrain.pathDistance(x, z) < PATH_HALF - 0.4) {
        s.set(0.0001, 0.0001, 0.0001);
        this.tmpPos.set(0, -80, 0);
      } else {
        const sc = 0.16 + rng() * 0.17;
        this.tmpPos.set(x, y - 0.02, z);
        s.set(0.8 + rng() * 0.5, sc, 0.8 + rng() * 0.5);
      }

      this.tmpEuler.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, s);
      short.setMatrixAt(i, this.tmpMatrix);

      const c = this.tmpColor.copy(this.colorA).lerp(this.colorC, 0.35 + rng() * 0.3);
      c.multiplyScalar(0.8 + rng() * 0.3);
      short.setColorAt(i, c);
    }
    short.instanceMatrix.needsUpdate = true;
    if (short.instanceColor) short.instanceColor.needsUpdate = true;
    short.count = Math.floor(SHORT * this.density);

    // Flowers only where the ground is not bare rock.
    const flowers = tile.flowers;
    let placed = 0;
    for (let i = 0; i < FLOWERS; i++) {
      const x = originX + rng() * TILE;
      const z = originZ + rng() * TILE;
      const slope = terrain.slopeAt(x, z);
      const clump = Math.sin(x * 0.11 + 1.7) * Math.cos(z * 0.09) * 0.5 + 0.5;

      if (slope > 0.4 || rng() > clump * 0.9 + 0.1 || terrain.pathDistance(x, z) < PATH_HALF) {
        s.set(0.0001, 0.0001, 0.0001);
        this.tmpPos.set(0, -60, 0);
      } else {
        const y = terrain.heightAt(x, z);
        const sc = 0.75 + rng() * 0.75;
        this.tmpPos.set(x, y - 0.02, z);
        this.tmpQuat.setFromAxisAngle(this.up, rng() * Math.PI * 2);
        s.set(sc, sc * (0.8 + rng() * 0.5), sc);
        placed++;
      }

      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, s);
      flowers.setMatrixAt(i, this.tmpMatrix);
      flowers.setColorAt(i, this.flowerPalette[(rng() * this.flowerPalette.length) | 0]);
    }

    flowers.instanceMatrix.needsUpdate = true;
    if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
    flowers.count = Math.floor(FLOWERS * Math.min(1, this.density * 1.1));

    tile.populated = placed;
  }

  /** Runtime quality dial: 1 = full meadow, 0.5 = half, 0.3 = sparse. */
  setDensity(d) {
    this.density = d;
    for (const tile of this.tiles.values()) {
      tile.blades.count = Math.floor(BLADES * d);
      tile.short.count = Math.floor(SHORT * d);
      tile.flowers.count = Math.floor(FLOWERS * Math.min(1, d * 1.1));
    }
  }

  /** Positions that flatten the grass as the rider passes (x,y,z each). */
  setPush(a, b) {
    this.uniforms.uPushA.value.copy(a);
    this.uniforms.uPushB.value.copy(b);
  }

  update(time, playerPos) {
    this.uniforms.uTime.value = time;
    this.uniforms.uCenter.value.copy(playerPos);

    const ci = Math.floor(playerPos.x / TILE);
    const cj = Math.floor(playerPos.z / TILE);

    const wanted = [];
    for (let j = -HALF; j <= HALF; j++) {
      for (let i = -HALF; i <= HALF; i++) {
        wanted.push([ci + i, cj + j]);
      }
    }

    const wantedKeys = new Set(wanted.map(([i, j]) => i + ',' + j));

    const free = [];
    for (const [key, tile] of this.tiles) {
      if (!wantedKeys.has(key)) {
        free.push(tile);
        this.tiles.delete(key);
      }
    }

    let freeIdx = 0;
    for (const [i, j] of wanted) {
      const key = i + ',' + j;
      if (this.tiles.has(key)) continue;
      const tile = free[freeIdx++] ?? this.makeTile();
      this.fillTile(tile, i, j);
      tile.blades.position.set(0, 0, 0);
      tile.flowers.position.set(0, 0, 0);
      this.tiles.set(key, tile);
    }
  }
}

import * as THREE from 'three';
import { WORLD_SIZE, WORLD_SEG } from './config.js';
import { fbm, noise2, ridge, smoothstep, clamp, lerp, makeRng } from './noise.js';
import { makeGroundDetail } from './textures.js';

/** Village sites. Flattened plateaus in the heightfield, populated by scenery.js */
export const VILLAGES = [
  { name: 'Sundown Creek', x: 120, z: -230, r: 46, houses: 7, seed: 11 },
  { name: 'Larkspur', x: -420, z: 190, r: 40, houses: 6, seed: 27 },
  { name: 'Dry Gulch', x: 470, z: 330, r: 36, houses: 5, seed: 43 },
  { name: 'Copper Flats', x: -210, z: -520, r: 38, houses: 6, seed: 61 },
  { name: 'Hollow Pines', x: 560, z: -140, r: 34, houses: 5, seed: 77 },
  { name: 'Coyote Wells', x: -620, z: -180, r: 34, houses: 5, seed: 91 },
];

/** Notches in the mountain wall: high passes that trails climb to. */
export const SADDLES = [
  { a: 0.42, w: 0.19 },
  { a: 1.98, w: 0.16 },
  { a: 3.42, w: 0.2 },
  { a: 4.92, w: 0.17 },
];

/** Half-width of a trail in metres (the full track is twice this). */
export const PATH_HALF = 4.0;
const PATH_BLEND = 11.0;
const PATH_GRID = 512;
const PATH_SPACING = 7;
const PATH_MAX_SLOPE = 0.32;

/** How thick the forest is at a point: 0 = open country, 1 = deep woods. */
export function forestDensity(x, z) {
  const broad = noise2(x * 0.0032 + 12.0, z * 0.0032 - 5.0) * 0.5 + 0.5;
  const fine = noise2(x * 0.011 - 3.0, z * 0.011 + 7.0) * 0.5 + 0.5;
  return smoothstep(0.4, 0.74, broad * 0.72 + fine * 0.28);
}

/** Ponds: carved basins filled with a flat water surface. */
export const PONDS = [
  { x: -140, z: 60, r: 34 },
  { x: 260, z: -320, r: 28 },
  { x: -480, z: -60, r: 24 },
  { x: 120, z: 380, r: 30 },
];

export class Terrain {
  constructor() {
    this.size = WORLD_SIZE;
    this.seg = WORLD_SEG;
    this.half = this.size / 2;
    this.cell = this.size / this.seg;
    this.n = this.seg + 1;
    this.data = new Float32Array(this.n * this.n);

    for (const v of VILLAGES) v.baseY = this.baseHeight(v.x, v.z);

    // Ponds: move each one to the flattest nearby ground, then flatten a
    // shelf and dig a shallow bowl so the rim always stands above the water.
    for (const p of PONDS) {
      const site = this.findFlatSite(p);
      if (site) {
        p.x = site.x;
        p.z = site.z;
      }
      p.base = this.baseHeight(p.x, p.z);
      p.level = p.base - 1.0;
      p.floor = p.base - 2.6;
    }

    this._ps = { d: 1e9, h: 0 };
    this.buildPaths();

    this.generate();
    this.mesh = this.buildMesh();
  }

  /** Raw landscape, before village plateaus are pressed into it. */
  baseHeight(x, z) {
    let h = 0;
    h += fbm(x * 0.00135, z * 0.00135, 3, 2.0, 0.5) * 52;
    h += fbm(x * 0.0052 + 41.3, z * 0.0052 - 17.9, 4, 2.05, 0.5) * 13;
    h += fbm(x * 0.0182 - 8.1, z * 0.0182 + 63.4, 3, 2.1, 0.48) * 3.4;
    h += noise2(x * 0.062, z * 0.062) * 0.75;

    // A rolling basin in the middle of the map so the opening view is open country.
    const r = Math.hypot(x, z) / this.half;
    h -= smoothstep(0.0, 0.42, r) * 9.0 * (1.0 - smoothstep(0.42, 0.8, r));

    // Mountain rim: a natural wall at the edge of the world.
    const rimT = smoothstep(0.56, 1.02, r);
    if (rimT > 0) {
      const rr = ridge(x * 0.0034, z * 0.0034, 4);
      const rr2 = ridge(x * 0.0011 + 5.0, z * 0.0011 - 3.0, 3);
      let rim = 46 + rr * 108 + rr2 * 62;

      // Cut a saddle into the wall at each pass, so the range can be crossed.
      const ang = Math.atan2(z, x);
      let notch = 1;
      for (const s of SADDLES) {
        let d = Math.abs(ang - s.a);
        if (d > Math.PI) d = Math.PI * 2 - d;
        notch = Math.min(notch, smoothstep(s.w * 0.3, s.w, d));
      }
      rim *= lerp(0.44, 1, notch);

      h += rimT * rimT * rim;
    }
    return h;
  }

  /* ---------------- trails ---------------- */

  /** Chaikin corner cutting: turns a rough polyline into a smooth curve. */
  static chaikin(pts) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /** Even spacing along a polyline, so the grading pass has uniform steps. */
  resample(pts, spacing) {
    const out = [{ x: pts[0].x, z: pts[0].z }];
    let carry = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      let t = spacing - carry;
      while (t < len) {
        out.push({ x: a.x + (dx * t) / len, z: a.z + (dz * t) / len });
        t += spacing;
      }
      carry = len - (t - spacing);
    }
    out.push({ x: pts[pts.length - 1].x, z: pts[pts.length - 1].z });
    return out;
  }

  /**
   * Give a trail a rideable profile: smooth the ground it crosses, then cap
   * the gradient. The result cuts through ridges and fills gullies the way a
   * graded wagon road does.
   */
  gradePath(line) {
    for (const p of line) p.h = this.baseHeight(p.x, p.z);

    const R = 4;
    for (let pass = 0; pass < 3; pass++) {
      const src = line.map((p) => p.h);
      for (let i = 0; i < line.length; i++) {
        let sum = 0;
        let n = 0;
        for (let k = -R; k <= R; k++) {
          sum += src[clamp(i + k, 0, line.length - 1)];
          n++;
        }
        line[i].h = sum / n;
      }
    }

    for (let i = 1; i < line.length; i++) {
      const d = Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
      const m = d * PATH_MAX_SLOPE;
      line[i].h = clamp(line[i].h, line[i - 1].h - m, line[i - 1].h + m);
    }
    for (let i = line.length - 2; i >= 0; i--) {
      const d = Math.hypot(line[i].x - line[i + 1].x, line[i].z - line[i + 1].z);
      const m = d * PATH_MAX_SLOPE;
      line[i].h = clamp(line[i].h, line[i + 1].h - m, line[i + 1].h + m);
    }
  }

  buildPaths() {
    const rng = makeRng(5150);
    const links = [
      [0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 4], [3, 5], [2, 3],
    ];
    const raw = [];

    // Village to village.
    for (const [ia, ib] of links) {
      const A = VILLAGES[ia];
      const B = VILLAGES[ib];
      const dx = B.x - A.x;
      const dz = B.z - A.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const pts = [{ x: A.x, z: A.z }];
      for (let i = 1; i < 3; i++) {
        const t = i / 3;
        const bend = (rng() - 0.5) * len * 0.24;
        pts.push({ x: A.x + dx * t + nx * bend, z: A.z + dz * t + nz * bend });
      }
      pts.push({ x: B.x, z: B.z });
      raw.push(pts);
    }

    // Village to mountain pass.
    for (let i = 0; i < SADDLES.length; i++) {
      const s = SADDLES[i];
      const v = VILLAGES[i % VILLAGES.length];
      const tx = Math.cos(s.a) * 1030;
      const tz = Math.sin(s.a) * 1030;
      const dx = tx - v.x;
      const dz = tz - v.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const pts = [{ x: v.x, z: v.z }];
      for (let k = 1; k < 4; k++) {
        const t = k / 4;
        const bend = (rng() - 0.5) * len * 0.18;
        pts.push({ x: v.x + dx * t + nx * bend, z: v.z + dz * t + nz * bend });
      }
      pts.push({ x: tx, z: tz });
      raw.push(pts);
    }

    const built = [];
    for (const pts of raw) {
      const smooth = Terrain.chaikin(Terrain.chaikin(pts));
      const line = this.resample(smooth, PATH_SPACING);
      this.gradePath(line);
      built.push(line);
    }
    this.paths = built;
    this.rasterizePaths(built);
  }

  /** Bake distance-to-trail and trail height into a coarse grid. */
  rasterizePaths(paths) {
    const N = PATH_GRID;
    const cell = this.size / N;
    const dist = new Float32Array(N * N).fill(1e9);
    const hgt = new Float32Array(N * N);
    const R = PATH_BLEND + 4;

    for (const path of paths) {
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i];
        const b = path[i + 1];
        const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - R + this.half) / cell));
        const i1 = Math.min(N - 1, Math.ceil((Math.max(a.x, b.x) + R + this.half) / cell));
        const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - R + this.half) / cell));
        const j1 = Math.min(N - 1, Math.ceil((Math.max(a.z, b.z) + R + this.half) / cell));
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len2 = dx * dx + dz * dz || 1;

        for (let j = j0; j <= j1; j++) {
          const z = -this.half + (j + 0.5) * cell;
          for (let i = i0; i <= i1; i++) {
            const x = -this.half + (i + 0.5) * cell;
            let t = ((x - a.x) * dx + (z - a.z) * dz) / len2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
            const k = j * N + i;
            if (d < dist[k]) {
              dist[k] = d;
              hgt[k] = a.h + (b.h - a.h) * t;
            }
          }
        }
      }
    }

    this.pathDist = dist;
    this.pathH = hgt;
  }

  /** Distance to the nearest trail centre, and that trail's height. */
  pathSample(x, z, out) {
    const N = PATH_GRID;
    const cell = this.size / N;
    const fx = (x + this.half) / cell - 0.5;
    const fz = (z + this.half) / cell - 0.5;
    let ix = Math.floor(fx);
    let iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    ix = clamp(ix, 0, N - 2);
    iz = clamp(iz, 0, N - 2);

    const k = iz * N + ix;
    const d = this.bilinear(
      this.pathDist[k], this.pathDist[k + 1],
      this.pathDist[k + N], this.pathDist[k + N + 1], tx, tz
    );
    out.d = d;
    if (d < PATH_BLEND) {
      out.h = this.bilinear(
        this.pathH[k], this.pathH[k + 1],
        this.pathH[k + N], this.pathH[k + N + 1], tx, tz
      );
    }
    return out;
  }

  pathDistance(x, z) {
    return this.pathSample(x, z, this._ps).d;
  }

  /** Pick the flattest spot near a pond's nominal position. */
  findFlatSite(pond) {
    let best = null;
    let bestScore = Infinity;
    const step = 45;
    const span = 225;

    for (let dz = -span; dz <= span; dz += step) {
      for (let dx = -span; dx <= span; dx += step) {
        const x = pond.x + dx;
        const z = pond.z + dz;
        if (Math.hypot(x, z) > this.half * 0.62) continue;

        let tooClose = false;
        for (const v of VILLAGES) {
          if (Math.hypot(x - v.x, z - v.z) < v.r * 1.6 + pond.r * 2.8) tooClose = true;
        }
        for (const q of PONDS) {
          if (q !== pond && q.level !== undefined && Math.hypot(x - q.x, z - q.z) < (pond.r + q.r) * 2.2) {
            tooClose = true;
          }
        }
        if (tooClose) continue;

        let min = Infinity;
        let max = -Infinity;
        for (let a = 0; a < 12; a++) {
          const ang = (a / 12) * Math.PI * 2;
          for (const rr of [0, 0.9, 1.6, 2.2]) {
            const h = this.baseHeight(x + Math.cos(ang) * pond.r * rr, z + Math.sin(ang) * pond.r * rr);
            if (h < min) min = h;
            if (h > max) max = h;
          }
        }

        const score = (max - min) + Math.hypot(dx, dz) * 0.015;
        if (score < bestScore) {
          bestScore = score;
          best = { x, z };
        }
      }
    }
    return best;
  }

  generate() {
    const { n, half, cell, data } = this;

    for (let j = 0; j < n; j++) {
      const z = -half + j * cell;
      for (let i = 0; i < n; i++) {
        const x = -half + i * cell;
        let h = this.baseHeight(x, z);

        // Graded trails: cut and fill toward the smoothed path profile.
        const ps = this.pathSample(x, z, this._ps);
        if (ps.d < PATH_BLEND) {
          const t = 1 - smoothstep(PATH_HALF, PATH_BLEND, ps.d);
          h = lerp(h, ps.h, t * 0.92);
        }

        // Press villages into gentle flat plateaus.
        for (const v of VILLAGES) {
          const d = Math.hypot(x - v.x, z - v.z);
          const outer = v.r * 1.85;
          if (d < outer) {
            const t = 1 - smoothstep(v.r * 0.62, outer, d);
            const wobble = noise2(x * 0.05, z * 0.05) * 0.55;
            h = lerp(h, v.baseY + wobble, t * 0.94);
          }
        }

        // Ponds: level a shelf first (so the rim always stands above the
        // water), then dig the bowl into it.
        for (const p of PONDS) {
          const d = Math.hypot(x - p.x, z - p.z);
          const flatR = p.r * 3.0;

          if (d < flatR) {
            const t = 1 - smoothstep(p.r * 1.9, flatR, d);
            h = lerp(h, p.base, t * 0.95);
          }

          const shoreR = p.r * 0.9;
          const outerR = p.r * 1.3;
          if (d < outerR) {
            if (d < shoreR) {
              const t = smoothstep(shoreR, p.r * 0.25, d);
              h = lerp(p.level - 0.45, p.floor, t);
            } else {
              const t = smoothstep(shoreR, outerR, d);
              h = lerp(p.level - 0.45, Math.max(h, p.level + 0.9), t);
            }
          }
        }

        data[j * n + i] = h;
      }
    }
  }

  /**
   * Height at any world point. Matches the rendered triangles exactly
   * (PlaneGeometry splits each quad along the (0,1)-(1,0) diagonal),
   * so nothing ever floats or sinks.
   */
  heightAt(x, z) {
    const { n, half, cell, data } = this;
    const fx = (x + half) / cell;
    const fz = (z + half) / cell;

    let ix = Math.floor(fx);
    let iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;

    if (ix < 0 || iz < 0 || ix >= n - 1 || iz >= n - 1) {
      ix = clamp(ix, 0, n - 2);
      iz = clamp(iz, 0, n - 2);
      const h00 = data[iz * n + ix];
      const h10 = data[iz * n + ix + 1];
      const h01 = data[(iz + 1) * n + ix];
      const h11 = data[(iz + 1) * n + ix + 1];
      return this.bilinear(h00, h10, h01, h11, tx, tz);
    }

    const h00 = data[iz * n + ix];
    const h10 = data[iz * n + ix + 1];
    const h01 = data[(iz + 1) * n + ix];
    const h11 = data[(iz + 1) * n + ix + 1];
    return this.bilinear(h00, h10, h01, h11, tx, tz);
  }

  bilinear(h00, h10, h01, h11, tx, tz) {
    if (tx + tz <= 1) {
      return h00 + tx * (h10 - h00) + tz * (h01 - h00);
    }
    return h11 + (1 - tx) * (h01 - h11) + (1 - tz) * (h10 - h11);
  }

  /** Surface normal via central differences. */
  normalAt(x, z, out = new THREE.Vector3()) {
    const e = this.cell;
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    return out.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  /** 0 = flat, 1 = vertical. */
  slopeAt(x, z) {
    const e = this.cell * 1.5;
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    const gx = (hr - hl) / (2 * e);
    const gz = (hu - hd) / (2 * e);
    return Math.min(1, Math.hypot(gx, gz));
  }

  /** Water surface height at a point, or -1e9 when there is no pond. */
  waterLevelAt(x, z) {
    let best = -1e9;
    for (const p of PONDS) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r * 1.65 && p.level > best) best = p.level;
    }
    return best;
  }

  distanceToVillage(x, z) {
    let best = 1e9;
    for (const v of VILLAGES) {
      const d = Math.hypot(x - v.x, z - v.z) - v.r;
      if (d < best) best = d;
    }
    return best;
  }

  buildMesh() {
    const geo = new THREE.PlaneGeometry(this.size, this.size, this.seg, this.seg);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const count = pos.count;
    const colors = new Float32Array(count * 3);

    const cGrassLow = new THREE.Color(0x3f4a22);
    const cGrass = new THREE.Color(0x5c6a2c);
    const cGrassDry = new THREE.Color(0x8a8340);
    const cDirt = new THREE.Color(0x6b5237);
    const cRock = new THREE.Color(0x6a6055);
    const cSand = new THREE.Color(0xa89a72);
    const cSnow = new THREE.Color(0xd8d2c6);
    const cForestFloor = new THREE.Color(0x2c3320);
    const tmp = new THREE.Color();
    const rng = makeRng(9001);

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.heightAt(x, z);
      pos.setY(i, h);

      const slope = this.slopeAt(x, z);
      const patch = noise2(x * 0.012, z * 0.012) * 0.5 + 0.5;
      const fine = noise2(x * 0.09, z * 0.09) * 0.5 + 0.5;

      // Meadow base, drying out on the higher ground.
      tmp.copy(cGrass).lerp(cGrassLow, clamp(0.55 - patch * 0.7, 0, 1));
      tmp.lerp(cGrassDry, smoothstep(24, 62, h) * 0.55);
      tmp.lerp(cGrassDry, fine * 0.22);

      // Steep ground turns to dirt then rock.
      tmp.lerp(cDirt, smoothstep(0.30, 0.62, slope));
      tmp.lerp(cRock, smoothstep(0.62, 1.0, slope));

      // Snow on the high, gentle shoulders of the rim.
      tmp.lerp(cSnow, smoothstep(96, 132, h) * (1 - smoothstep(0.5, 0.85, slope)));

      // Worn earth through the villages.
      const vd = this.distanceToVillage(x, z);
      if (vd < 10) {
        const t = (1 - smoothstep(-2, 10, vd)) * 0.55;
        tmp.lerp(cDirt, t * (0.6 + fine * 0.5));
      }

      // Packed dirt along the trails.
      const pd = this.pathDistance(x, z);
      if (pd < PATH_HALF + 2.4) {
        const t = 1 - smoothstep(PATH_HALF - 0.8, PATH_HALF + 2.4, pd);
        tmp.lerp(cDirt, t * 0.88);
      }

      // Deep woods floor: darker and browner than open meadow.
      const fd = forestDensity(x, z);
      if (fd > 0.01) tmp.lerp(cForestFloor, fd * 0.6);

      // Sandy margins around the ponds.
      const wl = this.waterLevelAt(x, z);
      if (wl > -1e8) {
        const t = 1 - smoothstep(wl - 0.5, wl + 1.4, h);
        tmp.lerp(cSand, 0.8 * t);
      }

      const shade = 0.92 + rng() * 0.16;
      colors[i * 3] = tmp.r * shade;
      colors[i * 3 + 1] = tmp.g * shade;
      colors[i * 3 + 2] = tmp.b * shade;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const detail = makeGroundDetail();
    const mat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: detail.color,
      normalMap: detail.normal,
    });
    mat.normalScale.set(0.55, 0.55);

    // Blend two scales of the same grain so the ground never shows a
    // repeating tile, however close you get to it.
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec3 grainFine = texture2D( map, vMapUv * 260.0 ).rgb;
        vec3 grainWide = texture2D( map, vMapUv * 41.0 ).rgb;
        diffuseColor.rgb *= mix( grainFine, grainWide, 0.5 );
        `
      );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}

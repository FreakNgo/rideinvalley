import * as THREE from 'three';
import { noise2 } from './noise.js';

/**
 * Procedural ground grain, generated once at boot.
 *
 * Two textures come out of one height field: a near-white colour multiplier
 * (so it darkens and lightens the terrain's vertex colours without shifting
 * the hue) and a matching normal map for micro-relief. Both tile seamlessly,
 * which lets the terrain shader blend two scales and hide the repeat.
 */

const SIZE = 128;

/** Value noise that wraps every `period` cells, so the tile has no seam. */
function tileNoise(u, v, period) {
  const fx = u * period;
  const fy = v * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const m = (n) => ((n % period) + period) % period;
  const a = noise2(m(ix), m(iy));
  const b = noise2(m(ix + 1), m(iy));
  const c = noise2(m(ix), m(iy + 1));
  const d = noise2(m(ix + 1), m(iy + 1));

  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

function tileFbm(u, v, basePeriod, octaves) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(u, v, period) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

export function makeGroundDetail() {
  const heights = new Float32Array(SIZE * SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      // Broad mottling, then a fine grit, then a little speckle.
      const broad = tileFbm(u, v, 3, 3);
      const grit = tileFbm(u + 0.37, v + 0.61, 11, 2);
      heights[y * SIZE + x] = broad * 0.72 + grit * 0.28;
    }
  }

  const colorData = new Uint8Array(SIZE * SIZE * 4);
  const normalData = new Uint8Array(SIZE * SIZE * 4);
  const at = (x, y) => heights[(((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)];

  // Normalise the grain so it averages exactly 1.0: it adds contrast to the
  // terrain without changing how bright the terrain is overall.
  let mean = 0;
  for (let i = 0; i < heights.length; i++) mean += 1 + heights[i] * 0.13;
  mean /= heights.length;
  const gain = 1 / mean;

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const h = heights[y * SIZE + x];

      const g = (1 + h * 0.13) * gain;
      colorData[i] = Math.min(255, Math.max(0, (g * (1 + h * 0.02)) * 255));
      colorData[i + 1] = Math.min(255, Math.max(0, g * 255));
      colorData[i + 2] = Math.min(255, Math.max(0, (g * (1 - h * 0.03)) * 255));
      colorData[i + 3] = 255;

      // Central differences on the wrapped height field.
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
      const len = Math.hypot(dx, dy, 1);
      normalData[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      normalData[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      normalData[i + 2] = (1 / len) * 0.5 * 255 + 127;
      normalData[i + 3] = 255;
    }
  }

  const color = new THREE.DataTexture(colorData, SIZE, SIZE, THREE.RGBAFormat);
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.magFilter = THREE.LinearFilter;
  color.minFilter = THREE.LinearMipmapLinearFilter;
  color.generateMipmaps = true;
  color.needsUpdate = true;

  const normal = new THREE.DataTexture(normalData, SIZE, SIZE, THREE.RGBAFormat);
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.magFilter = THREE.LinearFilter;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  // Matches the fine grain scale used in the terrain shader.
  normal.repeat.set(260, 260);
  normal.needsUpdate = true;

  return { color, normal };
}

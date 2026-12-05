import * as THREE from 'three';

/** Direction pointing *toward* the sun (low on the horizon: golden hour). */
export const SUN_DIR = new THREE.Vector3(0.72, 0.25, -0.68).normalize();

export const PALETTE = {
  sunLight: 0xffc890,
  skyFill: 0x9fb4d8,
  groundFill: 0x4a3a24,
  fog: 0xb9866a,
};

/** World is a square heightfield of WORLD_SIZE units, WORLD_SEG quads per side. */
export const WORLD_SIZE = 2400;
export const WORLD_SEG = 448;

/** Playable radius (soft wall before the mountains rim). */
export const PLAY_LIMIT = WORLD_SIZE * 0.5 - 140;

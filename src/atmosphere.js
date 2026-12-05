import * as THREE from 'three';
import { SUN_DIR } from './config.js';
import { makeRng } from './noise.js';

/**
 * Dust and pollen drifting in the low sun.
 *
 * All motion happens in the vertex shader, so the whole field costs one draw
 * call and no per-frame CPU work. The box of motes follows the player and
 * wraps around, so it always surrounds you without ever being rebuilt.
 */

const COUNT = 700;
const BOX = 70;
const HEIGHT = 15;

export function createAtmosphere(scene) {
  const rng = makeRng(7717);
  const positions = new Float32Array(COUNT * 3);
  const seeds = new Float32Array(COUNT * 3);

  for (let i = 0; i < COUNT; i++) {
    positions[i * 3] = (rng() - 0.5) * BOX;
    positions[i * 3 + 1] = rng() * HEIGHT;
    positions[i * 3 + 2] = (rng() - 0.5) * BOX;

    seeds[i * 3] = rng() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.35 + rng() * 1.1;
    seeds[i * 3 + 2] = rng();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vFade;

      void main() {
        vec3 p = position;
        float t = uTime * aSeed.y;

        // Slow lazy drift, different phase per mote.
        p.x += sin(t * 0.62 + aSeed.x) * 1.7;
        p.z += cos(t * 0.48 + aSeed.x * 1.7) * 1.7;
        p.y += sin(t * 0.83 + aSeed.x * 2.3) * 0.8;

        // Wrap inside the box so the field never runs out.
        p.x = mod(p.x + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
        p.z = mod(p.z + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
        p.y = mod(p.y, ${HEIGHT.toFixed(1)});

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        float dist = -mv.z;
        gl_PointSize = uPixelRatio * (1.6 + aSeed.z * 3.4) * (16.0 / max(dist, 1.0));

        // Fade out at the near plane and at the far edge of the box.
        vFade = smoothstep(${BOX.toFixed(1)}, 14.0, dist) * smoothstep(0.5, 3.0, dist);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vFade;

      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c);
        if (r > 0.5) discard;
        float a = smoothstep(0.5, 0.0, r) * vFade * 0.42;
        gl_FragColor = vec4(vec3(1.0, 0.87, 0.64), a);
      }
    `,
  });

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  points.renderOrder = 2;
  scene.add(points);

  return {
    points,
    uniforms,
    setPixelRatio(ratio) {
      uniforms.uPixelRatio.value = ratio;
    },
    update(time, focus) {
      uniforms.uTime.value = time;
      points.position.set(focus.x, focus.y, focus.z);
    },
    sunDir: SUN_DIR,
  };
}

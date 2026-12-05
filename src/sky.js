import * as THREE from 'three';
import { SUN_DIR } from './config.js';

/**
 * Sunset sky dome: warm horizon, deep blue zenith, a low sun with bloom,
 * and slow drifting cloud banks tinted by the light.
 */
export function createSky() {
  const uniforms = {
    uSunDir: { value: SUN_DIR.clone() },
    uTime: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vDir;
      uniform vec3 uSunDir;
      uniform float uTime;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * vnoise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;

        vec3 zenith  = vec3(0.055, 0.085, 0.20);
        vec3 mid     = vec3(0.30, 0.21, 0.32);
        vec3 horizon = vec3(1.02, 0.53, 0.27);

        float t = clamp(h, 0.0, 1.0);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.26, t));
        col = mix(col, zenith, smoothstep(0.16, 0.86, t));

        // Sun: soft corona plus a small hot disc.
        float sd = max(dot(d, uSunDir), 0.0);
        float glow = pow(sd, 5.0) * 0.45 + pow(sd, 48.0) * 1.3 + pow(sd, 700.0) * 3.8;
        col += vec3(1.0, 0.55, 0.22) * glow;
        float disc = smoothstep(0.9992, 0.9997, sd);
        col += vec3(1.0, 0.90, 0.70) * disc * 15.0;

        // Warm wash along the horizon toward the sun.
        vec3 flatD = normalize(vec3(d.x, 0.0001, d.z));
        vec3 flatS = normalize(vec3(uSunDir.x, 0.0001, uSunDir.z));
        float az = max(0.0, dot(flatD, flatS));
        float band = 1.0 - smoothstep(0.0, 0.30, abs(h));
        col += vec3(0.95, 0.38, 0.12) * pow(az, 3.0) * band * 0.75;

        // Cloud banks, drifting slowly.
        if (h > 0.004) {
          vec2 uv = d.xz / (h + 0.11);
          uv *= 0.85;
          uv.x += uTime * 0.0045;
          uv.y += uTime * 0.0012;
          float n = fbm(uv * 1.5);
          float mask = smoothstep(0.50, 0.86, n);
          float cBand = smoothstep(0.005, 0.10, h) * (1.0 - smoothstep(0.30, 0.78, h));
          float c = mask * cBand;
          vec3 cloudLit = mix(vec3(0.42, 0.24, 0.26), vec3(1.22, 0.66, 0.34), pow(sd, 1.6));
          vec3 cloudDark = vec3(0.16, 0.13, 0.19);
          vec3 cloudCol = mix(cloudDark, cloudLit, smoothstep(0.45, 0.95, n));
          col = mix(col, cloudCol, c * 0.88);
        }

        // Below the horizon: dusty haze so the terrain edge dissolves.
        col = mix(vec3(0.52, 0.35, 0.27), col, smoothstep(-0.14, 0.015, h));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2400, 40, 26), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = true;

  return {
    mesh,
    uniforms,
    update(time, camera) {
      uniforms.uTime.value = time;
      mesh.position.copy(camera.position);
    },
  };
}

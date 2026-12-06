import * as THREE from 'three';
import { SUN_DIR } from './config.js';
import { PONDS } from './terrain.js';

/**
 * Still ponds: a flat disc per basin with rippling normals, a fresnel sky
 * reflection and a sun glint. Cheap enough to keep as a handful of meshes.
 */
export function buildPonds(scene) {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIR.clone() },
    uCam: { value: new THREE.Vector3() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: false,
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vWorld;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCam;

      void main() {
        vec2 p = vWorld.xz;

        // Three crossing ripples for a gentle, non-repeating surface.
        float t = uTime;
        float dx = cos(p.x * 0.55 + t * 0.80) * 0.55 * 0.05
                 + cos((p.x + p.y) * 0.37 + t * 0.50) * 0.37 * 0.045;
        float dz = cos(p.y * 0.61 - t * 0.65) * 0.61 * 0.05
                 + cos((p.x + p.y) * 0.37 + t * 0.50) * 0.37 * 0.045;

        vec3 n = normalize(vec3(-dx, 1.0, -dz));
        vec3 V = normalize(uCam - vWorld);
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);

        float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
        float r = length(vUv - 0.5) * 2.0;

        vec3 deep = vec3(0.035, 0.075, 0.085);
        vec3 shallow = vec3(0.13, 0.19, 0.15);
        vec3 skyTint = vec3(0.95, 0.62, 0.40);

        vec3 col = mix(deep, shallow, smoothstep(0.55, 1.0, r));
        col = mix(col, skyTint, clamp(fres * 0.9, 0.0, 1.0));

        // Sun glint.
        float spec = pow(max(dot(n, H), 0.0), 220.0);
        col += vec3(1.0, 0.78, 0.5) * spec * 4.0;

        // A little ambient sky so the water never reads as a black hole.
        col += vec3(0.05, 0.06, 0.08);

        // Wet sand and a broken foam line where the water meets the bank.
        float wob = sin(p.x * 2.9 + t * 1.3) * sin(p.y * 2.4 - t * 1.05);
        float foam = smoothstep(0.87, 0.99, r + wob * 0.022);
        col = mix(col, vec3(0.66, 0.60, 0.48), foam * 0.42);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const meshes = [];
  for (const p of PONDS) {
    const geo = new THREE.CircleGeometry(p.r * 1.04, 56);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(p.x, p.level, p.z);
    mesh.renderOrder = 1;
    scene.add(mesh);
    meshes.push(mesh);
  }

  return {
    meshes,
    update(time, camera) {
      uniforms.uTime.value = time;
      uniforms.uCam.value.copy(camera.position);
    },
  };
}

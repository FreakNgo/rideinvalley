import * as THREE from 'three';
import { SUN_DIR, PALETTE, PLAY_LIMIT } from './config.js';
import { Terrain } from './terrain.js';
import { createSky } from './sky.js';
import { Grass } from './grass.js';
import { buildScenery } from './scenery.js';
import { buildPonds } from './water.js';
import { createAtmosphere } from './atmosphere.js';
import { Character } from './character.js';
import { Rider } from './rider.js';
import { Horse, PrimitiveHorse } from './horse.js';
import { clamp, damp, lerp } from './noise.js';
import './style.css';

/* ------------------------------------------------------------------ */
/*  Renderer / scene — cheap, runs immediately                         */
/* ------------------------------------------------------------------ */

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.26;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(PALETTE.fog, 0.0011);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 3200);
camera.position.set(0, 6, 12);

const sun = new THREE.DirectionalLight(PALETTE.sunLight, 7.0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 300;
sun.shadow.camera.left = -68;
sun.shadow.camera.right = 68;
sun.shadow.camera.top = 68;
sun.shadow.camera.bottom = -68;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
scene.add(sun);
scene.add(sun.target);

// Keep the fill low so the sun, not the ambient, does the lighting.
scene.add(new THREE.HemisphereLight(0xa8c2e8, 0x4a3a24, 0.62));
scene.add(new THREE.AmbientLight(0x6a5a4a, 0.2));

/* ------------------------------------------------------------------ */
/*  World (filled in by boot)                                          */
/* ------------------------------------------------------------------ */

let terrain = null;
let grass = null;
let scenery = null;
let sky = null;
let water = null;
let atmosphere = null;
let player = null;
let horse = null;
let ready = false;
let started = false;

const PLAYER_RADIUS = 0.42;
const HORSE_RADIUS = 0.85;

// Camera orbit
let camYaw = Math.atan2(-SUN_DIR.x, -SUN_DIR.z);
let camPitch = 0.22;
let camDist = 7.2;
let lookHold = 0; // seconds during which auto-follow stays off after a drag
const camTarget = new THREE.Vector3();

const playerState = {
  vel: new THREE.Vector3(),
  heading: Math.atan2(-SUN_DIR.x, -SUN_DIR.z),
  vy: 0,
  grounded: true,
  mounted: false,
};

const horseState = {
  heading: Math.atan2(-SUN_DIR.x, -SUN_DIR.z) + 0.5,
  speed: 0,
  turnRate: 0,
  pitch: 0,
  roll: 0,
};

/* ------------------------------------------------------------------ */
/*  Input                                                              */
/* ------------------------------------------------------------------ */

const keys = new Set();
const KEYMAP = {
  KeyW: 'fwd', ArrowUp: 'fwd',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'run', ShiftRight: 'run',
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  if (keys.has(e.code)) return;
  keys.add(e.code);
  if (!ready || !started) return;
  if (e.code === 'KeyE') toggleMount();
  if (e.code === 'Space' && !playerState.mounted && playerState.grounded) {
    playerState.vy = 5.4;
    playerState.grounded = false;
  }
});

window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const held = (name) => {
  for (const code in KEYMAP) {
    if (KEYMAP[code] === name && keys.has(code)) return true;
  }
  return false;
};

let dragging = false;
let lastX = 0;
let lastY = 0;
const LOCK_SENS = 0.0022;

const isLocked = () => document.pointerLockElement === canvas;

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (!started) return;
  if (!isLocked() && canvas.requestPointerLock) {
    // Sandboxed iframes without pointer-lock permission may reject or throw;
    // the drag fallback below still works in that case.
    try {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) {
      /* fall back to dragging */
    }
  }
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  lookHold = 2.5;
});

canvas.addEventListener('pointermove', (e) => {
  // Pointer locked: the cursor is captured and only relative motion arrives.
  if (isLocked()) {
    camYaw -= (e.movementX || 0) * LOCK_SENS;
    camPitch = clamp(camPitch + (e.movementY || 0) * LOCK_SENS, -0.16, 1.05);
    lookHold = 2.5;
    return;
  }

  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  camYaw -= dx * 0.0042;
  camPitch = clamp(camPitch + dy * 0.0032, -0.16, 1.05);
  lookHold = 2.5;
});

const endDrag = () => {
  dragging = false;
  lookHold = 2.5;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

document.addEventListener('pointerlockchange', () => {
  if (!isLocked()) dragging = false;
  const hint = document.getElementById('look-hint');
  if (hint) hint.style.opacity = isLocked() ? '0' : '1';
});
document.addEventListener('pointerlockerror', () => {
  const hint = document.getElementById('look-hint');
  if (hint) hint.style.opacity = '1';
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (!started) return;
    camDist = clamp(camDist * (1 + Math.sign(e.deltaY) * 0.1), 3.2, 16);
  },
  { passive: false }
);

/* ------------------------------------------------------------------ */
/*  Mount / dismount                                                   */
/* ------------------------------------------------------------------ */

const promptEl = document.getElementById('prompt');
const gaitEl = document.getElementById('gait');

// Where the rider's root goes inside horse.body: the saddle seat, less the
// rider's own hip height.
function seatOffset() {
  const seat = horse.seatPoint || new THREE.Vector3(0, 1.685, 0);
  const hip = player.hipHeight || 0.9;
  return new THREE.Vector3(seat.x, seat.y - hip, seat.z);
}

function toggleMount() {
  if (!ready) return;

  if (playerState.mounted) {
    const side = new THREE.Vector3(Math.cos(horseState.heading), 0, -Math.sin(horseState.heading));
    const p = horse.root.position.clone().addScaledVector(side, -1.6);
    p.y = terrain.heightAt(p.x, p.z);
    player.root.position.copy(p);
    scene.add(player.root);
    scenery.collision.resolve(player.root.position, PLAYER_RADIUS);
    player.root.position.y = terrain.heightAt(player.root.position.x, player.root.position.z);
    playerState.mounted = false;
    playerState.heading = horseState.heading;
    player.root.rotation.y = playerState.heading;
    playerState.vel.set(0, 0, 0);
    horseState.speed = 0;
    player.setRiding(0, 0.016);
  } else {
    const d = player.root.position.distanceTo(horse.root.position);
    if (d > 3.4) return;
    horse.body.add(player.root);
    player.root.position.copy(seatOffset());
    player.root.rotation.set(0, 0, 0);
    playerState.mounted = true;
    playerState.vel.set(0, 0, 0);
    playerState.vy = 0;
    playerState.grounded = true;
    player.setRiding(1, 0.016);
    lookHold = 0;
    gaitEl.classList.remove('hidden');
  }
  promptEl.classList.add('hidden');
}

/* ------------------------------------------------------------------ */
/*  Update                                                             */
/* ------------------------------------------------------------------ */

const tmpDir = new THREE.Vector3();
const tmpFwd = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
const tmpVec = new THREE.Vector3();

function cameraBasis() {
  tmpFwd.set(-Math.sin(camYaw), 0, -Math.cos(camYaw)).normalize();
  tmpRight.set(Math.cos(camYaw), 0, -Math.sin(camYaw)).normalize();
}

function updatePlayer(dt) {
  cameraBasis();
  const move = tmpDir.set(0, 0, 0);
  if (held('fwd')) move.add(tmpFwd);
  if (held('back')) move.sub(tmpFwd);
  if (held('right')) move.add(tmpRight);
  if (held('left')) move.sub(tmpRight);

  const moving = move.lengthSq() > 0.0001;
  if (moving) move.normalize();

  const slope = terrain.slopeAt(player.root.position.x, player.root.position.z);
  const baseSpeed = held('run') ? 6.2 : 2.45;
  const speedTarget = baseSpeed * (1 - Math.min(0.55, slope * 0.85));

  const desired = tmpVec.copy(move).multiplyScalar(moving ? speedTarget : 0);
  playerState.vel.x += (desired.x - playerState.vel.x) * damp(moving ? 12 : 18, dt);
  playerState.vel.z += (desired.z - playerState.vel.z) * damp(moving ? 12 : 18, dt);

  const pos = player.root.position;
  pos.x += playerState.vel.x * dt;
  pos.z += playerState.vel.z * dt;

  // Solid world: slide along house walls, fences and tree trunks.
  if (scenery.collision.resolve(pos, PLAYER_RADIUS)) {
    playerState.vel.multiplyScalar(0.75);
  }

  const r = Math.hypot(pos.x, pos.z);
  if (r > PLAY_LIMIT) {
    const s = PLAY_LIMIT / r;
    pos.x *= s;
    pos.z *= s;
  }

  const groundY = terrain.heightAt(pos.x, pos.z);

  if (!playerState.grounded) {
    playerState.vy -= 20 * dt;
    pos.y += playerState.vy * dt;
    if (pos.y <= groundY) {
      pos.y = groundY;
      playerState.vy = 0;
      playerState.grounded = true;
    }
  } else {
    pos.y += (groundY - pos.y) * damp(18, dt);
  }

  const speed = Math.hypot(playerState.vel.x, playerState.vel.z);
  if (speed > 0.15) {
    const target = Math.atan2(playerState.vel.x, playerState.vel.z);
    let diff = target - playerState.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    playerState.heading += diff * damp(14, dt);
  }
  player.root.rotation.y = playerState.heading;

  // Ease out of the seated pose; without this the rider keeps the saddle
  // stance after dismounting.
  player.setRiding(0, dt);
  player.update(dt, speed, playerState.grounded, playerState.vy);

  if (!playerState.mounted) {
    horse.update(dt, 0, 0, false);
  }
}

function updateHorseRiding(dt) {
  const st = horseState;
  const pos = horse.root.position;

  let throttle = 0;
  if (held('fwd')) throttle = 1;
  else if (held('back')) throttle = -1;

  const galloping = held('run');
  const maxFwd = galloping ? 14.5 : 6.4;
  const accel = throttle > 0 ? (galloping ? 5.6 : 4.4) : 6.5;

  if (throttle > 0) {
    st.speed += accel * dt * (1 - st.speed / maxFwd);
  } else if (throttle < 0) {
    if (st.speed > 0.4) st.speed -= 9 * dt;
    else st.speed = Math.max(-2.2, st.speed - 2.2 * dt);
  } else {
    st.speed -= Math.sign(st.speed) * Math.min(Math.abs(st.speed), 3.0 * dt);
    if (Math.abs(st.speed) < 0.06) st.speed = 0;
  }
  st.speed = clamp(st.speed, -2.2, maxFwd);

  let steer = 0;
  if (held('left')) steer += 1;
  if (held('right')) steer -= 1;
  const steerAuthority = lerp(2.1, 0.9, Math.min(1, Math.abs(st.speed) / 12));
  const targetTurn = steer * steerAuthority * (Math.abs(st.speed) > 0.2 ? 1 : 0.45);
  st.turnRate += (targetTurn - st.turnRate) * damp(8, dt);
  st.heading += st.turnRate * dt;

  const fx = Math.sin(st.heading);
  const fz = Math.cos(st.heading);
  pos.x += fx * st.speed * dt;
  pos.z += fz * st.speed * dt;

  if (scenery.collision.resolve(pos, HORSE_RADIUS)) {
    st.speed *= 0.72;
  }

  const r = Math.hypot(pos.x, pos.z);
  if (r > PLAY_LIMIT) {
    const s = PLAY_LIMIT / r;
    pos.x *= s;
    pos.z *= s;
    st.speed *= 0.9;
  }

  const rx = Math.cos(st.heading);
  const rz = -Math.sin(st.heading);
  const reach = 0.95;
  const halfW = 0.5;

  const hf = terrain.heightAt(pos.x + fx * reach, pos.z + fz * reach);
  const hb = terrain.heightAt(pos.x - fx * reach, pos.z - fz * reach);
  const hr = terrain.heightAt(pos.x + rx * halfW, pos.z + rz * halfW);
  const hl = terrain.heightAt(pos.x - rx * halfW, pos.z - rz * halfW);

  const targetY = (hf + hb + hr + hl) * 0.25;
  pos.y += (targetY - pos.y) * damp(16, dt);

  const targetPitch = clamp(-Math.atan2(hf - hb, reach * 2), -0.5, 0.5);
  const targetRoll = clamp(Math.atan2(hr - hl, halfW * 2), -0.35, 0.35);
  st.pitch += (targetPitch - st.pitch) * damp(9, dt);
  st.roll += (targetRoll - st.roll) * damp(9, dt);

  horse.root.rotation.y = st.heading;
  horse.root.rotation.x = st.pitch;
  horse.root.rotation.z = st.roll;

  horse.update(dt, st.speed, st.turnRate, true);

  player.root.position.copy(seatOffset());
  player.root.rotation.set(0, 0, 0);
  player.setRiding(1, dt);
  player.update(dt, 0, true, 0);
}

function updateCamera(dt) {
  if (lookHold > 0) lookHold -= dt;

  // Ease the camera behind whatever you're controlling — the big usability win.
  const travelSpeed = playerState.mounted
    ? Math.abs(horseState.speed)
    : Math.hypot(playerState.vel.x, playerState.vel.z);

  if (!dragging && lookHold <= 0 && travelSpeed > 1.2) {
    const wanted = (playerState.mounted ? horseState.heading : playerState.heading) + Math.PI;
    let diff = wanted - camYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    camYaw += diff * damp(playerState.mounted ? 1.9 : 1.3, dt);
  }

  const target = tmpVec.set(0, 0, 0);
  if (playerState.mounted) {
    target.copy(horse.root.position).add(tmpDir.set(0, 2.15, 0));
  } else {
    target.copy(player.root.position).add(tmpDir.set(0, 1.45, 0));
  }

  camTarget.lerp(target, damp(11, dt));

  const dist = camDist * (playerState.mounted ? 1.28 : 1);
  const cp = Math.cos(camPitch);
  const desiredX = camTarget.x + Math.sin(camYaw) * cp * dist;
  const desiredZ = camTarget.z + Math.cos(camYaw) * cp * dist;
  let desiredY = camTarget.y + Math.sin(camPitch) * dist + 0.4;

  const groundAtCam = terrain.heightAt(desiredX, desiredZ) + 1.1;
  if (desiredY < groundAtCam) desiredY = groundAtCam;

  // Never let the camera sink under a pond surface.
  const waterAtCam = terrain.waterLevelAt(desiredX, desiredZ);
  if (waterAtCam > -1e8 && desiredY < waterAtCam + 0.55) desiredY = waterAtCam + 0.55;

  camera.position.set(desiredX, desiredY, desiredZ);
  camera.lookAt(camTarget);
}

/* ------------------------------------------------------------------ */
/*  Home screen                                                        */
/* ------------------------------------------------------------------ */

const homeEl = document.getElementById('home');
const panels = {
  controls: document.getElementById('panel-controls'),
  about: document.getElementById('panel-about'),
};

function closePanels() {
  for (const key in panels) panels[key].classList.remove('open');
}

// Slow drift around the spawn point while the menu is up.
function updateTitleCamera(dt) {
  const focus = player.root.position;
  const t = elapsed * 0.045;
  const radius = 15.5;
  const px = focus.x + Math.sin(t) * radius;
  const pz = focus.z + Math.cos(t) * radius;
  let py = focus.y + 4.7 + Math.sin(t * 0.7) * 0.55;

  const groundAtCam = terrain.heightAt(px, pz) + 1.6;
  if (py < groundAtCam) py = groundAtCam;

  camera.position.lerp(tmpVec.set(px, py, pz), damp(2.2, dt));
  camTarget.lerp(tmpVec.set(focus.x, focus.y + 2.7, focus.z), damp(2.2, dt));
  camera.lookAt(camTarget);
}

function startGame() {
  if (started || !ready) return;
  started = true;
  keys.clear();
  closePanels();

  document.body.classList.remove('home-open');
  homeEl.classList.add('leaving');
  setTimeout(() => homeEl.remove(), 1200);

  // The click is a user gesture, so the mouse can lock right away.
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (err) {
    /* drag-to-look still works */
  }

  clock.getDelta();
  setTimeout(() => {
    keysEl.style.opacity = '0.55';
  }, 12000);
}

if (homeEl) {
  homeEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'start') startGame();
    else if (action === 'close') closePanels();
    else if (panels[action]) {
      closePanels();
      panels[action].classList.add('open');
    }
  });
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !started) closePanels();
});

/* ------------------------------------------------------------------ */
/*  HUD + adaptive quality                                             */
/* ------------------------------------------------------------------ */

const keysEl = document.getElementById('keys');

let lastGait = '';
function updateHud() {
  if (!playerState.mounted) {
    gaitEl.classList.add('hidden');
    const d = player.root.position.distanceTo(horse.root.position);
    if (d < 3.4) promptEl.classList.remove('hidden');
    else promptEl.classList.add('hidden');
    return;
  }

  promptEl.classList.add('hidden');
  const s = Math.abs(horseState.speed);
  let gait = 'Idle';
  if (s > 0.25) gait = 'Walk';
  if (s > 3.2) gait = 'Trot';
  if (s > 7.0) gait = 'Canter';
  if (s > 10.5) gait = 'Gallop';
  if (gait !== lastGait) {
    gaitEl.textContent = gait;
    lastGait = gait;
  }
}

let qualityLevel = 0;
let perfTime = 0;
let perfFrames = 0;

function checkPerformance(dt) {
  if (qualityLevel >= 2) return;
  perfTime += dt;
  perfFrames++;
  if (perfTime < 3) return;

  const fps = perfFrames / perfTime;
  perfTime = 0;
  perfFrames = 0;

  if (fps >= 34) return;

  qualityLevel++;
  if (qualityLevel === 1) {
    // Thin the meadow and drop to 1x pixels first.
    grass.setDensity(0.55);
    renderer.setPixelRatio(1);
    renderer.setSize(window.innerWidth, window.innerHeight);
  } else {
    grass.setDensity(0.3);
    sun.castShadow = false;
  }
}

/* ------------------------------------------------------------------ */
/*  Loop                                                               */
/* ------------------------------------------------------------------ */

const clock = new THREE.Clock();
let elapsed = 0;

function frame() {
  requestAnimationFrame(frame);

  let dt = clock.getDelta();
  if (dt > 0.05) dt = 0.05;
  elapsed += dt;

  if (started) {
    if (playerState.mounted) updateHorseRiding(dt);
    else updatePlayer(dt);

    updateCamera(dt);
    updateHud();
  } else {
    updateTitleCamera(dt);
  }

  const focus = playerState.mounted ? horse.root.position : player.root.position;
  sun.target.position.copy(focus);
  sun.position.copy(focus).addScaledVector(SUN_DIR, 120);
  sun.target.updateMatrixWorld();

  sky.update(elapsed, camera);
  water.update(elapsed, camera);
  atmosphere.update(elapsed, focus);
  grass.setPush(playerState.mounted ? horse.root.position : player.root.position, horse.root.position);
  grass.update(elapsed, focus);
  scenery.update(dt);

  renderer.render(scene, camera);
  checkPerformance(dt);
}

/* ------------------------------------------------------------------ */
/*  Staged boot — paint early, build in slices                          */
/* ------------------------------------------------------------------ */

const statusEl = document.getElementById('loader-status');
const loaderEl = document.getElementById('loader');

const paint = () =>
  new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 140);
  });
const say = (text) => {
  if (statusEl) statusEl.textContent = text;
};

async function boot() {
  say('Shaping the land…');
  await paint();

  terrain = new Terrain();
  scene.add(terrain.mesh);

  // Sharpen the ground grain at grazing angles, where it is most visible.
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const groundMat = terrain.mesh.material;
  if (groundMat.map) groundMat.map.anisotropy = maxAniso;
  if (groundMat.normalMap) groundMat.normalMap.anisotropy = maxAniso;

  sky = createSky();
  scene.add(sky.mesh);

  water = buildPonds(scene);

  atmosphere = createAtmosphere(scene);
  atmosphere.setPixelRatio(renderer.getPixelRatio());

  await paint();
  renderer.render(scene, camera);

  say('Raising the villages…');
  await paint();
  scenery = buildScenery(scene, terrain);

  say('Waking the horse…');
  await paint();

  // The GLB rider is the real model; the primitive one is the fallback if
  // the file cannot be fetched.
  try {
    player = await Rider.load(`${import.meta.env.BASE_URL}models/lancer-rider.glb`);
  } catch (err) {
    console.warn('Rider model did not load, using the built-in one.', err);
    player = new Character();
  }
  scene.add(player.root);

  horse = null;
  try {
    horse = await Horse.load(`${import.meta.env.BASE_URL}models/saddled-horse.glb`);
  } catch (err) {
    console.warn('Horse model did not load, using the built-in one.', err);
    horse = new PrimitiveHorse();
  }
  scene.add(horse.root);

  const spawn = new THREE.Vector3(10, 0, -18);
  spawn.y = terrain.heightAt(spawn.x, spawn.z);
  player.root.position.copy(spawn);
  player.root.rotation.y = playerState.heading;

  const horsePos = new THREE.Vector3(16, 0, -24);
  horsePos.y = terrain.heightAt(horsePos.x, horsePos.z);
  horse.root.position.copy(horsePos);

  camTarget.copy(spawn).add(new THREE.Vector3(0, 1.45, 0));

  say('Sowing the meadow…');
  await paint();

  grass = new Grass(scene, terrain);
  grass.update(0, spawn);
  await paint();

  say('Warming the light…');
  await paint();
  renderer.compile(scene, camera);

  updateCamera(0.016);
  renderer.render(scene, camera);

  ready = true;
  clock.getDelta();
  frame();

  loaderEl.classList.add('done');
  setTimeout(() => loaderEl.remove(), 1200);

  homeEl.classList.add('ready');

  window.__world = { scene, camera, renderer, terrain, player, horse, scenery, grass, atmosphere };
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (atmosphere) atmosphere.setPixelRatio(renderer.getPixelRatio());
});

boot().catch((err) => {
  console.error(err);
  say('Could not start — ' + (err && err.message ? err.message : 'unknown error'));
});

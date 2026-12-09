import * as THREE from 'three';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { buildWorld, LAYOUT, PARKED_HALF } from './world.js';
import { loadAtmosphere, createSky, hazeUniforms, patchHaze } from './atmosphere.js';
import { createPost } from './post.js';
import { CameraRig } from './controls.js';
import { initLoaders } from './materials.js';
import { createTrees, leafUniforms } from './trees.js';
import { createLife, createPlayerVisual } from './life.js';
import { loadProps } from './props.js';
import { loadCharacter, Avatar } from './characters.js';
import { loadCrowd } from './crowd.js';
import { createCattle } from './cattle.js';
import { createDust } from './fx.js';
import { createHUD, createMarker } from './hud.js';
import { loadVehicles } from './vehicles.js';
import { createDriving } from './drive.js';
import { createMissions } from './missions.js';
import { buildTunnels, TUNNEL } from './tunnels.js';
import { buildEdges } from './edges.js';
import { createAudio } from './audio.js';
import { releaseCanvases } from './lowmem.js';
import { loadSave, writeSave, clearSave } from './save.js';
import { createPause } from './pause.js';
import { createPolice } from './police.js';
import { createMelee } from './melee.js';
import { createKeymap, ACTIONS } from './keys.js';
import { createTouch, touchText, isTouchDevice } from './touch.js';
import { createGhost } from './ghost.js';
import { createRiver } from './river.js';
import { createTrainFolk } from './trainfolk.js';
import { createBlood, VOMIT } from './blood.js';
import { createWorldMap } from './worldmap.js';
import { RIVER, groundAt } from './world.js';
import { armIK } from './ik.js';

// ---------- tunable look (defaults = current best match to the reference mood) ----------
const params = {
  exposure: 0.72,       // 2026-12-07: 0.9 -> 0.72 with the haze/sky/sun cuts below (was too bright; METHODS §26)
  sunIntensity: 3.2,
  sunColor: '#ffc994',
  sunOffsetDeg: -50,    // sun azimuth relative to the street's far end (+ = right, over the tracks)
  sunElevDeg: 14,       // light elevation (shadow length); the haze glow follows the HDRI sun
  envIntensity: 0.4,
  skyIntensity: 0.7,
  fogDensity: 0.0045,
  fogFalloff: 0.09,
  fogBase: 0.0006,
  fogColor: '#c9a98a',
  sunFogColor: '#ffb46a',
  mieExp: 6,
  mieStrength: 0.3,
  fogIntensity: 0.38,
  godRays: 0.25,
  dust: 1.0,
  bloomStrength: 0.2,
  bloomThreshold: 1.1,
  aoIntensity: 1.0,
  saturation: 0.95,
  contrast: 1.12,
  vignette: 0.35,
  trainSpeed: 9,
  trainRunning: true,
};

// loading stages on the loading screen (§84): on a phone that never gets past loading, the last stage shown
// (with index.html's error catcher) says where it stopped
const stage = (txt) => { const el = document.getElementById('loading'); if (el && !el.dataset.err) el.firstChild.textContent = `불러오는 중… ${txt}`; };
stage('그래픽 준비');
// a phone keeps less on the GPU (§84): no preserved drawing buffer (only test screenshots need it) and no MSAA
// on the half-float scene target (post.js)
const PHONE = isTouchDevice();
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: !PHONE });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
initLoaders(renderer);
stage('탈것');
await loadVehicles(); // procedural GLB vehicles (METHODS §20); world.js/life.js fall back to primitives if absent

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xffffff, 0.01); // enables USE_FOG; colour/density come from hazeUniforms
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 2500);

const { world, train, treeSpots, cowSpots, parked, solids } = buildWorld();
const tunnels = buildTunnels(world);                // a hill and a portal at each end of the line (§69)
const edges = buildEdges(world);                    // fences, walls, float lines on every limit you can't cross (§71)
scene.add(world);
world.add(camera);
world.add(createTrees(treeSpots));

// ---------- sky, sun, cascaded shadows ----------
stage('하늘');
const atmo = await loadAtmosphere(renderer, '/hdri/plains_sunset_2k.hdr');
scene.environment = atmo.envTex;
const sky = createSky(atmo.hdrTex);
scene.add(sky);
console.log('[hero] HDRI sun elevation', atmo.sun.elevationDeg.toFixed(1), 'deg');
hazeUniforms.uSunDir.value.copy(atmo.sun.dir);
const sunDir = new THREE.Vector3();
function updateSunDir() {
  const d = atmo.sun.dir;
  const az = Math.atan2(d.x, d.z);
  const el = THREE.MathUtils.degToRad(params.sunElevDeg);
  sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}
function orientWorld() {
  // Rotate the street so the HDRI sun sits at sunOffsetDeg to the right of the street's far end (-z).
  const azW = Math.atan2(atmo.sun.dir.x, atmo.sun.dir.z);
  const a = THREE.MathUtils.degToRad(params.sunOffsetDeg);
  world.rotation.y = azW - Math.atan2(Math.sin(a), -Math.cos(a));
  world.updateMatrixWorld(true);
}
updateSunDir();
const csm = new CSM({
  maxFar: 260, cascades: 3, mode: 'practical', parent: scene, shadowMapSize: 2048,
  lightDirection: sunDir.clone().negate(), camera, lightIntensity: params.sunIntensity, lightMargin: 120, lightFar: 800,
});
csm.fade = true;
for (const l of csm.lights) { l.shadow.bias = -0.0002; l.shadow.normalBias = 0.04; }

const setupMaterial = (m) => {
  if (!m || m.userData.csmDone || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) return;
  m.userData.csmDone = true;
  csm.setupMaterial(m);
  patchHaze(m);
};

// ---------- life, props, effects ----------
const obstacles = [{ x: 1.0, z: 30 }, { x: -3.0, z: 8 }, { x: 2.6, z: -20 }, { x: 0.5, z: -70 }, { x: -3.1, z: 18 }, { x: -2.6, z: -34 }, { x: 3.1, z: -58 }];
stage('사람들');
const crowd = await loadCrowd({ crowd_m1: 115, crowd_m2: 105, crowd_m3: 105, crowd_f1: 36, crowd_f2: 31, crowd_f3: 51, crowd_f4: 51 }, setupMaterial, { crowd_m2: ['idle', 'walk', 'run', 'baton'] });   // the constable's right fist round his lathi (§42), and his swing (§76)
const life = createLife(world, LAYOUT, obstacles, crowd, parked);
const trainFolk = createTrainFolk(train, crowd);   // the people on the train: crowd bodies from what is left after the street's (§80)
stage('소');
const cattle = await createCattle(world, cowSpots, obstacles, setupMaterial);
life.cows = cattle.cows;   // walkers step round cows (§53)
// player: MPFB skinned character (falls back to the instanced capsule person if the GLB is missing)
let avatar = null, playerVisual = null;
stage('주인공');
try { avatar = new Avatar(await loadCharacter('player_m', setupMaterial)); }
catch (e) { console.warn('player GLB failed, using capsule', e); playerVisual = createPlayerVisual(life.crowdMaterial); }
const rig = new CameraRig(camera, renderer.domElement, world, avatar ? avatar.root : playerVisual.mesh);
rig.solids = solids.concat(edges.solids);   // shop / kiosk / prop footprints the player can't walk through (METHODS §35), edge walls (§71)
rig.zMax = LAYOUT.northEnd;                  // the north hill's foot (§71)
// parked vehicles block walking where they stand now: they can be stolen, driven off and left elsewhere (§35.2)
{
  const dyn = [];
  rig.dynamicSolids = () => {
    dyn.length = 0;
    for (const v of life.vehicles) {
      if (!v.parked || v.driven || !PARKED_HALF[v.kind]) continue;
      const [hw, hl] = PARKED_HALF[v.kind];
      dyn.push({ px: v.x, pz: v.z, c: Math.cos(v.yaw), s: Math.sin(v.yaw), x0: -hw, x1: hw, z0: -hl, z1: hl });
    }
    // cows (§53): you used to walk straight through them. Three circles along the body (chest, belly, rump,
    // r 0.36 m at ±0.55 m along its heading) follow a wandering or mission-led cow, so you slip round its flank
    // instead of snagging on a box corner.
    for (const c of cattle.cows) {
      const p = c.root.position, hx = Math.sin(c.root.rotation.y), hz = Math.cos(c.root.rotation.y), s = c.root.scale.x;
      for (const k of [-0.55, 0, 0.55]) dyn.push({ px: p.x + hx * k * s, pz: p.z + hz * k * s, r: 0.36 * s });
    }
    return dyn;
  };
}
// §45: no free camera any more: the game starts on foot, looking up the street the way preset 1 did
rig.setPreset(1); rig.toggleMode(); rig.player.position.set(-1, 0, 38);
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyV' || e.repeat || pause.open || worldmap.open) return;
  hud.toast(`카메라: ${rig.cycleView()}`, 1.2);
});
// mouse look (METHODS §39): no lock while a menu is open; losing the lock with Esc (the browser eats that key
// press) opens the pause menu, as Esc does without the lock
rig.noLock = () => pause.open || worldmap.open;
rig.onLockRefused = () => hud.toast(rig.lockBlocked
  ? '이 창(앱 안 브라우저)은 마우스 가두기를 막아요 — 마우스 이동으로 시점, 가장자리에서 계속 회전. 크롬에서 열면 마우스가 잠깁니다'
  : '이 창은 마우스 잠금을 막아요 — 마우스 이동으로 시점, 화면 가장자리에서 계속 회전', 5);

document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && rig.mode === 'third' && !pause.open && !worldmap.open) pause.set(true);
});
stage('소품');
const propCount = await loadProps(world, LAYOUT, setupMaterial);
const dust = createDust();
scene.add(dust);

const markerA = createMarker('#f2a23a');
const markerB = createMarker('#4fc3f7');
world.add(markerA, markerB);

scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(setupMaterial); });
const post = createPost(renderer, scene, camera, { samples: PHONE ? 0 : 4 });
// GTAO renders its depth/normal prepass with an override material that knows nothing about our
// texture-skinned instancing (people would be stamped in bind pose), so hide the crowd for that pass.
// Sprites ("!" over quest givers, hearts) have the same problem: the override ignores their alpha, so
// each would occlude as a full square and leave a black box in the AO (§66). They go too.
{
  const gtaoRender = post.gtao.render.bind(post.gtao);
  const crowdMeshes = Object.values(crowd).map((V) => V.mesh);
  const flat = () => { try { return [...crowdMeshes, ...tunnels.veils, ...hearts, ...missions.jobs.map((J) => J.bang)]; } catch { return [...crowdMeshes, ...tunnels.veils]; } };   // before those exist (warm-up render); tunnel veils (§69) too
  post.gtao.render = (...a) => {
    const hide = flat().filter((m) => m.visible);
    for (const m of hide) m.visible = false;
    gtaoRender(...a);
    for (const m of hide) m.visible = true;
  };
}

let brightness = 1;   // player setting (pause menu), multiplies the tuned exposure
function applyParams() {
  renderer.toneMappingExposure = params.exposure * brightness;
  for (const l of csm.lights) { l.intensity = params.sunIntensity; l.color.set(params.sunColor); }
  scene.environmentIntensity = params.envIntensity;
  sky.material.uniforms.uSkyIntensity.value = params.skyIntensity;
  hazeUniforms.uFogDensity.value = params.fogDensity;
  hazeUniforms.uFogHeightFalloff.value = params.fogFalloff;
  hazeUniforms.uFogBase.value = params.fogBase;
  hazeUniforms.uFogColor.value.set(params.fogColor);
  hazeUniforms.uSunFogColor.value.set(params.sunFogColor);
  hazeUniforms.uMieExp.value = params.mieExp;
  hazeUniforms.uMieStrength.value = params.mieStrength;
  hazeUniforms.uFogIntensity.value = params.fogIntensity;
  post.bloom.strength = params.bloomStrength;
  post.bloom.threshold = params.bloomThreshold;
  post.gtao.blendIntensity = params.aoIntensity;
  post.godrays.uniforms.uIntensity.value = params.godRays;
  dust.material.uniforms.uIntensity.value = params.dust;
  post.grade.uniforms.uSaturation.value = params.saturation;
  post.grade.uniforms.uContrast.value = params.contrast;
  post.grade.uniforms.uVignette.value = params.vignette;
  updateSunDir();
  orientWorld();
  dust.material.uniforms.uSunDir.value.copy(atmo.sun.dir);
}
applyParams();

// ---------- tuning GUI ----------
const gui = new GUI({ title: 'Look tuning (H)' });
gui.close();
Object.assign(gui.domElement.style, { top: 'auto', bottom: '64px' });
const fL = gui.addFolder('Light');
fL.add(params, 'exposure', 0.2, 3, 0.01);
fL.add(params, 'sunIntensity', 0, 10, 0.05);
fL.addColor(params, 'sunColor');
fL.add(params, 'sunOffsetDeg', -180, 180, 1);
fL.add(params, 'sunElevDeg', 2, 60, 0.5);
fL.add(params, 'envIntensity', 0, 2, 0.01);
fL.add(params, 'skyIntensity', 0, 4, 0.01);
const fF = gui.addFolder('Haze');
fF.add(params, 'fogDensity', 0, 0.06, 0.0005);
fF.add(params, 'fogFalloff', 0.005, 0.5, 0.005);
fF.add(params, 'fogBase', 0, 0.01, 0.0001);
fF.addColor(params, 'fogColor');
fF.addColor(params, 'sunFogColor');
fF.add(params, 'mieExp', 1, 32, 0.5);
fF.add(params, 'mieStrength', 0, 5, 0.05);
fF.add(params, 'fogIntensity', 0, 3, 0.01);
fF.add(params, 'godRays', 0, 2, 0.01);
fF.add(params, 'dust', 0, 4, 0.05);
const fP = gui.addFolder('Post');
fP.add(params, 'bloomStrength', 0, 2, 0.01);
fP.add(params, 'bloomThreshold', 0, 5, 0.05);
fP.add(params, 'aoIntensity', 0, 2, 0.01);
fP.add(params, 'saturation', 0, 2, 0.01);
fP.add(params, 'contrast', 0.5, 1.5, 0.01);
fP.add(params, 'vignette', 0, 1, 0.01);
const fT = gui.addFolder('Train');
fT.add(params, 'trainSpeed', 0, 25, 0.5);
fT.add(params, 'trainRunning');
gui.onChange(applyParams);

// ---------- HUD + delivery mission ----------
const hud = createHUD();
// the host forbids pointer lock outright (feature policy, §65): hover look from the start, and say so once
const touchFirst = isTouchDevice() || new URLSearchParams(location.search).has('touch');   // §83: no mouse, no mouse tips
if (rig.lockBlocked && !touchFirst) rig.onLockRefused();
let hudHidden = false;
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyH') gui._closed ? gui.open() : gui.close();
  if (e.code === 'KeyP') { params.trainRunning = !params.trainRunning; gui.controllersRecursive().forEach((c) => c.updateDisplay()); }
  if (e.code === 'KeyU') { hudHidden = !hudHidden; hud.setVisible(!hudHidden); }
});
const START = new THREE.Vector3(-1, 0, 38);
const PICKUP = { x: -4.2, z: 28.5, name: '럭키 차이 코너' };
const DROPS = [
  { x: 5.0, z: -62, name: '라주 모바일 포인트' }, { x: -4.6, z: -88, name: '굽타 키라나 스토어' }, { x: 5.2, z: -30, name: '쿠마르 사이클 웍스' },
];
const save = loadSave();              // money, records, ghost, settings (METHODS §24.4)
const game = { state: 'pickup', drop: DROPS[0], dropIdx: 0, timer: 0, money: save.money, health: 100, breath: 100, hitCd: 0, sinceHit: 10 };
const audio = createAudio();
for (const ev of ['keydown', 'pointerdown']) window.addEventListener(ev, () => audio.unlock());
let shake = 0;
hud.setMoney(game.money);
hud.setHealth(game.health);
function missionUI() {
  const steps = [`${PICKUP.name}에서 소포 받기`, `${game.drop.name}까지 배달`, '보상 받기 ₹500'];
  const idx = game.state === 'pickup' ? 0 : game.state === 'deliver' ? 1 : 3;
  hud.setMission('급한 소포 배달', 'चाय वाले भैया का पार्सल', steps, idx);
}
missionUI();
markerA.position.set(PICKUP.x, 0, PICKUP.z);
markerB.position.set(game.drop.x, 0, game.drop.z);
markerB.visible = false;

// ---------- vehicle theft + side jobs (METHODS §23) ----------
const drive = createDriving({
  rig, life, cattle, hud, layout: LAYOUT,
  onEvent(type, e) {
    if (type === 'crash') { audio.sfx('crash'); shake = Math.min(0.35, 0.05 + e.speed * 0.025); }
    if (type === 'crash' && e.speed > 6) { game.health -= Math.round(e.speed * 1.5); game.sinceHit = 0; }
    if (type === 'horn') audio.horn(e.on, e.kind);
    if (type === 'mount') audio.sfx('moo');
    // into the river (§68): a splash on entry, spray while wading, bubbles from a sinking vehicle
    if (type === 'splash') { audio.sfx('splash'); river.splash.burst(e.x, e.z, e.k); river.ripples.spawn(e.x, e.z, 1.2 + e.k, 2.0); shake = Math.max(shake, 0.06 * e.k); }
    if (type === 'wake') { river.splash.burst(e.x, e.z, 0.15); river.ripples.spawn(e.x, e.z, 0.8, 1.4); }
    if (type === 'bubble') river.splash.bubble(e.x + (Math.random() - 0.5) * 0.8, e.y, e.z + (Math.random() - 0.5) * 0.8);
    if (type === 'land') { audio.sfx('land'); shake = Math.max(shake, Math.min(0.2, e.speed * 0.02)); }
    // bailing out at speed (§72): thrown off, tumbling (carFall with roll); the bike hits the road and scrapes
    if (type === 'bail') bailOut(e);
    if (type === 'bikedown') { audio.sfx('crash'); shake = Math.max(shake, 0.08); }
    if (type === 'scrape') audio.sfx('scrape');
    if (type === 'drown') { audio.sfx('fail'); river.ripples.spawn(e.vehicle.x, e.vehicle.z, 1.6, 2.4); }
    if (type === 'steal') audio.sfx(e.hadRiders ? 'fail' : 'buy');
    if (type === 'jack') { audio.sfx('punchHeavy'); shake = Math.max(shake, 0.1); }   // the driver yanked out (§60)
    // heat (METHODS §25.7): taking a vehicle from its riders is reported; ramming at speed adds a little
    if (type === 'steal' && e.hadRiders && !e.vehicle.police) police.addHeat(1, '차를 빼앗긴 사람이 신고했어요');
    if (type === 'crash' && e.speed > 6) police.addHeat(0.4);
    // knocked a cow over (§54): a thud and a bellow, people nearby scatter, and it gets reported
    if (type === 'cowhit') {
      audio.sfx('punchHeavy'); audio.sfx('moo'); shake = Math.max(shake, 0.15);
      const p = e.cow.root.position; life.scare(p.x, p.z, 10);
      cowBlood(e.cow, drive.vehicle, e.speed);
      police.addHeat(0.5, '소를 차로 쳤다는 신고가 들어왔어요');
    }
  },
});
const missions = createMissions({
  world, life, cattle, drive, rig, hud, game, save,
  isPaused: () => pause.open,                            // pause is created further down; read lazily
  ghost: createGhost(avatar ? await loadCharacter('player_m', () => {}) : null),
  onEvent(type, J, info) {
    if (type === 'start') audio.sfx('start');
    if (type === 'step') audio.sfx('ping');
    if (type === 'pet') { audio.sfx('pet'); heart(J.cow.root.position); }
    if (type === 'finish') audio.sfx(info.result !== 'win' ? 'fail' : info.record ? 'record' : 'ping');
  },
  onChange(job) {        // a side job pauses the delivery: hide its rings, give the card back afterwards
    if (job) { markerA.visible = markerB.visible = false; return; }
    markerA.visible = game.state === 'pickup';
    markerB.visible = game.state === 'deliver';
    missionUI();
  },
});

// ---------- pause menu + settings + autosave (METHODS §24.4–24.5) ----------
function applySettings(st, changed) {
  audio.setVolume(st.volume);
  audio.setMusic(st.music);
  if (brightness !== st.bright) { brightness = st.bright; applyParams(); }
  rig.sens = st.sens;
  if (!changed || changed === 'quality') {
    const q = st.quality;
    renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 1.5) : q === 'mid' ? 1 : 0.75);
    post.gtao.enabled = q !== 'low';
    const n = q === 'high' ? 2048 : q === 'mid' ? 1536 : 1024;
    for (const l of csm.lights) if (l.shadow.mapSize.x !== n) { l.shadow.mapSize.set(n, n); l.shadow.map?.dispose(); l.shadow.map = null; }
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight);
  }
}
applySettings(save.settings);
// ---------- the river: swimming, contamination, ferry (METHODS §28) ----------
let boatman = null;
stage('강과 나룻배');
try { boatman = new Avatar(await loadCharacter('crowd_m2', setupMaterial)); } catch (e) { console.warn('boatman GLB failed', e); }
const river = createRiver({ world, rig, drive, hud, game, audio, setupMaterial, hazeUniforms, avatar, boatman, isPaused: () => pause.open });
// ---------- full-screen world map (METHODS §29.1) ----------
const worldmap = createWorldMap({
  renderer, scene, world, hazeUniforms, hide: [sky, dust],
  labels: [
    { x: -0.2, z: 62, text: '바자르 거리 · बाज़ार', big: true, rot: -Math.PI / 2 },
    { x: LAYOUT.railX, z: -40, text: '철길', rot: -Math.PI / 2 },
    { x: LAYOUT.railX, z: (RIVER.north + RIVER.south) / 2, text: '철교', rot: -Math.PI / 2 },
    { x: -75, z: (RIVER.north + RIVER.south) / 2, text: '탐리 강 · तामरी नदी', big: true, color: '#cfe8d8' },
    { x: -3, z: RIVER.north + 3, text: '가트 광장' },
    { x: -24, z: RIVER.south - 3, text: '빨래터' },
  ],
  tints: [{ x0: -140, x1: 140, z0: RIVER.south, z1: RIVER.north, color: 'rgba(52,84,74,0.55)' }],
  onToggle: (on) => { gui.domElement.style.visibility = on ? 'hidden' : ''; },
  onWaypoint: (w) => hud.toast(w ? '웨이포인트를 찍었어요' : '웨이포인트를 지웠어요', 1.2),
});
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyM' && !pause.open) { worldmap.set(!worldmap.open, mapData()); e.stopImmediatePropagation(); }
  else if (e.code === 'Escape' && worldmap.open) { worldmap.set(false); e.stopImmediatePropagation(); }
}, true);
/** what both maps show: player, view yaw, markers, vehicles, route target */
function mapData() {
  const third = rig.mode === 'third';
  return {
    player: third ? rig.player.position : camera.position, yaw: third ? rig.camYaw : rig.yaw, layout: LAYOUT,
    markers: [markerA.visible && { x: PICKUP.x, z: PICKUP.z, color: '#f2a23a', label: PICKUP.name }, markerB.visible && { x: game.drop.x, z: game.drop.z, color: '#4fc3f7', label: game.drop.name }, ...missions.mapMarkers()].filter(Boolean),
    vehicles: life.vehicles, trainZ: train.position.z, trainLen: train.userData.length,
    route: third ? objective() : null, near: drive.nearest(),
  };
}
/** where the nav arrow points: the running job's target, the delivery ring, else the map waypoint */
function objective() {
  return missions.objective() || (markerA.visible ? { x: PICKUP.x, z: PICKUP.z, color: '#f2a23a' } : markerB.visible ? { x: game.drop.x, z: game.drop.z, color: '#4fc3f7' } : worldmap.waypoint);
}
// hit-stop (METHODS §40): a landed blow freezes the world for a few frames (dt × 0.08), a heavy one longer
let hitStop = 0;
function impact(kind) {
  if (kind === 'block') { shake = Math.max(shake, 0.03); return; }
  hitStop = Math.max(hitStop, kind === 'heavy' ? 0.09 : 0.05);
  shake = Math.max(shake, kind === 'heavy' ? 0.12 : 0.06);
}
const blood = createBlood(world);   // spatter from lathi blows (§43) and fist fights (§44)
const vomit = createBlood(world, VOMIT, { y: RIVER.water, inside: (x, z) => z < RIVER.north && z > RIVER.south });   // river water brought back up (§51); floats on the river (§75)
const police = createPolice({ life, drive, rig, hud, game, audio, cattle, layout: LAYOUT, world, blood, onHit: impact });
// punching pedestrians (METHODS §36): a small shake sells the impact
// pedestrians who hit back (METHODS §37): two jabs a second; a jab that lands on you (still within reach, you in
// front of them, and 70 % of the time; the rest glance off) costs 3–4 health (≈ 5 /s: a fight you can lose in
// ~20 s if you just stand there), flashes the HUD, nudges you back and shakes the camera
// pedestrians in the river (§52): a splash where one falls in; retching on the steps after climbing out — the
// heave is heard within 25 m, the stream pours from the crowd 'head' socket (8 cm ahead along the facing, 10 cm
// down: on all fours the face points at the ground) into the same vomit pool as the player's
const _hm = new THREE.Matrix4(), _hv = new THREE.Vector3();
const nearPlayer = (w, r) => Math.hypot(w.pos.x - rig.player.position.x, w.pos.z - rig.player.position.z) < r;
life.ground = (x, z) => rig.floorAt(x, z);
life.hooks.splash = (w) => {
  river.splash.burst(w.pos.x, w.pos.z, 1.0); river.ripples.spawn(w.pos.x, w.pos.z, 1.4, 1.8); river.ripples.spawn(w.pos.x, w.pos.z, 0.7, 1.1);
  if (nearPlayer(w, 40)) audio.sfx('splash');
};
life.hooks.retch = (w) => { if (nearPlayer(w, 25)) audio.sfx('retch'); };
life.hooks.spew = (w, dt, k) => {
  if (!w.V.socket(w.idx, 'head', _hm)) return;
  _hv.setFromMatrixPosition(_hm);
  const fx = Math.sin(w.yaw), fz = Math.cos(w.yaw);
  vomit.spew(_hv.x + fx * 0.08, _hv.y - 0.1, _hv.z + fz * 0.08, fx, fz, dt, k);
};
life.hooks.fight = () => hud.toast('맞은 행인이 덤벼듭니다!', 1.6);
life.hooks.attack = (w) => {
  const p = rig.player.position, dx = p.x - w.pos.x, dz = p.z - w.pos.z, d = Math.hypot(dx, dz);
  if (d > 1.2 || (dx * Math.sin(w.yaw) + dz * Math.cos(w.yaw)) / (d || 1) < 0.5 || drive.active || Math.random() < 0.3) { audio.sfx('swing'); return; }
  game.health -= 3 + Math.round(Math.random()); game.sinceHit = 0;
  hud.hit(); audio.sfx('punch'); shake = Math.max(shake, 0.09);
  // a fist to your face: a lighter spray than the lathi (§44)
  blood.burst(p.x - (dx / (d || 1)) * 0.08, 1.4 + Math.random() * 0.2, p.z - (dz / (d || 1)) * 0.08, dx, dz, 0.4);
  p.x += (dx / (d || 1)) * 0.18; p.z += (dz / (d || 1)) * 0.18; rig.pushOut(p);
};
const melee = createMelee({ rig, life, avatar, audio, police, drive, river, canvas: renderer.domElement, isPaused: () => pause.open, onHit: (w, kind) => {
  impact(kind);
  // your punch lands on a pedestrian or the constable (§44): a little blood from the face, more on a hook or a
  // knockout, thrown away from you
  if (kind === 'block' || !w) return;
  const p = rig.player.position, dx = w.pos.x - p.x, dz = w.pos.z - p.z, d = Math.hypot(dx, dz) || 1;
  blood.burst(w.pos.x - (dx / d) * 0.12, (1.35 + Math.random() * 0.2) * (w.scale || 1), w.pos.z - (dz / d) * 0.12, dx, dz, kind === 'heavy' ? 0.7 : 0.4);
} });
/** a cow struck by vehicle v (§55): blood from the flank at body height (~0.85 m), thrown away from the vehicle,
 *  more the harder the hit (k 0.6–1.2); a second smaller spray where it lands as it hits the ground (0.45 s later,
 *  at its new spot), which leaves stains under it. Uses the same spatter pool as people (blood.js, §43). */
function cowBlood(cow, v, speed) {
  if (!cow || !v) return;
  const p = cow.root.position, dx = p.x - v.x, dz = p.z - v.z, d = Math.hypot(dx, dz) || 1;
  const k = THREE.MathUtils.clamp(0.4 + speed * 0.1, 0.6, 1.2);
  blood.burst(p.x - (dx / d) * 0.35, 0.85, p.z - (dz / d) * 0.35, dx, dz, k);
  setTimeout(() => blood.burst(p.x, 0.35, p.z, dx, dz, k * 0.6), 450);
}
/** a pedestrian struck by vehicle v (§58): a spray from the body at hip–chest height (~1.0 m × their scale)
 *  thrown along the vehicle's travel, more the harder the hit (k 0.6–1.3); a second, lower spray from the head
 *  as it hits the ground (when the baked 'fall' clip lands, 0.75 of the 0.6 s car fall); then, while they lie
 *  there, a pool that grows under the head (blood.pool a few times a second, bigger splats for harder hits)
 *  until they start to get up. The head comes from the crowd 'head' socket, so it is where the clip put it. */
const bleeding = [];
function runoverBlood(w, v, speed) {
  const k = THREE.MathUtils.clamp(0.35 + speed * 0.09, 0.6, 1.3), yaw = v.g.rotation.y, sg = Math.sign(v.driven ? v.fwd : v.cur) || 1;
  const fx = Math.sin(yaw) * sg, fz = Math.cos(yaw) * sg;
  blood.burst(w.pos.x - fx * 0.2, 1.0 * (w.scale || 1), w.pos.z - fz * 0.2, fx, fz, k);
  bleeding.push({ w, k, landed: false, acc: 0 });
}
function bleedUpdate(dt) {
  for (let i = bleeding.length - 1; i >= 0; i--) {
    const b = bleeding[i], D = b.w.down;
    if (!D || !D.car || b.w.hidden) { bleeding.splice(i, 1); continue; }
    const fall = D.fall * 1.6;                         // life.js downStep: the clip-driven fall time
    if (D.t < fall * 0.75) continue;
    if (!b.w.V.socket(b.w.idx, 'head', _hm)) continue;
    _hv.setFromMatrixPosition(_hm);
    if (!b.landed) {                                   // the head hits the road
      b.landed = true;
      blood.burst(_hv.x, Math.max(0.25, _hv.y), _hv.z, D.ux, D.uz, b.k * 0.6);
    }
    if (D.t > fall + D.lie) continue;                  // getting up: no more pooling
    b.acc += dt * (2 + 2 * b.k);
    for (; b.acc >= 1; b.acc -= 1) blood.pool(_hv.x, _hv.z, 0.1 + 0.08 * b.k * Math.min(1, (D.t - fall) / 2));
  }
}
life.onEvent = (type, v, w, speed) => {
  if (type === 'reclaim') hud.toast('차 주인이 돌아와 차를 타고 갔어요', 2);
  // a pedestrian run over (§48): a thud, a little blood; if you were driving: shake and heat (more when fast)
  if (type === 'cowhit') {                       // traffic ran into a cow (§54)
    const yaw = v.g.rotation.y, p = w.root.position, dx = p.x - v.g.position.x, dz = p.z - v.g.position.z;
    const side = Math.cos(yaw) * dx - Math.sin(yaw) * dz >= 0 ? 1 : -1;     // thrown forward and off to its side
    if (cattle.knock(w, Math.sin(yaw) + Math.cos(yaw) * side * 0.8, Math.cos(yaw) - Math.sin(yaw) * side * 0.8, speed)) {
      if (Math.hypot(p.x - rig.player.position.x, p.z - rig.player.position.z) < 30) { audio.sfx('punchHeavy'); audio.sfx('moo'); }
      cowBlood(w, v, speed);
      life.scare(p.x, p.z, 8);
    }
  }
  if (type === 'runover') {
    runoverBlood(w, v, speed);
    if (v === drive.vehicle) {
      audio.sfx('punchHeavy'); shake = Math.max(shake, 0.12);
      police.addHeat(speed > 6 ? 1 : 0.5, '사람을 차로 쳤다는 신고가 들어왔어요');
    }
  }
};
const keymap = createKeymap(save.settings, () => persist());
// touch controls (§25.2, §83): which buttons a phone player sees, and what they say, follows the same hints the
// keyboard player reads ("E: 곤봉 줍기" → an orange '곤봉 줍기' button)
function touchContext() {
  const third = rig.mode === 'third', onFoot = third && !drive.active && !river.riding;
  const after = (h, k) => (h && h.startsWith(k + ': ') ? h.slice(k.length + 2) : null);
  const mh = missions.hint();
  return {
    E: onFoot ? after(mh, 'E') || after(interactHint(), 'E') : null,
    R: third && mh && mh.startsWith('R:') ? '다시 도전' : null,
    F: !third ? null : drive.active ? (drive.vehicle?.kind === 'cow' ? '소에서 내리기' : '내리기') : after(drive.hint(), 'F'),
    X: !!missions.active,
    atk: onFoot && !river.swimming,
    jump: onFoot,
    run: onFoot || drive.vehicle?.kind === 'cow',
    G: drive.active && drive.vehicle?.kind !== 'cow',
    C: onFoot && river.swimming,
  };
}
const touch = createTouch(rig, touchFirst, touchContext);
if (touch) { gui.domElement.style.display = 'none'; hud.textFilter = touchText; }   // the look-tuning panel would cover the buttons
const DEFAULT_HINT = 'WASD 이동 · 마우스 시점 · 클릭 때리기 · V 카메라 · Shift 달리기 · F 차량 타기 · E 상호작용 · Esc 메뉴';
/** on a phone, hints that only name a key are shown as the button itself; keep the ones that tell you something */
const touchHint = (h) => (!h || h === DEFAULT_HINT || /^([A-Z]: |W[ /])/.test(h) ? null : touchText(h));
const pause = createPause({
  save, jobs: missions.jobs, keymap, actions: ACTIONS,
  onSettings: (st, name) => { applySettings(st, name); persist(); },
  onReset: () => { clearSave(); saveDisabled = true; location.reload(); },
  onResume: () => { if (rig.mode === 'third' && !rig.lockBlocked && !touch) rig.lockPointer(); },
});
let saveDisabled = false, lastSaved = '';
function persist() {
  if (saveDisabled) return;
  save.money = game.money;
  const json = JSON.stringify(save);
  if (json !== lastSaved) { writeSave(save); lastSaved = json; }
}
setInterval(persist, 5000);
window.addEventListener('beforeunload', persist);

// ---------- E: buy chai (heals) / pet a cow (METHODS §24.8) ----------
const CHAI = { x: PICKUP.x, z: PICKUP.z, price: 20, heal: 35 };
const heartTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#ff6f91'; g.font = '52px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('♥', 32, 36);
  return new THREE.CanvasTexture(c);
})();
const hearts = [];
function heart(pos) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTex, transparent: true, depthWrite: false, fog: false }));
  s.scale.setScalar(0.45); s.position.set(pos.x, 1.9, pos.z); s.userData.age = 0;
  world.add(s); hearts.push(s);
}
function updateHearts(dt) {
  for (let i = hearts.length - 1; i >= 0; i--) {
    const s = hearts[i]; s.userData.age += dt;
    s.position.y += dt * 0.6; s.material.opacity = 1 - s.userData.age / 1.6;
    if (s.userData.age > 1.6) { world.remove(s); s.material.dispose(); hearts.splice(i, 1); }
  }
}
const nearCow = () => {
  const p = rig.player.position;
  return cattle.cows.find((c) => !c.goal && Math.hypot(c.root.position.x - p.x, c.root.position.z - p.z) < 2.3) || null;
};
let interactCd = 0;
function interactHint() {
  if (rig.mode !== 'third' || drive.active) return null;
  const bribe = police.bribeHint();
  if (bribe) return bribe;
  if (river.atFerryman) return river.hint();
  if (police.lathiNear()) return 'E: 곤봉 줍기';
  const p = rig.player.position;
  if (Math.hypot(p.x - CHAI.x, p.z - CHAI.z) < 2.2) return `E: 차이 한 잔 ₹${CHAI.price} (체력 +${CHAI.heal})`;
  if (nearCow()) return 'E: 소 쓰다듬기';
  return river.hint();
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyE' || e.repeat || rig.mode !== 'third' || drive.active || pause.open || interactCd > 0) return;
  if (e.questHandled || missions.offer || river.atFerryman) return;   // E at a quest giver takes the job (§66), at the ferryman is his (§74)
  // his dropped lathi at your feet (§76): take it
  if (police.takeLathi()) { melee.equip(); interactCd = 0.5; hud.toast('곤봉을 주웠어요 — 클릭(Q)으로 휘두르기', 2.2); return; }
  // the constable after you, within 3 m: pay him off (§40) — works even while you lie on the ground
  if (police.bribe()) { interactCd = 0.8; return; }
  const p = rig.player.position;
  if (Math.hypot(p.x - CHAI.x, p.z - CHAI.z) < 2.2) {
    interactCd = 0.6;
    if (game.health >= 99) { hud.toast('지금은 괜찮아요 — 체력이 가득해요', 1.6); return; }
    if (game.money < CHAI.price) { hud.toast('돈이 모자라요', 1.4); return; }
    game.money -= CHAI.price; hud.setMoney(game.money);
    game.health = Math.min(100, game.health + CHAI.heal);
    audio.sfx('buy'); hud.toast('따끈한 차이 한 잔! 체력 회복', 1.8);
    return;
  }
  const c = nearCow();
  if (c) {
    interactCd = 1.2;
    cattle.calm(c, p.x, p.z, 5);
    heart(c.root.position); audio.sfx('pet');
    hud.toast('소가 조용히 눈을 감아요', 1.6);
  }
});

let carFall = null;   // §47
// jumping off at speed (§72): drive.js leaves the vehicle sliding on and reports the speed and the way you are
// thrown (ux, uz). You go dist = clamp(0.5·speed, 2, 9) m along it, quick at first and slowing (ease-out over
// T = max(0.7, 1.8·dist/speed) s), rolling over and over sideways about your long axis (a log roll, F.roll) the
// whole way, then lie still a second and get up (the usual 'fall' / 'lie' / 'getup', downAnim). Over 6 m/s it
// hurts: (speed − 6)·3.5 health, a little blood when you land, more over 10 m/s.
function bailOut(e) {
  const p = rig.player.position, sp = e.speed;
  const dist = THREE.MathUtils.clamp(sp * 0.5, 2, 9), T = Math.max(0.7, (1.8 * dist) / sp);
  const turns = Math.max(1, Math.round(dist / (2 * Math.PI * 0.22)));
  p.y = e.vehicle.y || 0;
  carFall = { t: 0, dur: T + 1.0 + 1.1, x0: p.x, z0: p.z, ux: e.ux, uz: e.uz, k: THREE.MathUtils.clamp((sp - 6) * 0.1, 0, 1.1),
    landed: sp < 10, acc: 0, roll: { dist, T, r: dist / (2 * Math.PI * turns), hop: Math.min(0.55, sp * 0.04) } };
  if (sp <= 6) carFall.acc = -1e9;                                   // no bleeding from a gentle tumble
  rig.player.rotation.set(0, Math.atan2(-e.uz, e.ux), 0);             // body across the way you go: local +x = travel
  rig.locked = true; shake = Math.max(shake, 0.12 + sp * 0.01); hitStop = Math.max(hitStop, 0.05);
  audio.sfx('punchHeavy');
  if (sp > 6) { game.health -= Math.round((sp - 6) * 3.5); game.sinceHit = 0; hud.hit(); }
  hud.toast(sp > 10 ? '달리다 뛰어내렸어요! 데굴데굴…' : '뛰어내렸어요', 1.4);
}
function respawn() {
  carFall = null; rig.downTilt = 0; rig.locked = false; rig.downInfo = null;
  if (avatar) avatar.root.rotation.z = 0;
  melee.unequip();                                                   // the lathi is gone (§76)
  drive.exit(true);
  police.reset();
  river.reset();
  rig.player.position.copy(START);
  game.health = 100;
}

function updateGame(dt) {
  const playing = rig.mode === 'third';
  const hint = playing ? (missions.hint() || interactHint() || drive.hint() || DEFAULT_HINT) : 'Esc 메뉴';
  hud.setHint(touch ? touchHint(hint) : hint);
  if (!playing) return;
  const p = rig.player.position;
  if (missions.active) {
    // delivery is paused while a side job runs (missions.js owns the card)
  } else if (game.state === 'pickup' && Math.hypot(p.x - PICKUP.x, p.z - PICKUP.z) < 1.4) {
    game.state = 'deliver'; game.timer = 75;
    markerA.visible = false; markerB.visible = true;
    hud.toast('소포 수령! 75초 안에 배달하세요');
    missionUI();
  } else if (game.state === 'deliver') {
    game.timer -= dt;
    hud.setTimer(`남은 시간 ${Math.max(0, game.timer).toFixed(1)}초`);
    if (Math.hypot(p.x - game.drop.x, p.z - game.drop.z) < 1.4) {
      game.state = 'done'; game.money += 500; hud.setMoney(game.money);
      hud.toast('배달 완료!  +₹500'); hud.setTimer('');
      markerB.visible = false; missionUI();
      setTimeout(() => {
        game.dropIdx = (game.dropIdx + 1) % DROPS.length; game.drop = DROPS[game.dropIdx];
        markerB.position.set(game.drop.x, 0, game.drop.z);
        game.state = 'pickup'; markerA.visible = true; missionUI();
      }, 3500);
    } else if (game.timer <= 0) {
      game.state = 'pickup'; hud.toast('시간 초과… 다시 받아오세요'); hud.setTimer('');
      markerA.visible = true; markerB.visible = false; missionUI();
    }
  }
  // knocked over by a vehicle (§47): thrown 1.4 m along the hit (eased over 0.35 s), falls over backwards (facing
  // the vehicle, so the fall goes away from it), lies a moment, gets up. Movement is locked meanwhile. Uses the
  // same rig.downTilt the avatar tilt block in river.js reads as the lathi knockdown (§40).
  if (carFall) {
    carFall.t += dt;
    const F = carFall, Rl = F.roll;
    const u = Math.min(1, F.t / (Rl ? Rl.T : 0.35)), push = 1 - (1 - u) ** 2, d = Rl ? Rl.dist : 1.4;
    const ox = p.x, oz = p.z;
    p.x = F.x0 + F.ux * d * push; p.z = F.z0 + F.uz * d * push; rig.pushOut(p);
    if (Rl && Rl.stopped) { p.x = Rl.sx; p.z = Rl.sz; }
    else if (Rl && (Math.hypot(p.x - (F.x0 + F.ux * d * push), p.z - (F.z0 + F.uz * d * push)) > 0.05 || groundAt(p.x, p.z) < -0.05)) {
      // a wall, a parked vehicle or the ghat edge: the tumble stops there
      if (groundAt(p.x, p.z) < -0.05) { p.x = ox; p.z = oz; }
      Rl.stopped = true; Rl.sx = p.x; Rl.sz = p.z; Rl.atS = d * push;
      if (u < 0.8) { shake = Math.max(shake, 0.15); audio.sfx('punch'); }
    }
    const up = F.t > F.dur - 0.6 ? (F.dur - F.t) / 0.6 : 1;
    rig.downTilt = 1.45 * Math.min(1, (F.t / 0.3) ** 2) * Math.max(0, up);
    rig.downInfo = { t: F.t, left: F.dur - F.t };
    if (Rl && avatar) {
      // the log roll: turned about the body's long axis (local z, 0.18 m up) by the distance rolled / r, which
      // comes out a whole number of turns at the end so you lie face up; a hop off the seat at the start
      // stopped short against something: it settles over onto its back (the nearest whole turn) instead
      const h = 0.18, hop = Rl.hop * Math.sin(Math.PI * Math.min(1, F.t / 0.35));
      if (!Rl.stopped) Rl.th = -(d * push) / Rl.r;
      else Rl.th += (Math.round(Rl.th / (2 * Math.PI)) * 2 * Math.PI - Rl.th) * Math.min(1, dt * 6);
      avatar.root.rotation.z = Rl.th;
      avatar.root.position.set(h * Math.sin(Rl.th), h - h * Math.cos(Rl.th) + hop, 0);
    }
    playerBleed(F, dt);
    if (F.t >= F.dur) { carFall = null; rig.downTilt = 0; rig.locked = false; rig.downInfo = null; if (avatar) avatar.root.rotation.z = 0; }
  }
  // traffic collisions
  game.hitCd -= dt; game.sinceHit += dt;
  for (const v of life.vehicles) {
    if (drive.active || v.driven || v.parked || v.held) continue;   // in a vehicle: drive.js handles crashes; held: being carjacked (§60)
    const r = v.kind === 'auto' ? 1.35 : 1.0;
    if (!carFall && Math.abs(v.x - p.x) < r * 0.8 && Math.abs(v.z - p.z) < r * 1.4 && Math.abs(v.cur ?? v.speed) < 4) {
      // §61: a vehicle creeping (< 4 m/s, as life.js KNOCK_SPEED) only shoulders you aside, no fall, no damage
      p.x = v.x + (p.x >= v.x ? 1 : -1) * r * 0.8; rig.pushOut(p);
      continue;
    }
    if (game.hitCd <= 0 && !carFall && Math.abs(v.x - p.x) < r * 0.8 && Math.abs(v.z - p.z) < r * 1.4) {
      game.health -= 22; game.hitCd = 1.2; game.sinceHit = 0;
      // thrown sideways off the vehicle's path and forward the way it was going
      const side = p.x > v.x ? 1 : -1, fwdZ = Math.sign(v.dir || 1) * 0.6, n = Math.hypot(1, fwdZ);
      carFall = { t: 0, dur: 2.8, x0: p.x, z0: p.z, ux: side / n, uz: fwdZ / n, k: THREE.MathUtils.clamp(0.35 + Math.abs(v.cur ?? v.speed) * 0.09, 0.6, 1.3), landed: false, acc: 0 };
      // blood (§59): a spray from the body at hip–chest height, thrown the way you are thrown
      blood.burst(p.x - carFall.ux * 0.2, 1.05, p.z - carFall.uz * 0.2, carFall.ux, carFall.uz, carFall.k);
      rig.player.rotation.y = Math.atan2(-carFall.ux, -carFall.uz);   // facing the car: the backward fall goes away
      rig.locked = true; shake = Math.max(shake, 0.18); hitStop = Math.max(hitStop, 0.08);
      audio.sfx('punchHeavy');
      hud.hit(); hud.toast('조심! 차에 치였습니다', 1.5);
    }
  }
  if (game.sinceHit > 4) game.health = Math.min(100, game.health + dt * 3);
  if (game.health <= 0) {
    game.money = Math.max(0, game.money - 100); hud.setMoney(game.money);
    hud.toast('병원 치료비 −₹100'); respawn();
  }
  hud.setHealth(game.health);
}

// ---------- loop ----------
train.position.z = -75;
const timer = new THREE.Timer();
const tmp = new THREE.Vector3(), fwd = new THREE.Vector3(), sunScreen = new THREE.Vector3(), origin = new THREE.Vector3();
let walkPhase = 0;

function updateGodRays() {
  camera.getWorldPosition(tmp);
  camera.getWorldDirection(fwd);
  sunScreen.copy(tmp).addScaledVector(atmo.sun.dir, 1000).project(camera);
  const facing = THREE.MathUtils.smoothstep(fwd.dot(atmo.sun.dir), 0.0, 0.4);
  const edge = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sunScreen.x), Math.abs(sunScreen.y)), 1.0, 1.8);
  const u = post.godrays.uniforms;
  u.uSun.value.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5);
  u.uVisible.value = facing * edge;
  u.uAspect.value = camera.aspect;
}

// first person (§46): after this frame's animation, put the camera at the avatar's eyes — the head bone, 8 cm up
// and 13 cm forward along the view (in front of the face, so the near plane cuts the head away) — and keep the
// shake. The rig (controls.js) already turned the body to the view and set the camera's rotation.
const headBone = avatar ? avatar.root.getObjectByName('head') : null;
// retching (§51): through the heave (clip phase 0.41–0.6) pour a stream from the mouth. On all fours the head
// hangs face-down, so the mouth is ~8 cm ahead of the head bone (toward where the head points from the hips) and
// ~10 cm below it; that hips→head line is also the way the stream is thrown.
const pelvisBone = avatar ? avatar.root.getObjectByName('pelvis') : null;
// knocked down (§57): rig.downInfo = { t: seconds since the fall began, left: seconds until standing } from the
// lathi (police.js) or a vehicle (carFall). 'fall' over the first 0.55 s, 'lie' looping, 'getup' over the last
// 1.1 s; the one-shots are scrubbed (timeScale 0, time set from the progress), short cross-fades between them.
function downAnim(dt) {
  const { t, left } = rig.downInfo, FALL = 0.55, UP = 1.1;
  let name, u = -1;
  if (t < FALL) { name = 'fall'; u = t / FALL; }
  else if (left > UP) name = 'lie';
  else { name = 'getup'; u = 1 - left / UP; }
  avatar.play(name, 0.12);
  const a = avatar.actions[name];
  if (u >= 0) { a.timeScale = 0; a.time = Math.min(0.999, u) * a.getClip().duration; } else a.timeScale = 1;
  avatar.mixer.update(dt);
}
const _mh = new THREE.Vector3(), _mp = new THREE.Vector3();
// riding a cow (§64): both hands on its hump. The 'saddle' clip leans forward with the arms reaching down to about
// the right place; this two-bone IK then puts each wrist exactly beside the hump top every frame, so the hands
// stay on it as the cow's walk rocks the hump and the rider. Target = the cow's hump bone + (±0.12, 0.33, 0.0) m
// in the cow's frame (its top surface is ~0.3 m above the bone, measured with a raycast); elbows bend outward and
// back (pole). Analytic: the elbow goes where the upper-arm and forearm lengths meet (law of cosines) on the
// pole side, then each bone is turned (world-space shortest rotation) to point at its new child position.
const IK = { S: new THREE.Vector3(), E: new THREE.Vector3(), H: new THREE.Vector3(), T: new THREE.Vector3(), P: new THREE.Vector3(),
  d: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), q: new THREE.Quaternion(), qw: new THREE.Quaternion(), qp: new THREE.Quaternion(), cq: new THREE.Quaternion() };
const armBones = avatar ? ['l', 'r'].map((s) => ['upperarm_', 'lowerarm_', 'hand_'].map((n) => avatar.root.getObjectByName(n + s))) : [];
// turnBone / armIK: src/ik.js
const _ht = new THREE.Vector3(), _hp = new THREE.Vector3();
function gripHump(cow) {
  const hb = cow && (cow.humpBone || (cow.humpBone = cow.root.getObjectByName('hump')));
  if (!hb || !armBones.length) return;
  rig.player.updateMatrixWorld(true);
  cow.root.getWorldQuaternion(IK.cq);
  armBones.forEach((bones, i) => {
    const sd = i === 0 ? 1 : -1;                                  // 'l' is the rider's (and cow's) +x
    hb.getWorldPosition(_ht).add(_hp.set(0.12 * sd, 0.33, 0.0).applyQuaternion(IK.cq));
    armIK(bones, _ht, _hp.set(sd, -0.35, -0.6).applyQuaternion(IK.cq));
  });
}
/** you, hit by a vehicle (§59; the same three stages as a pedestrian, §58): the impact spray is in the hit
 *  itself; here, as the head lands (0.75 of the 0.55 s 'fall' clip, downAnim) a lower spray from the head bone,
 *  then while you lie (until 'getup' starts, the last 1.1 s) a pool that grows under the head. Without the
 *  rigged avatar (no head bone) the pool sits 0.9 m along the throw from where you lie. */
function playerBleed(F, dt) {
  if (F.t < 0.55 * 0.75) return;
  if (headBone) world.worldToLocal(headBone.getWorldPosition(_mh));
  else { const p = rig.player.position; _mh.set(p.x + F.ux * 0.9, 0.2, p.z + F.uz * 0.9); }
  if (!F.landed) { F.landed = true; blood.burst(_mh.x, Math.max(0.25, _mh.y), _mh.z, F.ux, F.uz, F.k * 0.6); }
  if (F.dur - F.t < 1.1) return;
  F.acc += dt * (2 + 2 * F.k);
  for (; F.acc >= 1; F.acc -= 1) blood.pool(_mh.x, _mh.z, 0.1 + 0.08 * F.k * Math.min(1, (F.t - 0.55) / 1.5));
}
// retching in the water (§75): while river.waterHeave is up, a stream from the mouth (head bone, 8 cm along the
// way the head faces from the hips, 10 cm below) thrown forward-down onto the surface
function spewWater(dt) {
  const k = river.waterHeave;
  if (k < 0.3 || !headBone || !pelvisBone) return;
  world.worldToLocal(headBone.getWorldPosition(_mh)); world.worldToLocal(pelvisBone.getWorldPosition(_mp));
  let fx = _mh.x - _mp.x, fz = _mh.z - _mp.z; const d = Math.hypot(fx, fz) || 1; fx /= d; fz /= d;
  vomit.spew(_mh.x + fx * 0.1, _mh.y - 0.08, _mh.z + fz * 0.1, fx, fz, dt, 1.2 * k);
}
function spew(dt) {
  const ph = river.retchPhase;
  if (!headBone || !pelvisBone || ph < 0.41 || ph > 0.6) return;
  world.worldToLocal(headBone.getWorldPosition(_mh)); world.worldToLocal(pelvisBone.getWorldPosition(_mp));
  let fx = _mh.x - _mp.x, fz = _mh.z - _mp.z; const d = Math.hypot(fx, fz) || 1; fx /= d; fz /= d;
  vomit.spew(_mh.x + fx * 0.08, _mh.y - 0.1, _mh.z + fz * 0.08, fx, fz, dt, 1.25 - Math.abs(ph - 0.47) * 4);
}
const _eye = new THREE.Vector3();
function placeEye() {
  if (!rig.firstPerson || rig.mode !== 'third' || !headBone || !rig.player.visible && !drive.active) return;
  headBone.getWorldPosition(_eye);
  camera.parent.worldToLocal(_eye);
  _eye.y += 0.08;
  _eye.x -= Math.sin(rig.camYaw) * Math.cos(rig.camPitch) * 0.13; _eye.z -= Math.cos(rig.camYaw) * Math.cos(rig.camPitch) * 0.13;
  camera.position.copy(_eye);
  if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 0.5; camera.position.y += (Math.random() - 0.5) * shake * 0.5; }
}
let lastMoney = game.money;
const RADIO = { x: -5.0, z: 29.5 };          // a small radio at the chai corner
const _qInv = new THREE.Quaternion();
const baseFov = camera.fov;

function frame() {
  timer.update();
  rig.pollPad(Math.min(timer.getDelta(), 0.1));
  if (pause.open || worldmap.open) {      // frozen: keep showing the last frame under the menu / map
    if (worldmap.open) worldmap.update(mapData());
    audio.engine(null); audio.horn(false);
    post.composer.render(0);
    requestAnimationFrame(frame);
    return;
  }
  let dt = Math.min(timer.getDelta(), 0.1);
  if (hitStop > 0) { hitStop -= dt; dt *= 0.08; }
  const t = timer.getElapsed();
  drive.update(dt);
  river.pre();
  rig.update(dt);
  // speed FOV + crash shake (METHODS §24.3): only the chase/follow cameras, whose position is rebuilt each frame
  const fovWant = baseFov + (rig.firstPerson ? 22 : 0) + (drive.active ? 10 * Math.min(1, drive.speed / 16) : rig.moveSpeed > 3 ? 3 : 0);
  if (Math.abs(camera.fov - fovWant) > 0.01) { camera.fov += (fovWant - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix(); }
  if (shake > 0 && rig.mode === 'third') {
    camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake;
    shake = Math.max(0, shake - dt * 0.8);
  }
  if (avatar) {
    if (drive.active) {                                   // on a cow: the 'saddle' clip (§62)
      const clip = drive.kind === 'cow' && avatar.actions.saddle ? 'saddle' : 'ride';
      avatar.play(clip, 0.2); avatar.actions[clip].timeScale = 1; avatar.mixer.update(dt);
      if (clip === 'saddle') gripHump(drive.vehicle.cow);
    }
    else if (river.riding) { avatar.play('sit', 0.3); avatar.actions.sit.timeScale = 1; avatar.mixer.update(dt); }
    else if (rig.downInfo && rig.downTilt > 0 && avatar.actions.fall) downAnim(dt);
    else if (rig.jackT != null && avatar.actions.jack) {          // hauling a driver out (§60): scrubbed by drive.js
      avatar.play('jack', 0.15);
      const a = avatar.actions.jack; a.timeScale = 0; a.time = Math.min(0.999, rig.jackT) * a.getClip().duration;
      avatar.mixer.update(dt);
    }
    else if (river.retching && avatar.actions.retch) { avatar.play('retch', 0.35); avatar.actions.retch.timeScale = 1; avatar.mixer.update(dt); spew(dt); }
    else if (rig.player.visible) { avatar.update(dt, rig.moveSpeed, river.swimming, rig.airborne); melee.update(dt); if (river.swimming) spewWater(dt); }
  }
  else {
    walkPhase += dt * rig.moveSpeed * 3.4;
    playerVisual.set(0, origin, 0, 1, walkPhase, rig.moveSpeed > 0 ? Math.min(1, rig.moveSpeed / 2.2) : 0, 0);
    playerVisual.flush();
  }
  placeEye();
  if (params.trainRunning) {
    train.position.z -= params.trainSpeed * dt;
    // §69: out of the north tunnel, into the south one; moved back only once the last coach is inside, and put
    // with its front just inside the north portal (the whole 174 m train fits in the 190 m bore)
    if (train.position.z + train.userData.length < TUNNEL.south - 4) train.position.z = TUNNEL.north + 4;
  }
  touch?.update(dt);
  trainFolk.update(dt, t);                               // before life.update: it flushes the crowd instance buffers
  life.update(dt, t, rig.mode === 'third' && !drive.active ? rig.player.position : null, rig.mode === 'third' ? rig.player.position : camera.position);
  police.update(dt);
  bleedUpdate(dt);
  blood.update(dt, innerHeight * Math.min(devicePixelRatio, 1.5));
  vomit.update(dt, innerHeight * Math.min(devicePixelRatio, 1.5));
  cattle.update(dt);
  river.update(dt, t, camera);
  leafUniforms.uTime.value = t;
  for (const m of [markerA, markerB]) { m.userData.ring.rotation.y = t; m.scale.setScalar(1 + Math.sin(t * 3) * 0.04); }
  csm.lightDirection.copy(sunDir).negate();
  csm.update();
  camera.getWorldPosition(sky.position);
  dust.material.uniforms.uTime.value = t;
  dust.material.uniforms.uCam.value.copy(sky.position);
  dust.material.uniforms.uPixel.value = renderer.getPixelRatio() * window.innerHeight / 800;
  updateGodRays();
  updateGame(dt);
  missions.update(dt, t);
  updateHearts(dt);
  interactCd -= dt;
  // audio (METHODS §24.1)
  {
    // listener = camera (street space); sources: nearest 3 AI vehicles, train, stall radio (METHODS §25.1)
    camera.getWorldDirection(fwd);
    fwd.applyQuaternion(_qInv.copy(world.quaternion).invert());
    audio.listener(camera.position, fwd);
    audio.engine(drive.kind, drive.speed, drive.throttle);
    const lp = rig.mode === 'third' ? rig.player.position : camera.position;
    const near = life.vehicles.filter((o) => !o.parked && (!o.driven || o.police) && o !== drive.vehicle)
      .map((o) => ({ x: o.x, z: o.z, kind: o.kind, speed: o.police ? Math.abs(o.fwd) : o.cur ?? o.speed, d: Math.hypot(o.x - lp.x, o.z - lp.z) }))
      .filter((o) => o.d < 40 && o.speed > 0.3).sort((a, b) => a.d - b.d).slice(0, 3);
    audio.traffic(near);
    audio.ambient(dt, lp, RADIO);
    const tz = train.position.z, tl = train.userData.length, cz = THREE.MathUtils.clamp(lp.z, tz, tz + tl);
    audio.train(params.trainRunning ? { x: LAYOUT.railX, z: cz } : null, Math.hypot(LAYOUT.railX - lp.x, cz - lp.z), tz > lp.z);
  }
  // money popups + coin sound
  if (game.money !== lastMoney) { const d = game.money - lastMoney; hud.moneyPop(d); if (d > 0) audio.sfx('coin'); lastMoney = game.money; }
  // speedometer, objective arrow + minimap route
  hud.setSpeed(drive.active ? drive.speed * 3.6 : null, drive.speed / drive.max);
  const obj = objective();
  if (obj && obj === worldmap.waypoint && rig.mode === 'third' && Math.hypot(obj.x - rig.player.position.x, obj.z - rig.player.position.z) < 3) { worldmap.clearWaypoint(); hud.toast('웨이포인트 도착', 1.4); }
  if (obj && rig.mode === 'third') {
    const p = rig.player.position, cy = rig.camYaw, dx = obj.x - p.x, dz = obj.z - p.z;
    const ahead = -dx * Math.sin(cy) - dz * Math.cos(cy), right = dx * Math.cos(cy) - dz * Math.sin(cy);
    hud.setNav(Math.atan2(right, ahead), Math.hypot(dx, dz), obj.color);
  } else hud.setNav(null);
  hud.update(dt);
  hud.drawMap(mapData());
  post.grade.uniforms.uTime.value = t;
  post.composer.render(dt);
  requestAnimationFrame(frame);
}
stage('첫 화면 그리기');
const freed = releaseCanvases(renderer, scene);   // §87: GPU copies only, canvas pixels dropped
window.__loaded = true;
document.getElementById('loading').remove();
document.getElementById('help').innerHTML = '드래그: 시점 · WASD: 이동 · Q/E: 아래/위 · Shift: 빠르게<br />1–4: 카메라 · C: 캐릭터 플레이 · H: 튜닝 · P: 기차 정지 · U: HUD 숨김<br />F 차량 · G 경적 · E 상호작용 · R 재도전 · Esc 메뉴 · 게임패드 지원';
frame();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
  csm.updateFrustums();
});

// Debug/automation handle (used for look-dev from the agent's browser session)
window.app = { melee, vomit, blood, avatar: () => avatar, cattle, THREE, renderer, scene, camera, world, train, csm, sky, params, applyParams, rig, post, hazeUniforms, atmo, life, hud, game, propCount, drive, missions, audio, save, pause, persist, police, keymap, touch, river, worldmap, freed };

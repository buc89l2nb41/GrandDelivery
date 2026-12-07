// Street life: an instanced crowd with shader-driven walk cycles, and traffic (auto-rickshaws,
// motorbikes with riders) that keeps to the left, weaves around cattle and loops along the street.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { autoRickshaw, motorbike, mergeStatic } from './world.js';
import { createFleet, AUTO_LIVERY, BIKE_PAINT } from './vehicles.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(99);
const R = (a, b) => a + (b - a) * rng();
const pick = (a) => a[Math.floor(rng() * a.length)];

// ---------- human geometry: parts tagged with colour slot + swing pivot ----------
// aPart: 0 upper garment, 1 lower garment, 2 skin, 3 hair. aSwing: +-1 legs, -+1 arms (0 = rigid). aPivot: hinge height.
function part(geo, partId, swing, pivot) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(n).fill(partId), 1));
  g.setAttribute('aSwing', new THREE.Float32BufferAttribute(new Array(n).fill(swing), 1));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(new Array(n).fill(pivot), 1));
  g.deleteAttribute('uv');
  return g;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function humanGeometry(long) {
  const parts = [
    part(new THREE.CapsuleGeometry(0.17, 0.42, 4, 10).scale(1.05, 1, 0.68).translate(0, 1.22, 0), 0, 0, 0),
    part(new THREE.SphereGeometry(0.105, 14, 10).scale(1, 1.15, 1.05).translate(0, 1.6, 0.01), 2, 0, 0),
    part(new THREE.SphereGeometry(0.11, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 1.625, -0.01), 3, 0, 0),
    part(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 8).translate(0, 1.49, 0), 2, 0, 0),
    part(new THREE.CapsuleGeometry(0.045, 0.32, 3, 8).translate(0.215, 1.19, 0), 0, -1, 1.43),
    part(new THREE.CapsuleGeometry(0.045, 0.32, 3, 8).translate(-0.215, 1.19, 0), 0, 1, 1.43),
    part(new THREE.SphereGeometry(0.045, 8, 6).translate(0.215, 0.95, 0.01), 2, -1, 1.43),
    part(new THREE.SphereGeometry(0.045, 8, 6).translate(-0.215, 0.95, 0.01), 2, 1, 1.43),
  ];
  if (long) {
    // sari / long kurta: a flared skirt to the ankles, legs hidden inside
    parts.push(part(new THREE.CylinderGeometry(0.17, 0.27, 0.86, 14, 1, true).translate(0, 0.52, 0), 1, 0, 0));
    parts.push(part(box(0.09, 0.1, 0.2, 0.08, 0.05, 0.04), 2, 1, 0.9), part(box(0.09, 0.1, 0.2, -0.08, 0.05, 0.04), 2, -1, 0.9));
  } else {
    parts.push(part(new THREE.CapsuleGeometry(0.065, 0.74, 3, 8).translate(0.09, 0.47, 0), 1, 1, 0.92));
    parts.push(part(new THREE.CapsuleGeometry(0.065, 0.74, 3, 8).translate(-0.09, 0.47, 0), 1, -1, 0.92));
    parts.push(part(box(0.1, 0.07, 0.22, 0.09, 0.035, 0.04), 3, 1, 0.92), part(box(0.1, 0.07, 0.22, -0.09, 0.035, 0.04), 3, -1, 0.92));
  }
  return mergeGeometries(parts, false);
}

const SKIN = ['#8d5a3b', '#a8704a', '#6e4630', '#b98261', '#7c4f35', '#9a6444'];
const UPPER = ['#f1ece2', '#d9cfc0', '#3d5a80', '#7a2e2e', '#c97b2a', '#2f6b5a', '#e2b33a', '#8e6aa8', '#b8524a', '#ffffff', '#5b6b7a', '#d65a7a', '#3c3c3c'];
const LOWER = ['#2b2b30', '#4a4038', '#e8e2d4', '#3b4a63', '#5e5245', '#d8cfbf'];
const SARI = ['#c2185b', '#e65100', '#2e7d32', '#6a1b9a', '#f9a825', '#00838f', '#ad1457', '#d84315'];

export const crowdUniforms = { uTime: { value: 0 } };

function crowdMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  m.userData.patchKey = 'crowd';
  m.userData.extraPatch = (shader) => {
    Object.assign(shader.uniforms, crowdUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute float aSwing; attribute float aPivot;
        attribute vec3 aUpper; attribute vec3 aLower; attribute vec3 aSkin; attribute vec4 aAnim; // phase, walk, sit, unused
        uniform float uTime; varying vec3 vCol;
        mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }`)
      .replace('#include <beginnormal_vertex>', `
        float ph = aAnim.x; float walk = aAnim.y; float sit = aAnim.z;
        float ang = sin(ph) * 0.55 * walk * aSwing;
        bool isLeg = aPivot > 0.5 && aPivot < 1.0;
        if (sit > 0.5 && isLeg) ang = -1.45;          // seated: thighs forward
        if (sit > 0.5 && !isLeg && aSwing != 0.0) ang = -0.9; // arms forward to handlebar
        mat3 RR = rotX(ang);
        vec3 objectNormal = RR * normal;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        if (aSwing != 0.0) { transformed.y -= aPivot; transformed = RR * transformed; transformed.y += aPivot; }
        transformed.y += abs(sin(ph)) * 0.035 * walk;
        vCol = aPart < 0.5 ? aUpper : (aPart < 1.5 ? aLower : (aPart < 2.5 ? aSkin : vec3(0.05, 0.04, 0.035)));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vCol;');
  };
  return m;
}

// A batch of people sharing one InstancedMesh. Each person: {pos, yaw, scale, anim:[phase,walk,sit]}
class People {
  constructor(count, long, mat) {
    this.mesh = new THREE.InstancedMesh(humanGeometry(long), mat, count);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    const g = this.mesh.geometry;
    this.aUpper = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.aLower = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.aSkin = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.aAnim = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.aAnim.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aUpper', this.aUpper); g.setAttribute('aLower', this.aLower);
    g.setAttribute('aSkin', this.aSkin); g.setAttribute('aAnim', this.aAnim);
    this.count = count;
    this.used = 0;
  }
  add(upper, lower, skin) {
    const i = this.used++;
    const c = new THREE.Color();
    this.aUpper.setXYZ(i, ...c.set(upper).toArray());
    this.aLower.setXYZ(i, ...c.set(lower).toArray());
    this.aSkin.setXYZ(i, ...c.set(skin).toArray());
    return i;
  }
  set(i, pos, yaw, scale, phase, walk, sit) {
    _m.compose(pos, _q.setFromAxisAngle(_up, yaw), _s.setScalar(scale));
    this.mesh.setMatrixAt(i, _m);
    this.aAnim.setXYZW(i, phase, walk, sit, 0);
  }
  flush() {
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aAnim.needsUpdate = true;
  }
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

// Skinned crowd variants (see crowd.js). Tints: top garment / bottom garment.
const MEN = ['crowd_m1', 'crowd_m2', 'crowd_m3'];
// f3 = sari (blouse + sari with zari border + pallu), f4 = salwar kameez + dupatta (METHODS §22); listed twice = more common
const WOMEN = ['crowd_f1', 'crowd_f2', 'crowd_f3', 'crowd_f3', 'crowd_f4', 'crowd_f4'];
const JEANS = ['#ffffff', '#e6e6ea', '#b8bcc4', '#8c8f96'];          // m1/m3 keep their denim texture
const TOP_W = ['#c2185b', '#e65100', '#2e7d32', '#6a1b9a', '#f9a825', '#00838f', '#ad1457', '#d84315', '#f3e5d0', '#4a6fa5'];
const BLOUSE = ['#7b1e3a', '#f2c14e', '#1f5f8b', '#2e7d32', '#5e2a84', '#c75b12', '#e9e1d0'];
const KAMEEZ = ['#f7e7c6', '#b3d4c1', '#f4b6c2', '#9fc5e8', '#e8a87c', '#c9b6e4', '#ffe08a', '#a3c585'];
const DUPATTA = ['#c2185b', '#e65100', '#00838f', '#6a1b9a', '#f9a825', '#ffffff', '#ad1457', '#2e7d32'];
function pickLook(V) {
  if (V.name === 'crowd_m2') return [pick(UPPER), pick(LOWER)];
  if (V.name.startsWith('crowd_m')) return [pick(UPPER), pick(JEANS)];
  if (V.name === 'crowd_f3') return [pick(BLOUSE), pick(SARI)];          // top = blouse, bottom = sari + pallu
  if (V.name === 'crowd_f4') return [pick(KAMEEZ), pick(DUPATTA)];       // top = kameez (incl. its long skirt), bottom = dupatta
  return [pick(TOP_W), pick(SARI)];
}

export function createLife(world, layout, obstacles, crowd, parked = []) {
  const mat = crowdMaterial();
  for (const V of Object.values(crowd)) world.add(V.mesh);
  const person = (female) => {
    const V = crowd[pick(female ? WOMEN : MEN)];
    const [top, bottom] = pickLook(V);
    return { V, idx: V.add(top, bottom) };
  };

  // ---- pedestrians ----
  const walkers = [];
  const lanes = [
    { x: [-5.3, -4.7] }, { x: [-3.9, -3.2] }, { x: [3.2, 3.9] }, { x: [4.7, 5.6] },
  ];
  for (let i = 0; i < 150; i++) {
    const female = rng() < 0.4;
    const lane = pick(lanes);
    const standing = rng() < 0.3;
    walkers.push({
      ...person(female), standing, clip: standing ? 'idle' : 'walk',
      pos: new THREE.Vector3(R(lane.x[0], lane.x[1]), 0, R(layout.zMin, layout.zMax)),
      dir: rng() < 0.5 ? 1 : -1,
      speed: standing ? 0 : R(1.05, 1.45),
      scale: R(0.96, 1.04),
      phase: R(0, 1),
      yaw: standing ? (lane.x[0] < 0 ? -Math.PI / 2 : Math.PI / 2) + R(-1.2, 1.2) : 0,
    });
  }
  // a chatting group in front of the chai stall
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    walkers.push({ ...person(k === 3), standing: true, clip: k % 2 ? 'chat' : 'idle', pos: new THREE.Vector3(-4.4 + Math.cos(a) * 0.8, 0, 31 + Math.sin(a) * 0.8), dir: 1, speed: 0, scale: R(0.97, 1.03), phase: R(0, 1), yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });
  }

  // ---- people on the ghat steps and plaza (§52): stand / chat at a home spot facing the river; the only walkers
  // that can end up in the water (punched or knocked off the steps). Heights follow ground(), set by main.js.
  const GHAT = { x: [-14.5, 8], north: -172, water: -1.3, plazaZ: -168 };
  for (let k = 0; k < 10; k++) {
    const onSteps = k < 6, x = R(GHAT.x[0], GHAT.x[1]);
    const z = onSteps ? GHAT.north - 0.27 - 0.55 * Math.floor(R(0, 3.6)) : R(-170.5, -166.5);
    const yaw = Math.PI + R(-0.7, 0.7), clip = rng() < 0.3 ? 'chat' : 'idle';
    walkers.push({ ...person(rng() < 0.4), standing: true, clip, pos: new THREE.Vector3(x, 0, z), dir: 1, speed: 0, scale: R(0.97, 1.03), phase: R(0, 1), yaw,
      ghat: { x, z, yaw, clip } });
  }
  let ground = () => 0;
  let cows = [];                                       // cattle.cows, set by main.js (§53)
  const TAU = Math.PI * 2;

  // ---- traffic ----
  const vehicles = [];
  // instanced GLB traffic (vehicles.js); null -> old merged box primitives, one Group per vehicle
  const nParked = (k) => parked.filter((p) => p.kind === k).length;
  const fleet = createFleet(world, { auto: 3 + nParked('auto'), bike: 5 + nParked('bike') + 1 });   // +1 = traffic police bike (police.js)
  function addVehicle(kind, z, dir) {
    const autoCol = pick(['#c9a83a', '#5f7f3c', '#c9a83a', '#2f3a2f']);
    let g, h = null;
    if (fleet) {
      g = new THREE.Object3D();                       // transform holder only; drawing is instanced
      h = fleet.add(kind, kind === 'auto' ? AUTO_LIVERY[autoCol] : { paint: pick(BIKE_PAINT) });
    } else {
      g = kind === 'auto' ? autoRickshaw(autoCol) : motorbike();
      mergeStatic(g);
      world.add(g);
    }
    const v = { g, h, spin: 0, kind, dir, z, x: dir < 0 ? -1.8 : 1.8, laneX: dir < 0 ? -1.8 : 1.8, speed: kind === 'auto' ? R(4.5, 6.5) : R(6, 9), riders: [] };
    const nr = kind === 'auto' ? 1 : (rng() < 0.4 ? 2 : 1);
    for (let r = 0; r < nr; r++) {
      const female = kind === 'bike' && r === 1 && rng() < 0.6;
      v.riders.push({ ...person(female), phase: R(0, 1), seat: kind === 'auto' ? [0, 0.22, 0.55] : [0, 0.14, r === 0 ? -0.05 : -0.5] });
    }
    vehicles.push(v);
  }
  for (let i = 0; i < 3; i++) addVehicle('auto', R(layout.zMin, layout.zMax), i % 2 ? 1 : -1);
  for (let i = 0; i < 5; i++) addVehicle('bike', R(layout.zMin, layout.zMax), i % 2 ? -1 : 1);
  // parked vehicles (world.js): same fleet, no riders, no AI. `ob` = their traffic-obstacle entry, if any
  if (fleet) for (const p of parked) {
    const h = fleet.add(p.kind, p.kind === 'auto' ? AUTO_LIVERY[p.colour] : { paint: p.colour });
    const ob = obstacles.find((o) => Math.hypot(o.x - p.x, o.z - p.z) < 0.5) || null;
    vehicles.push({ g: new THREE.Object3D(), h, spin: Math.random() * 6, kind: p.kind, dir: 1, z: p.z, x: p.x, laneX: p.x, speed: 0, cur: 0, yaw: p.ry, parked: true, ob, riders: [] });
  }

  const span = layout.zMax - layout.zMin;
  const wrap = (z) => (z < layout.zMin ? z + span : z > layout.zMax ? z - span : z);
  const tmp = new THREE.Vector3();

  // ---- gameplay hooks (drive.js / missions.js, METHODS §23) ----
  const hooks = { attack() {}, fight() {}, splash() {}, retch() {}, spew() {} };   // + water / retching (§52)          // set by main.js: a fighter's jab lands / a fight starts (§37)
  let threat = null;                                   // {x, z, r}: a driven vehicle people step away from
  const LANE_X = [-4.9, -3.6, 3.6, 5.0];
  const nearestLane = (x) => LANE_X.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  /** stop and stare at (x, z) for a few seconds (walkers within radius) */
  function alarm(x, z, radius = 14) {
    for (const w of walkers) {
      if (w.hidden || w.busy) continue;
      const d = Math.hypot(w.pos.x - x, w.pos.z - z);
      if (d > radius) continue;
      w.resume = w.resume || !w.standing;
      w.standing = true;
      w.pause = R(2.5, 5) + d * 0.05;
      w.face = Math.atan2(x - w.pos.x, z - w.pos.z);   // models face +z
    }
  }
  /** punched (METHODS §36): face the attacker, fall over backwards sliding away from them, lie still, get up
   *  and run. `down.t` drives it in update(). */
  /** temper (§37), decided at the first punch: about half the men and a fifth of the women hit back */
  function meet(w) {
    if (w.temper === undefined) w.temper = rng() < (w.V.name.startsWith('crowd_m') ? 0.55 : 0.22);
    if (w.hp === undefined) w.hp = w.temper ? 4 : 3;
  }
  /** a punch lands on w from (ax, az) with dmg 1 (jab) or 2 (the combo's hook) (METHODS §40). Health per person
   *  (3, fighters 4): above 0 they stagger back and either square up (fighters) or run; at 0 they go down.
   *  A fighter on guard blocks about a third of the jabs (never a hook). Returns 'block' | 'stagger' | 'down'. */
  function hurt(w, ax, az, dmg = 1) {
    meet(w); w.retch = null;
    w.goal = null; w.pause = 0; w.resume = false; w.toX = undefined;
    if (w.fight && !w.stag && dmg < 2 && w.fight.t > 0.4 && rng() < 0.33) {
      w.stag = stagger(w, ax, az, 0.1, 0.06, 0.22, 'block');
      return 'block';
    }
    w.hp -= dmg;
    if (w.hp <= 0) { knock(w, ax, az); return 'down'; }
    w.flee = null;
    w.stag = stagger(w, ax, az, dmg > 1 ? 0.55 : 0.3, dmg > 1 ? 0.5 : 0.26, dmg > 1 ? 0.55 : 0.36);
    return 'stagger';
  }
  function stagger(w, ax, az, dist, tilt, dur, kind = 'hit') {
    w.yaw = Math.atan2(ax - w.pos.x, az - w.pos.z);
    const d = Math.hypot(w.pos.x - ax, w.pos.z - az) || 1;
    return { t: 0, dur, dist, tilt, kind, ax, az, ux: (w.pos.x - ax) / d, uz: (w.pos.z - az) / d, x0: w.pos.x, z0: w.pos.z };
  }
  /** rocked back: a quick shove away from the hitter with the body tipping back, then upright again; after it a
   *  fighter squares up (the first time with a shout), anyone else runs */
  function stagStep(w, dt) {
    const S = w.stag;
    S.t += dt;
    const u = Math.min(1, S.t / S.dur), push = 1 - (1 - Math.min(1, u * 2.2)) ** 2;
    w.pos.x = S.x0 + S.ux * S.dist * push; w.pos.z = S.z0 + S.uz * S.dist * push;
    const tilt = S.tilt * Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - u * 0.2);
    const clip = S.kind === 'block' && w.V.clips.punch ? 'punch' : 'idle';
    w.V.set(w.idx, w.pos, w.yaw, w.scale, clip, clip === 'punch' ? 0.02 : 0.1, Math.max(0, tilt));
    if (u < 1) return;
    w.stag = null;
    if (w.temper) { if (!w.fight) { w.fight = { t: 0, ph: 0 }; if (!w.shouted) { w.shouted = true; hooks.fight(w); } } }
    else if (!w.fight) w.flee = { t: R(6, 9), delay: 0, ax: S.ax, az: S.az };
  }
  /** floored, falling away from (ax, az). opt.slide: how far the body is thrown (0.7 m for a punch); opt.car: run
   *  over (§48): no fighting back after it, they get up and run */
  function knock(w, ax, az, opt = {}) {
    meet(w); w.retch = null;
    w.goal = null; w.pause = 0; w.resume = false; w.toX = undefined; w.flee = null; w.fight = null; w.stag = null;
    // a fighter gets up and comes at you again once; floored a second time, they have had enough and run (§40)
    w.downs = (w.downs || 0) + 1;
    w.yaw = Math.atan2(ax - w.pos.x, az - w.pos.z);
    const d = Math.hypot(w.pos.x - ax, w.pos.z - az) || 1;
    const ux = opt.ux ?? (w.pos.x - ax) / d, uz = opt.uz ?? (w.pos.z - az) / d;
    if (opt.ux !== undefined) w.yaw = Math.atan2(-ux, -uz);          // face back along the throw: the fall goes with it
    w.down = { t: 0, ax, az, ux, uz, x0: w.pos.x, z0: w.pos.z, lie: opt.car ? R(3.5, 5.5) : R(2.8, 4.2), slide: opt.slide ?? 0.7, fall: opt.car ? 0.38 : 0.5, car: !!opt.car };
  }
  /** everyone within radius (except `skip`) looks at (x, z) for a moment, then runs away from it */
  function scare(x, z, radius = 10, skip = null) {
    for (const w of walkers) {
      if (w === skip || w.hidden || w.busy || w.down || w.fight || w.stag || w.wet || w.retch) continue;
      const d = Math.hypot(w.pos.x - x, w.pos.z - z);
      if (d > radius) continue;
      w.goal = null; w.pause = 0; w.resume = false;
      w.flee = { t: R(4, 7), delay: R(0.1, 0.4) + d * 0.04, ax: x, az: z };
    }
  }
  /**
   * Vehicles hitting pedestrians (§48). Any vehicle rolling faster than 1.5 m/s — traffic, the constable, the one
   * you drive — checks the walkers against its footprint box (auto ±0.75 × ±1.45 m, bike ±0.4 × ±1.0, grown by
   * 0.25 m for the body), in the vehicle's own frame. A hit person is thrown along the vehicle's heading and off
   * to the side they were on (slide 1–3 m with speed), falls faster than from a punch, lies longer and then runs;
   * people around scatter. onEvent('runover', v, w, speed) lets main.js add heat when you were driving.
   */
  const HALF = { auto: [0.75, 1.45], bike: [0.4, 1.0] };
  // §61: only a vehicle coming at speed knocks anyone over. Below KNOCK_SPEED (4 m/s ≈ 14 km/h: creeping, braking,
  // edging round an obstacle) it just shoulders a walker aside, out of its footprint; cows likewise (traffic's
  // own push-out moves round them). Traffic cruises at 4.5–9 m/s, so a real hit still floors people.
  const KNOCK_SPEED = 4;
  function runOver() {
    for (const v of vehicles) {
      const sp = v.driven ? v.fwd || 0 : v.parked ? 0 : v.cur ?? 0;
      if (Math.abs(sp) < 0.3) continue;
      const [hx, hz] = HALF[v.kind] || HALF.auto, yaw = v.g.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
      // traffic hitting a cow that stepped out in front (§54); the vehicle you drive does this in drive.js, with
      // the closing speed of the actual contact. Cow body ≈ ±0.45 × ±0.9 m around its root.
      if (!v.driven && Math.abs(sp) > KNOCK_SPEED) for (const cw of cows) {
        if (cw.down) continue;
        const dx = cw.root.position.x - v.g.position.x, dz = cw.root.position.z - v.g.position.z;
        const lx = c * dx - s * dz, lz = s * dx + c * dz;
        if (Math.abs(lx) > hx + 0.45 || Math.abs(lz) > hz + 0.9) continue;
        onEvent('cowhit', v, cw, Math.abs(sp));
        v.cur = 0;                                     // and the vehicle stops dead against it
      }
      for (const w of walkers) {
        if (w.hidden || w.busy || w.down) continue;
        const dx = w.pos.x - v.g.position.x, dz = w.pos.z - v.g.position.z;
        const lx = c * dx - s * dz, lz = s * dx + c * dz;              // into the vehicle frame (+z ahead)
        if (Math.abs(lx) > hx + 0.25 || Math.abs(lz) > hz + 0.25) continue;
        if (Math.abs(sp) < KNOCK_SPEED) {               // a nudge: stepped aside to the side they are on
          const sd = lx >= 0 ? 1 : -1, push = hx + 0.26 - Math.abs(lx);
          w.pos.x += c * sd * push; w.pos.z -= s * sd * push;
          continue;
        }
        const fx = Math.sin(yaw) * Math.sign(sp), fz = Math.cos(yaw) * Math.sign(sp);
        const side = lx >= 0 ? 1 : -1, sx = c * side, sz = -s * side;   // vehicle's local ±x back to street space
        let ux = fx * 0.75 + sx * 0.65, uz = fz * 0.75 + sz * 0.65;
        const n = Math.hypot(ux, uz); ux /= n; uz /= n;
        knock(w, w.pos.x - ux, w.pos.z - uz, { ux, uz, slide: THREE.MathUtils.clamp(Math.abs(sp) * 0.25, 1, 3), car: true });
        scare(w.pos.x, w.pos.z, 9, w);
        if (v.driven && (!v.police || v.stolen)) v.fwd *= 0.85; else v.cur *= 0.6;     // a jolt
        onEvent('runover', v, w, Math.abs(sp));
      }
    }
  }
  /** start running away from (ax, az) along the footpath: down the street, away from that point */
  function fleeStep(w, dt) {
    const f = w.flee;
    if (f.delay > 0) {                                  // startled: turn to look first
      f.delay -= dt;
      w.yaw = Math.atan2(f.ax - w.pos.x, f.az - w.pos.z);
      w.phase += dt / w.V.clips.idle.duration;
      w.V.set(w.idx, w.pos, w.yaw, w.scale, 'idle', w.phase);
      return;
    }
    if (w.ghat) {                                       // on the ghat: run along the plaza, away from the water (§52)
      if (f.dir === undefined) f.dir = Math.sign(w.pos.x - f.ax) || 1;
      const run = !!w.V.clips.run, sp = run ? 3.4 : 3.0;
      w.pos.x += f.dir * sp * dt;
      if (w.pos.x < -30 || w.pos.x > 9) { f.dir = -f.dir; w.pos.x = THREE.MathUtils.clamp(w.pos.x, -30, 9); }
      w.pos.z += THREE.MathUtils.clamp(GHAT.plazaZ - w.pos.z, -dt * 1.5, dt * 1.5);
      w.yaw = f.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      w.phase += (dt * sp) / ((run ? 2.38 : 1.35) * w.scale);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, run ? 'run' : 'walk', w.phase);
      if ((f.t -= dt) <= 0) w.flee = null;
      return;
    }
    if (f.dir === undefined) f.dir = Math.sign(w.pos.z - f.az) || (rng() < 0.5 ? 1 : -1);
    // the run clip (crowd GLBs carry it since §36.2: 0.66 s per cycle at 3.6 m/s = 2.38 m per cycle); older
    // builds without it fall back to the walk clip sped up into a hurried trot
    const run = !!w.V.clips.run, sp = run ? 3.4 : 3.0;
    w.pos.z = wrap(w.pos.z + f.dir * sp * dt);
    const lx = nearestLane(w.pos.x);
    w.pos.x += THREE.MathUtils.clamp(lx - w.pos.x, -dt * 1.2, dt * 1.2);
    w.yaw = f.dir > 0 ? 0 : Math.PI;
    w.phase += (dt * sp) / ((run ? 2.38 : 1.35) * w.scale);
    w.V.set(w.idx, w.pos, w.yaw, w.scale, run ? 'run' : 'walk', w.phase);
    f.t -= dt;
    if (f.t <= 0) { w.flee = null; w.standing = false; w.clip = 'walk'; w.dir = f.dir; w.speed = w.speed > 0.5 ? w.speed : R(1.1, 1.4); }
  }
  // Knocked down. With the baked knock-down clips (§57: fall / lie / getup, tools/anim_gait.py) the body does the
  // falling: 'fall' is played over 1.6× the old topple time (0.8 s for a punch, 0.6 s for a car) while the body
  // slides, 'lie' loops while they lie there, 'getup' takes 1.6 s. Older GLBs without them fall back to the rigid
  // tilt about the feet (§36). One-shot clips are driven by phase (kept < 1: the last baked row is the end pose).
  function downStep(w, dt) {
    const D = w.down;
    D.t += dt;
    const anim = !!w.V.clips.fall;
    const FALL = anim ? D.fall * 1.6 : D.fall, UP = anim ? 1.6 : 0.8, ease = (u) => u * u * (3 - 2 * u);
    let tilt, clip = null, ph = 0;
    if (D.t < FALL) {                                   // knocked back: accelerating topple, slide 0.7 m
      const u = D.t / FALL;
      tilt = 1.45 * u * u;
      const s = D.slide * (1 - (1 - u) * (1 - u));
      w.pos.x = D.x0 + D.ux * s; w.pos.z = D.z0 + D.uz * s;
      clip = 'fall'; ph = Math.min(0.999, u);
    } else if (D.t < FALL + D.lie) {                    // on the ground, a small bounce at impact
      const k = D.t - FALL;
      tilt = 1.45 + 0.08 * Math.exp(-k * 9) * Math.sin(k * 30);
      clip = 'lie'; ph = k / (w.V.clips.lie ? w.V.clips.lie.duration : 3);
    } else if (D.t < FALL + D.lie + UP) {               // gets back up
      tilt = 1.45 * (1 - ease((D.t - FALL - D.lie) / UP));
      clip = 'getup'; ph = Math.min(0.999, (D.t - FALL - D.lie) / UP);
    } else {
      w.down = null;
      if (w.temper && w.downs < 2 && !D.car) { w.hp = 3; w.fight = { t: 0, ph: 0 }; if (!w.shouted) { w.shouted = true; hooks.fight(w); } }
      else w.flee = { t: R(6, 9), delay: 0, ax: D.ax, az: D.az };
      w.standing = false;
      return;
    }
    if (anim) w.V.set(w.idx, w.pos, w.yaw, w.scale, clip, ph);
    else w.V.set(w.idx, w.pos, w.yaw, w.scale, 'idle', 0.1, tilt);
  }
  /** in the river after you (§77): what the water is like where somebody chasing you stands. Over 1.35 m deep
   *  they swim (head at the surface, 1.0 m/s — a little slower than you swim, so you can get away); over 0.35 m
   *  they wade at 55 % of their pace; otherwise they are on dry ground (y = the floor there, the ghat steps too). */
  function wadeAt(x, z) {
    const g = ground(x, z), depth = GHAT.water - g;
    if (depth > 1.35) return { swim: true, y: GHAT.water - 1.3, k: 1 };
    return { swim: false, y: g, k: depth > 0.35 ? 0.55 : 1 };
  }
  /** hitting back (METHODS §37): run at the player, square up within reach and throw the baked punch loop
   *  (jabs land at phase 0.25 and 0.75 → hooks.attack). Gives up when the player gets in a vehicle, gets 14 m
   *  away, or after 30 s. Into the river after you (§77): wades in and swims (wadeAt), treading water beside you
   *  when close — no punches while either of you swims — and after 16 s of swimming gives up and makes for the
   *  ghat steps (the fallen-in swim back, waterStep). */
  const HIT_PH = [0.25, 0.75];
  function fightStep(w, dt, player) {
    const F = w.fight;
    F.t += dt;
    const W = wadeAt(w.pos.x, w.pos.z);
    if (W.swim) F.wetT = (F.wetT || 0) + dt;
    const quit = !player || F.t > 30 || (F.wetT || 0) > 16 || Math.hypot(player.x - w.pos.x, player.z - w.pos.z) > 14;
    if (quit) {
      w.fight = null; w.standing = false; w.clip = 'walk'; w.speed = w.speed > 0.5 ? w.speed : R(1.1, 1.4);
      if (GHAT.water - ground(w.pos.x, w.pos.z) > 0.05) w.wet = { t: 0, flounder: 0 };   // in the water: out by the steps
      return;
    }
    if (W.swim && !F.swim) hooks.splash(w);            // in over their head
    F.swim = W.swim;
    const dx = player.x - w.pos.x, dz = player.z - w.pos.z, d = Math.hypot(dx, dz) || 1e-3;
    w.yaw = Math.atan2(dx, dz);
    w.pos.y = W.swim ? W.y + 0.04 * Math.sin(F.t * 3) : W.y;
    const youSwim = player.y < GHAT.water - 0.9;
    if (W.swim || youSwim) {                            // swimming: no punches, just keep up with you
      if (d > 0.95 && (W.swim || d > 1.3)) {
        const sp = W.swim ? 1.0 : 1.8 * W.k, step = Math.min(sp * dt, d - 0.8);
        w.pos.x += (dx / d) * step; w.pos.z += (dz / d) * step;
        if (W.swim) { w.phase += dt / (w.V.clips.swim ? w.V.clips.swim.duration : 1.3); w.V.set(w.idx, w.pos, w.yaw, w.scale, w.V.clips.swim ? 'swim' : 'idle', w.phase, w.V.clips.swim ? -1.0 : 0); }
        else { w.phase += (dt * sp) / (1.35 * w.scale); w.V.set(w.idx, w.pos, w.yaw, w.scale, 'walk', w.phase); }
      } else {
        w.phase += dt / (w.V.clips.tread && W.swim ? w.V.clips.tread.duration : w.V.clips.idle.duration);
        w.V.set(w.idx, w.pos, w.yaw, w.scale, W.swim && w.V.clips.tread ? 'tread' : 'idle', w.phase);
      }
      F.ph = 0.05;
      return;
    }
    if (d > 0.95) {                                     // close in: run when far, step in when near
      const run = !!w.V.clips.run && d > 2.5 && W.k === 1, sp = (run ? 3.4 : 1.8) * W.k;
      const step = Math.min(sp * dt, d - 0.8);
      w.pos.x += (dx / d) * step; w.pos.z += (dz / d) * step;
      w.phase += (dt * sp) / ((run ? 2.38 : 1.35) * w.scale);
      F.ph = 0.05;                                      // the first jab comes ~0.2 s after arriving
      w.V.set(w.idx, w.pos, w.yaw, w.scale, run ? 'run' : 'walk', w.phase);
      return;
    }
    if (d < 0.65) { w.pos.x -= (dx / d) * dt * 0.8; w.pos.z -= (dz / d) * dt * 0.8; }   // too close: back off
    const prev = F.ph % 1; F.ph += dt / (w.V.clips.punch ? w.V.clips.punch.duration : 1.0);
    const now = F.ph % 1;
    for (const h of HIT_PH) if (prev < now ? prev < h && h <= now : h > prev || h <= now) hooks.attack(w);
    w.V.set(w.idx, w.pos, w.yaw, w.scale, w.V.clips.punch ? 'punch' : 'idle', F.ph);
  }
  /** a rider gets off: stands beside the vehicle staring at it, then walks off to the nearest footpath */
  function eject(v, r, k) {
    const side = k % 2 ? 1 : -1;
    const yaw = v.g.rotation.y;
    const pos = new THREE.Vector3(side * 1.1, 0, -0.3 * k).applyAxisAngle(_up, yaw).add(v.g.position);
    pos.y = 0;
    const w = { V: r.V, idx: r.idx, standing: true, clip: 'idle', pos, dir: rng() < 0.5 ? 1 : -1, speed: R(1.1, 1.4), scale: 1, phase: r.phase,
      yaw, pause: R(2.5, 4), face: Math.atan2(v.x - pos.x, v.z - pos.z), resume: true, toX: nearestLane(pos.x) };
    walkers.push(w);
    return w;
  }
  /** player takes vehicle v: riders are pushed off, AI stops (drive.js moves it from now on) */
  function steal(v, opt = {}) {
    // the traffic constable's bike (§62): police.js owns him and his body, so it takes him off (thrown down when
    // hauled off, opt.pull) and just hands the bike over
    if (v.police) { if (v.onSteal) v.onSteal(opt.pull || null); v.riders = []; v.driven = true; v.parked = false; v.fwd = 0; return; }
    // owners walking back to reclaim it stop where they are
    if (v.owners) for (const w of v.owners) if (w.goal === v) { w.goal = null; w.standing = true; w.pause = R(1.5, 3); w.face = Math.atan2(v.x - w.pos.x, v.z - w.pos.z); w.resume = true; }
    v.reclaimT = null;
    const owners = [];
    v.riders.forEach((r, k) => {
      if (r.walker && !r.owner) { release(v, r.walker, v.x + 1.2, v.z); return; }     // a taxi passenger
      const w = r.walker ? release(v, r.walker, v.x + (k % 2 ? 1.1 : -1.1), v.z) || r.walker : eject(v, r, k);
      // the driver, hauled out by the player (§60): starts beside the seat and is thrown down along the pull
      // (falls, lies, gets up: the §57 clips); a hot-tempered one comes back at you (§40), the rest run
      if (k === 0 && opt.pull) {
        const P = opt.pull;
        w.pos.set(P.x, 0, P.z);
        knock(w, P.x - P.ux, P.z - P.uz, { ux: P.ux, uz: P.uz, slide: 1.3 });
      }
      owners.push(w);
    });
    if (owners.length) v.owners = owners;           // they may come back for it (abandon)
    v.riders = [];
    v.driven = true; v.parked = false;
    v.yaw = v.g.rotation.y;
    v.fwd = v.cur ?? v.speed;                         // keep rolling at the speed it had
  }
  /** a walker near (x, z) is moved there to wait (taxi mission) */
  function borrowPassenger(x, z, faceYaw) {
    let best = null, bd = 1e9;
    for (const w of walkers) {
      if (w.hidden || w.busy || w.clip === 'chat') continue;
      const d = Math.hypot(w.pos.x - x, w.pos.z - z);
      if (d < bd) { bd = d; best = w; }
    }
    if (!best) return null;
    best.busy = true; best.standing = true; best.clip = 'idle';
    best.pos.set(x, 0, z); best.pause = 1e9; best.face = faceYaw;
    return best;
  }
  /** walker sits on the auto's rear bench */
  function board(v, w) {
    w.hidden = true;
    v.riders.push({ V: w.V, idx: w.idx, phase: 0, seat: [0, 0.5, -0.72], clip: 'sit', walker: w });
  }
  /** passenger gets off at (x, z) and walks away */
  function release(v, w, x, z) {
    v.riders = v.riders.filter((r) => r.walker !== w);
    w.hidden = false; w.busy = false;
    w.pos.set(x, 0, z); w.standing = true; w.clip = 'idle';
    w.pause = 2; w.face = Math.atan2(v.x - x, v.z - z); w.resume = true; w.toX = nearestLane(x);
    return w;
  }
  /** the player left stolen vehicle v: after `delay` s, once the player is 7 m away, its owners walk back,
   *  get on and ride off into traffic again (METHODS §25.5) */
  function abandon(v, delay = 10) {
    if (!v.owners || !v.owners.length) return;
    v.reclaimT = delay;
  }
  const SEATS = { auto: [[0, 0.22, 0.55], [0, 0.5, -0.72]], bike: [[0, 0.14, -0.05], [0, 0.14, -0.5]] };
  let onEvent = () => {};
  function updateReclaim(dt, who) {
    for (const v of vehicles) {
      if (v.reclaimT == null || v.driven || !v.parked) continue;
      v.reclaimT -= dt;
      if (v.reclaimT > 0 || v.reclaiming) continue;
      if (who && Math.hypot(who.x - v.x, who.z - v.z) < 7) continue;
      const near = v.owners.filter((w) => !w.hidden && !w.busy && Math.hypot(w.pos.x - v.x, w.pos.z - v.z) < 60);
      if (!near.length) { v.reclaimT = null; v.owners = null; continue; }   // they gave up; it stays parked
      v.reclaiming = near.length;
      near.forEach((w, k) => { w.goal = v; w.goalSide = k % 2 ? 1 : -1; w.pause = 0; w.standing = false; w.resume = false; w.toX = undefined; w.clip = 'walk'; });
    }
  }
  function arrive(w) {
    const v = w.goal; w.goal = null;
    w.hidden = true;
    v.riders.push({ V: w.V, idx: w.idx, phase: 0, seat: SEATS[v.kind][Math.min(v.riders.length, 1)], walker: w, owner: true });
    if (v.fallen) raise(v);                          // the first one back stands their dropped bike up (§72)
    if (--v.reclaiming > 0) return;
    if (v.fallen) { v.goWhenUp = true; return; }     // off they go once it is upright
    goBack(v);
  }
  // everyone is on: back into traffic
  function goBack(v) {
    v.reclaiming = 0; v.reclaimT = null; v.owners = null;
    v.parked = false; v.driven = false;
    v.dir = Math.cos(v.yaw) >= 0 ? 1 : -1;
    v.laneX = v.dir < 0 ? -1.8 : 1.8;
    v.speed = v.kind === 'auto' ? R(4.5, 6.5) : R(6, 9); v.cur = 0;
    if (v.ob) { v.ob.x = 1e4; v.ob.z = 1e4; }       // its parking spot is free now
    onEvent('reclaim', v);
  }
  // a dropped bike (§72, drive.js wreckStep leaves it `fallen`, on its side) stays down until somebody stands it
  // up: its owners when they come back for it, the constable before he gets on (police.js), you when you get on
  // (drive.js, through its own lean). raise() swings it upright over about a second (lean eased down at 1.7 rad/s,
  // its side lifted off the ground with it); then it is an ordinary parked bike again.
  function raise(v) { if (v.fallen) v.raising = true; }
  function raiseStep(v, dt) {
    const a = Math.max(0, Math.abs(v.lean || 0) - 1.7 * dt);
    v.lean = Math.sign(v.lean || 1) * a;
    v.y = 0.3 * Math.sin(a);
    if (a > 0) return;
    v.fallen = false; v.raising = false; v.lean = 0; v.y = 0;
    if (v.goWhenUp) { v.goWhenUp = false; goBack(v); }
  }
  const setThreat = (t) => { threat = t; };

  /**
   * In the river (§52). Falling in (a punch or knockdown that ends over water ≥ 0.35 m deep) cancels whatever
   * the person was doing: a splash (hooks.splash), 1.4 s of floundering in place (tread clip), then they make
   * for the ghat steps (the nearest point on the step ~2.4 m into the water, x kept on the ghat): swimming where
   * it is deep (swim clip, body tipped 1.0 rad forward about the hips, head at the surface), wading where they can
   * stand (walk clip on the bed). Once their feet are on a step above the waterline they drop to all fours and
   * retch (retchStep). Melee ignores people in the water; scare() leaves them alone.
   */
  function fallIn(w) {
    w.down = w.stag = w.fight = w.flee = w.retch = null; w.pause = 0;
    w.wet = { t: 0, flounder: 1.4 };
    hooks.splash(w);
  }
  function waterStep(w, dt) {
    const W = w.wet; W.t += dt;
    const g = ground(w.pos.x, w.pos.z), depth = GHAT.water - g, deep = depth > 1.35;
    if (W.t < W.flounder) {                            // came up spluttering
      w.pos.y = deep ? GHAT.water - 1.45 + 0.05 * Math.sin(W.t * 9) : g;
      w.phase += dt / (w.V.clips.tread ? w.V.clips.tread.duration : 2);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, w.V.clips.tread ? 'tread' : 'idle', w.phase);
      return;
    }
    const ex = THREE.MathUtils.clamp(w.pos.x, GHAT.x[0], GHAT.x[1]), ez = GHAT.north - 1.5;
    const dx = ex - w.pos.x, dz = ez - w.pos.z, d = Math.hypot(dx, dz) || 1e-3;
    const sp = deep ? 0.9 : 0.8;
    w.pos.x += (dx / d) * Math.min(d, sp * dt); w.pos.z += (dz / d) * Math.min(d, sp * dt);
    w.yaw = Math.atan2(dx, dz);
    const g2 = ground(w.pos.x, w.pos.z);
    if (g2 >= GHAT.water + 0.2) {                      // climbed out, one step clear of the water
      // on all fours the body spans ~1 m from hands to toes — longer than a 0.55 m tread, so facing up the steps
      // the shins would hang in the air over the step below. Kneel ALONG the step instead, on the middle of its tread.
      const k = Math.max(0, Math.floor((GHAT.north - w.pos.z) / 0.55));
      w.pos.z = GHAT.north - (k + 0.5) * 0.55; w.yaw = rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2;
      w.wet = null; w.pos.y = ground(w.pos.x, w.pos.z);
      w.retch = { t: 0, loops: rng() < 0.5 ? 2 : 3 };
      return;
    }
    if (deep) {
      w.pos.y = GHAT.water - 1.3;
      w.phase += dt / (w.V.clips.swim ? w.V.clips.swim.duration : 1.3);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, w.V.clips.swim ? 'swim' : 'idle', w.phase, w.V.clips.swim ? -1.0 : 0);
    } else {
      w.pos.y = g2;
      w.phase += (dt * sp) / (1.35 * w.scale);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, 'walk', w.phase);
    }
  }
  /** on all fours bringing the river back up (§52): the 'retch' clip (1.8 s a loop, heave at 0.42) 2–3 times.
   *  hooks.retch(w) on each heave (sound), hooks.spew(w, dt, k) through it (main.js pours from the head socket). */
  function retchStep(w, dt) {
    const Q = w.retch, L = w.V.clips.retch ? w.V.clips.retch.duration : 1.8;
    const p0 = (Q.t / L) % 1; Q.t += dt; const p1 = (Q.t / L) % 1;
    if (p0 < 0.4 && p1 >= 0.4) hooks.retch(w);
    if (p1 > 0.41 && p1 < 0.6) hooks.spew(w, dt, 1.25 - Math.abs(p1 - 0.47) * 4);
    w.V.set(w.idx, w.pos, w.yaw, w.scale, w.V.clips.retch ? 'retch' : 'idle', p1);
    if (Q.t >= L * Q.loops) w.retch = null;
  }
  /** ghat folk at rest: walk back to their spot (after a fight, a run or a swim), then stand / chat there */
  function homeStep(w, dt) {
    const H = w.ghat, dx = H.x - w.pos.x, dz = H.z - w.pos.z, d = Math.hypot(dx, dz);
    if (d > 0.25) {
      const step = Math.min(d, 1.2 * dt);
      w.pos.x += (dx / d) * step; w.pos.z += (dz / d) * step;
      w.yaw = Math.atan2(dx, dz);
      w.phase += (dt * 1.2) / (1.35 * w.scale);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, 'walk', w.phase);
      return;
    }
    if (w.pause > 0) { w.pause -= dt; w.yaw = w.face; } else w.yaw += ((((H.yaw - w.yaw + Math.PI) % TAU) + TAU) % TAU - Math.PI) * Math.min(1, dt * 2);   // the short way round
    w.phase += dt / w.V.clips[H.clip].duration;
    w.V.set(w.idx, w.pos, w.yaw, w.scale, w.pause > 0 ? 'idle' : H.clip, w.phase);
  }

  // ---- getting out of the way of the player's vehicle (§70). It used to be a slide: anyone inside a circle in
  // front of the vehicle was pushed sideways at 4 m/s, still facing up the street and walking on the spot (or
  // standing in their chat pose). Now each person in the vehicle's path (a corridor ahead of it, as long as
  // 2 m + 1.6 s of travel, 2.2 s with the horn) notices it after a reaction time (0.15–0.5 s, quicker for the
  // horn), turns to the side away from its path (towards the footpath if dead ahead) and walks or, when time
  // is short, runs clear of it, how fast set by how far they still have to go over the time left. Clear (or
  // once it has passed / stopped), they turn and stare at it for a moment, then carry on: walkers drift back to
  // their line, standers stay put. Pressed against the shop fronts with nowhere to go, they freeze facing it.
  function threatTo(w) {
    const T = threat;
    if (!T) return null;
    const dx = w.pos.x - T.x, dz = w.pos.z - T.z;
    const along = dx * T.hx + dz * T.hz, lat = dx * T.hz - dz * T.hx;     // lat > 0 = along (hz, -hx)
    const look = 2 + T.speed * (T.horn ? 2.2 : 1.6), clear = T.half + 0.85;
    if (along < -0.6 || along > look || Math.abs(lat) > clear + (T.horn ? 0.6 : 0)) return null;
    return { along, lat, clear, ttc: Math.max(0, along - T.half - 1) / Math.max(T.speed, 0.5) };
  }
  const xLimits = (w) => (w.pos.z > GHAT.plazaZ + 2 ? [-5.6, 5.9] : [-30, 9]);   // street footpaths / ghat plaza
  function evadeStep(w, dt) {
    let E = w.evade;
    const k = threatTo(w);
    if (!E) {
      if (!k) return false;
      // pick the side: away from the vehicle's line; dead ahead, towards their own footpath (the near kerb)
      let side = Math.abs(k.lat) > 0.25 ? Math.sign(k.lat) : 0;
      if (!side) { const ex = threat.hz; side = Math.sign(ex * (w.pos.x || 1)) || 1; }
      // not enough room that way (the shop fronts are close): cross to the other side instead, if that has more
      const room = (sd) => { const ex = threat.hz * sd, [x0, x1] = xLimits(w); return Math.abs(ex) < 0.2 ? 9 : (ex > 0 ? x1 - w.pos.x : w.pos.x - x0) / Math.abs(ex); };
      const needOf = (sd) => k.clear + 0.35 - sd * k.lat;              // lateral metres to clear on that side
      if (room(side) < needOf(side) && room(-side) - needOf(-side) > room(side) - needOf(side)) side = -side;
      w.evade = E = { side, react: threat.horn ? R(0.08, 0.25) : R(0.15, 0.5), v: 0, look: 0, walking: !w.standing && !(w.pause > 0),
        lane: w.laneX ?? w.pos.x, vx: threat.x, vz: threat.z, hx: threat.hz, hz: -threat.hx };
    }
    if (threat) { E.vx = threat.x; E.vz = threat.z; E.hx = threat.hz; E.hz = -threat.hx; }
    if (E.react > 0) { E.react -= dt; return false; }               // hasn't noticed yet: carries on as before
    const turn = (want, rate) => { w.yaw += ((((want - w.yaw + Math.PI) % TAU) + TAU) % TAU - Math.PI) * Math.min(1, dt * rate); };
    if (k && E.look === 0) {
      // escape: across the path, a little of the old walk kept so it reads as a swerve, not a sidestep
      const ex = E.hx * E.side, ez = E.hz * E.side;
      const need = Math.max(0, k.clear + 0.35 - Math.abs(k.lat));
      const sp = THREE.MathUtils.clamp((need / Math.max(k.ttc, 0.25)) * 1.4, 1.3, 3.8);
      E.v += (sp - E.v) * Math.min(1, dt * 6);
      const fw = E.walking ? w.dir * Math.min(w.speed, 1) * 0.35 : 0;
      const [x0, x1] = xLimits(w);
      const nx = w.pos.x + ex * E.v * dt;
      if (nx < x0 || nx > x1) {                                       // no room that way: back to the wall, freeze
        w.pos.x = THREE.MathUtils.clamp(nx, x0, x1);
        turn(Math.atan2(E.vx - w.pos.x, E.vz - w.pos.z), 10);
        w.phase += dt / w.V.clips.idle.duration;
        w.V.set(w.idx, w.pos, w.yaw, w.scale, 'idle', w.phase);
        return true;
      }
      w.pos.x = nx; w.pos.z += ez * E.v * dt + fw * dt; if (!w.ghat) w.pos.z = wrap(w.pos.z);   // the ghat lies outside the street loop
      turn(Math.atan2(ex * E.v, ez * E.v + fw), 9);
      const run = E.v > 2.3 && !!w.V.clips.run;
      w.phase += (dt * E.v) / ((run ? 2.38 : 1.35) * w.scale);
      w.V.set(w.idx, w.pos, w.yaw, w.scale, run ? 'run' : 'walk', w.phase);
      return true;
    }
    // clear: stop and stare at it, then go back to what they were doing
    if (E.look === 0) E.look = R(0.7, 1.5);
    E.look -= dt;
    turn(Math.atan2(E.vx - w.pos.x, E.vz - w.pos.z), 6);
    w.phase += dt / w.V.clips.idle.duration;
    w.V.set(w.idx, w.pos, w.yaw, w.scale, 'idle', w.phase);
    if (E.look <= 0 || (k && E.look < 0.5 && k.ttc < 0.8)) {
      w.evade = null;
      if (k) return true;                                           // still in the way: go again next frame
      if (E.walking) { w.laneX = E.lane; w.standing = false; }
      else w.face = w.yaw;
    }
    return true;
  }

  /** traffic police bike (police.js): white bike, rider in khaki; positioned by police.js like a driven car */
  function addPolice(x, z, yaw) {
    if (!fleet) return null;
    const h = fleet.add('bike', { paint: '#e9e9e6' });
    const V = crowd.crowd_m2 || Object.values(crowd)[0];
    const idx = V.add('#c2a66b', '#a68c58');
    const v = { g: new THREE.Object3D(), h, spin: 0, kind: 'bike', dir: 1, z, x, laneX: x, speed: 0, cur: 0, yaw, fwd: 0, police: true, driven: true, parked: false,
      riders: [{ V, idx, phase: 0, seat: [0, 0.14, -0.05] }] };
    vehicles.push(v);
    return v;
  }

  function update(dt, t, player, who = player) {
    crowdUniforms.uTime.value = t;
    updateReclaim(dt, who);
    for (const v of vehicles) if (v.raising) raiseStep(v, dt);
    for (const w of walkers) {
      if (w.hidden) continue;                          // drawn as a vehicle rider instead
      if (w.ghat) {                                    // ghat folk (§52): stand on the steps; fall in → swim out → retch
        if (w.wet) { waterStep(w, dt); continue; }
        const g = ground(w.pos.x, w.pos.z);
        if (g < GHAT.water - 0.35) { fallIn(w); waterStep(w, dt); continue; }
        w.pos.y = g;
      }
      if (w.wet) { waterStep(w, dt); continue; }       // a street walker who swam after you and gave up (§77)
      if (w.down) { downStep(w, dt); continue; }       // punched (§36)
      if (w.stag) { stagStep(w, dt); continue; }       // rocked by a punch (§40)
      if (w.fight) { fightStep(w, dt, player); continue; }   // hitting back (§37)
      if (w.flee) { fleeStep(w, dt); continue; }
      if (w.retch) { retchStep(w, dt); continue; }
      if ((w.evade || threat) && !w.busy && evadeStep(w, dt)) continue;   // out of the way of your vehicle (§70)
      if (w.ghat) { homeStep(w, dt); continue; }
      if (w.goal) {                                    // an owner walking back to their vehicle
        const v = w.goal;
        const side = new THREE.Vector3(w.goalSide * (v.kind === 'auto' ? 1.1 : 0.8), 0, 0).applyAxisAngle(_up, v.yaw);
        const dx = v.x + side.x - w.pos.x, dz = v.z + side.z - w.pos.z, d = Math.hypot(dx, dz);
        if (v.driven || !v.parked) { w.goal = null; w.standing = false; w.clip = 'walk'; continue; }
        if (d < 0.35) { arrive(w); continue; }
        const step = Math.min(d, 1.4 * dt);
        w.pos.x += (dx / d) * step; w.pos.z += (dz / d) * step;
        w.yaw = Math.atan2(dx, dz);
        w.phase += (dt * 1.4) / (1.35 * w.scale);
        w.V.set(w.idx, w.pos, w.yaw, w.scale, 'walk', w.phase);
        continue;
      }
      if (w.pause > 0) {                               // staring (theft reaction) / waiting passenger
        w.pause -= dt;
        w.yaw = w.face;
        w.phase += dt / w.V.clips.idle.duration;
        if (w.pause <= 0 && w.resume) { w.standing = false; w.clip = 'walk'; w.resume = false; }
        w.V.set(w.idx, w.pos, w.yaw, w.scale, 'idle', w.phase);
        continue;
      }
      if (w.toX !== undefined && !w.standing) {        // ejected rider heading for the footpath
        w.pos.x += THREE.MathUtils.clamp(w.toX - w.pos.x, -dt, dt);
        if (Math.abs(w.toX - w.pos.x) < 0.01) w.toX = undefined;
      }
      if (!w.standing) {
        const x0 = w.pos.x;
        w.pos.z = wrap(w.pos.z + w.dir * w.speed * dt);
        w.pos.y = 0;                                   // back on the street after a chase down the ghat (§77)
        // cows (§53): a cow standing in the footpath lane used to be walked straight through. Step sideways round
        // one that is 0–2.2 m ahead and within 1 m of the line, hard push-out under 0.75 m, and drift back to the
        // lane line (w.laneX, remembered on the first sidestep) once past.
        let dodge = false;
        for (const c of cows) {
          const p = c.root.position, dx = w.pos.x - p.x, ahead = (p.z - w.pos.z) * w.dir;
          if (ahead > -0.6 && ahead < 2.2 && Math.abs(dx) < 1.0) {
            if (w.laneX === undefined) w.laneX = w.pos.x;
            w.pos.x += (dx >= 0 ? 1 : -1) * dt * 1.6; dodge = true;
          }
          const d = Math.hypot(dx, p.z - w.pos.z);
          if (d < 0.75 && d > 1e-4) { w.pos.x = p.x + (dx / d) * 0.75; w.pos.z = p.z - ((p.z - w.pos.z) / d) * 0.75; }
        }
        if (!dodge && w.laneX !== undefined) { w.pos.x += THREE.MathUtils.clamp(w.laneX - w.pos.x, -dt * 0.6, dt * 0.6); if (Math.abs(w.laneX - w.pos.x) < 0.01) w.laneX = undefined; }
        w.phase += (dt * w.speed) / (1.35 * w.scale);          // walk clip covers 1.35 m per cycle
        // face where the feet go (§70): drifting back to the lane or round a cow used to be a sideways slide with
        // the body square to the street; now the heading leans into it (eased, so a one-frame push doesn't snap it)
        const want = Math.atan2((w.pos.x - x0) / Math.max(dt, 1e-3), w.dir * Math.max(w.speed, 0.3));
        w.yaw += ((((want - w.yaw + Math.PI) % TAU) + TAU) % TAU - Math.PI) * Math.min(1, dt * 8);
      } else {
        w.phase += dt / w.V.clips[w.clip].duration;
      }
      w.V.set(w.idx, w.pos, w.yaw, w.scale, w.clip, w.phase);
    }
    const blockers = obstacles.concat(player ? [player] : [], vehicles.filter((o) => o.parked || o.driven));
    for (const v of vehicles) {
      let roll = 0;                                    // signed ground speed for the wheels
      if (v.driven || v.parked) {                      // drive.js writes x, z, yaw, fwd (and y on the ghat / in the river, §68)
        v.g.position.set(v.x, (v.y || 0) + (v.lift || 0), v.z);   // lift: a dropped bike being stood up (§72)
        v.g.rotation.y = v.yaw;
        roll = v.driven ? v.fwd : 0;
        if (v.ob) { v.ob.x = v.x; v.ob.z = v.z; }
      } else {
        // obstacle avoidance (§47): shift lane round a cow / parked or driven vehicle / the player ahead, by the same
        // clearance the push-out below enforces (both radii + 0.25 m). It used to look only 1.6 m sideways and
        // shift 1.9 m while the push-out wanted 2.3 m round a parked auto: at that edge the lane target flipped
        // every frame against the push-out and the vehicle shook on the spot, never getting past. The side to pass
        // on is chosen once per obstacle (v.avoid) and kept, and flipped only if the street edge leaves no room.
        const rv = v.kind === 'auto' ? 1.15 : 0.8;
        let target = v.laneX, want = v.held ? 0 : v.speed, nearest = null;   // held: being carjacked (§60)
        for (const o of blockers) {
          if (o === v) continue;
          const ahead = (o.z - v.z) * v.dir;
          if (ahead <= -0.5 || ahead >= 14) continue;   // 14 m (was 9): a steered vehicle needs room to change lane (§53)
          const ro = o.kind ? (o.kind === 'auto' ? 1.15 : 0.8) : o.r ?? 0.9, clear = rv + ro + 0.25;
          if (Math.abs(o.x - v.x) >= clear) continue;
          // a parked vehicle is listed twice (its obstacle spot and the vehicle): same place, keep the wider one
          if (!nearest || ahead < nearest.ahead - 0.5 || (Math.abs(ahead - nearest.ahead) <= 0.5 && clear > nearest.clear)) nearest = { o, ahead, clear };
        }
        if (nearest) {
          const { o, clear } = nearest;
          if (!v.avoid || v.avoid.o !== o) v.avoid = { o, side: v.x >= o.x ? 1 : -1 };
          let tx = o.x + v.avoid.side * clear;
          if (Math.abs(tx) > 3.4) { v.avoid.side *= -1; tx = o.x + v.avoid.side * clear; }
          if (Math.abs(tx) > 3.4) want = 0;                                       // no room either side: wait
          else target = tx;
          // still well off the passing line and close: ease off so the turn-in fits before the obstacle (§53)
          if (Math.abs(target - v.x) > 0.4 && nearest.ahead < 7) want = Math.min(want, 1.2 + nearest.ahead * 0.45);
        } else v.avoid = null;
        // traffic ahead in the same direction: keep a gap instead of driving into it (they used to stack up)
        for (const o of vehicles) {
          if (o === v || o.parked || o.driven || o.dir !== v.dir || Math.abs(o.x - v.x) > 1.3) continue;
          const ahead = (o.z - v.z) * v.dir;
          if (ahead > 0 && ahead < 2.8) want = 0;
          else if (ahead > 0 && ahead < 7) want = Math.min(want, o.cur ?? o.speed);
        }
        target = THREE.MathUtils.clamp(target, -3.4, 3.4);
        const cur0 = v.cur ?? v.speed;
        v.cur = cur0 + (want - cur0) * Math.min(1, dt * (v.held ? 5 : 2.5));
        // steering (§53): the vehicle used to slide sideways toward the target lane (x eased straight to it) with its
        // nose turned a token 0.08 rad per metre, so it crabbed round obstacles like a cursor. Now it drives: aim at
        // the target lane a look-ahead in front (pure pursuit, ≥ 3.2 m or 1.4 s), turn the heading toward that at a
        // rate that needs speed (a stopped vehicle can't turn on the spot), and move only along the heading.
        const look = Math.max(3.2, v.cur * 1.4);
        const hDes = THREE.MathUtils.clamp(Math.atan2(target - v.x, look), -0.5, 0.5) * v.dir;
        const h0 = v.head || 0;
        v.head = h0 + (hDes - h0) * Math.min(1, dt * 3.5 * Math.min(1, v.cur / 2));
        const yaw = (v.dir > 0 ? 0 : Math.PI) + v.head;
        v.x += Math.sin(yaw) * v.cur * dt;
        v.z = wrap(v.z + Math.cos(yaw) * v.cur * dt);
        if (Math.abs(v.x) > 3.4) { v.x = Math.sign(v.x) * 3.4; v.head *= 0.8; }
        // never drive *through* a cow or a parked/driven vehicle (METHODS §25.6): circles, push out, slow down.
        // The lane-shift above only looks ahead, so a cow stepping in from the side used to end up inside an auto.
        for (const o of obstacles) {
          const dx = v.x - o.x, dz = v.z - o.z, d = Math.hypot(dx, dz), min = rv + 0.9;
          if (d < min && d > 1e-4) { v.x += (dx / d) * (min - d); v.z += (dz / d) * (min - d); v.cur *= 0.5; }
        }
        for (const o of vehicles) {
          if (o === v || !(o.parked || o.driven)) continue;
          const dx = v.x - o.x, dz = v.z - o.z, d = Math.hypot(dx, dz), min = rv + (o.kind === 'auto' ? 1.15 : 0.8);
          if (d < min && d > 1e-4) { v.x += (dx / d) * (min - d); v.z += (dz / d) * (min - d); v.cur *= 0.5; }
        }
        v.g.position.set(v.x, 0, v.z);
        v.g.rotation.y = yaw;
        roll = v.cur;
        // what the body shows: front wheels at the bicycle-model angle for this turn rate (δ = atan(ω·L / v)),
        // a nose dip when braking / squat when pulling away, bikes leaning into the turn, autos rolling out a little
        const w = (v.head - h0) / Math.max(dt, 1e-3), L = v.kind === 'auto' ? 1.9 : 1.3;
        const acc = (v.cur - cur0) / Math.max(dt, 1e-3);
        const k = Math.min(1, dt * 8);
        v.steerV = (v.steerV || 0) + (THREE.MathUtils.clamp(Math.atan((w * L) / Math.max(1, v.cur)), -0.5, 0.5) - (v.steerV || 0)) * k;
        v.pitchV = (v.pitchV || 0) + (THREE.MathUtils.clamp(-acc * 0.012, -0.035, 0.05) - (v.pitchV || 0)) * Math.min(1, dt * 5);
        const side = Math.atan((v.cur * w) / 9.8);
        v.leanV = (v.leanV || 0) + ((v.kind === 'bike' ? -THREE.MathUtils.clamp(side, -0.35, 0.35) : THREE.MathUtils.clamp(side, -0.4, 0.4) * 0.15) - (v.leanV || 0)) * Math.min(1, dt * 5);
      }
      if (v.h) {
        v.spin = (v.spin + (roll * dt) / fleet.radius(v.kind)) % (Math.PI * 2); // rolling: angle = distance / r
        if (v.driven) fleet.set(v.h, v.g.position, v.g.rotation.y, v.spin, v.lean || 0, v.steerV || 0, v.pitchV || 0);
        else if (v.drowned || v.fallen) fleet.set(v.h, v.g.position, v.g.rotation.y, v.spin, v.lean || 0, 0, v.pitchV || 0);   // on the riverbed, nose down; a dropped bike on its side (§72)
        else if (v.parked) fleet.set(v.h, v.g.position, v.g.rotation.y, v.spin);
        else fleet.set(v.h, v.g.position, v.g.rotation.y, v.spin, v.leanV, v.steerV, v.pitchV);
      }
      for (const r of v.riders) {
        tmp.set(r.seat[0], r.seat[1], r.seat[2]).applyAxisAngle(_up, v.g.rotation.y).add(v.g.position);
        r.phase += dt / 5;
        r.V.set(r.idx, tmp, v.g.rotation.y, 1, r.clip || 'ride', r.phase);
      }
    }
    runOver();
    if (fleet) fleet.flush();
    for (const V of Object.values(crowd)) V.flush();
  }
  return { update, vehicles, walkers, crowd, crowdMaterial: mat, set ground(f) { ground = f; }, set cows(c) { cows = c; }, steal, alarm, knock, hurt, scare, hooks, borrowPassenger, board, release, setThreat, abandon, raise, wadeAt, addPolice,
    set onEvent(f) { onEvent = f; } };
}

// Stand-alone animated human for the player (same shader).
export function createPlayerVisual(mat) {
  const P = new People(1, false, mat);
  P.add('#2f4d6b', '#3a3530', '#8d5a3b');
  P.set(0, new THREE.Vector3(), 0, 1, 0, 0, 0);
  P.flush();
  return P;
}

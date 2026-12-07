// The river at the south end of the street (METHODS §28): a murky, slowly flowing surface with rubbish drifting
// on the current, swimming (tread / breaststroke, slower in water, carried downstream), river contamination that
// makes you sick the longer you stay in, hand pumps to wash it off, and a rowed ferry across (₹30).
// The banks, ghats and rail bridge are static geometry built in world.js (buildRiverbanks); heights come from
// world.js groundAt(). Everything here is in street space (children of the rotated world group).
import * as THREE from 'three';
import { RIVER, groundAt, riverFlowAt } from './world.js';
import { createRubbish, createTrashMats, createSunken } from './rubbish.js';
import { applyWetness, updateWetness, soak } from './wetness.js';
import { createFootprints } from './footprints.js';
import { boat, oars, BOAT } from './boat.js';
import { armIK, armBonesOf, rotateBoneWorld } from './ik.js';

const Rv = RIVER;
const MID = (Rv.north + Rv.south) / 2, HALF = (Rv.north - Rv.south) / 2;
export const flowAt = riverFlowAt;
const f = (v) => `(${v.toFixed(3)})`;
/** GLSL twin of world.js groundAt/bedAt (silt shelves + ghat steps), so the water knows how deep it is */
const GROUND_GLSL = `
float rvBed(float z) {
  float dw = min(${f(Rv.north)} - z, z - ${f(Rv.south)}), t = clamp((dw - 0.4) / 7.0, 0.0, 1.0);
  return ${f(Rv.water - Rv.shelf)} + ${f(Rv.bed - Rv.water + Rv.shelf)} * t * t * (3.0 - 2.0 * t);
}
float rvGround(vec2 p) {
  float g = rvBed(p.y), dN = (${f(Rv.north)} - p.y) / ${f(Rv.tread)}, dS = (p.y - ${f(Rv.south)}) / ${f(Rv.tread)};
  if (p.x >= ${f(Rv.ghat[0])} && p.x <= ${f(Rv.ghat[1])} && dN < ${f(Rv.steps)}) g = max(g, -(floor(dN) + 1.0) * ${f(Rv.rise)});
  if (p.x >= ${f(Rv.farGhat[0])} && p.x <= ${f(Rv.farGhat[1])} && dS < ${f(Rv.steps)}) g = max(g, -(floor(dS) + 1.0) * ${f(Rv.rise)});
  return g;
}`;

// ------------------------------------------------------------------ water surface
/** MeshStandardMaterial + a shader patch (via atmosphere.js patchHaze's extraPatch hook, so CSM shadows and the
 *  haze still apply): a ripple height field of three value-noise octaves scrolled by the current perturbs the
 *  normal (fading with distance so it does not alias), and streaky foam/scum patches, denser along the banks,
 *  are mixed into the murky olive-brown base colour and roughen the surface where they float. */
function waterMaterial(uTime) {
  // transparent (METHODS §31): alpha comes from how much murky water the view ray crosses before the bed
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.27, metalness: 0, side: THREE.DoubleSide, transparent: true });
  // one pass for both sides: three's default two-pass (back, then front) for transparent double-sided materials
  // left the underside invisible from below (METHODS §31.2)
  m.forceSinglePass = true;
  m.userData.patchKey = 'river-water';   // patchHaze builds the program cache key from this (else the program is shared)
  m.envMapIntensity = 0.28;
  m.userData.extraPatch = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRP;\nvarying vec3 vTx;\nvarying vec3 vTz;\nvarying vec3 vTy;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vRP = position;
vTx = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
vTz = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
vTy = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
varying vec3 vRP; varying vec3 vTx; varying vec3 vTz; varying vec3 vTy;
${GROUND_GLSL}
float rvFoam;
float rvOil;
float rvH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rvN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rvH(i), rvH(i + vec2(1.0, 0.0)), f.x), mix(rvH(i + vec2(0.0, 1.0)), rvH(i + vec2(1.0, 1.0)), f.x), f.y); }
float rvFlow(float z) { float u = (z - ${MID.toFixed(2)}) / ${HALF.toFixed(2)}; return ${Rv.flow.toFixed(3)} * max(0.0, 1.0 - u * u) + 0.04; }
float rvWave(vec2 p) {
  float s = rvFlow(p.y) * uTime;
  return rvN(p * vec2(0.9, 1.4) - vec2(s, 0.0)) * 0.5
       + rvN(p * vec2(2.3, 2.9) + vec2(-s * 1.3, uTime * 0.12)) * 0.3
       + rvN(p * 5.1 + vec2(-s * 2.0, -uTime * 0.2)) * 0.2
       + rvN(p * 12.7 + vec2(-s * 3.1, uTime * 0.55)) * 0.09;      // fine wind chop: sun glitter
}
// thin oil film: an interference palette that shifts with the film thickness and the view angle
vec3 rvIrid(float t) { return 0.5 + 0.5 * cos(6.2832 * (vec3(0.0, 0.33, 0.67) + t)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vRP.xz;
  float s = rvFlow(p.y) * uTime;
  float streak = rvN(vec2((p.x - s) * 0.35, p.y * 1.7));
  float blot = rvN((p - vec2(s, 0.0)) * 0.8);
  float bank = exp(-min(abs(p.y - (${Rv.north.toFixed(1)})), abs(p.y - (${Rv.south.toFixed(1)}))) * 0.45);
  rvFoam = smoothstep(0.68, 0.86, streak * 0.6 + blot * 0.4);
  rvFoam = max(rvFoam, bank * smoothstep(0.45, 0.8, blot));
  // waterline foam where the ghat steps leave the water (the step whose top is just above the surface)
  float gN = step(${Rv.ghat[0].toFixed(1)}, p.x) * step(p.x, ${Rv.ghat[1].toFixed(1)}) * exp(-abs(p.y - (${(Rv.north - 5 * Rv.tread).toFixed(2)})) * 2.2);
  float gS = step(${Rv.farGhat[0].toFixed(1)}, p.x) * step(p.x, ${Rv.farGhat[1].toFixed(1)}) * exp(-abs(p.y - (${(Rv.south + 5 * Rv.tread).toFixed(2)})) * 2.2);
  rvFoam = max(rvFoam, (gN + gS) * smoothstep(0.25, 0.65, rvN(p * vec2(2.5, 4.0) - vec2(uTime * 0.3, 0.0))));
  // base: olive-grey with drifting brown silt plumes, browner and more opaque along the banks
  vec2 adv = p - vec2(s * 0.7, 0.0);
  float silt = smoothstep(0.35, 0.75, rvN(adv * 0.06) * 0.6 + rvN(adv * 0.19) * 0.4);
  vec3 murk = mix(vec3(0.12, 0.14, 0.08), vec3(0.17, 0.16, 0.095), rvN(p * 0.12));
  murk = mix(murk, vec3(0.21, 0.16, 0.09), max(silt * 0.7, bank * 0.6));
  // scum dots: tiny pale specks riding the current (soap, fat, pollen)
  // (round, jittered within 20 cm cells: square cells read as a grid of tiles)
  vec2 sc = floor(adv * 5.0), sf = fract(adv * 5.0) - 0.5 - (vec2(rvH(sc), rvH(sc + 7.0)) - 0.5) * 0.6;
  float sr = 0.05 + 0.08 * rvH(sc + 3.0);
  float speck = step(0.78, rvH(sc + 11.0)) * (1.0 - smoothstep(sr * 0.5, sr, length(sf * vec2(1.0, 1.5)))) * smoothstep(0.4, 0.8, blot);
  // oil sheen patches
  float oil = smoothstep(0.72, 0.9, rvN(adv * 0.21 + 11.0)) * (1.0 - rvFoam);
  rvOil = oil;
  diffuseColor.rgb = mix(murk, vec3(0.58, 0.56, 0.47), max(rvFoam * 0.8, speck * 0.6));
  diffuseColor.rgb += rvIrid(rvN(p * 1.3 + 3.0) * 1.5 + dot(normalize(vViewPosition), vec3(0.0, 0.0, 1.0))) * oil * 0.07;
  if (!gl_FrontFacing) diffuseColor.rgb = murk * 0.7;   // seen from below
  // see-through: light goes down to the bed and back up the view ray; murky water (about 1 m visibility) eats it.
  // Shallow steps and the bank shelves show their bottom, the channel and grazing views stay opaque.
  float depth = max(0.0, ${f(Rv.water)} - rvGround(p));
  float cosV = max(abs(dot(normalize(vViewPosition), normalize(vTy))), 0.08);
  float trans = exp(-depth * (1.0 + 1.0 / cosV) * 0.45);
  diffuseColor.a = 1.0 - trans * 0.92 * (1.0 - max(rvFoam, speck));
  if (!gl_FrontFacing) diffuseColor.a = 0.9;
}`)
      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(1.35));   // sun glitter: sparkle, but no blown-out white column under bloom
#include <opaque_fragment>`)
      // seen from below (METHODS §31.2). Runs after the haze (fog_fragment, already tone-mapped sRGB):
      // Snell's window overhead (sky through a ~97° cone, broken into a bright network by the ripples, a
      // bright rim at its edge), total internal reflection of the dark murk outside it, scum blocking the light,
      // and only part of the underwater haze on top so the window still glows through the murk.
      .replace('#include <fog_fragment>', `#include <fog_fragment>
#ifdef USE_FOG
if (!gl_FrontFacing) {
  vec2 p = vRP.xz;
  float up = dot(normalize(-vViewPosition), normalize(vTy));
  float w0 = rvWave(p), wx = rvWave(p + vec2(0.15, 0.0)), wz = rvWave(p + vec2(0.0, 0.15));
  vec2 slope = vec2(wx - w0, wz - w0) / 0.15;
  float edge = 0.66 + (w0 - 0.5) * 0.08;
  float win = smoothstep(edge - 0.025, edge + 0.05, up);
  float net = pow(1.0 - abs(rvN(p * 1.7 + slope * 0.7 - vec2(uTime * 0.25, 0.0)) - rvN(p * 2.4 - slope * 0.6 + vec2(0.0, uTime * 0.2) + 4.0)), 6.0);
  vec3 sky = vec3(0.93, 0.86, 0.56) * (0.62 + 0.42 * smoothstep(0.66, 1.0, up)) * (0.8 + 0.45 * net);
  vec3 tir = vec3(0.075, 0.08, 0.035) * (0.75 + 0.7 * net);
  float rim = exp(-abs(up - edge) * 45.0);
  vec3 col = mix(tir, sky, win) + vec3(0.55, 0.5, 0.28) * rim * 0.45;
  col *= 1.0 - max(rvFoam * 0.8, rvOil * 0.25);
  gl_FragColor.rgb = mix(col, hz.rgb, hz.a * 0.5);
  gl_FragColor.a = 1.0;
}
#endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.85, rvFoam);
roughnessFactor = mix(roughnessFactor, 0.14, rvOil);       // oil film is glassy`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 p = vRP.xz; float e = 0.07;
  float h0 = rvWave(p), hx = rvWave(p + vec2(e, 0.0)), hz = rvWave(p + vec2(0.0, e));
  float k = 0.13 * (1.0 - rvFoam * 0.7) * (1.0 - rvOil * 0.8) / (1.0 + length(vViewPosition) / 35.0);
  normal = normalize(normal - (normalize(vTx) * (hx - h0) + normalize(vTz) * (hz - h0)) / e * k);
}`);
  };
  return m;
}

// ------------------------------------------------------------------ boats, pumps, ripples
// boats: src/boat.js (§74)

function pump(setupMaterial) {
  const g = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: '#2e6b4a', roughness: 0.55, metalness: 0.5 }); setupMaterial(iron);
  const stone = new THREE.MeshStandardMaterial({ color: '#8f877a', roughness: 0.95 }); setupMaterial(stone);
  const add = (geo, m, x, y, z, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.z = rz; o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  add(new THREE.BoxGeometry(1.4, 0.12, 1.4), stone, 0, 0.06, 0);                    // wet platform
  add(new THREE.CylinderGeometry(0.09, 0.11, 0.95, 10), iron, 0, 0.6, 0);
  add(new THREE.CylinderGeometry(0.13, 0.13, 0.32, 10), iron, 0, 1.15, 0);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 6), iron, 0.12, 0.98, 0, Math.PI / 2.3);   // spout
  add(new THREE.BoxGeometry(0.9, 0.05, 0.05), iron, -0.45, 1.32, 0, -0.35);         // handle
  return g;
}

function createRipples(parent) {
  const geo = new THREE.RingGeometry(0.955, 1, 48).rotateX(-Math.PI / 2);   // thin: thick rings read as painted lines
  const pool = [];
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#dcd8c4', transparent: true, opacity: 0, depthWrite: false, fog: false }));
    m.visible = false; m.renderOrder = 2; parent.add(m);
    pool.push({ m, age: 9, life: 1, size: 1 });
  }
  let next = 0;
  return {
    spawn(x, z, size = 1, life = 1.4) { const r = pool[next++ % pool.length]; r.age = 0; r.life = life; r.size = size; r.m.position.set(x, Rv.water + 0.03, z); r.m.visible = true; },
    update(dt) {
      for (const r of pool) {
        if (!r.m.visible) continue;
        r.age += dt;
        const u = r.age / r.life;
        if (u >= 1) { r.m.visible = false; continue; }
        r.m.scale.setScalar(r.size * (0.3 + u * 1.4));
        r.m.material.opacity = 0.2 * (1 - u) * Math.min(1, u * 8);
      }
    },
  };
}

/** droplet bursts (METHODS §32): one pooled Points system with per-point size and alpha. Drops are thrown up and
 *  out and fall under gravity; where one lands back on the water it may leave a tiny ring. Mist puffs are big,
 *  faint, slow points. Drips are single drops falling off a body that has just left the water. */
function createSplash(parent, ripples) {
  const N = 900, pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), size = new Float32Array(N), alpha = new Float32Array(N);
  const age = new Float32Array(N).fill(99), life = new Float32Array(N), kind = new Uint8Array(N), a0 = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 500 }, uColor: { value: new THREE.Color('#e9e5d2') } },
    vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; vA = aAlpha; }`,
    fragmentShader: `uniform vec3 uColor; varying float vA;
      void main() { vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5 || vA <= 0.0) discard;
        float hi = smoothstep(0.22, 0.0, length(c - vec2(-0.13, -0.15)));          // sun glint on the drop
        gl_FragColor = vec4(uColor * (0.8 + 0.6 * hi), smoothstep(0.5, 0.18, d) * vA * (0.5 + 0.5 * hi)); }`,
    transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 3;
  parent.add(pts);
  // churned foam where the surface broke: blotchy off-white disks that spread a little and fade (pool of 6)
  const fc = document.createElement('canvas'); fc.width = fc.height = 128; const fg = fc.getContext('2d');
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * 6.2832, r = Math.random() ** 0.7 * 50, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, rr = 4 + Math.random() * 12;
    const gr = fg.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, `rgba(240,236,220,${0.35 + Math.random() * 0.4})`); gr.addColorStop(1, 'rgba(240,236,220,0)');
    fg.fillStyle = gr; fg.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  const foamTex = new THREE.CanvasTexture(fc);
  const foam = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    m.visible = false; m.renderOrder = 2; parent.add(m); foam.push({ m, age: 9, life: 2, size: 1 });
  }
  let nextFoam = 0;
  let next = 0, live = 0, ringBudget = 0;
  const emit = (k, x, y, z, vx, vy, vz, s, l, a) => {
    const i = next; next = (next + 1) % N;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    size[i] = s; age[i] = 0; life[i] = l; kind[i] = k; a0[i] = a; alpha[i] = a; live = N;
  };
  const R = Math.random;
  return {
    /** k ≈ 0.15 (a stroke) … 1 (surfacing) … 1.5 (a big fall) */
    burst(x, z, k = 1) {
      const n = Math.round(40 + 240 * k);
      for (let i = 0; i < n; i++) {
        const a = R() * 6.2832, r = (0.25 + R() * 1.3) * Math.sqrt(k), up = (1.2 + R() * 3.4) * Math.sqrt(k), o = 0.12 + R() * 0.25 * k;
        emit(0, x + Math.cos(a) * o, Rv.water + 0.02, z + Math.sin(a) * o, Math.cos(a) * r, up, Math.sin(a) * r, 0.007 + R() ** 2.5 * 0.03, 3, 0.8);
      }
      for (let i = 0; i < 6 + 14 * k; i++) {
        const a = R() * 6.2832, r = R() * 0.5 * k;
        emit(1, x + Math.cos(a) * r, Rv.water + 0.15 + R() * 0.4 * k, z + Math.sin(a) * r, Math.cos(a) * 0.3, 0.35 + R() * 0.6, Math.sin(a) * 0.3, 0.45 + R() * 0.6 * k, 0.8 + R() * 0.6, 0.32);
      }
      ripples.spawn(x, z, 0.8 + 0.9 * k, 1.6); ripples.spawn(x, z, 0.4 + 0.5 * k, 1.1);
      if (k >= 0.3) { const f = foam[nextFoam++ % foam.length]; f.age = 0; f.life = 1.6 + k; f.size = 0.9 + 1.1 * k; f.m.rotation.y = R() * 6.28; f.m.position.set(x, Rv.water + 0.02, z); f.m.visible = true; }
    },
    /** one drop falling off a wet body at (x, y, z) */
    /** an air bubble rising from (x, y, z) under water; pops into a tiny ring at the surface (§50) */
    bubble(x, y, z) { emit(3, x, y, z, (R() - 0.5) * 0.15, 0.7 + R() * 0.4, (R() - 0.5) * 0.15, 0.008 + R() * 0.012, 4, 0.7); },
    drip(x, y, z) { emit(2, x, y, z, (R() - 0.5) * 0.2, -0.2 - R() * 0.4, (R() - 0.5) * 0.2, 0.012 + R() * 0.012, 0.7, 0.8); },
    update(dt, viewH) {
      mat.uniforms.uScale.value = viewH * 0.5 * 1.7;
      for (const f of foam) {
        if (!f.m.visible) continue;
        f.age += dt; const u = f.age / f.life;
        if (u >= 1) { f.m.visible = false; continue; }
        f.m.scale.setScalar(f.size * (0.6 + 0.6 * Math.sqrt(u))); f.m.material.opacity = 0.85 * Math.min(1, u * 10) * (1 - u) ** 1.5;
      }
      if (!live) return;
      ringBudget = Math.min(3, ringBudget + dt * 8);
      let any = 0;
      for (let i = 0; i < N; i++) {
        if (age[i] >= life[i]) { if (alpha[i]) alpha[i] = 0; continue; }
        any = 1;
        age[i] += dt;
        const o = i * 3, k = kind[i];
        if (k === 1) { vel[o + 1] -= 0.4 * dt; const dr = Math.exp(-dt * 1.5); vel[o] *= dr; vel[o + 2] *= dr; size[i] += dt * 0.5; }
        else if (k === 3) {                                               // bubble: wobbles up, pops at the surface
          vel[o] += (Math.random() - 0.5) * dt * 0.8; vel[o + 2] += (Math.random() - 0.5) * dt * 0.8;
          if (pos[o + 1] >= Rv.water - 0.02) { age[i] = life[i]; alpha[i] = 0; if (ringBudget >= 1 && Math.random() < 0.3) { ringBudget -= 1; ripples.spawn(pos[o], pos[o + 2], 0.1, 0.6); } continue; }
        }
        else vel[o + 1] -= 9.8 * dt;
        pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt;
        const u = age[i] / life[i];
        alpha[i] = k === 1 ? a0[i] * Math.min(1, u * 6) * (1 - u) : a0[i] * (1 - Math.max(0, u - 0.8) * 5);   // bubbles (3) too
        if (k === 0 && vel[o + 1] < 0 && pos[o + 1] < Rv.water) {          // back into the river
          age[i] = life[i]; alpha[i] = 0;
          if (ringBudget >= 1 && size[i] > 0.02 && Math.random() < 0.25) { ringBudget -= 1; ripples.spawn(pos[o], pos[o + 2], 0.12 + size[i] * 3, 0.7); }
        }
      }
      live = any;
      geo.attributes.position.needsUpdate = true; geo.attributes.aSize.needsUpdate = true; geo.attributes.aAlpha.needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------ the module
export function createRiver({ world, rig, drive, hud, game, audio, setupMaterial, hazeUniforms = null, avatar = null, boatman = null, isPaused = () => false }) {
  const uTime = { value: 0 };
  const group = new THREE.Group(); group.name = 'river';
  world.add(group);

  const water = new THREE.Mesh(new THREE.PlaneGeometry(900, Rv.north - Rv.south).rotateX(-Math.PI / 2).translate(0, Rv.water, MID), waterMaterial(uTime));
  water.receiveShadow = true;
  water.userData.keep = true;
  setupMaterial(water.material);
  group.add(water);

  // riverbed (built in world.js): darker and greener with depth (silt film + absorption) and faint moving caustics
  world.traverse((o) => {
    if (!o.userData.riverBed) return;
    const bm = o.material;
    bm.userData.patchKey = 'river-bed';
    bm.userData.extraPatch = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRB;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRB = position;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
uniform float uTime;
varying vec3 vRB;
float rbH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rbN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rbH(i), rbH(i + vec2(1.0, 0.0)), f.x), mix(rbH(i + vec2(0.0, 1.0)), rbH(i + vec2(1.0, 1.0)), f.x), f.y); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float d = max(0.0, ${f(Rv.water)} - vRB.y);
  vec2 q = vRB.xz;
  float a = rbN(q * 1.4 + vec2(uTime * 0.32, uTime * 0.09)), b = rbN(q * 2.1 - vec2(uTime * 0.21, -uTime * 0.26) + 5.0);
  float caus = pow(1.0 - abs(a - b), 14.0) * exp(-d * 0.9);
  // mottling: dark silt patches, paler sand, a green film of algae in the shallows
  float mot = rbN(q * 0.35) * 0.6 + rbN(q * 1.1 + 9.0) * 0.4;
  diffuseColor.rgb *= mix(0.62, 1.12, smoothstep(0.25, 0.75, mot));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.34, 0.16), smoothstep(0.55, 0.8, rbN(q * 0.6 + 3.0)) * (1.0 - smoothstep(0.4, 1.4, d)) * 0.5);
  diffuseColor.rgb *= 1.0 + caus * 0.9;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.19, 0.11), smoothstep(0.3, 2.5, d) * 0.5);
}`);
    };
    bm.needsUpdate = true;
  });
  createSunken(group, setupMaterial);

  const rubbish = createRubbish(group, setupMaterial);
  const mats = createTrashMats(group, setupMaterial);
  const ripples = createRipples(group);
  const splash = createSplash(group, ripples);

  // hand pumps: one on the ghat plaza, one on the far bank (E: wash the river off)
  const PUMPS = [{ x: -9, z: Rv.north + 3.2 }, { x: -12, z: Rv.south - 9 }];
  for (const p of PUMPS) { const o = pump(setupMaterial); o.position.set(p.x, 0, p.z); o.rotation.y = 0.4; group.add(o); }

  // moored boats along both ghats (static), and the ferry. §74: each its own painted band; they float with the
  // waterline 0.15 m up the hull (BOAT.float) and a plank deck above it, so the river never shows inside them
  const PAINTS = ['#2f6f9a', '#8a3b2e', '#3f8f6a'];
  [[-11, Rv.north - Rv.steps * Rv.tread - 3.3, 0.15], [-6.5, Rv.north - Rv.steps * Rv.tread - 3.4, -0.1], [-8, Rv.south + Rv.steps * Rv.tread + 3.3, 3.0]].forEach(([x, z, yaw], i) => {
    const b = boat(setupMaterial, PAINTS[i]); b.position.set(x, Rv.water + BOAT.float, z); b.rotation.y = yaw; b.userData.ph = x; group.add(b);
  });
  // the ferry's moorings (§74): the boat lies with its stern against the submerged steps (stern tip 0.4 m past the
  // waterline), and the ferryman waits on the last dry step beside it ('wait')
  const DOCK = {
    N: { x: 4.2, z: Rv.north - 6.1, yaw: Math.PI, wait: { x: 5.1, z: Rv.north - 2.2 } },     // bow toward the far bank
    S: { x: 1.2, z: Rv.south + 6.1, yaw: 0, wait: { x: 2.1, z: Rv.south + 2.2 } },
  };
  const ferry = { root: boat(setupMaterial, '#3f8f8a'), side: 'N', moving: false, u: 0, dur: 30, rider: false, from: null, to: null, called: false, strokeT: 0 };
  ferry.root.position.set(DOCK.N.x, Rv.water + BOAT.float, DOCK.N.z);
  ferry.root.rotation.y = DOCK.N.yaw;
  group.add(ferry.root);
  // the ferryman rows sitting on the second thwart (z −0.4) facing the stern, a pair of oars on thole pins
  // 0.3 m sternward of him; the passenger sits on the stern thwart (z −1.9) facing the bow, so you face him
  const ROW = { z: -0.4, pins: -0.56 };
  const oarSet = oars(setupMaterial, ROW.pins);
  for (const pin of oarSet.pins) ferry.root.add(pin);
  oarSet.set(-1.42, -0.04);                                // shipped: laid back along the hull, blades toward the stern
  const arms = boatman ? armBonesOf(boatman.root) : [];
  const spine = boatman ? boatman.root.getObjectByName('spine_02') : null;
  // the crowd model's sit clip has the pelvis right over the root, 0.53 m up (measured): pelvis just behind the
  // middle of the thwart (top 0.385), the shoulders then 0.45 m from the oar handles through the whole stroke
  const ROWER_AT = new THREE.Vector3(0, -0.03, ROW.z + 0.05);
  const man = { state: 'wait', side: 'N', t: 0, path: null, talk: false, shown: false, rowT: 0, after: null };
  if (boatman) {
    group.add(boatman.root);
    placeWaiting();
  }
  const FARE = 30;
  const SEAT = new THREE.Vector3(0, 0.0, -1.95);          // pelvis over the stern thwart (z −1.9), facing the bow

  // swimmer state
  const st = { retchE: 0, purge: false, wRetchT: 0, swallow: 0, retchT: 0, retchLock: false, dryT: 0, lastRetch: -99, dive: 0, diveV: 0, sub: 0, bubbleT: 0, diveTold: false, surfacedT: -9, dripT: 0, under: false, haze: null, air: false, swim: false, wet: false, floor: 0, vy: 0, blend: 0, tilt: 0, prevX: 0, prevZ: 0, warned: 0, strokeT: 0, surfaceT: 0 };
  const wetU = avatar ? applyWetness(avatar.root) : null;   // wet clothes/skin/hair after the river (§33)
  const prints = createFootprints(world, setupMaterial);    // wet shoe prints on dry ground (§34)
  st.feetWater = 0; st.strideAcc = 0; st.side = 1;
  game.toxic = game.toxic || 0;
  // street east edge 11.0: up the embankment slope onto the ballast shoulder, short of the sleepers / train (§35.2)
  // §71: the railway fence (edges.js, x 10.4) now marks the east limit along the street and the plaza: 10.05 is the
  // body (r 0.32) against it. West of the street the plaza ends at its compound walls (x -34.6), the river and the
  // far bank at the float lines / walls / far fence (xMin, xMax).
  rig.bounds = (z) => (z >= Rv.plaza - 0.6 ? [-5.5, 10.05] : z >= Rv.north ? [Rv.xMin, 10.05] : [Rv.xMin, Rv.xMax]);
  rig.floorAt = (x, z) => groundAt(x, z);

  const P = () => rig.player.position;
  const H = 0.95;   // hip height the swim tilt pivots about
  const dockOf = (side) => DOCK[side];
  const nearDock = (side, r = 6) => { const d = dockOf(side), p = P(); return Math.hypot(p.x - d.x, p.z - d.z) < r && Math.abs(p.y - Rv.water) < 1.6 && !st.swim; };
  const nearPump = () => PUMPS.find((q) => Math.hypot(P().x - q.x, P().z - q.z) < 1.8);

  // ---- the ferryman (§74). He waits on the last dry step beside the moored boat. Walk up to him and E to talk:
  // he greets you and the card shows the fare; E again pays and you sit in the stern while he walks down the steps
  // into the boat (two straight walks: to the stern deck, to his thwart), sits, unships the oars and rows you
  // across; at the far side he gets out the same way and waits there. From the other bank E at the empty
  // mooring calls him: he rows the empty boat over. The boat only moves while he is sitting at the oars.
  const wpos = new THREE.Vector3();
  const toGroup = (local) => group.worldToLocal(ferry.root.localToWorld(local.clone()));   // a new vector: path points are kept
  function waitAt(side) { const w = DOCK[side].wait; return new THREE.Vector3(w.x, groundAt(w.x, w.z), w.z); }
  function placeWaiting() {
    const w = waitAt(man.side);
    boatman.root.position.copy(w);
    boatman.root.rotation.set(0, DOCK[man.side].yaw + Math.PI, 0);   // looking up the steps
    boatman.play('idle', 0.3);
    man.state = 'wait';
  }
  /** walk along points (group space), then call done */
  function walk(points, done) {
    group.attach(boatman.root);
    man.state = 'walk'; man.path = { pts: points, k: 0, t: 0, done, from: boatman.root.position.clone() };
    boatman.play('walk', 0.2);
  }
  function walkStep(dt) {
    const P0 = man.path, a = P0.k === 0 ? P0.from : P0.pts[P0.k - 1], b = P0.pts[P0.k];
    const len = Math.max(0.05, Math.hypot(b.x - a.x, b.z - a.z)), dur = len / 1.3;
    P0.t += dt;
    const u = Math.min(1, P0.t / dur);
    boatman.root.position.lerpVectors(a, b, u);
    boatman.root.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
    if (u >= 1) { P0.k++; P0.t = 0; if (P0.k >= P0.pts.length) { man.path = null; P0.done(); } }
  }
  function sitDown() {
    ferry.root.attach(boatman.root);
    boatman.root.position.copy(ROWER_AT);
    boatman.root.rotation.set(0, Math.PI, 0);                      // facing the stern
    boatman.play('sit', 0.3);
    man.state = 'row'; man.rowT = 0;
  }
  function board(then) {
    if (!boatman) { then(); return; }
    man.talk = false; showCard(false);
    walk([toGroup(new THREE.Vector3(0, BOAT.deckY, -2.75)), toGroup(new THREE.Vector3(0, BOAT.deckY, ROW.z - 0.35))], () => { sitDown(); then(); });
  }
  function alight() {
    if (!boatman) return;
    man.side = ferry.side;
    walk([toGroup(new THREE.Vector3(0, BOAT.deckY, -2.75)), waitAt(man.side)], () => { placeWaiting(); oarSet.set(-1.42, -0.04); });
  }
  function startCrossing(withRider) {
    const from = ferry.side, to = from === 'N' ? 'S' : 'N';
    Object.assign(ferry, { rider: withRider || ferry.rider, boarding: true });
    if (withRider) { rig.locked = true; rig.camYaw = ferry.root.rotation.y + Math.PI; }
    board(() => {
      ferry.boarding = false;
      Object.assign(ferry, { moving: true, u: 0, from: dockOf(from), to: dockOf(to), toSide: to, yaw0: ferry.root.rotation.y });
    });
  }
  function land() {
    const d = dockOf(ferry.side);
    ferry.rider = false; rig.locked = false;
    // step onto the ghat: the first step above the waterline
    const z = ferry.side === 'N' ? Rv.north - 2.5 : Rv.south + 2.5;
    P().set(d.x, groundAt(d.x, z), z);
    st.vy = 0; st.swim = false;
    if (avatar) { avatar.root.rotation.x = 0; avatar.root.position.set(0, 0, 0); }
  }
  const nearMan = () => boatman && man.state === 'wait' && !st.swim && boatman.root.position.distanceTo(wpos.set(P().x, P().y, P().z)) < 2.4;
  function showCard(on) {
    if (on) {
      hud.offer({ who: '뱃사공', title: '나룻배 — 강 건너기', hi: '"나마스테! 건너편 가트까지 모셔다 드릴게요."',
        desc: `배는 뱃사공이 노를 저어 몰아요. 고물(뒤쪽)에 앉아 강을 구경하면 돼요. 약 ${ferry.dur}초.`,
        need: `₹${FARE}`, needOk: game.money >= FARE, needHow: '돈이 모자라요', pay: ferry.side === 'N' ? '건너편 가트 (남쪽)' : '건너편 가트 (북쪽)',
        color: '#4fb3a9', labels: ['뱃삯', '도착'], go: game.money >= FARE ? `E  타기 (₹${FARE})` : '뱃삯이 모자라요' });
      man.shown = true;
    } else if (man.shown) { hud.offer(null); man.shown = false; }
  }

  /** HUD hint for E near a pump / the ferry (null if nothing) */
  function hint() {
    if (rig.mode !== 'third' || drive.active) return null;
    if (ferry.rider) return ferry.boarding ? '뱃사공이 배에 오르고 있어요…' : `나룻배로 건너는 중… 뱃사공이 노를 저어요 (${Math.ceil((1 - ferry.u) * ferry.dur)}초)`;
    if (nearPump()) return game.toxic > 1 ? 'E: 손펌프로 씻기 (오염 제거)' : '손펌프 — 강에 들어갔다 오면 여기서 씻어요';
    if (nearMan()) return man.talk ? `E: 나룻배 타기 ₹${FARE}` : 'E: 뱃사공에게 말 걸기';
    for (const side of ['N', 'S']) {
      if (!nearDock(side)) continue;
      if (ferry.side === side && !ferry.moving && man.state === 'wait') return '뱃사공에게 다가가 말을 걸어 보세요';
      if (ferry.side !== side && !ferry.moving && man.state === 'wait') return 'E: 뱃사공 부르기 (건너편에 있어요)';
      return '나룻배가 오고 있어요…';
    }
    return null;
  }
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyE' || e.repeat || e.questHandled || rig.mode !== 'third' || drive.active || isPaused() || ferry.rider) return;
    const pm = nearPump();
    if (pm) {
      if (game.toxic <= 1) { hud.toast('깨끗해요 — 씻을 필요 없어요', 1.4); return; }
      game.toxic = 0; audio.sfx('wash'); if (wetU) soak(wetU, st);
      hud.toast('펌프 물로 강물을 씻어냈어요', 1.8);
      return;
    }
    if (nearMan()) {
      e.questHandled = true;
      if (!man.talk) {                                              // talk: he turns to you and names the fare
        man.talk = true; boatman.play('chat', 0.3); audio.sfx('ping');
        hud.toast('뱃사공: "나마스테! 건너편까지 30루피요."', 2.2);
        return;
      }
      if (game.money < FARE) { hud.toast('뱃사공: "30루피는 있어야 해요."', 1.8); return; }
      game.money -= FARE; hud.setMoney(game.money); audio.sfx('buy');
      startCrossing(true);
      hud.toast('뱃사공: "고물에 앉으세요. 천천히 건너요."', 2.2);
      return;
    }
    for (const side of ['N', 'S']) {
      if (!nearDock(side) || ferry.moving || man.state !== 'wait') continue;
      if (ferry.side !== side) { e.questHandled = true; ferry.called = true; startCrossing(false); hud.toast('뱃사공: "갑니다, 기다려요!"', 2); return; }
    }
  });

  // rowing (§74): one stroke every 2.2 s. The drive (45 %) sweeps the blades from the bow side (+0.55 rad) to
  // the stern side (−0.3) buried (dip up to 0.26: the blade 0.1 below the surface), the recovery brings them
  // back just clear of the water (0.08). He leans toward the stern to reach at the catch and back at the finish (spine_02 turned about the
  // boat's beam axis) and his wrists are put on the handles by two-bone IK, elbows out and down.
  const _ax = new THREE.Vector3(), _q = new THREE.Quaternion(), _pole = new THREE.Vector3(), _h = new THREE.Vector3();
  function rowPose(dt, active) {
    if (!boatman || man.state !== 'row') return;
    let phi = -1.42, psi = -0.04, lean = 0;
    if (active) {
      man.rowT += dt;
      const c = (man.rowT / 2.2) % 1, D = 0.45;
      if (c < D) { const u = c / D; phi = 0.125 + 0.425 * Math.cos(Math.PI * u); psi = 0.08 + 0.18 * Math.sin(Math.PI * u) ** 0.4; lean = 0.32 - 0.5 * (1 - Math.cos(Math.PI * u)) / 2; }
      else { const u = (c - D) / (1 - D); phi = 0.125 - 0.425 * Math.cos(Math.PI * u); psi = 0.08; lean = -0.18 + 0.5 * (1 - Math.cos(Math.PI * u)) / 2; }
      // the blades going in: a ring and a splash at each
      if (c < man.lastC) for (const pin of oarSet.pins) { pin.userData.arm.localToWorld(_h.set(1.8, 0, 0)); group.worldToLocal(_h); ripples.spawn(_h.x, _h.z, 0.6, 1.4); splash.burst(_h.x, _h.z, 0.12); }
      man.lastC = c;
    }
    oarSet.set(phi, psi);
    if (!active) return;
    ferry.root.updateMatrixWorld(true);
    ferry.root.getWorldQuaternion(_q);
    if (spine) rotateBoneWorld(spine, _ax.set(1, 0, 0).applyQuaternion(_q), -lean);   // + lean = toward the stern
    arms.forEach((bones, i) => {
      const s = i === 0 ? -1 : 1;                                   // his left ('l', +x) is the boat's −x: he faces the stern
      oarSet.handle(i === 0 ? 0 : 1, _h);
      armIK(bones, _h, _pole.set(s, -0.6, 0.3).applyQuaternion(_q));
    });
  }

  function updateFerry(dt, t) {
    const b = ferry.root;
    if (ferry.moving) {
      ferry.u = Math.min(1, ferry.u + dt / ferry.dur);
      const u = ferry.u, s = u * u * (3 - 2 * u);
      const A = ferry.from, B = ferry.to;
      // turn round at the start, then row across, carried a little downstream mid-river
      const x = A.x + (B.x - A.x) * s + Math.sin(Math.PI * s) * 5.5;
      const z = A.z + (B.z - A.z) * s;
      const turn = THREE.MathUtils.smoothstep(u, 0, 0.12);
      const head = Math.atan2(B.x - A.x + Math.cos(Math.PI * s) * 5.5 * Math.PI, B.z - A.z);   // path tangent
      let dy = head - ferry.yaw0; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      // and turned round at the end, so the stern lies against the steps again
      const yawEnd = B.yaw; let de = yawEnd - head; de = Math.atan2(Math.sin(de), Math.cos(de));
      b.rotation.y = ferry.yaw0 + dy * turn + de * THREE.MathUtils.smoothstep(u, 0.86, 1);
      b.position.x = x; b.position.z = z;
      if (u >= 1) {
        ferry.moving = false; ferry.side = ferry.toSide;
        if (ferry.rider) { land(); hud.toast('건너편에 도착했어요 — 뱃사공: "조심히 내리세요"', 1.8); audio.sfx('ping'); }
        else if (ferry.called) { ferry.called = false; hud.toast('나룻배가 도착했어요 — 뱃사공에게 말을 걸어 타세요', 2.2); }
        alight();
      }
    }
    b.position.y = Rv.water + BOAT.float + Math.sin(t * 1.3) * 0.03;
    b.rotation.z = Math.sin(t * 1.1) * 0.025;
    if (boatman) {
      if (man.state === 'walk') walkStep(dt);
      if (man.state === 'wait') {
        // looks at you when you come close; talking, he turns to you; walk off and the talk ends
        const p = P(), d = Math.hypot(p.x - boatman.root.position.x, p.z - boatman.root.position.z);
        if (d < 7) { const want = Math.atan2(p.x - boatman.root.position.x, p.z - boatman.root.position.z); let dd = want - boatman.root.rotation.y; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); boatman.root.rotation.y += dd * Math.min(1, dt * 4); }
        if (man.talk && (d > 3.5 || rig.mode !== 'third' || drive.active)) { man.talk = false; boatman.play('idle', 0.3); }
        showCard(man.talk && d <= 3.5);
      } else showCard(false);
      boatman.mixer.update(dt);
      rowPose(dt, ferry.moving);
    }
    if (ferry.rider) {
      const v = SEAT.clone().applyEuler(b.rotation).add(b.position);
      P().copy(v);
      rig.player.rotation.y = b.rotation.y;
      rig.sinceDrag += dt;                         // the camera swings round behind the boat as it turns
      if (rig.sinceDrag > 1.2) { let d = b.rotation.y + Math.PI - rig.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); rig.camYaw += d * Math.min(1, dt * 1.5); }
    }
  }

  /** Under the surface the shared haze (atmosphere.js) is swapped for a dense, uniform olive-yellow murk:
   *  every patched material then fades out within a few metres, which is what makes the reference's
   *  underwater shots read (silhouettes at 2-4 m, nothing beyond). The HUD adds light shafts on top. */
  function underwater(on, t = 0) {
    if (on === st.under) return;
    st.under = on;
    // breaking the surface (METHODS §32): a burst where the player is, water running off the lens
    if (!on && rig.mode === 'third' && st.wet) {
      const k = t - st.surfacedT < 1.2 ? 0.35 : 1;
      st.surfacedT = t;
      const p = P(); splash.burst(p.x, p.z, k); hud.lensSplash(k);
      audio.sfx(k < 1 ? 'stroke' : 'splash');
    }
    hud.setUnderwater(on);
    if (!hazeUniforms) return;
    const H = hazeUniforms;
    if (on) {
      st.haze = { c: H.uFogColor.value.clone(), sc: H.uSunFogColor.value.clone(), d: H.uFogDensity.value, b: H.uFogBase.value, m: H.uMieStrength.value, x: H.uFogMax.value, i: H.uFogIntensity.value };
      H.uFogColor.value.set('#7d7530'); H.uSunFogColor.value.set('#4a4616');
      H.uFogDensity.value = 0; H.uFogBase.value = 0.68; H.uMieStrength.value = 0.15; H.uFogMax.value = 1; H.uFogIntensity.value = 0.72;
    } else if (st.haze) {
      const s = st.haze;
      H.uFogColor.value.copy(s.c); H.uSunFogColor.value.copy(s.sc);
      H.uFogDensity.value = s.d; H.uFogBase.value = s.b; H.uMieStrength.value = s.m; H.uFogMax.value = s.x; H.uFogIntensity.value = s.i;
    }
  }

  /** suspended silt (METHODS §31.1): a few thousand soft motes in an 8 m box that follows the camera (positions
   *  wrap around it), drifting with the current and sinking slowly. Only shown under the surface: they are what
   *  makes murky water read as a volume rather than a coloured fog. */
  const motes = (() => {
    const N = 2600, B = 8, base = new Float32Array(N * 3), pos = new Float32Array(N * 3), r = () => Math.random();
    for (let i = 0; i < N * 3; i++) base[i] = r() * B;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    const mat = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), color: '#c9bc7a', size: 0.035, transparent: true, opacity: 0.6, depthWrite: false, fog: false });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 2;
    group.add(pts);
    return {
      update(t, cam) {
        pts.visible = st.under;
        if (!st.under) return;
        const dx = flowAt(cam.z) * t, dy = -0.03 * t;
        for (let i = 0; i < N; i++) {
          const o = i * 3, w = (v, c0) => ((((v - c0 + B / 2) % B) + B) % B) + c0 - B / 2;
          pos[o] = w(base[o] + dx + Math.sin(t * 0.3 + i) * 0.15, cam.x);
          pos[o + 1] = Math.min(Rv.water - 0.05, w(base[o + 1] + dy, cam.y));
          pos[o + 2] = w(base[o + 2] + Math.cos(t * 0.27 + i * 1.7) * 0.15, cam.z);
        }
        geo.attributes.position.needsUpdate = true;
      },
    };
  })();

  function pre() { st.prevX = P().x; st.prevZ = P().z; }

  function update(dt, t, camera) {
    uTime.value = t;
    const p = P();
    const playing = rig.mode === 'third' && !drive.active;
    const near = camera.position.z < -60;
    if (near) {
      rubbish.update(dt, t, playing && st.wet ? p : null);
      mats.update(dt);
      ripples.update(dt);
    }
    // moored boats bob
    for (const o of group.children) if (o.userData.ph !== undefined) o.position.y = Rv.water + BOAT.float + Math.sin(t * 1.2 + o.userData.ph) * 0.025;
    updateFerry(dt, t);
    underwater(camera.position.y < Rv.water - 0.03 && camera.position.z < Rv.north && camera.position.z > Rv.south, t);
    splash.update(dt, innerHeight * Math.min(devicePixelRatio, 1.5));
    prints.update(dt);
    motes.update(t, camera.position);

    if (!playing || ferry.rider) {
      rig.jumpReq = false; rig.airborne = false; st.air = false; st.vy = 0;
      stopRetch();
      if (st.wRetchT > 0 || st.wLock) { st.wRetchT = 0; if (st.wLock) { st.wLock = false; if (!ferry.rider) rig.locked = false; } }   // §78: never left locked
      if (!ferry.rider) { st.swim = false; st.wet = false; rig.speeds = null; if (avatar) { avatar.root.rotation.x = 0; avatar.root.position.set(0, 0, 0); } }
      if (wetU) updateWetness(wetU, st, { feetY: p.y, inWater: false, depth: 0, swimming: false, dt });
      toxicTick(dt, false);
      return;
    }
    // 1) block moves the swimmer cannot make: climbing a wall higher than ~0.45 m above where they stand
    const level = st.swim ? Rv.water - 0.85 : st.floor;
    const ok = (x, z) => groundAt(x, z) <= level + 0.45;
    if (!ok(p.x, p.z)) {
      if (ok(p.x, st.prevZ)) p.z = st.prevZ;
      else if (ok(st.prevX, p.z)) p.x = st.prevX;
      else { p.x = st.prevX; p.z = st.prevZ; }
    }
    p.z = Math.max(p.z, Rv.farEnd + 0.45);   // against the far-bank shop fronts (z -262), not a metre short of them (§71)
    rig.pushOut(p);   // far-bank buildings and the chai stall (METHODS §35)
    // boats are solid for someone in the water: push out sideways from the hull's footprint (boat-local box)
    if (st.wet) for (const o of group.children) {
      if (o.userData.ph === undefined && o !== ferry.root) continue;
      const c = Math.cos(o.rotation.y), sn = Math.sin(o.rotation.y), dx = p.x - o.position.x, dz = p.z - o.position.z;
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      const half = 0.95 * (1 - 0.75 * Math.min(1, Math.abs(lz) / 3.3) ** 2);
      if (Math.abs(lz) < 3.3 && Math.abs(lx) < half) {
        const nx = Math.sign(lx || 1) * half;
        p.x = o.position.x + nx * c + lz * sn; p.z = o.position.z - nx * sn + lz * c;
      }
    }
    // 2) height: walk on the ground/steps, fall off the wall, float in deep water
    const g = groundAt(p.x, p.z), depth = Rv.water - g, deep = depth > 1.35;
    const moving = rig.moveSpeed > 0.1;
    st.blend += ((moving ? 1 : 0) - st.blend) * Math.min(1, dt * 3);
    // diving (§50): while swimming, hold C to go down (1.3 m/s), Space to come up (1.6 m/s); let go and you float
    // back up slowly (0.45 m/s). st.dive = metres below the surface-swim height, kept off the bed (hips ≥ 0.35 m
    // above it). st.sub (0..1) = how far under the head is; it lowers the camera pivot so the follow camera goes
    // under with you, tips the body flat (head down while descending), costs breath and soaks up more filth.
    const surfY = Rv.water - THREE.MathUtils.lerp(1.5, 1.12, st.blend);
    if (deep && st.swim && !st.air) {
      const down = rig.keys.has('KeyC'), up = rig.keys.has('Space');
      const want = down ? -1.3 : up ? 1.6 : 0.45;
      st.diveV += (want - st.diveV) * Math.min(1, dt * 4);
      const maxDive = Math.max(0, surfY - (g - H + 0.35));
      st.dive = THREE.MathUtils.clamp(st.dive - st.diveV * dt, 0, maxDive);
      if (down && !st.diveTold) { st.diveTold = true; hud.toast('잠수 — C 누르고 있기: 내려가기 · Space: 올라가기 · 숨이 떨어지면 체력이 줄어요', 3.2); }
    } else { st.dive = Math.max(0, st.dive - dt * 2); st.diveV = 0; }
    const wasSub = st.sub > 0.5;
    st.sub = THREE.MathUtils.clamp((st.dive - 0.3) / 0.5, 0, 1);
    rig.pivotDrop = 1.1 * st.sub;
    if (wasSub && st.sub <= 0.5) { audio.sfx('splash'); ripples.spawn(p.x, p.z, 1.0, 1.4); splash.burst(p.x, p.z, 0.35); hud.toast('푸하!', 0.8); }
    if (!wasSub && st.sub > 0.5) { ripples.spawn(p.x, p.z, 0.9, 1.3); splash.burst(p.x, p.z, 0.2); }
    // a thin stream of bubbles from the mouth while under
    if (st.sub > 0.5 && (st.bubbleT -= dt) <= 0) { st.bubbleT = 0.12 + Math.random() * 0.25; splash.bubble(p.x + (Math.random() - 0.5) * 0.2, p.y + H + 0.25, p.z + (Math.random() - 0.5) * 0.2); }
    const target = deep ? surfY - st.dive : g;
    // jump (METHODS §29.2): only from firm footing (not swimming, not in waist-deep water), 4.6 m/s up
    // = about 1.1 m of air and 0.95 s aloft; jumping off the ghat or the wall ends in the river
    if (rig.jumpReq) {
      rig.jumpReq = false;
      if (!st.swim && !st.wet && st.vy === 0 && p.y <= g + 0.08) { st.vy = 4.6; st.air = true; audio.sfx('jump'); }
    }
    if (st.vy > 0 || p.y > target + 0.05) {          // in the air: jumped, or walked off the embankment
      st.vy -= 9.8 * dt;
      p.y += st.vy * dt;
      if (p.y <= target) {
        if (!deep && st.vy < -2.5) { audio.sfx('land'); if (st.vy < -9) { game.health -= Math.round((-st.vy - 9) * 6); hud.hit(); } }
        p.y = target; st.vy = 0;
      }
      st.air = st.vy !== 0 && p.y > Rv.water - 0.3;
    } else {
      p.y += (target - p.y) * Math.min(1, dt * 6);
      st.vy = 0; st.air = false;
    }
    rig.airborne = st.air;
    st.floor = Math.min(g, p.y + 0.05);
    const wasWet = st.wet;
    st.wet = p.y < Rv.water - 0.45;
    st.swim = deep && p.y < Rv.water - 0.9;
    if (st.wet && !wasWet) {
      ripples.spawn(p.x, p.z, 1.4, 1.8); ripples.spawn(p.x, p.z, 0.7, 1.1);
      if (st.vy < -2) splash.burst(p.x, p.z, THREE.MathUtils.clamp(-st.vy / 5, 0.5, 1.5));   // jumped / fell in
      if (st.vy < -3 || p.y < Rv.water - 1.0) audio.sfx('splash');
      if (t - st.warned > 40) { st.warned = t; hud.toast('더러운 강물이에요 — 오래 있으면 몸이 아파요', 2.6); }
    }
    if (wetU) updateWetness(wetU, st, { feetY: p.y, inWater: p.y < Rv.water - 0.03 && p.z < Rv.north && p.z > Rv.south, depth: Rv.water - p.y, swimming: st.swim, dt });
    // wet footprints (§34): one print per stride while the soles still carry water; each print uses some up
    {
      const inW = p.y < Rv.water - 0.03 && p.z < Rv.north && p.z > Rv.south;
      const dx = p.x - st.prevX, dz = p.z - st.prevZ, d = Math.hypot(dx, dz);
      if (inW) { st.feetWater = 1; st.strideAcc = 0; }
      else if (d > 1e-4 && d < 1 && !st.air && wetU) {
        st.strideAcc += d;
        if (st.strideAcc >= (rig.moveSpeed > 2.5 ? 0.85 : 0.62)) {
          st.strideAcc = 0; st.side = -st.side;
          const k = st.feetWater * Math.min(1, wetU.uWet.value * 1.4);
          if (k > 0.04 && (st.wetH || 0) > 0.02) {
            const fx = dx / d, fz = dz / d;
            prints.step(p.x - fz * 0.1 * st.side, p.y, p.z + fx * 0.1 * st.side, Math.atan2(-fx, -fz), st.side, k);
            st.feetWater = Math.max(0, st.feetWater - 0.028);           // ~35 strides until the soles are dry
          }
        }
      }
    }
    if (wasWet && !st.wet) st.dripT = 2.2;                       // climbed out: drip for a couple of seconds
    if (st.dripT > 0) {
      st.dripT -= dt;
      const rate = 26 * Math.min(1, st.dripT / 1.2);
      for (let n = Math.floor(rate * dt + Math.random()); n > 0; n--) {
        const a = Math.random() * 6.2832, r = 0.12 + Math.random() * 0.14;
        splash.drip(p.x + Math.cos(a) * r, p.y + 0.15 + Math.random() * 1.0, p.z + Math.sin(a) * r);
      }
    }
    // 3) water slows you down; the current carries a swimmer downstream
    rig.speeds = st.sub > 0.5 ? [1.3, 2.2] : st.swim ? [1.1, 1.9] : st.wet ? [0.8, 1.3] : g < -0.01 ? [1.3, 3.2] : null;
    if (st.swim) {
      p.x = THREE.MathUtils.clamp(p.x + flowAt(p.z) * 0.6 * dt, Rv.xMin, Rv.xMax);
      if (st.sub > 0.5) { /* under: no surface strokes */ }
      else if (moving && (st.strokeT -= dt * (rig.moveSpeed / 1.1)) <= 0) { st.strokeT = 1.3; audio.sfx('stroke'); ripples.spawn(p.x, p.z, 0.9, 1.4); splash.burst(p.x, p.z, 0.12); }
      if (!moving && (st.surfaceT -= dt) <= 0) { st.surfaceT = 1.6; ripples.spawn(p.x, p.z, 0.6, 1.6); }
    }
    // 4) tip the avatar forward about its hips for the breaststroke (the clips are authored upright)
    if (avatar) {
      // flat out under water, head dipping while going down (§50)
      const want = st.swim ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.15, 1.15, st.blend), 1.45 + 0.3 * THREE.MathUtils.clamp(-st.diveV, 0, 1), st.sub) : 0;
      st.tilt += (want - st.tilt) * Math.min(1, dt * 5);
      avatar.root.rotation.x = st.tilt + 0.45 * waterHeave();       // retching in the water: doubled over (§75)
      avatar.root.position.set(0, H - H * Math.cos(st.tilt), -H * Math.sin(st.tilt));
      // knocked flat by the constable's lathi (police.js, §40): fall over backwards about the feet
      if (rig.downTilt > 0 && !avatar.actions.fall) { avatar.root.rotation.x = -rig.downTilt; avatar.root.position.set(0, 0.12 * Math.sin(rig.downTilt), 0); }
    }
    breathTick(dt);
    toxicTick(dt, st.wet);
    retchTick(dt, t, p);
  }

  // retching (§51): swallowing river water — mostly with the head under, a little while swimming — builds
  // st.swallow (seconds). Back on dry ground with ≥ 2.5 of it, the player drops to all fours and heaves twice
  // (avatar clip 'retch', 1.8 s a loop, heave at phase 0.42), each heave bringing up some of the filth
  // (contamination −12). Badly contaminated (> 55) you may also retch at random, at most every 25 s.
  // Movement is locked meanwhile; a lathi knockdown, the water or a respawn ends it.
  const RETCH_LOOP = 1.8, RETCH_DUR = 2 * RETCH_LOOP + 0.1;
  function retchTick(dt, t, p) {
    if (st.sub > 0.5) st.swallow += dt; else if (st.swim) st.swallow += dt * 0.15;
    const inW = p.y < Rv.water - 0.03 && p.z < Rv.north && p.z > Rv.south;
    if (st.retchT > 0) {
      const ph0 = (st.retchE / RETCH_LOOP) % 1;
      st.retchT -= dt; st.retchE += dt;
      const ph1 = (st.retchE / RETCH_LOOP) % 1;
      if (ph0 < 0.4 && ph1 >= 0.4) { audio.sfx('retch'); game.toxic = Math.max(0, game.toxic - 12); hud.setToxic(game.toxic); }
      // §79: out of the river it does not stop at two heaves: another loop of the clip as long as any
      // contamination is left (each heave −12 on top of the 3/s drain); it ends with the loop in which it hits 0
      if (st.retchT <= 0 && st.purge && game.toxic > 0 && !(rig.downTilt > 0) && !inW && !drive.active) st.retchT += RETCH_LOOP;
      if (st.retchT <= 0 || rig.downTilt > 0 || inW || drive.active) stopRetch();
    } else if (!inW && !st.air && !(rig.downTilt > 0) && !rig.locked) {   // §78: downTilt starts undefined (=== 0 never held until a knockdown)
      st.dryT += dt;
      // §78: just out of the water contaminated (> 25 since §79, where it starts to hurt) you bring it up, as soon as you are on dry
      // ground (st.fresh: set while in the water), whatever you swallowed and whether or not you retched in it
      const sick = (st.swallow >= 2.5 || (st.fresh && game.toxic > 25)) && st.dryT > 0.6;
      const queasy = game.toxic > 55 && t - st.lastRetch > 25 && Math.random() < dt * 0.06;
      if (sick || queasy) {
        st.retchT = RETCH_DUR; st.retchE = 0; st.purge = sick; st.lastRetch = t; st.swallow = 0; st.dryT = 0; st.fresh = false;
        rig.locked = true; st.retchLock = true;
        hud.toast(sick ? '우웩… 강물을 너무 많이 삼켰어요' : '속이 뒤집혀요… 오염이 심해요', 2.4);
      }
    } else st.dryT = 0;
    if (inW) st.fresh = true;
    waterRetchTick(dt, t, inW);
  }
  // retching in the water (§75). Contamination over 60 while swimming with the head up: at once, then every 10 s
  // while it stays over 60 (§78: was at random, about every 7 s after a 12 s wait — it could go long without) you stop swimming, tread
  // water and heave twice (at 0.6 s and 1.6 s of 2.6 s), each heave doubling you over (root pitched 0.45 rad
  // more) and pouring a stream from the mouth onto the surface, where it floats (main.js, vomit with the river
  // surface as its floor). Each heave −8 contamination. Ducking under, getting out or a respawn ends it.
  const W_DUR = 2.6, W_HEAVES = [0.6, 1.6];
  function waterHeave() {
    if (st.wRetchT <= 0) return 0;
    const e = W_DUR - st.wRetchT;
    let k = 0;
    for (const h of W_HEAVES) { const u = (e - h + 0.25) / 0.7; if (u > 0 && u < 1) k = Math.max(k, Math.sin(Math.PI * u)); }
    return k;
  }
  function waterRetchTick(dt, t, inW) {
    if (st.wRetchT > 0) {
      const e0 = W_DUR - st.wRetchT;
      st.wRetchT -= dt;
      const e1 = W_DUR - st.wRetchT;
      for (const h of W_HEAVES) if (e0 < h && e1 >= h) { audio.sfx('retch'); game.toxic = Math.max(0, game.toxic - 8); hud.setToxic(game.toxic); st.swallow = Math.max(0, st.swallow - 0.5); }
      if (st.wRetchT <= 0 || !st.swim || st.sub > 0.5 || drive.active) { st.wRetchT = 0; if (st.wLock) { st.wLock = false; rig.locked = false; } }
      return;
    }
    if (!inW || !st.swim || st.sub > 0.5 || rig.locked || game.toxic <= 60) { if (game.toxic <= 50) st.wWarned = false; return; }
    // its own clock (the retch on land keeps its own, §78); first at once, then every 10 s while it stays over 60
    if (t - (st.lastWRetch ?? -99) < 10) return;
    st.wWarned = true;
    st.wRetchT = W_DUR; st.lastWRetch = t;
    rig.locked = true; st.wLock = true;                       // treading water, not swimming on
    hud.toast('우웩… 강물 속에서 속이 뒤집혀요 — 오염이 심해요', 2.4);
  }
  function stopRetch() {
    st.retchT = 0; st.purge = false;
    if (st.retchLock) { st.retchLock = false; rig.locked = false; }
  }

  /** breath (§50): 100 = full; ~22 s under water, then drowning costs 8 health/s. Refills in ~2.5 s above. */
  function breathTick(dt) {
    if (st.sub > 0.5) game.breath = Math.max(0, game.breath - dt * 100 / 22);
    else game.breath = Math.min(100, game.breath + dt * 40);
    if (game.breath <= 0) { game.health -= dt * 8; game.sinceHit = 0; if ((st.gaspT = (st.gaspT || 0) - dt) <= 0) { st.gaspT = 1.2; hud.hit(); } }
    hud.setBreath(game.breath);
  }

  /** contamination (0..100): rises while you are in the water (faster swimming, faster still with the head
   *  under), drains on land (§78: 3/s, was 1.5/s — from 70 that took ~47 s and read as "not going down"); above
   *  25 it eats health and stops the natural regeneration. */
  function toxicTick(dt, wet) {
    if (wet) game.toxic = Math.min(100, game.toxic + dt * (st.sub > 0.5 ? 3.2 : st.swim ? 1.6 : 0.7));
    else game.toxic = Math.max(0, game.toxic - dt * 3);
    if (game.toxic > 25) { game.health -= dt * (game.toxic - 25) / 20; game.sinceHit = 0; }
    hud.setToxic(game.toxic);
  }

  function reset() {
    if (ferry.rider) { ferry.rider = false; rig.locked = false; }
    st.wRetchT = 0; st.wLock = false; st.wWarned = false;
    stopRetch(); st.swallow = 0; st.dryT = 0;
    st.swim = st.wet = false; st.vy = 0; game.toxic = 0; rig.speeds = null;
    st.dive = st.diveV = st.sub = 0; rig.pivotDrop = 0; game.breath = 100; hud.setBreath(100);
    if (wetU) { wetU.uWet.value = 0; st.wetH = 0; }
    st.feetWater = 0; prints.clear();
    if (avatar) { avatar.root.rotation.x = 0; avatar.root.position.set(0, 0, 0); }
  }

  return {
    group, ferry, pre, update, hint, reset, flowAt, rubbish, splash, ripples, wetness: wetU, prints,
    get swimming() { return st.swim; },
    get submerged() { return st.sub > 0.5; },
    /** on all fours bringing up river water (§51); retchPhase = position in the 1.8 s 'retch' clip (0..1) */
    get retching() { return st.retchT > 0; },
    /** retching in the water (§75): 0..1 how hard he is heaving right now (0 when not) */
    get waterHeave() { return waterHeave(); },
    /** debug / scripted: retch now as if you had swallowed too much (ignored in water or when locked) */
    retchNow() { st.swallow = 9; st.dryT = 1; },
    get retchPhase() { return st.retchT > 0 ? (st.retchE / RETCH_LOOP) % 1 : -1; },
    get wet() { return st.wet; },
    get riding() { return ferry.rider; },
    /** next to the waiting ferryman: E is his (main.js leaves it alone) */
    get atFerryman() { return nearMan(); },
  };
}

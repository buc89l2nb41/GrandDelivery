// The river at the south end of the street (METHODS §28): a murky, slowly flowing surface with rubbish drifting
// on the current, swimming (tread / breaststroke, slower in water, carried downstream), river contamination that
// makes you sick the longer you stay in, hand pumps to wash it off, and a rowed ferry across (₹30).
// The banks, ghats and rail bridge are static geometry built in world.js (buildRiverbanks); heights come from
// world.js groundAt(). Everything here is in street space (children of the rotated world group).
import * as THREE from 'three';
import { RIVER, groundAt } from './world.js';

const Rv = RIVER;
const MID = (Rv.north + Rv.south) / 2, HALF = (Rv.north - Rv.south) / 2;
/** surface current (m/s, toward +x) at z: fastest mid-river, nearly still along the banks */
export const flowAt = (z) => Math.max(0, Rv.flow * (1 - ((z - MID) / HALF) ** 2)) + 0.04;

// ------------------------------------------------------------------ water surface
/** MeshStandardMaterial + a shader patch (via atmosphere.js patchHaze's extraPatch hook, so CSM shadows and the
 *  haze still apply): a ripple height field of three value-noise octaves scrolled by the current perturbs the
 *  normal (fading with distance so it does not alias), and streaky foam/scum patches, denser along the banks,
 *  are mixed into the murky olive-brown base colour and roughen the surface where they float. */
function waterMaterial(uTime) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.27, metalness: 0, side: THREE.DoubleSide });
  m.userData.patchKey = 'river-water';   // patchHaze builds the program cache key from this (else the program is shared)
  m.envMapIntensity = 0.28;
  m.userData.extraPatch = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRP;\nvarying vec3 vTx;\nvarying vec3 vTz;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vRP = position;
vTx = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
vTz = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
varying vec3 vRP; varying vec3 vTx; varying vec3 vTz;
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
  float speck = step(0.93, rvH(floor(adv * 6.0))) * smoothstep(0.4, 0.8, blot);
  // oil sheen patches
  float oil = smoothstep(0.72, 0.9, rvN(adv * 0.21 + 11.0)) * (1.0 - rvFoam);
  rvOil = oil;
  diffuseColor.rgb = mix(murk, vec3(0.58, 0.56, 0.47), max(rvFoam * 0.8, speck * 0.6));
  diffuseColor.rgb += rvIrid(rvN(p * 1.3 + 3.0) * 1.5 + dot(normalize(vViewPosition), vec3(0.0, 0.0, 1.0))) * oil * 0.07;
  if (!gl_FrontFacing) diffuseColor.rgb = murk * 0.7;   // seen from below
}`)
      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(1.35));   // sun glitter: sparkle, but no blown-out white column under bloom
#include <opaque_fragment>`)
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

// ------------------------------------------------------------------ rubbish
/** a crumpled plastic bag: a jittered, flattened icosphere (jitter is a hash of the vertex position so the
 *  faces sharing a corner stay closed) */
function bagGeometry() {
  const g = new THREE.IcosahedronGeometry(0.16, 1);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const h = Math.sin(v.x * 91.3 + v.y * 47.7 + v.z * 13.1) * 0.5 + 0.5;
    v.multiplyScalar(0.7 + h * 0.6);
    p.setXYZ(i, v.x, v.y * 0.28, v.z);
  }
  g.computeVertexNormals();
  return g;
}
const RUBBISH = [
  // name, geometry, count, colours, roughness, float height
  ['bottle', new THREE.CylinderGeometry(0.035, 0.035, 0.24, 8).rotateZ(Math.PI / 2), 260, ['#9fb7b9', '#6f9a6a', '#5a3a22', '#c9d6d8', '#3f6fa8'], 0.25, 0.015],
  ['bag', bagGeometry(), 300, ['#e8e6e0', '#2f5fa0', '#d24a7a', '#222222', '#e0c040', '#7cb342'], 0.6, 0.0],
  ['foam', new THREE.BoxGeometry(0.36, 0.07, 0.24), 110, ['#efece2', '#e2ddd0'], 0.95, 0.02],
  ['wrapper', new THREE.PlaneGeometry(0.17, 0.11).rotateX(-Math.PI / 2), 260, ['#ff8f00', '#fdd835', '#c0c0c0', '#d32f2f', '#43a047', '#7e57c2'], 0.35, 0.004],
  ['cup', new THREE.CylinderGeometry(0.045, 0.034, 0.09, 8).rotateX(Math.PI / 2.4), 90, ['#f4f1ea', '#d9d4c8'], 0.7, 0.02],
  ['husk', new THREE.SphereGeometry(0.09, 7, 5).scale(1, 0.7, 1.3), 40, ['#6b4f2a', '#8a6a3a'], 0.9, 0.02],
  ['stick', new THREE.BoxGeometry(0.9, 0.05, 0.07), 30, ['#6b5a44', '#4d4030'], 1, 0.01],
];
const X0 = -75, X1 = 40;   // rubbish wraps around in this x window (the visible stretch of river)

function createRubbish(parent, setupMaterial) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const items = [], meshes = [];
  for (const [name, geo, n, colours, rough, lift] of RUBBISH) {
    const mat = new THREE.MeshStandardMaterial({ roughness: rough, side: name === 'wrapper' ? THREE.DoubleSide : THREE.FrontSide });
    setupMaterial(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.name = `rubbish_${name}`;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      // ~55 % gathers in the slack water along the banks (the street-side bank most), the rest anywhere
      const r = rnd();
      const z = r < 0.4 ? Rv.north - 0.3 - rnd() ** 2.5 * 8 : r < 0.55 ? Rv.south + 0.3 + rnd() ** 2.5 * 6 : Rv.south + 0.4 + rnd() * (Rv.north - Rv.south - 0.8);
      items.push({ mesh, i, x: X0 + rnd() * (X1 - X0), z, yaw: rnd() * 6.28, spin: (rnd() - 0.5) * 0.4, ph: rnd() * 6.28, lift, k: 0.75 + rnd() * 0.5, sc: 0.7 + rnd() ** 2 * 1.1 });
      mesh.setColorAt(i, c.set(colours[Math.floor(rnd() * colours.length)]).multiplyScalar(0.8 + rnd() * 0.3));
    }
    parent.add(mesh);
    meshes.push(mesh);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  return {
    items,
    /** drift with the current, bob, and get pushed aside by a swimmer (pusher = player position or null) */
    update(dt, t, pusher) {
      for (const it of items) {
        it.x += flowAt(it.z) * it.k * dt;
        if (it.x > X1) it.x -= X1 - X0;
        it.yaw += it.spin * dt;
        if (pusher) {
          const dx = it.x - pusher.x, dz = it.z - pusher.z, d2 = dx * dx + dz * dz;
          if (d2 < 0.55 && d2 > 1e-6) {
            const d = Math.sqrt(d2), f = (0.75 - d) * 3 * dt;
            it.x += (dx / d) * f; it.z += (dz / d) * f;
            it.z = THREE.MathUtils.clamp(it.z, Rv.south + 0.2, Rv.north - 0.2);
          }
        }
        const bob = Math.sin(t * 1.4 + it.ph) * 0.018;
        pos.set(it.x, Rv.water + it.lift + bob, it.z);
        q.setFromEuler(e.set(Math.sin(t * 1.1 + it.ph) * 0.12, it.yaw, Math.cos(t * 0.9 + it.ph) * 0.1));
        it.mesh.setMatrixAt(it.i, m4.compose(pos, q, one.setScalar(it.sc)));
      }
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------ rubbish mats along the banks
/** The reference shows the slack water along a bank carpeted with thousands of bits of plastic. Thousands of
 *  instances would be too many to animate, so the dense part is a painted decal: a canvas texture of ~7,000
 *  small mostly pale plastic bits and brown scum blotches, densest at the bank edge and thinning out into the
 *  river with a ragged edge, mapped onto a strip just above the water (alpha-tested) and scrolled slowly
 *  with the bank current. The 3D rubbish floats over it, so up close it still has volume. */
function trashMatTexture() {
  const W = 2048, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let seed = 99; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const COL = ['#ebe8e0', '#e2e4e2', '#d8dde0', '#cfd8dc', '#f0ece4', '#a9c4d8', '#7fa3c4', '#d9a3b4', '#c98a5a', '#d88a3a', '#d8c690', '#a6b48e', '#7a6656', '#3a3836', '#bdb4a8'];
  // ragged outer edge: the mat reaches out a different distance every few pixels (smooth random walk)
  const reach = new Float32Array(W);
  let v = 0.6;
  for (let x = 0; x < W; x++) { v += (r() - 0.5) * 0.05; v = Math.min(0.95, Math.max(0.25, v * 0.995 + 0.6 * 0.005)); reach[x] = v; }
  for (let x = 0; x < 64; x++) { const t = x / 64; reach[W - 64 + x] = reach[W - 64 + x] * (1 - t) + reach[x] * t; }   // seamless wrap
  // scum blotches under the bits
  for (let i = 0; i < 700; i++) {
    const x = r() * W, y = r() ** 1.6 * H * reach[Math.floor(x)];
    g.fillStyle = `rgba(${70 + r() * 40},${58 + r() * 30},${36 + r() * 20},${0.55 + r() * 0.35})`;
    g.beginPath(); g.ellipse(x, y, 10 + r() * 40, 6 + r() * 18, r() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < 7000; i++) {
    const x = r() * W, y = r() ** 1.35 * H * reach[Math.floor(x)];
    const s = 3 + r() ** 2.2 * 15, col = COL[Math.floor(r() * COL.length)];
    g.save(); g.translate(x, y); g.rotate(r() * 6.28);
    g.fillStyle = col; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1;
    const kind = r();
    g.beginPath();
    if (kind < 0.45) {                       // crumpled bag: jagged polygon
      const n = 6 + Math.floor(r() * 4);
      for (let k = 0; k < n; k++) { const a = (k / n) * 6.28, rr = s * (0.55 + r() * 0.5); g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr * 0.75); }
      g.closePath();
    } else if (kind < 0.7) g.rect(-s * 0.9, -s * 0.22, s * 1.8, s * 0.44);   // bottle / stick
    else if (kind < 0.88) g.rect(-s * 0.5, -s * 0.35, s, s * 0.7);          // wrapper / foam
    else g.ellipse(0, 0, s * 0.5, s * 0.4, 0, 0, 7);                          // cup, husk
    g.fill(); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(-s * 0.3, -s * 0.2, s * 0.25, s * 0.12);   // a glint
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
  t.flipY = false;                         // canvas row 0 (the dense edge) = v 0 = the bank
  return t;
}
function createTrashMats(parent, setupMaterial) {
  const tex = trashMatTexture();
  const strips = [];
  // [bank z, width outward (m), direction into the river, metres per texture repeat]
  for (const [z0, w, dir, rep] of [[Rv.north, 9, -1, 20], [Rv.south, 6, 1, 20]]) {
    const t = tex.clone(); t.needsUpdate = true; t.repeat.set(900 / rep, 1);
    const m = new THREE.MeshStandardMaterial({ map: t, color: '#b3ada2', alphaTest: 0.5, roughness: 0.55, transparent: false, side: THREE.DoubleSide });
    setupMaterial(m);
    const geo = new THREE.PlaneGeometry(900, w).rotateX(-Math.PI / 2);
    // UV v = 0 at the bank edge, 1 at the outer edge
    const uv = geo.attributes.uv, pos = geo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setY(i, dir < 0 ? (pos.getZ(i) > 0 ? 0 : 1) : (pos.getZ(i) < 0 ? 0 : 1));
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(0, Rv.water + 0.012, z0 + dir * w / 2);
    mesh.receiveShadow = true;
    parent.add(mesh);
    strips.push({ tex: t, rep, speed: flowAt(z0 + dir * w * 0.4) });
  }
  return { update(dt) { for (const s of strips) s.tex.offset.x -= (s.speed * dt) / s.rep; } };
}

// ------------------------------------------------------------------ boats, pumps, ripples
const WOODMAT = () => new THREE.MeshStandardMaterial({ color: '#6e4b2c', roughness: 0.85 });
/** a long wooden country boat: a subdivided box whose width tapers to the ends and whose keel line rises at
 *  bow and stern, plus thwarts (benches). Bow = +z. */
function boat(setupMaterial) {
  const g = new THREE.Group();
  const hull = new THREE.BoxGeometry(1.5, 0.62, 6.2, 4, 2, 16);
  const p = hull.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = Math.abs(z) / 3.1;
    p.setX(i, x * (1 - 0.88 * t ** 2.2) * (y < 0 ? 0.72 : 1));
    p.setY(i, y + 0.32 * t ** 3 * (y < 0 ? 1.6 : 1));
  }
  hull.computeVertexNormals();
  const outer = WOODMAT(); setupMaterial(outer);
  const inner = new THREE.MeshStandardMaterial({ color: '#4a3220', roughness: 0.9 }); setupMaterial(inner);
  const h = new THREE.Mesh(hull, outer); h.position.y = 0.05; h.castShadow = h.receiveShadow = true;
  g.add(h);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.04, 4.2), inner); floor.position.y = 0.2; g.add(floor);
  for (const z of [-1.9, -0.4, 1.1, 2.2]) { const b = new THREE.Mesh(new THREE.BoxGeometry(1.15 * (1 - 0.6 * (Math.abs(z) / 3.1) ** 2), 0.05, 0.28), outer); b.position.set(0, 0.36, z); b.castShadow = true; g.add(b); }
  return g;
}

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
  const geo = new THREE.RingGeometry(0.9, 1, 32).rotateX(-Math.PI / 2);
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
        r.m.material.opacity = 0.28 * (1 - u) * Math.min(1, u * 8);
      }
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

  const rubbish = createRubbish(group, setupMaterial);
  const mats = createTrashMats(group, setupMaterial);
  const ripples = createRipples(group);

  // hand pumps: one on the ghat plaza, one on the far bank (E: wash the river off)
  const PUMPS = [{ x: -9, z: Rv.north + 3.2 }, { x: -12, z: Rv.south - 9 }];
  for (const p of PUMPS) { const o = pump(setupMaterial); o.position.set(p.x, 0, p.z); o.rotation.y = 0.4; group.add(o); }

  // moored boats along both ghats (static), and the ferry
  for (const [x, z, yaw] of [[-11, Rv.north - Rv.steps * Rv.tread - 3.3, 0.15], [-6.5, Rv.north - Rv.steps * Rv.tread - 3.4, -0.1], [-8, Rv.south + Rv.steps * Rv.tread + 3.3, 3.0]]) {
    const b = boat(setupMaterial); b.position.set(x, Rv.water - 0.28, z); b.rotation.y = yaw; b.userData.ph = x; group.add(b);
  }
  const DOCK = {
    N: { x: 4.2, z: Rv.north - Rv.steps * Rv.tread - 3.3, yaw: Math.PI },      // bow toward the far bank
    S: { x: 1.2, z: Rv.south + Rv.steps * Rv.tread + 3.3, yaw: 0 },
  };
  const ferry = { root: boat(setupMaterial), side: 'N', moving: false, u: 0, dur: 30, rider: false, from: null, to: null, called: false, strokeT: 0 };
  ferry.root.position.set(DOCK.N.x, Rv.water - 0.28, DOCK.N.z);
  ferry.root.rotation.y = DOCK.N.yaw;
  group.add(ferry.root);
  if (boatman) {
    boatman.root.position.set(0, 0.22, -2.3);
    boatman.play('sit', 0);
    ferry.root.add(boatman.root);
    const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 3.2, 6), new THREE.MeshStandardMaterial({ color: '#b08a55', roughness: 0.8 }));
    setupMaterial(oar.material);
    oar.position.set(0.55, 0.5, -2.0); oar.rotation.set(0.9, 0, -0.35);
    ferry.root.add(oar); ferry.oar = oar;
  }
  const FARE = 30;
  const SEAT = new THREE.Vector3(0, 0.0, 0.7);

  // swimmer state
  const st = { under: false, haze: null, air: false, swim: false, wet: false, floor: 0, vy: 0, blend: 0, tilt: 0, prevX: 0, prevZ: 0, warned: 0, strokeT: 0, surfaceT: 0 };
  game.toxic = game.toxic || 0;
  rig.bounds = (z) => (z < Rv.plaza - 0.6 ? [Rv.xMin, Rv.xMax] : [-5.5, 10.8]);
  rig.floorAt = (x, z) => groundAt(x, z);

  const P = () => rig.player.position;
  const H = 0.95;   // hip height the swim tilt pivots about
  const dockOf = (side) => DOCK[side];
  const nearDock = (side, r = 6) => { const d = dockOf(side), p = P(); return Math.hypot(p.x - d.x, p.z - d.z) < r && Math.abs(p.y - Rv.water) < 1.6 && !st.swim; };
  const nearPump = () => PUMPS.find((q) => Math.hypot(P().x - q.x, P().z - q.z) < 1.8);

  function startCrossing(withRider) {
    const from = ferry.side, to = from === 'N' ? 'S' : 'N';
    Object.assign(ferry, { moving: true, u: 0, from: dockOf(from), to: dockOf(to), toSide: to, rider: withRider, yaw0: ferry.root.rotation.y });
    if (withRider) { rig.locked = true; rig.camYaw = ferry.root.rotation.y + Math.PI; }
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

  /** HUD hint for E near a pump / the ferry (null if nothing) */
  function hint() {
    if (rig.mode !== 'third' || drive.active) return null;
    if (ferry.rider) return `나룻배로 건너는 중… (${Math.ceil((1 - ferry.u) * ferry.dur)}초)`;
    if (nearPump()) return game.toxic > 1 ? 'E: 손펌프로 씻기 (오염 제거)' : '손펌프 — 강에 들어갔다 오면 여기서 씻어요';
    for (const side of ['N', 'S']) {
      if (!nearDock(side)) continue;
      if (ferry.side === side && !ferry.moving) return `E: 나룻배 타기 ₹${FARE} (강 건너기 ${ferry.dur}초)`;
      if (!ferry.moving) return 'E: 뱃사공 부르기 (건너편에 있어요)';
      return '나룻배가 오고 있어요…';
    }
    return null;
  }
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyE' || e.repeat || rig.mode !== 'third' || drive.active || isPaused() || ferry.rider) return;
    const pm = nearPump();
    if (pm) {
      if (game.toxic <= 1) { hud.toast('깨끗해요 — 씻을 필요 없어요', 1.4); return; }
      game.toxic = 0; audio.sfx('wash');
      hud.toast('펌프 물로 강물을 씻어냈어요', 1.8);
      return;
    }
    for (const side of ['N', 'S']) {
      if (!nearDock(side) || ferry.moving) continue;
      if (ferry.side !== side) { ferry.called = true; startCrossing(false); hud.toast('뱃사공: "갑니다, 기다려요!"', 2); return; }
      if (game.money < FARE) { hud.toast('뱃삯이 모자라요', 1.4); return; }
      game.money -= FARE; hud.setMoney(game.money); audio.sfx('buy');
      startCrossing(true);
      hud.toast('뱃사공: "앉으세요, 천천히 건너요"', 2.2);
      return;
    }
  });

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
      b.rotation.y = ferry.yaw0 + dy * turn;
      b.position.x = x; b.position.z = z;
      if ((ferry.strokeT -= dt) <= 0) { ferry.strokeT = 2.2; ripples.spawn(x + 0.8, z, 0.8, 1.6); }
      if (ferry.oar) ferry.oar.rotation.x = 0.9 + Math.sin(t * 2.8) * 0.25;
      if (u >= 1) {
        ferry.moving = false; ferry.side = ferry.toSide;
        if (ferry.rider) { land(); hud.toast('건너편에 도착했어요', 1.6); audio.sfx('ping'); }
        else if (ferry.called) { ferry.called = false; hud.toast('나룻배가 도착했어요 — E로 타기', 2); }
      }
    }
    b.position.y = Rv.water - 0.28 + Math.sin(t * 1.3) * 0.03;
    b.rotation.z = Math.sin(t * 1.1) * 0.025;
    if (boatman) boatman.mixer.update(dt);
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
  function underwater(on) {
    if (on === st.under) return;
    st.under = on;
    hud.setUnderwater(on);
    if (!hazeUniforms) return;
    const H = hazeUniforms;
    if (on) {
      st.haze = { c: H.uFogColor.value.clone(), sc: H.uSunFogColor.value.clone(), d: H.uFogDensity.value, b: H.uFogBase.value, m: H.uMieStrength.value, x: H.uFogMax.value, i: H.uFogIntensity.value };
      H.uFogColor.value.set('#7d7530'); H.uSunFogColor.value.set('#4a4616');
      H.uFogDensity.value = 0; H.uFogBase.value = 0.5; H.uMieStrength.value = 0.15; H.uFogMax.value = 1; H.uFogIntensity.value = 0.72;
    } else if (st.haze) {
      const s = st.haze;
      H.uFogColor.value.copy(s.c); H.uSunFogColor.value.copy(s.sc);
      H.uFogDensity.value = s.d; H.uFogBase.value = s.b; H.uMieStrength.value = s.m; H.uFogMax.value = s.x; H.uFogIntensity.value = s.i;
    }
  }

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
    for (const o of group.children) if (o.userData.ph !== undefined) o.position.y = Rv.water - 0.28 + Math.sin(t * 1.2 + o.userData.ph) * 0.025;
    updateFerry(dt, t);
    underwater(camera.position.y < Rv.water - 0.03 && camera.position.z < Rv.north && camera.position.z > Rv.south);

    if (!playing || ferry.rider) {
      rig.jumpReq = false; rig.airborne = false; st.air = false; st.vy = 0;
      if (!ferry.rider) { st.swim = false; st.wet = false; rig.speeds = null; if (avatar) { avatar.root.rotation.x = 0; avatar.root.position.set(0, 0, 0); } }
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
    p.z = Math.max(p.z, Rv.farEnd + 1.2);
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
    const target = deep ? Rv.water - THREE.MathUtils.lerp(1.5, 1.12, st.blend) : g;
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
      if (st.vy < -3 || p.y < Rv.water - 1.0) audio.sfx('splash');
      if (t - st.warned > 40) { st.warned = t; hud.toast('더러운 강물이에요 — 오래 있으면 몸이 아파요', 2.6); }
    }
    // 3) water slows you down; the current carries a swimmer downstream
    rig.speeds = st.swim ? [1.1, 1.9] : st.wet ? [0.8, 1.3] : g < -0.01 ? [1.3, 3.2] : null;
    if (st.swim) {
      p.x = THREE.MathUtils.clamp(p.x + flowAt(p.z) * 0.6 * dt, Rv.xMin, Rv.xMax);
      if (moving && (st.strokeT -= dt * (rig.moveSpeed / 1.1)) <= 0) { st.strokeT = 1.3; audio.sfx('stroke'); ripples.spawn(p.x, p.z, 0.9, 1.4); }
      if (!moving && (st.surfaceT -= dt) <= 0) { st.surfaceT = 1.6; ripples.spawn(p.x, p.z, 0.6, 1.6); }
    }
    // 4) tip the avatar forward about its hips for the breaststroke (the clips are authored upright)
    if (avatar) {
      const want = st.swim ? THREE.MathUtils.lerp(0.15, 1.15, st.blend) : 0;
      st.tilt += (want - st.tilt) * Math.min(1, dt * 5);
      avatar.root.rotation.x = st.tilt;
      avatar.root.position.set(0, H - H * Math.cos(st.tilt), -H * Math.sin(st.tilt));
    }
    toxicTick(dt, st.wet);
  }

  /** contamination (0..100): rises while you are in the water (faster swimming, faster still with the head
   *  under), drains slowly on land; above 25 it eats health and stops the natural regeneration. */
  function toxicTick(dt, wet) {
    if (wet) game.toxic = Math.min(100, game.toxic + dt * (st.swim ? 1.6 : 0.7));
    else game.toxic = Math.max(0, game.toxic - dt * 1.5);
    if (game.toxic > 25) { game.health -= dt * (game.toxic - 25) / 20; game.sinceHit = 0; }
    hud.setToxic(game.toxic);
  }

  function reset() {
    if (ferry.rider) { ferry.rider = false; rig.locked = false; }
    st.swim = st.wet = false; st.vy = 0; game.toxic = 0; rig.speeds = null;
    if (avatar) { avatar.root.rotation.x = 0; avatar.root.position.set(0, 0, 0); }
  }

  return {
    group, ferry, pre, update, hint, reset, flowAt, rubbish,
    get swimming() { return st.swim; },
    get wet() { return st.wet; },
    get riding() { return ferry.rider; },
  };
}

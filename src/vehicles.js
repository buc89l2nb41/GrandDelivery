// Procedural vehicles (tools/bl_vehicles.py -> tools/build_vehicles.mjs -> /vehicles/*.glb). METHODS §20.
// A GLB is: node "body" (static parts, one primitive per material) + nodes "wheel_*" (origin on the axle,
// spin about local X). Two ways to put them in the world:
//   staticVehicle(kind, colours)  plain meshes for parked vehicles; world.js mergeStatic() then folds them
//                                 into the street's per-material buckets (zero extra draw calls per vehicle).
//   createFleet(world, capacity)  moving traffic: one InstancedMesh per (kind, material) for the bodies and
//                                 one per (kind, wheel material) for all wheels; paint/canopy colours via
//                                 instanceColor. ~30 draw calls for all traffic, wheels spun from speed.
// If the GLBs fail to load, vehicleModels stays empty and world.js / life.js use the old box primitives.
import * as THREE from 'three';
import { loaders } from './materials.js';

export const vehicleModels = {};            // kind -> template (filled by loadVehicles)
const TINTED = new Set(['paint', 'canopy']);
const NO_SHADOW = new Set(['glass', 'lamp', 'lamp_red', 'lamp_amber', 'plate', 'plate_w', 'ink']);

// float copy of a (possibly meshopt-quantised int16) attribute, so applyMatrix4/merging work
function floatAttr(a) {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  return new THREE.BufferAttribute(out, a.itemSize);
}
function bakeGeometry(mesh, matrix) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', floatAttr(mesh.geometry.attributes.position));
  g.setAttribute('normal', floatAttr(mesh.geometry.attributes.normal));
  if (mesh.geometry.index) g.setIndex(mesh.geometry.index.clone());
  g.applyMatrix4(matrix);
  g.computeBoundingSphere();
  return g;
}

function tuneMaterial(m) {
  m.envMapIntensity = 0.9;
  if (TINTED.has(m.name)) m.color.set(0xffffff);                 // tint = instanceColor / clone colour
  if (m.name === 'glass') { m.depthWrite = false; m.envMapIntensity = 1.4; }
  if (m.name === 'canopy') m.envMapIntensity = 0.6;
  return m;
}

async function loadOne(kind) {
  const gltf = await loaders.gltf.loadAsync(`/vehicles/${kind}.glb`);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const body = [], wheels = [];
  let wheelParts = null;
  // GLTFLoader: a node with one primitive is a Mesh, with several a Group of Meshes (same name as the node)
  const meshesOf = (o) => { const a = []; o.traverse((m) => m.isMesh && a.push(m)); return a; };
  for (const node of root.children) {
    if (/^wheel_/.test(node.name)) {
      wheels.push({ name: node.name, pos: new THREE.Vector3().setFromMatrixPosition(node.matrixWorld) });
      if (wheelParts) continue;                         // all wheels of a vehicle share one wheel mesh
      const inv = node.matrixWorld.clone().invert();
      wheelParts = meshesOf(node).map((m) => ({ material: tuneMaterial(m.material), geometry: bakeGeometry(m, inv.clone().multiply(m.matrixWorld)) }));
    } else {
      for (const m of meshesOf(node)) body.push({ material: tuneMaterial(m.material), geometry: bakeGeometry(m, m.matrixWorld) });
    }
  }
  // wheel radius from the tyre's bounding sphere (it is centred on the axle)
  const radius = Math.max(...wheelParts.map((w) => w.geometry.boundingSphere.radius));
  return { kind, body, wheelParts, wheels, radius };
}

/** Load both GLBs; missing/broken ones are skipped (callers fall back to primitives). */
export async function loadVehicles() {
  await Promise.all(['auto', 'bike'].map(async (k) => {
    try { vehicleModels[k] = await loadOne(k); } catch (e) { console.warn(`[vehicles] ${k}.glb failed, using primitives`, e); }
  }));
  return vehicleModels;
}

// one cloned material per (kind, name, colour) so parked vehicles of the same livery still merge
const tintCache = new Map();
function tinted(kind, m, hex) {
  if (!hex || !TINTED.has(m.name)) return m;
  const k = `${kind}|${m.name}|${hex}`;
  if (!tintCache.has(k)) { const c = m.clone(); c.color.set(hex); tintCache.set(k, c); }
  return tintCache.get(k);
}

/** Group of plain meshes (parked vehicle). colours: {paint, canopy}. Wheels get a random resting angle. */
export function staticVehicle(kind, colours = {}, rnd = Math.random) {
  const T = vehicleModels[kind];
  const g = new THREE.Group();
  for (const { material, geometry } of T.body) g.add(new THREE.Mesh(geometry, tinted(kind, material, colours[material.name])));
  for (const w of T.wheels) {
    const wg = new THREE.Group();
    wg.position.copy(w.pos);
    wg.rotation.x = rnd() * Math.PI * 2;
    for (const { material, geometry } of T.wheelParts) wg.add(new THREE.Mesh(geometry, material));
    g.add(wg);
  }
  return g;
}

// auto-rickshaw liveries keyed by the body colours life.js / world.js already use
export const AUTO_LIVERY = {
  '#c9a83a': { paint: '#d6a523', canopy: '#1d1d1b' },   // yellow body, black hood
  '#5f7f3c': { paint: '#2e6a34', canopy: '#e0b42c' },   // green CNG body, yellow hood
  '#2f3a2f': { paint: '#1c1d1c', canopy: '#e3b82b' },   // black body, yellow hood
};
export const BIKE_PAINT = ['#1d1d22', '#7a1515', '#1d3566', '#3a3a3c', '#b8b8b4', '#123f2a'];

/** Instanced traffic: capacity = {auto: n, bike: n}. Returns null if any needed model is missing. */
export function createFleet(world, capacity) {
  const kinds = Object.keys(capacity).filter((k) => capacity[k] > 0);
  if (!kinds.every((k) => vehicleModels[k])) return null;
  const groups = {};
  const mk = (geometry, material, n, colour) => {
    const im = new THREE.InstancedMesh(geometry, material, n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.castShadow = !NO_SHADOW.has(material.name);   // lamps/plates/ink/glass: tiny or clear, not worth 3 CSM passes
    im.receiveShadow = true;
    im.frustumCulled = false;            // instances move along the whole street; bounds would go stale
    if (colour) im.setColorAt(0, new THREE.Color(1, 1, 1));
    world.add(im);
    return im;
  };
  for (const k of kinds) {
    const T = vehicleModels[k], n = capacity[k];
    groups[k] = {
      T, n, used: 0,
      body: T.body.map(({ geometry, material }) => mk(geometry, material, n, TINTED.has(material.name))),
      wheels: T.wheelParts.map(({ geometry, material }) => mk(geometry, material, n * T.wheels.length)),
    };
  }
  const M = new THREE.Matrix4(), W = new THREE.Matrix4(), S = new THREE.Matrix4(), q = new THREE.Quaternion();
  const _y = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1), _x = new THREE.Vector3(1, 0, 0), qr = new THREE.Quaternion(), R = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
  return {
    radius: (k) => groups[k].T.radius,
    /** reserve one vehicle; colours {paint, canopy} (hex) */
    add(kind, colours = {}) {
      const G = groups[kind];
      const i = G.used++;
      G.body.forEach((im, p) => {
        const name = G.T.body[p].material.name;
        if (TINTED.has(name)) { im.setColorAt(i, col.set(colours[name] || '#ffffff')); im.instanceColor.needsUpdate = true; }
      });
      return { kind, i };
    },
    /** place vehicle h at pos with heading yaw; spin = accumulated wheel angle (rad); lean = roll about its
     *  forward axis; steer = front-wheel angle (rad, + = towards +x, the vehicle's left); pitch = nose down (+) /
     *  up (−) about its lateral axis, from braking / accelerating (§53) */
    set(h, pos, yaw, spin, lean = 0, steer = 0, pitch = 0) {
      const G = groups[h.kind];
      q.setFromAxisAngle(_y, yaw);
      if (lean) q.multiply(qr.setFromAxisAngle(_z, lean));   // roll about the vehicle's own forward axis
      if (pitch) q.multiply(qr.setFromAxisAngle(_x, pitch));
      M.compose(pos, q, ONE);
      for (const im of G.body) im.setMatrixAt(h.i, M);
      S.makeRotationX(spin);
      G.T.wheels.forEach((w, j) => {
        W.makeTranslation(w.pos.x, w.pos.y, w.pos.z);
        if (steer && /^wheel_F/.test(w.name)) W.multiply(R.makeRotationY(steer));   // steer first, then roll
        W.multiply(S).premultiply(M);
        for (const im of G.wheels) im.setMatrixAt(h.i * G.T.wheels.length + j, W);
      });
    },
    flush() {
      for (const G of Object.values(groups)) for (const im of [...G.body, ...G.wheels]) { im.count = G.used * (G.wheels.includes(im) ? G.T.wheels.length : 1); im.instanceMatrix.needsUpdate = true; }
    },
  };
}

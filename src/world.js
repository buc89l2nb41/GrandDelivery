// Grey-box blockout of a small-town street (~180 m) with shops, poles, wires,
// trees, vehicles, cattle and a railway with a passing train.
// Everything is built from primitives so later stages can swap in real assets.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, applyWorldUV } from './materials.js';
import { signMaterial, billboardMaterial, coachMaterial } from './signs.js';
import { vehicleModels, staticVehicle, AUTO_LIVERY, BIKE_PAINT } from './vehicles.js';
let signCounter = 0;

// ---------- layout constants (metres) ----------
export const LAYOUT = {
  roadHalf: 4.2,        // dirt road half width
  leftFront: -6.2,      // left shop fronts (x)
  rightKioskFront: 6.4, // right kiosks (x)
  railX: 13.0,          // railway centre line (x)
  embankH: 1.0,
  zMin: -110,
  zMax: 80,
};
LAYOUT.railTop = LAYOUT.embankH + 0.32;
/** half width / half length of parked vehicles as walk colliders (collide.js sizes: auto 1.42 × 2.84 m,
 *  bike 0.76 × 1.92 m); models face +z (METHODS §35.2) */
export const PARKED_HALF = { auto: [0.71, 1.42], bike: [0.38, 0.96] };
LAYOUT.northEnd = 94.6;       // §71: the street dead-ends against the north hill; nobody (on foot or driving) gets past this z
LAYOUT.driveZMin = -167;      // vehicles stop on the ghat plaza, short of the river wall (METHODS §28)

/** The river at the south end of the street (METHODS §28). It runs across the street axis (along x) and
 *  flows toward +x, under the rail bridge. North bank = the street side; a stepped ghat leads down into the
 *  water in front of the street, a smaller one climbs out on the far bank. Elsewhere both banks are a
 *  vertical embankment wall you can fall off but not climb. Heights are street-space y (street = 0). */
export const RIVER = {
  north: -172, south: -232,   // bank edges (z)
  water: -1.3, bed: -3.4,     // surface / riverbed (channel) height
  shelf: 1.0,                  // water depth over the silt shelf at the foot of the walls
  ghat: [-16, 9.6],           // x range of the street-side steps
  farGhat: [-12, 6],          // x range of the far-bank steps
  steps: 9, rise: 0.25, tread: 0.55,
  xMin: -34, xMax: 9.6,       // swimmable / walkable x range south of the shops (the rail bridge is the east edge)
  farEnd: -262,               // far-bank plaza depth (z)
  plaza: -165,                // shops end here; the open ghat plaza starts
  flow: 0.45,                 // surface current at mid-river, m/s toward +x
};
LAYOUT.river = RIVER;
/** surface current (m/s, toward +x) at z: fastest mid-river, nearly still along the banks (the water shader
 *  uses the same profile, river.js rvFlow) */
export const riverFlowAt = (z) => Math.max(0, RIVER.flow * (1 - ((z - (RIVER.north + RIVER.south) / 2) / ((RIVER.north - RIVER.south) / 2)) ** 2)) + 0.04;
/** riverbed height at z (METHODS §31): silt shelves banked against both walls, about 1 m under the surface at the
 *  wall, sloping down over ~7 m to the dredged channel at RIVER.bed. The water shader repeats this formula
 *  (river.js rvBed) so its see-through depth matches the mesh. */
export function bedAt(z) {
  const Rv = RIVER, dw = Math.min(Rv.north - z, z - Rv.south), t = Math.min(1, Math.max(0, (dw - 0.4) / 7));
  return Rv.water - Rv.shelf + (Rv.bed - Rv.water + Rv.shelf) * t * t * (3 - 2 * t);
}
/** the street-side face of the railway embankment (METHODS §35.2): the rock slope (2.4 m board centred 3.4 m
 *  short of the rail line, tilted 0.42 rad) climbs from the street at x ≈ 8.5 to the ballast top (embankH) at
 *  x ≈ 10.7. Same numbers as the meshes in buildWorld, so feet stay on the rocks. 0 off the embankment. */
export function embankAt(x, z) {
  const L = LAYOUT;
  if (!((z >= RIVER.north && z <= 290) || (z >= -410 && z <= RIVER.south))) return 0;   // the bridge has none
  const cx = L.railX - 3.4, top = L.embankH * 0.45 + 0.06;
  return Math.min(L.embankH, Math.max(0, top + (x - cx) * Math.tan(0.42)));
}
/** ground height under (x, z): street 0 (or the embankment slope), ghat steps, or the riverbed */
export function groundAt(x, z) {
  const Rv = RIVER;
  if (z >= Rv.north || z <= Rv.south) return x > 8 ? embankAt(x, z) : 0;
  const depthN = (Rv.north - z) / Rv.tread, depthS = (z - Rv.south) / Rv.tread, bed = bedAt(z);
  if (x >= Rv.ghat[0] && x <= Rv.ghat[1] && depthN < Rv.steps) return Math.max(bed, -(Math.floor(depthN) + 1) * Rv.rise);
  if (x >= Rv.farGhat[0] && x <= Rv.farGhat[1] && depthS < Rv.steps) return Math.max(bed, -(Math.floor(depthS) + 1) * Rv.rise);
  return bed;
}

// ---------- deterministic RNG ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(1337);
const R = (a, b) => a + (b - a) * rng();
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const chance = (p) => rng() < p;

// ---------- shared geometry / materials ----------
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  cylLow: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  blob: new THREE.IcosahedronGeometry(1, 1),
  sphere: new THREE.SphereGeometry(0.5, 10, 8),
};

const matCache = new Map();
export function mat(color, rough = 0.9, metal = 0) {
  const key = `${color}|${rough}|${metal}`;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }));
  }
  return matCache.get(key);
}

function add(parent, geo, material, sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, material);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
const box = (p, m, w, h, d, x, y, z, rx, ry, rz) => add(p, G.box, m, w, h, d, x, y, z, rx, ry, rz);
const cyl = (p, m, r, h, x, y, z, rx, ry, rz) => add(p, G.cyl, m, r * 2, h, r * 2, x, y, z, rx, ry, rz);

// Muted, blockout-friendly palette (slightly tinted greys so the mood can be judged)
const WALLS = ['#cfc7b9', '#d6c8ab', '#bdb6aa', '#c8b59c', '#b59a82', '#bfc6bb', '#d3bba6', '#c4c0b4', '#a98d77'];
const AWNINGS = ['#6f7f86', '#8a6a52', '#7d7a5a', '#5f6f62', '#8b7d6a', '#6a6470'];
const SIGNS = ['#d9cfa8', '#c9a46a', '#a8b8b0', '#c08a6a', '#b0a8c0', '#d8d0c0'];
const SHUTTER = pbr('corrugated_iron', { tile: 1.4, color: '#c4c4bc', metalness: 0.5, grime: true });
const SHUTTER_RUST = pbr('rusty_metal_02', { tile: 1.6, color: '#d0c8bc', metalness: 0.4, grime: true });
const TIN = pbr('rusty_metal_02', { tile: 2.0, color: '#bdb6ac', metalness: 0.5 });
const WOOD = pbr('weathered_planks', { tile: 1.5, color: '#e0cdb4', bright: 1.4 });
// Painted plaster (tinted) most of the time, exposed brick sometimes
function wallMat() {
  if (chance(0.18)) return pbr('red_brick_03', { tile: 1.4, color: '#e6d6c8', bright: 1.25, grime: true });
  const id = chance(0.5) ? 'painted_plaster_wall' : 'beige_wall_001';
  return pbr(id, { tile: 2.5, color: pick(WALLS), grime: true });
}
const DARK = mat('#3a332c', 0.95);
const CONCRETE = pbr('concrete_floor_02', { tile: 2, color: '#e0dace', bright: 1.35, grime: true });
const WIRE = mat('#1b1a19', 0.6);

// ---------- procedural dirt textures ----------
function dirtTexture(size, base, speck, tracks) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.06; i++) {
    const v = Math.floor(R(-28, 28));
    g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 240 : 0},${v > 0 ? 220 : 0},${Math.abs(v) / 255})`;
    const s = R(1, 3);
    g.fillRect(R(0, size), R(0, size), s, s);
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(80,60,40,${R(0.03, 0.08)})`;
    g.beginPath(); g.ellipse(R(0, size), R(0, size), R(10, 60), R(6, 30), R(0, 3), 0, 7); g.fill();
  }
  if (tracks) {
    for (const x of [0.28, 0.34, 0.62, 0.69]) {
      g.fillStyle = 'rgba(60,45,30,0.16)';
      g.fillRect(x * size, 0, size * 0.035, size);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- building pieces ----------
// Built in a local frame: front face at x=0 facing +x, width along z.
function shopBuilding(width, depth, floors) {
  const g = new THREE.Group();
  const fh = 3.2;
  const H = floors * fh + 0.3;
  const wall = wallMat();
  box(g, wall, depth, H, width, -depth / 2, H / 2, 0);
  box(g, CONCRETE, 0.8, 0.28, width, 0.4, 0.14, 0); // step / plinth
  g.userData.solid = [[-depth, 0.05, -width / 2, width / 2]];   // walk-blocking footprint, local [x0, x1, z0, z1] (§35)

  // Ground floor: shutter shop (open or closed)
  const sw = width * 0.84;
  if (chance(0.55)) {
    box(g, DARK, 0.06, 2.5, sw, 0.0, 1.55, 0); // open dark interior
    for (let i = 0; i < 3; i++) box(g, mat(pick(SIGNS)), R(0.4, 0.7), R(0.3, 0.7), R(0.4, 0.8), R(0.3, 0.7), 0.45, R(-sw / 2.5, sw / 2.5));
    box(g, SHUTTER, 0.08, 0.35, sw, 0.04, 2.6, 0); // rolled-up shutter
  } else {
    box(g, chance(0.4) ? SHUTTER_RUST : SHUTTER, 0.08, 2.5, sw, 0.04, 1.55, 0);
  }
  // Awning (slopes down outward)
  const aw = R(1.3, 2.0);
  box(g, mat(pick(AWNINGS), 0.8), aw, 0.05, width * 0.95, aw / 2 - 0.05, 3.0, 0, 0, 0, -0.22);
  // Signboard
  box(g, signMaterial(signCounter++), 0.12, R(0.8, 1.05), Math.min(width * R(0.78, 0.92), 4.2), 0.08, 3.65, 0);

  // Upper floors
  for (let k = 1; k < floors; k++) {
    const y0 = k * fh;
    box(g, CONCRETE, 0.45, 0.16, width + 0.1, 0.2, y0, 0);
    const nw = Math.max(1, Math.floor(width / 2.3));
    for (let i = 0; i < nw; i++) {
      const z = -width / 2 + (i + 0.5) * (width / nw);
      box(g, DARK, 0.06, 1.3, 1.0, 0.02, y0 + 1.6, z);
      box(g, CONCRETE, 0.3, 0.08, 1.2, 0.12, y0 + 2.35, z); // chajja (sunshade)
    }
    if (chance(0.45)) {
      const bw = width * R(0.4, 0.7);
      box(g, CONCRETE, 1.0, 0.12, bw, 0.5, y0 + 0.08, 0);
      box(g, mat('#6d6a64', 0.6, 0.5), 0.05, 0.9, bw, 0.98, y0 + 0.55, 0);
    }
  }
  // Roof: parapet, water tank, exposed rebar of an unfinished floor
  box(g, wall, 0.2, 0.8, width, -0.1, H + 0.4, 0);
  if (chance(0.6)) cyl(g, mat('#2b2b2b', 0.7), 0.55, 1.1, -depth * R(0.3, 0.7), H + 0.55, R(-width / 3, width / 3));
  if (chance(0.35)) {
    for (const [dx, dz] of [[-0.2, -width / 2 + 0.2], [-0.2, width / 2 - 0.2], [-depth + 0.2, -width / 2 + 0.2], [-depth + 0.2, width / 2 - 0.2]]) {
      box(g, CONCRETE, 0.3, 0.6, 0.3, dx, H + 0.3, dz);
      for (let r = 0; r < 4; r++) cyl(g, mat('#5a4a3e', 0.6, 0.4), 0.012, 1.2, dx + R(-0.1, 0.1), H + 1.1, dz + R(-0.1, 0.1));
    }
  }
  return g;
}

function kiosk(width) {
  const g = new THREE.Group();
  const h = R(2.5, 3.1);
  const depth = R(2.0, 2.8);
  box(g, wallMat(), depth, h, width, -depth / 2, h / 2, 0);
  box(g, TIN, depth + 1.2, 0.05, width + 0.3, -depth / 2 + 0.5, h + 0.15, 0, 0, 0, -0.1); // tin roof
  if (chance(0.6)) {
    box(g, DARK, 0.06, h - 0.6, width * 0.8, 0.0, (h - 0.6) / 2 + 0.2, 0);
    box(g, WOOD, 0.7, 0.8, width * 0.7, 0.4, 0.4, 0); // counter
    g.userData.solid = [[0, 0.75, -width * 0.35, width * 0.35]];
  } else {
    box(g, SHUTTER, 0.08, h - 0.6, width * 0.8, 0.04, (h - 0.6) / 2 + 0.2, 0);
  }
  box(g, signMaterial(signCounter++), 0.1, 0.55, width * 0.9, 0.05, h - 0.15, 0);
  (g.userData.solid ||= []).push([-depth, 0.05, -width / 2, width / 2]);
  return g;
}

// Placeholder: real trees are generated in trees.js from these markers
function tree(scale = 1) {
  const g = new THREE.Group();
  g.userData.treeScale = scale;
  return g;
}

function pole(withTransformer = false) {
  const g = new THREE.Group();
  const pm = mat('#9c968c', 0.9);
  add(g, new THREE.CylinderGeometry(0.08, 0.14, 9, 8), pm, 1, 1, 1, 0, 4.5, 0);
  g.userData.solidR = 0.15;   // walk collider: a circle at the foot (METHODS §35.1)
  box(g, mat('#6b655c', 0.7, 0.3), 1.9, 0.1, 0.1, 0, 8.45, 0); // cross arms (perpendicular to the road)
  box(g, mat('#6b655c', 0.7, 0.3), 1.9, 0.1, 0.1, 0, 7.55, 0);
  for (const dx of [-0.8, 0, 0.8]) cyl(g, mat('#cfcac0', 0.4), 0.05, 0.16, dx, 8.58, 0);
  for (const dx of [-0.8, 0.8]) cyl(g, mat('#cfcac0', 0.4), 0.05, 0.16, dx, 7.68, 0);
  if (withTransformer) {
    box(g, mat('#5d6359', 0.6, 0.5), 0.9, 1.2, 0.9, 0.55, 5.6, 0);
    box(g, mat('#6b655c', 0.7, 0.3), 1.2, 0.08, 1.2, 0.5, 4.95, 0);
  }
  return g;
}

// Catenary-ish sagging wire as a thin tube
function wireGeo(a, b, sag, radius = 0.014) {
  const pts = [];
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, radius, 3, false);
}

// ---------- vehicles / animals ----------
function wheel(g, r, w, x, y, z) {
  add(g, G.cyl, mat('#1d1c1b', 0.8), r * 2, w, r * 2, x, y, z, 0, 0, Math.PI / 2);
}
// Real models (tools/bl_vehicles.py, METHODS §20) when /vehicles/*.glb loaded; box primitives otherwise.
export function autoRickshaw(bodyColor = '#c9a83a') {
  if (vehicleModels.auto) return staticVehicle('auto', AUTO_LIVERY[bodyColor] || { paint: bodyColor, canopy: '#1d1d1b' });
  const g = new THREE.Group();
  const body = new THREE.MeshPhysicalMaterial({ color: bodyColor, roughness: 0.42, metalness: 0.2, clearcoat: 0.5, clearcoatRoughness: 0.5 });
  const canopy = mat('#1f1f1f', 0.8);
  box(g, body, 1.3, 0.55, 2.4, 0, 0.62, -0.1);
  box(g, body, 1.05, 0.95, 0.35, 0, 1.0, 1.05);         // front fairing
  box(g, mat('#8fa3a8', 0.1, 0.2), 0.95, 0.45, 0.04, 0, 1.45, 1.05); // windscreen
  box(g, canopy, 1.4, 0.08, 1.95, 0, 1.82, -0.25);       // roof
  box(g, canopy, 1.38, 0.9, 0.06, 0, 1.35, -1.25);       // back panel
  for (const sx of [-0.66, 0.66]) for (const sz of [0.95, -0.4]) box(g, canopy, 0.05, 0.95, 0.05, sx, 1.35, sz);
  wheel(g, 0.22, 0.12, 0, 0.22, 1.05);
  wheel(g, 0.22, 0.12, -0.6, 0.22, -0.85);
  wheel(g, 0.22, 0.12, 0.6, 0.22, -0.85);
  return g;
}
export function motorbike() {
  if (vehicleModels.bike) return staticVehicle('bike', { paint: pick(BIKE_PAINT) });
  const g = new THREE.Group();
  const c = mat(pick(['#2a2a2e', '#5c1f1f', '#1f2f4a', '#3a3a3a']), 0.4, 0.4);
  wheel(g, 0.3, 0.09, 0, 0.3, 0.65);
  wheel(g, 0.3, 0.09, 0, 0.3, -0.65);
  box(g, c, 0.26, 0.32, 0.95, 0, 0.62, 0.02);
  box(g, mat('#191919', 0.8), 0.28, 0.1, 0.62, 0, 0.84, -0.22);
  box(g, mat('#888', 0.3, 0.8), 0.7, 0.04, 0.04, 0, 1.05, 0.6);
  box(g, c, 0.06, 0.5, 0.06, 0, 0.8, 0.62, 0.35);
  return g;
}
export function cow(color = '#d8d1c3') {
  const g = new THREE.Group();
  const m = mat(color, 0.95);
  box(g, m, 0.62, 0.72, 1.6, 0, 1.08, 0);
  box(g, m, 0.32, 0.3, 0.35, 0, 1.52, 0.45);               // hump
  box(g, m, 0.3, 0.32, 0.6, 0, 1.25, 1.0, -0.5);           // neck/head
  box(g, m, 0.24, 0.24, 0.32, 0, 1.0, 1.28);                // muzzle
  for (const sx of [-0.12, 0.12]) box(g, mat('#3c3530', 0.6), 0.04, 0.22, 0.04, sx, 1.47, 1.02, 0.4, 0, sx * 3);
  for (const sx of [-0.2, 0.2]) for (const sz of [-0.6, 0.6]) box(g, m, 0.13, 0.75, 0.13, sx, 0.37, sz);
  box(g, m, 0.05, 0.7, 0.05, 0, 0.9, -0.82, 0.2);           // tail
  return g;
}
function handcart() {
  const g = new THREE.Group();
  box(g, WOOD, 1.1, 0.08, 2.0, 0, 0.75, 0);
  wheel(g, 0.35, 0.06, -0.58, 0.35, 0.1);
  wheel(g, 0.35, 0.06, 0.58, 0.35, 0.1);
  box(g, mat('#6b4e36'), 0.05, 0.05, 1.0, 0.3, 0.7, 1.4);
  box(g, mat('#6b4e36'), 0.05, 0.05, 1.0, -0.3, 0.7, 1.4);
  for (let i = 0; i < 6; i++) add(g, G.sphere, mat(pick(['#a8722e', '#7f8f3a', '#b84a2e'])), 0.3, 0.3, 0.3, R(-0.4, 0.4), 0.92, R(-0.8, 0.8));
  g.userData.solid = [[-0.64, 0.64, -1.02, 1.92]];   // bed + wheels + handles (METHODS §35.1)
  return g;
}

// ---------- train ----------
const PERSON_COLORS = ['#e8e2d6', '#c9c2b4', '#8a3b32', '#3b4a6b', '#6c5a3f', '#d9a441', '#4f6e58', '#efe9dc', '#7a6d8a', '#b85c3c'];

export function createTrain() {
  const train = new THREE.Group();
  const bodyM = mat('#3d5068', 0.55, 0.2);
  const roofM = mat('#6d7170', 0.6, 0.3);
  const stripe = mat('#d6cdb4', 0.6);
  const under = mat('#262626', 0.8, 0.3);
  const locoM = mat('#7b3426', 0.5, 0.2);
  const railTop = LAYOUT.railTop;
  const bodyBottom = railTop + 1.05;
  const bodyH = 3.25;
  const people = []; // {x,y,z,h,color}

  let z = 0;
  function bogies(len, z0) {
    for (const dz of [-len / 2 + 3, len / 2 - 3]) {
      box(train, under, 2.4, 0.75, 2.8, 0, railTop + 0.5, z0 + dz);
      for (const wz of [-0.9, 0.9]) for (const wx of [-0.76, 0.76]) {
        add(train, G.cylLow, under, 0.9, 0.12, 0.9, wx, railTop + 0.45, z0 + dz + wz, 0, 0, Math.PI / 2);
      }
    }
  }
  // Diesel locomotive (no overhead electrification in this scene)
  {
    const len = 17;
    const z0 = z + len / 2;
    box(train, locoM, 2.9, 2.9, len - 4, 0, bodyBottom + 1.45, z0 + 1.5);
    box(train, locoM, 3.05, 3.6, 3.2, 0, bodyBottom + 1.8, z0 - len / 2 + 1.6);   // cab
    box(train, DARK, 3.07, 0.9, 1.6, 0, bodyBottom + 2.6, z0 - len / 2 + 1.6);
    box(train, DARK, 2.4, 0.9, 0.05, 0, bodyBottom + 2.6, z0 - len / 2 - 0.01);
    box(train, stripe, 3.08, 0.25, len, 0, bodyBottom + 0.6, z0);
    box(train, under, 3.1, 0.4, len, 0, bodyBottom - 0.1, z0);
    cyl(train, under, 0.25, 0.7, 0, bodyBottom + 3.2, z0 + 3);
    bogies(len, z0);
    z += len + 0.8;
  }
  const coaches = 7;
  for (let c = 0; c < coaches; c++) {
    const len = 21.5;
    const z0 = z + len / 2;
    box(train, coachMaterial(c), 3.05, bodyH, len, 0, bodyBottom + bodyH / 2, z0);
    add(train, G.cyl, roofM, 3.0, len, 0.9, 0, bodyBottom + bodyH, z0, Math.PI / 2, 0, 0); // curved roof
    box(train, under, 3.1, 0.35, len - 0.4, 0, bodyBottom - 0.1, z0);
    box(train, under, 2.4, 2.6, 0.8, 0, bodyBottom + 1.4, z0 + len / 2 + 0.4); // gangway
    bogies(len, z0);

    // Passengers riding on the roof and standing at the open doors
    const roofY = bodyBottom + bodyH + 0.38;
    const n = 26 + Math.floor(rng() * 14);
    for (let i = 0; i < n; i++) {
      const sitting = chance(0.7);
      people.push({
        x: R(-1.15, 1.15), z: z0 + R(-len / 2 + 0.8, len / 2 - 0.8),
        y: roofY, h: sitting ? R(0.75, 0.9) : R(1.55, 1.75), color: pick(PERSON_COLORS),
      });
    }
    for (const dz of [-len / 2 + 1.0, len / 2 - 1.0]) {
      for (let i = 0; i < 2; i++) {
        people.push({ x: -1.75 - i * 0.05, z: z0 + dz + R(-0.3, 0.3), y: bodyBottom + 0.1, h: R(1.55, 1.7), color: pick(PERSON_COLORS) });
      }
    }
    z += len + 0.8;
  }
  train.userData.length = z;

  // Instanced people: body capsule + head sphere
  const bodyGeo = new THREE.CapsuleGeometry(0.19, 1, 3, 8);
  const headGeo = new THREE.SphereGeometry(0.11, 10, 8);
  const pm = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  const hm = mat('#5a3f2e', 0.8);
  const bodies = new THREE.InstancedMesh(bodyGeo, pm, people.length);
  const heads = new THREE.InstancedMesh(headGeo, hm, people.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const col = new THREE.Color();
  people.forEach((pp, i) => {
    const bh = pp.h - 0.24;                   // body height excluding head
    s.set(1, (bh - 0.38) / 1.0, 1);           // capsule length scaled to fit
    p.set(pp.x, pp.y + bh / 2, pp.z);
    q.setFromEuler(new THREE.Euler(0, R(0, 6.28), R(-0.06, 0.06)));
    bodies.setMatrixAt(i, m4.compose(p, q, s));
    bodies.setColorAt(i, col.set(pp.color));
    heads.setMatrixAt(i, m4.compose(p.set(pp.x, pp.y + bh + 0.08, pp.z), q.identity(), s.set(1, 1.1, 1)));
  });
  for (const im of [bodies, heads]) { im.castShadow = im.receiveShadow = true; }
  mergeStatic(train);
  train.add(bodies, heads);
  return train;
}

// ---------- merge static meshes per material (draw-call reduction) ----------
export function mergeStatic(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  const toRemove = [];
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.keep) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const geoUV = o.material.userData.tile ? applyWorldUV(geo, o.material.userData.tile) : geo;
    const k = o.material.uuid;
    if (!buckets.has(k)) buckets.set(k, { material: o.material, geos: [] });
    buckets.get(k).geos.push(geoUV);
    toRemove.push(o);
  });
  for (const o of toRemove) o.parent.remove(o);
  for (const { material, geos } of buckets.values()) {
    const merged = new THREE.Mesh(mergeGeometries(geos, false), material);
    merged.castShadow = merged.receiveShadow = true;
    group.add(merged);
  }
}

const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };

// ---------- the whole street ----------
/** Ghats, embankment walls, plaza paving and the far bank (METHODS §28.1). Static, merged with the street. */
function buildRiverbanks(statics) {
  const Rv = RIVER;
  const STONE = pbr('concrete_floor_02', { tile: 1.5, color: '#d9c2a2', bright: 1.15, grime: true });
  const BRICK = pbr('red_brick_03', { tile: 2.2, color: '#b9a493' });
  const SCUM = mat('#2b3122', 1);
  const wallH = -Rv.bed;
  // vertical bank walls (their river faces are at z = north / south), with a dark scum line at the waterline
  box(statics, BRICK, 900, wallH, 0.8, 0, Rv.bed / 2, Rv.north + 0.4);
  box(statics, BRICK, 900, wallH, 0.8, 0, Rv.bed / 2, Rv.south - 0.4);
  box(statics, SCUM, 900, 0.45, 0.06, 0, Rv.water + 0.12, Rv.north - 0.02);
  box(statics, SCUM, 900, 0.45, 0.06, 0, Rv.water + 0.12, Rv.south + 0.02);
  // stepped ghats: step i is a block from the bed up to -(i+1)*rise reaching i+1 treads out from the wall
  for (const [x0, x1, dir, edge] of [[...Rv.ghat, -1, Rv.north], [...Rv.farGhat, 1, Rv.south]]) {
    for (let i = 0; i < Rv.steps; i++) {
      const top = -(i + 1) * Rv.rise, d = (i + 1) * Rv.tread;
      box(statics, STONE, x1 - x0, top - Rv.bed, d, (x0 + x1) / 2, (top + Rv.bed) / 2, edge + dir * d / 2);
    }
    // side walls of the ghat and mooring posts
    for (const x of [x0 - 0.25, x1 + 0.25]) box(statics, STONE, 0.5, 0.6, Rv.steps * Rv.tread, x, 0.05, edge + dir * Rv.steps * Rv.tread / 2 - dir * 0.0);
    for (let x = x0 + 2; x < x1 - 1; x += R(3.5, 5.5)) cyl(statics, STONE, 0.14, 0.7, x, 0.35, edge - dir * 0.6);
  }
  // plaza paving on the street side, and the far-bank plaza
  box(statics, STONE, Rv.xMax - Rv.xMin + 4, 0.04, Rv.plaza - Rv.north + 0.2, (Rv.xMin + Rv.xMax) / 2, 0.02, (Rv.plaza + Rv.north) / 2);
  box(statics, STONE, Rv.xMax - Rv.xMin + 4, 0.04, Rv.south - Rv.farEnd, (Rv.xMin + Rv.xMax) / 2, 0.02, (Rv.south + Rv.farEnd) / 2);
  // far bank: a row of low buildings facing the river, a dhobi (laundry) yard with lines of drying cloth
  for (let x = Rv.xMin - 4; x < Rv.xMax;) {
    const w = R(5, 9);
    const b = shopBuilding(w, R(7, 10), pick([1, 1, 2, 2, 3]));
    b.rotation.y = -Math.PI / 2;
    b.position.set(x + w / 2, 0, Rv.farEnd);
    statics.add(b);
    x += w + (chance(0.25) ? R(1, 2.5) : 0.05);
  }
  const CLOTH = ['#c2185b', '#f9a825', '#1565c0', '#2e7d32', '#ef6c00', '#6a1b9a', '#eeeeee', '#00838f', '#d84315', '#fdd835'];
  for (let k = 0; k < 4; k++) {
    const z = Rv.south - 6 - k * 3.2, xa = -31, xb = -17;
    for (const x of [xa, xb]) cyl(statics, WOOD, 0.06, 2.4, x, 1.2, z);
    box(statics, WIRE, xb - xa, 0.015, 0.015, (xa + xb) / 2, 2.25, z);
    for (let x = xa + 0.6; x < xb - 0.6; x += R(0.9, 1.6)) {
      const w = R(0.7, 1.4), h = R(0.9, 1.6);
      box(statics, mat(pick(CLOTH), 0.95), w, h, 0.02, x + w / 2, 2.25 - h / 2, z, 0, 0, R(-0.03, 0.03));
    }
  }
  // flat washing stones at the water's edge of the far ghat, a chai stall on the far plaza
  for (let i = 0; i < 6; i++) box(statics, STONE, 1.2, 0.3, 0.8, Rv.farGhat[0] + 1 + i * 2.6, -(Rv.steps - 4) * Rv.rise + 0.15, Rv.south + (Rv.steps - 4.5) * Rv.tread, 0.18, R(-0.2, 0.2), 0);
  { const k = kiosk(3.2); k.rotation.y = -Math.PI / 2; k.position.set(-6, 0, Rv.farEnd + 5); statics.add(k); }
  for (let i = 0; i < 5; i++) statics.add(at(tree(R(1, 1.4)), R(Rv.xMin, Rv.xMax - 4), 0, R(Rv.farEnd - 16, Rv.farEnd - 8)));
}

export function buildWorld() {
  rng = mulberry32(1337);
  const world = new THREE.Group();
  const statics = new THREE.Group();
  world.add(statics);
  const { roadHalf, leftFront, rightKioskFront, railX, embankH, zMin, zMax } = LAYOUT;

  // Ground and road
  const groundMat = pbr('dry_ground_rocks', { tile: 5, color: '#e2d6c6', bright: 1.1 });
  // the ground is cut by the river (METHODS §28.1): a north part, a south part and a riverbed between
  const Rv = RIVER;
  for (const [z0, z1, y] of [[Rv.north, 450, 0], [-450, Rv.south, 0]]) {
    const groundGeo = new THREE.PlaneGeometry(900, z1 - z0).rotateX(-Math.PI / 2).translate(0, y, (z0 + z1) / 2);
    const ground = new THREE.Mesh(applyWorldUV(groundGeo, 5), groundMat);
    ground.receiveShadow = true;
    ground.userData.keep = true;
    world.add(ground);
  }
  {   // riverbed: silt shelves + channel (bedAt), dark silty dirt; river.js tints it by depth and adds caustics
    const bedGeo = new THREE.PlaneGeometry(900, Rv.north - Rv.south, 1, 64).rotateX(-Math.PI / 2).translate(0, 0, (Rv.north + Rv.south) / 2);
    const bp = bedGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) bp.setY(i, bedAt(bp.getZ(i)));
    bedGeo.computeVertexNormals();
    const bedMat = pbr('dirt', { tile: 3, color: '#c4b68c', bright: 1.05 });   // own colour → own cached material (river.js patches it)
    const bed = new THREE.Mesh(applyWorldUV(bedGeo, 3), bedMat);
    bed.receiveShadow = true;
    bed.userData.keep = true; bed.userData.riverBed = true;
    world.add(bed);
  }

  const roadLen = 150 - Rv.north;
  const roadGeo = new THREE.PlaneGeometry(roadHalf * 2, roadLen, 1, 1).rotateX(-Math.PI / 2).translate(0, 0.015, 150 - roadLen / 2);
  const road = new THREE.Mesh(applyWorldUV(roadGeo, 3), pbr('dirt', { tile: 3, color: '#f0e2cf', bright: 2.1, normal: 0.45 }));
  road.receiveShadow = true;
  road.userData.keep = true;
  world.add(road);
  // Open drains / kerbs
  for (const sx of [-1, 1]) box(statics, CONCRETE, 0.45, 0.18, 150 - Rv.plaza, sx * (roadHalf + 0.25), 0.09, (150 + Rv.plaza) / 2);

  // Left shop row
  for (let z = zMax; z > zMin - 60;) {
    const w = R(4.2, 8.5);
    const floors = pick([1, 2, 2, 2, 3, 3]);
    const b = shopBuilding(w, R(8, 12), floors);
    b.position.set(leftFront - R(0, 1.2), 0, z - w / 2);
    statics.add(b);
    z -= w + (chance(0.15) ? R(1.5, 3) : 0.05);
  }
  // Second row behind left shops (fills silhouette)
  for (let z = zMax + 20; z > zMin - 80;) {
    const w = R(6, 12);
    const h = R(4, 11);
    box(statics, wallMat(), 10, h, w, leftFront - 17, h / 2, z - w / 2);
    if (chance(0.4)) statics.add(at(tree(1.1), leftFront - 13, 0, z));
    z -= w + R(0, 4);
  }

  // Right side: low kiosks with gaps, so the train is visible behind them
  for (let z = zMax - 6; z > zMin - 50;) {
    if (chance(0.5)) {
      const w = R(2.6, 4.5);
      const k = kiosk(w);
      k.rotation.y = Math.PI;
      k.position.set(rightKioskFront + R(0, 0.8), 0, z - w / 2);
      statics.add(k);
      z -= w + R(0.2, 1.5);
    } else {
      if (chance(0.5)) statics.add(at(tree(R(0.9, 1.25)), R(7, 9), 0, z - 3));
      z -= R(5, 11);
    }
  }
  // Billboard frame (panel left blank for a later AI-generated poster)
  {
    const b = new THREE.Group();
    for (const dz of [-2.6, 2.6]) box(b, mat('#55524c', 0.6, 0.6), 0.2, 6.5, 0.2, 0, 3.25, dz);
    box(b, billboardMaterial(), 0.15, 3.0, 6.0, 0.1, 5.6, 0);
    b.position.set(9.0, 0, -12);
    b.rotation.y = -0.35;
    b.userData.solid = [[-0.14, 0.14, -2.74, -2.46], [-0.14, 0.14, 2.46, 2.74]];   // the two posts (§35.2)
    statics.add(b);
  }

  // Railway embankment, sleepers, rails
  const ballast = pbr('gravel_floor', { tile: 1.6, color: '#d0c8bc' });
  // the embankment stops at both river banks; a girder bridge carries the track across (METHODS §28.1)
  for (const [z0, z1] of [[Rv.north, 290], [-410, Rv.south]]) {
    const L = z1 - z0, zc = (z0 + z1) / 2;
    box(statics, ballast, 5.2, embankH, L, railX, embankH / 2, zc);
    for (const sx of [-1, 1]) box(statics, pbr('dry_ground_rocks', { tile: 3 }), 2.4, 0.12, L, railX + sx * 3.4, embankH * 0.45, zc, 0, 0, sx * -0.42);
  }
  {
    const span = Rv.north - Rv.south, zc = (Rv.north + Rv.south) / 2;
    const steel = mat('#4a4f52', 0.55, 0.6), rust = pbr('rusty_metal_02', { tile: 2, color: '#a89a8c', metalness: 0.5 });
    box(statics, CONCRETE, 4.6, 0.5, span, railX, embankH - 0.25, zc);                          // deck
    for (const sx of [-1, 1]) {
      box(statics, rust, 0.35, 1.1, span, railX + sx * 2.45, embankH - 0.35, zc);               // plate girders
      box(statics, steel, 0.06, 0.06, span, railX + sx * 2.3, embankH + 1.0, zc);               // hand rail
      for (let z = Rv.south; z <= Rv.north; z += 2.5) box(statics, steel, 0.05, 1.0, 0.05, railX + sx * 2.3, embankH + 0.5, z);
    }
    for (let k = 1; k < 5; k++) {                                                                 // piers
      const z = Rv.south + (span * k) / 5, h = embankH - 0.5 - Rv.bed;
      box(statics, CONCRETE, 3.2, h, 1.6, railX, Rv.bed + h / 2, z);
      box(statics, mat('#2e3326', 1), 3.3, 0.35, 1.7, railX, Rv.water + 0.05, z);                 // scum line
    }
  }
  box(statics, mat('#6f6a64', 0.5, 0.9), 0.07, 0.14, 700, railX - 0.76, LAYOUT.railTop - 0.07, -60, 0, 0, 0);
  box(statics, mat('#6f6a64', 0.5, 0.9), 0.07, 0.14, 700, railX + 0.76, LAYOUT.railTop - 0.07, -60, 0, 0, 0);
  {
    const n = Math.floor(700 / 0.65);
    const sl = new THREE.InstancedMesh(G.box, pbr('concrete_floor_02', { tile: 1, color: '#9a948a' }), n);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      m4.makeScale(2.6, 0.16, 0.24).setPosition(railX, embankH + 0.1, -410 + i * 0.65);
      sl.setMatrixAt(i, m4);
    }
    sl.receiveShadow = true; sl.castShadow = true;
    world.add(sl);
  }
  // Beyond the railway: scattered houses and trees
  for (let i = 0; i < 70; i++) {
    const x = R(24, 120), z = R(-260, 120);
    if (chance(0.5)) {
      const w = R(5, 12), h = R(3, 9);
      box(statics, wallMat(), R(6, 12), h, w, x, h / 2, z);
    } else statics.add(at(tree(R(1, 1.6)), x, 0, z));
  }
  // Far end of the street & far left
  for (let i = 0; i < 60; i++) {
    const x = R(-120, -30), z = R(-260, 120);
    if (chance(0.5)) { const h = R(3, 12); box(statics, wallMat(), R(6, 14), h, R(6, 14), x, h / 2, z); }
    else statics.add(at(tree(R(1, 1.6)), x, 0, z));
  }
  for (let i = 0; i < 18; i++) statics.add(at(tree(R(1.1, 1.6)), R(-30, 30) + (chance(.5) ? 0 : 0), 0, R(-300, -180)));

  // Electric poles + sagging wires, both sides
  const wires = [];
  const polesL = [], polesR = [];
  for (let z = zMax; z > Rv.plaza + 2; z -= R(20, 26)) {
    const pl = pole(chance(0.2));
    pl.position.set(-roadHalf - 0.9, 0, z);
    pl.rotation.y = R(-0.05, 0.05);
    statics.add(pl); polesL.push(pl.position.clone());
    const pr = pole(false);
    pr.position.set(roadHalf + 1.0, 0, z - R(5, 9));
    statics.add(pr); polesR.push(pr.position.clone());
  }
  for (const arr of [polesL, polesR]) for (let i = arr.length - 1; i >= 0; i--) if (arr[i].z < Rv.plaza + 1) arr.splice(i, 1);
  for (const poles of [polesL, polesR]) {
    for (let i = 0; i < poles.length - 1; i++) {
      const a = poles[i], b = poles[i + 1];
      for (const [dy, offs] of [[8.66, [-0.8, 0, 0.8]], [7.76, [-0.8, 0.8]]]) {
        for (const off of offs) {
          wires.push(wireGeo(new THREE.Vector3(a.x + off, dy, a.z), new THREE.Vector3(b.x + off, dy, b.z), R(0.5, 1.1)));
        }
      }
    }
  }
  // Cross-road service drops and droops to building facades
  for (let i = 0; i < polesL.length; i++) {
    const a = polesL[i];
    if (polesR[i] && chance(0.7)) wires.push(wireGeo(new THREE.Vector3(a.x, 7.7, a.z), new THREE.Vector3(polesR[i].x, 7.6, polesR[i].z), R(0.8, 1.5)));
    for (let k = 0; k < 3; k++) {
      wires.push(wireGeo(new THREE.Vector3(a.x, R(7.4, 8.5), a.z), new THREE.Vector3(leftFront - 0.1, R(4.2, 6.5), a.z + R(-9, 9)), R(0.3, 1.0), 0.011));
    }
    if (polesR[i]) for (let k = 0; k < 2; k++) {
      wires.push(wireGeo(new THREE.Vector3(polesR[i].x, R(7.4, 8.5), polesR[i].z), new THREE.Vector3(rightKioskFront + 0.5, R(2.6, 3.0), polesR[i].z + R(-6, 6)), R(0.3, 0.8), 0.011));
    }
  }
  const wireMesh = new THREE.Mesh(mergeGeometries(wires.map((g) => g.toNonIndexed()), false), WIRE);
  wireMesh.castShadow = true;
  wireMesh.userData.keep = true;
  world.add(wireMesh);

  // Street life: vehicles, cattle, carts (static for now)
  const place = (obj, x, z, ry) => { obj.position.set(x, 0, z); obj.rotation.y = ry; statics.add(obj); return obj; };
  // parked vehicles: with the GLB models they become stealable members of the instanced fleet
  // (life.js addParked, METHODS §23); without them they stay merged box primitives
  const parked = [];
  const park = (kind, colour, x, z, ry) => {
    if (vehicleModels[kind]) parked.push({ kind, colour: kind === 'bike' ? pick(BIKE_PAINT) : colour, x, z, ry });
    else {
      const o = place(kind === 'auto' ? autoRickshaw(colour) : motorbike(), x, z, ry);
      const [hw, hl] = PARKED_HALF[kind];
      o.userData.solid = [[-hw, hw, -hl, hl]];   // primitive fallback: a static walk collider (§35.2)
    }
  };
  park('auto', '#c9a83a', -3.1, 18, 0.12);
  park('auto', '#c9a83a', -2.6, -34, -0.3);
  park('auto', '#2f3a2f', 3.1, -58, Math.PI);
  // cattle are skinned + animated now (cattle.js, tools/bl_cow.py); only their spots live here
  const cowSpots = [
    { x: 1.0, z: 30, ry: 1.2, tint: '#ffffff' }, { x: -3.0, z: 8, ry: -0.4, tint: '#d9c4a8' },
    { x: 2.6, z: -20, ry: 2.4, tint: '#f4f0ea' }, { x: 0.5, z: -70, ry: 0.6, tint: '#8f7763', wander: true },
  ];
  park('bike', null, -3.4, 26, 0.25);
  park('bike', null, -3.5, 24.8, 0.3);
  park('bike', null, 3.4, -40, Math.PI - 0.2);
  park('bike', null, -3.3, -12, 0.1);
  place(handcart(), 3.0, 14, Math.PI * 0.55);
  place(handcart(), -3.2, -46, 0.3);

  // The river band (METHODS §28.1): the street's loops were laid out before the river existed and run on past
  // it, so everything (shops, houses, tree markers, poles) that reaches into the band between the ghat plaza and
  // the far bank is dropped here, except the railway (the bridge carries it). Doing it afterwards instead of
  // shortening each loop keeps the random sequence, i.e. the rest of the street looks exactly as before.
  {
    const bb = new THREE.Box3();
    for (const o of [...statics.children]) {
      if (Math.abs(o.position.x - railX) < 4.5) continue;
      bb.setFromObject(o);
      const z0 = bb.isEmpty() ? o.position.z : bb.min.z, z1 = bb.isEmpty() ? o.position.z : bb.max.z;
      if (z1 > Rv.south - 1.5 && z0 < Rv.plaza - 0.5) statics.remove(o);
    }
  }
  buildRiverbanks(statics);

  // walk colliders (METHODS §35): the player used to be held only by an x clamp along the street, so the right
  // kiosks (inside it) and the far-bank stall let the body through. Groups carry their footprint before they are
  // merged: `solid` = local boxes [x0, x1, z0, z1] (shops, kiosks, handcarts), kept as boxes turned by the group's
  // yaw (handcarts stand at any angle); `solidR` = a circle at the origin (poles); tree markers become trunk
  // circles of 0.3 × their scale (trees.js: trunk radius 0.2–0.3 × scale) (§35.1).
  const solids = [];
  for (const o of statics.children) {
    const px = o.position.x, pz = o.position.z;
    if (o.userData.solid) {
      const c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
      for (const [x0, x1, z0, z1] of o.userData.solid) solids.push({ px, pz, c, s, x0, x1, z0, z1 });
    }
    if (o.userData.solidR) solids.push({ px, pz, r: o.userData.solidR });
    if (o.userData.treeScale) solids.push({ px, pz, r: 0.3 * o.userData.treeScale });
  }

  // collect tree markers before merging
  const treeSpots = [];
  for (const o of [...statics.children]) {
    if (o.userData.treeScale) { treeSpots.push({ x: o.position.x, z: o.position.z, scale: o.userData.treeScale }); statics.remove(o); }
  }
  mergeStatic(statics);

  const train = createTrain();
  train.position.x = railX;
  world.add(train);

  return { world, train, treeSpots, cowSpots, parked, solids };
}

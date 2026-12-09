import * as THREE from 'three';
import { fit } from './lowmem.js';
import { assignTex } from './materials.js';

// A wooden country boat of the ghats (METHODS §74). Bow = +z, 6.2 m long, 1.5 m beam.
//
// Hull: a subdivided box, tapered to the ends in plan and rising at bow and stern (the old §30 shape), but open at
// the top now: the lid face is dropped and the hull is a shell you look into. Outside it wears a painted canvas
// (hullTexture): overlapping planks (strakes) with grain, knots, nail rows and caulked seams; black tar below the
// waterline with a wet tide line; a faded painted band with chipped paint and a darker rubbing strip at the top.
// The same canvas gives the bump (seams, nails) and roughness (tar glossier, paint and dry wood matte) maps. Inside
// it is the scanned weathered_planks set (UVs in metres). A plank deck sits just above the waterline and covers
// the inside of the hull, so the river surface never shows inside the boat; thwarts (benches), ribs, gunwale rails
// and stem / stern posts complete it.

export const BOAT = {
  float: -0.15,       // root height below the river surface: waterline 0.15 m up the root
  len: 6.2, beam: 1.5, height: 0.8,
  deckY: 0.19,        // the floorboards, root-local
  thwarts: [-1.9, -0.4, 1.1, 2.2],
  thwartY: 0.36,      // top surface 0.385, as before: seat heights for the sit clip stay tuned
};
const L2 = BOAT.len / 2, HH = BOAT.height / 2, OFF = 0.05;   // hull mesh is raised 5 cm in the root
/** half beam of the hull top at z (root-local) */
export const halfBeam = (z) => (BOAT.beam / 2) * (1 - 0.88 * Math.min(1, Math.abs(z) / L2) ** 2.2);
/** height of the gunwale (top edge) at z, root-local */
export const gunwaleY = (z) => OFF + HH + 0.32 * Math.min(1, Math.abs(z) / L2) ** 3;

const texCache = new Map();
const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

/** the hull side canvas: u along the boat (0 stern .. 1 bow), v up the side (0 keel .. 1 gunwale) */
function hullTexture(paint) {
  if (texCache.has(paint)) return texCache.get(paint);
  const W = 2048, H = 256;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const col = mk(), bump = mk(), rough = mk();
  const g = col.getContext('2d'), b = bump.getContext('2d'), r = rough.getContext('2d');
  const yOf = (v) => (1 - v) * H;                        // canvas row of a v (flipY)
  b.fillStyle = '#808080'; b.fillRect(0, 0, W, H);
  r.fillStyle = '#d8d8d8'; r.fillRect(0, 0, W, H);       // dry wood: rough
  // strakes: 8 planks bottom to top, each its own tone, with long grain lines and a few knots
  const seams = [0, 0.13, 0.26, 0.38, 0.5, 0.62, 0.74, 0.87, 1];
  for (let k = 0; k < 8; k++) {
    const y0 = yOf(seams[k + 1]), y1 = yOf(seams[k]), h = y1 - y0;
    const tone = 0.85 + rnd() * 0.3;
    g.fillStyle = `rgb(${118 * tone | 0},${86 * tone | 0},${56 * tone | 0})`;
    g.fillRect(0, y0, W, h);
    for (let i = 0; i < 70; i++) {                       // grain: thin wavering lines along the plank
      const yy = y0 + rnd() * h, a = 0.05 + rnd() * 0.12;
      g.strokeStyle = rnd() < 0.5 ? `rgba(40,25,12,${a})` : `rgba(190,150,105,${a * 0.7})`;
      g.lineWidth = 0.6 + rnd() * 1.2;
      g.beginPath(); g.moveTo(0, yy);
      for (let x = 0; x <= W; x += 64) g.lineTo(x, yy + Math.sin(x * 0.004 + i) * 1.5 + (rnd() - 0.5) * 0.8);
      g.stroke();
    }
    for (let i = 0; i < 5; i++) {                        // knots
      const x = rnd() * W, yy = y0 + h * (0.3 + rnd() * 0.4), rr = 3 + rnd() * 5;
      g.fillStyle = 'rgba(45,28,14,0.55)'; g.beginPath(); g.ellipse(x, yy, rr * 2.2, rr, 0, 0, Math.PI * 2); g.fill();
      b.fillStyle = '#6a6a6a'; b.beginPath(); b.ellipse(x, yy, rr * 2.2, rr, 0, 0, Math.PI * 2); b.fill();
    }
    // butt joints: planks are not one piece over 6 m
    for (let x = 200 + rnd() * 500; x < W; x += 500 + rnd() * 500) {
      g.fillStyle = 'rgba(25,15,8,0.8)'; g.fillRect(x, y0, 2, h);
      b.fillStyle = '#404040'; b.fillRect(x, y0, 3, h);
    }
    // the seam under each plank (caulked, dark, a groove in the bump) and a row of nail heads above it
    g.fillStyle = 'rgba(20,12,6,0.9)'; g.fillRect(0, y1 - 2, W, 3);
    b.fillStyle = '#303030'; b.fillRect(0, y1 - 3, W, 4);
    b.fillStyle = '#a0a0a0'; b.fillRect(0, y1 - 6, W, 2);   // the lap's edge stands out
    for (let x = 12 + rnd() * 20; x < W; x += 34 + rnd() * 10) {
      g.fillStyle = 'rgba(30,22,18,0.9)'; g.beginPath(); g.arc(x, y1 - 7, 2.2, 0, 7); g.fill();
      b.fillStyle = '#c8c8c8'; b.beginPath(); b.arc(x, y1 - 7, 2.4, 0, 7); b.fill();
    }
  }
  // tar below the waterline (v < 0.66) with brush streaks; glossier
  const tarTop = yOf(0.66);                              // the waterline is at v 0.62 amidships
  g.fillStyle = 'rgba(28,23,20,0.93)'; g.fillRect(0, tarTop, W, H - tarTop);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '60,50,42' : '12,10,9'},${0.15 + rnd() * 0.25})`;
    g.fillRect(rnd() * W, tarTop + rnd() * (H - tarTop), 30 + rnd() * 120, 1 + rnd() * 2);
  }
  // ragged upper edge of the tar, and the wet tide line above it (darker wood fading up)
  for (let x = 0; x < W; x += 6) { g.fillStyle = 'rgba(28,23,20,0.9)'; g.fillRect(x, tarTop - rnd() * 5, 6, 6); }
  const wet = g.createLinearGradient(0, tarTop - 28, 0, tarTop);
  wet.addColorStop(0, 'rgba(30,20,12,0)'); wet.addColorStop(1, 'rgba(30,20,12,0.45)');
  g.fillStyle = wet; g.fillRect(0, tarTop - 28, W, 28);
  r.fillStyle = '#7a7a7a'; r.fillRect(0, tarTop, W, H - tarTop);
  // the painted band (v 0.8..0.93), faded and chipped back to the wood in places; a dark rubbing strip on top
  const p0 = yOf(0.93), p1 = yOf(0.8);
  g.globalAlpha = 0.82; g.fillStyle = paint; g.fillRect(0, p0, W, p1 - p0); g.globalAlpha = 1;
  for (let i = 0; i < 520; i++) {                        // chips: the wood showing through
    const x = rnd() * W, yy = p0 + rnd() * (p1 - p0), w = 2 + rnd() * 14, h = 1 + rnd() * 5;
    g.fillStyle = `rgba(${105 + rnd() * 30 | 0},${78 + rnd() * 20 | 0},${50},${0.6 + rnd() * 0.4})`; g.fillRect(x, yy, w, h);
  }
  for (let i = 0; i < 40; i++) {                         // sun-bleached streaks
    g.fillStyle = 'rgba(255,250,235,0.08)'; g.fillRect(rnd() * W, p0 + rnd() * (p1 - p0), 80 + rnd() * 200, 2 + rnd() * 6);
  }
  g.fillStyle = 'rgba(255,240,215,0.55)'; g.fillRect(0, p1 - 5, W, 3);   // a pale pin stripe under the band
  r.fillStyle = '#b4b4b4'; r.fillRect(0, p0, W, p1 - p0);
  g.fillStyle = 'rgba(58,32,20,0.95)'; g.fillRect(0, 0, W, p0);          // the rubbing strip, worn lighter at the middle
  for (let i = 0; i < 90; i++) { g.fillStyle = 'rgba(150,110,75,0.25)'; g.fillRect(rnd() * W, rnd() * p0, 20 + rnd() * 60, 1 + rnd() * 2); }
  // dirt: dark grime streaks running down from the gunwale, and a few water splash stains
  for (let i = 0; i < 60; i++) {
    const x = rnd() * W, len = 20 + rnd() * 90;
    const gr = g.createLinearGradient(0, p0, 0, p0 + len); gr.addColorStop(0, 'rgba(25,18,10,0.25)'); gr.addColorStop(1, 'rgba(25,18,10,0)');
    g.fillStyle = gr; g.fillRect(x, p0, 2 + rnd() * 4, len);
  }
  const out = {};
  for (const [k, c, srgb] of [['map', col, true], ['bumpMap', bump, false], ['roughnessMap', rough, false]]) {
    const t = new THREE.CanvasTexture(fit(c));
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8; t.wrapS = THREE.ClampToEdgeWrapping;
    out[k] = t;
  }
  texCache.set(paint, out);
  return out;
}

/** the scanned weathered planks (PolyHaven), loaded onto a material of its own */
function scanMat(color, side = THREE.FrontSide) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 1, side });
  assignTex(m, 'map', 'weathered_planks_diff', true);
  assignTex(m, 'normalMap', 'weathered_planks_nor_gl', false);
  assignTex(m, 'roughnessMap', 'weathered_planks_rough', false);
  return m;
}

/** the open hull shell: outer (painted canvas UVs) and inner (UVs in metres for the plank scan) geometries */
function hullGeometry() {
  const box = new THREE.BoxGeometry(BOAT.beam, BOAT.height, BOAT.len, 6, 10, 28);
  // drop the lid (group 2 = +y face)
  const lid = box.groups[2], idx = Array.from(box.index.array);
  idx.splice(lid.start, lid.count);
  box.setIndex(idx); box.clearGroups();
  const p = box.attributes.position, n = box.attributes.normal, uv = box.attributes.uv;
  const uvIn = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = Math.abs(z) / L2;
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    // outer: u along the boat, v up the side (the bottom face reads the tar at the keel)
    uv.setXY(i, (z + L2) / BOAT.len, ay > 0.5 ? 0.02 : ax > 0.5 ? (y + HH) / BOAT.height : (y + HH) / BOAT.height);
    uvIn[i * 2] = ax > 0.5 ? z : x; uvIn[i * 2 + 1] = ax > 0.5 ? y : z;
    // taper to the ends; the bilge rounds in toward the keel (0.72 of the beam at the bottom); the ends rise
    const bilge = y < 0 ? 1 - 0.28 * Math.min(1, -y / HH) ** 1.5 : 1;
    p.setX(i, x * (1 - 0.88 * t ** 2.2) * bilge);
    p.setY(i, y + 0.32 * t ** 3 * (y < 0 ? 1.6 : 1));
  }
  box.computeVertexNormals();
  const inner = box.clone();
  inner.setAttribute('uv', new THREE.BufferAttribute(uvIn, 2));
  return { outer: box, inner };
}

/** the hull's top edge on side s (±1) as a curve, root-local */
function gunwaleCurve(s, inset = 0) {
  const pts = [];
  for (let k = 0; k <= 24; k++) { const z = -L2 + (BOAT.len * k) / 24; pts.push(new THREE.Vector3(s * Math.max(0.01, halfBeam(z) - inset), gunwaleY(z), z)); }
  return new THREE.CatmullRomCurve3(pts);
}

/**
 * @param setupMaterial the scene's material hook (fog / haze)
 * @param paint the colour of its painted band
 */
export function boat(setupMaterial, paint = '#3f8f8a') {
  const g = new THREE.Group();
  const tx = hullTexture(paint);
  const outerMat = new THREE.MeshStandardMaterial({ ...tx, bumpScale: 1.2, roughness: 1 }); setupMaterial(outerMat);
  const innerMat = scanMat('#a88a68', THREE.BackSide); setupMaterial(innerMat);
  const { outer, inner } = hullGeometry();
  const hull = new THREE.Mesh(outer, outerMat); hull.position.y = OFF; hull.castShadow = hull.receiveShadow = true; g.add(hull);
  const shell = new THREE.Mesh(inner, innerMat); shell.position.y = OFF; shell.receiveShadow = true; g.add(shell);

  const dark = new THREE.MeshStandardMaterial({ color: '#4a2f1d', roughness: 0.8 }); setupMaterial(dark);
  const wood = scanMat('#b39270'); setupMaterial(wood);
  // gunwale rails and stem / stern posts
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.TubeGeometry(gunwaleCurve(s, 0.01), 48, 0.04, 6, false), dark);
    rail.castShadow = true; g.add(rail);
  }
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.42, 8), dark);
    post.position.set(0, gunwaleY(L2) + 0.12, s * (L2 - 0.08)); post.rotation.x = s * 0.35; post.castShadow = true; g.add(post);
  }
  // the deck: floorboards just above the waterline over the whole inside (the river surface stays outside)
  const sh = new THREE.Shape();
  const N = 40;
  for (let k = 0; k <= N; k++) { const z = -L2 + 0.05 + ((BOAT.len - 0.1) * k) / N; const w = Math.max(0.02, halfBeam(z) - 0.04); k ? sh.lineTo(w, z) : sh.moveTo(w, z); }
  for (let k = N; k >= 0; k--) { const z = -L2 + 0.05 + ((BOAT.len - 0.1) * k) / N; sh.lineTo(-Math.max(0.02, halfBeam(z) - 0.04), z); }
  const deckGeo = new THREE.ShapeGeometry(sh).rotateX(Math.PI / 2);
  // ShapeGeometry is in x/y; turned flat its "y" became -z: put z back and keep the UVs in metres along the boat
  const dp = deckGeo.attributes.position, duv = deckGeo.attributes.uv;
  for (let i = 0; i < dp.count; i++) { duv.setXY(i, dp.getZ(i) * 0.6, dp.getX(i) * 0.6); }
  const deck = new THREE.Mesh(deckGeo, wood); deck.position.y = BOAT.deckY; deck.receiveShadow = true; g.add(deck);
  // floorboard seams on the deck (thin dark strips along the boat)
  for (const x of [-0.36, -0.18, 0, 0.18, 0.36]) {
    const len = 2 * L2 * Math.sqrt(Math.max(0, 1 - (Math.abs(x) / 0.75) ** 1.2)) * 0.8;
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.005, len), dark); s.position.set(x, BOAT.deckY + 0.003, 0); g.add(s);
  }
  // ribs: U-shaped frames up the inside of the hull
  for (let z = -2.5; z <= 2.51; z += 0.5) {
    if (BOAT.thwarts.some((q) => Math.abs(q - z) < 0.15)) continue;
    const w = halfBeam(z) - 0.03, top = gunwaleY(z) - 0.03;
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(-w, top, z), new THREE.Vector3(-w * 0.92, BOAT.deckY + 0.06, z), new THREE.Vector3(0, BOAT.deckY + 0.02, z), new THREE.Vector3(w * 0.92, BOAT.deckY + 0.06, z), new THREE.Vector3(w, top, z)]);
    const rib = new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.022, 5, false), dark); g.add(rib);
  }
  // thwarts: planks across, resting on the gunwales' inner side
  for (const z of BOAT.thwarts) {
    const w = 2 * (halfBeam(z) - 0.02);
    const t = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, 0.28), wood); t.position.set(0, BOAT.thwartY, z); t.castShadow = t.receiveShadow = true; g.add(t);
    const u = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.03, 0.04), dark); u.position.set(0, BOAT.thwartY - 0.04, z + 0.11); g.add(u);
  }
  g.userData.paint = paint;
  return g;
}

/**
 * a pair of oars on thole pins at z (root-local): each a pivot Group at the oarlock (its +x points outboard,
 * the shaft runs along it) holding a loom, a flat blade and a handle. Returns { pins: [left, right], set(phi, psi) }
 * where phi swings the blades toward the bow (+) / stern (−) and psi dips them (+ = blade down).
 */
export function oars(setupMaterial, z) {
  const m = new THREE.MeshStandardMaterial({ color: '#9a7449', roughness: 0.85 }); setupMaterial(m);
  const blade = new THREE.MeshStandardMaterial({ color: '#7d5c38', roughness: 0.8 }); setupMaterial(blade);
  const pins = [];
  for (const s of [-1, 1]) {
    const pin = new THREE.Group();
    pin.position.set(s * (halfBeam(z) + 0.02), gunwaleY(z) + 0.1, z);
    const loom = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 2.6, 7).rotateZ(Math.PI / 2), m);
    loom.position.x = 0.7;                                        // 0.6 inboard, 2.0 outboard of the pin
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.17, 0.025), blade); bl.position.x = 1.8;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 7).rotateZ(Math.PI / 2), m); grip.position.x = -0.55;
    const arm = new THREE.Group(); arm.add(loom, bl, grip);
    arm.scale.x = s;                                              // mirror: +x outboard on both sides
    loom.castShadow = bl.castShadow = true;
    pin.add(arm); pin.userData.s = s; pin.userData.arm = arm;
    // the thole pin itself
    const tp = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 6), m); tp.position.y = -0.05; pin.add(tp);
    pins.push(pin);
  }
  const _v = new THREE.Vector3();
  return {
    pins,
    /** phi: sweep (+ blade toward the bow), psi: dip (+ blade down) */
    set(phi, psi) {
      for (const pin of pins) {
        const s = pin.userData.s, arm = pin.userData.arm;
        arm.rotation.set(0, 0, 0);
        arm.rotation.order = 'YZX';
        arm.rotation.y = -s * phi;                                // +x outboard swings toward +z
        arm.rotation.z = -s * psi;                                // the outboard end down
      }
    },
    /** world position of side i's handle (where the hand goes) */
    handle(i, out = _v) { return pins[i].userData.arm.localToWorld(out.set(-0.55, 0, 0)); },
  };
}

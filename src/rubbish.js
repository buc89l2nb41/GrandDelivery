// River rubbish (METHODS §30). Two layers that share one density field so they agree:
//  1) bank mats: a painted, normal-mapped, alpha-blended strip on the water along each bank. Thousands of
//     shaded bits (dirty bags with folds, PET bottles, wrappers, foam, leaves, twigs, husks) sit on a soft
//     brown scum film, gathered into clumps and lines by a periodic fbm field, not a uniform band.
//  2) 3D pieces: crumpled bags, lathe-turned translucent bottles, chipped foam, crushed cups, husks, sticks,
//     half sunk in the water (the opaque water hides the submerged part), mostly placed *on* the mat clumps
//     and drifting at exactly the mat's scroll speed so they stay on them; a sparse scatter rides mid-river.
import * as THREE from 'three';
import { RIVER, riverFlowAt as flowAt } from './world.js';

const Rv = RIVER;
const X0 = -80, X1 = 40;          // 3D pieces wrap in this x window: 120 m = whole repeats of both mats

// ------------------------------------------------------------------ shared density field
// seeded RNG + periodic value noise (period 1 in u so the painted strip tiles along the river)
function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }
const hash = (i, j, s) => { const h = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
function vnoise(u, v, nx, ny, s) {
  const x = u * nx, y = v * ny, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (a) => ((a % nx) + nx) % nx;
  const a = hash(w(i), j, s), b = hash(w(i + 1), j, s), c = hash(w(i), j + 1, s), d = hash(w(i + 1), j + 1, s);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
/** mat density at strip coords: u along the river (one texture repeat), v = 0 at the bank wall … 1 outer edge.
 *  Clumps ~4 m long and ~2 m across, stretched along the flow; nearly closed carpet in the first metre or two,
 *  breaking up into rafts and stringers, gone by the outer edge. */
export function matDensity(u, v) {
  const f = vnoise(u, v, 5, 3, 1) * 0.5 + vnoise(u, v, 11, 6, 2) * 0.3 + vnoise(u, v, 23, 12, 3) * 0.2;
  return smooth(0.42, 0.72, f * 0.8 + (1 - v) * 0.55 - 0.12) * smooth(1.0, 0.7, v);
}

// ------------------------------------------------------------------ painted mat
const BAG = ['#ece9e1', '#e2dfd6', '#f2efe8', '#dad7cf', '#9fc0d8', '#b7cfe0', '#e3b2bf', '#2c2b29', '#d8cb9c', '#c5d3b2', '#f0ede6'];
const BOTTLE = ['#b9cdd0', '#a9c3c9', '#6f9a74', '#6b4a2a', '#6c95c4'];
const WRAP = ['#c8742c', '#c9b14a', '#9a9a96', '#a4433a', '#4c7f4a', '#7d5aa0', '#cfcfc8'];
const ORGANIC = ['#5c5130', '#6e5a36', '#4a4228', '#7a6a42', '#3f3a26'];
const shade = (hex, k) => { const c = new THREE.Color(hex); return `rgb(${Math.min(255, c.r * 255 * k) | 0},${Math.min(255, c.g * 255 * k) | 0},${Math.min(255, c.b * 255 * k) | 0})`; };

function blobPath(g, r, rnd, n = 10, squash = 0.8) {
  const pts = [];
  for (let k = 0; k < n; k++) { const a = (k / n) * 6.2832 + (rnd() - 0.5) * 0.4, rr = r * (0.4 + rnd() * 0.7); pts.push([Math.cos(a) * rr, Math.sin(a) * rr * squash]); }
  g.beginPath();
  for (let k = 0; k < n; k++) {                                  // smooth closed curve through the midpoints
    const p = pts[k], q = pts[(k + 1) % n], mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    if (k === 0) g.moveTo(mx, my); else g.quadraticCurveTo(p[0], p[1], mx, my);
  }
  const p0 = pts[0], p1 = pts[1]; g.quadraticCurveTo(p0[0], p0[1], (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
  g.closePath();
}

/** paints colour (RGBA) + height canvases for one tile; returns textures { map, normalMap } */
function paintMat() {
  const W = 2048, H = 1024;               // ≈1 cm per pixel for a 20 m × 9 m tile
  const col = document.createElement('canvas'); col.width = W; col.height = H;
  const hgt = document.createElement('canvas'); hgt.width = W; hgt.height = H;
  const g = col.getContext('2d'), h = hgt.getContext('2d');
  h.fillStyle = '#000'; h.fillRect(0, 0, W, H);
  const rnd = rng(4242);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  // draw at (x,y) and again at x±W when the piece crosses the seam; every copy replays the same seeded
  // random stream (R) so both halves of a seam-crossing piece are the same shape
  let R = rnd;
  const at = (x, y, rot, fn) => { const seed = 1 + Math.floor(rnd() * 1e9); for (const dx of [0, -W, W]) { if (x + dx < -80 || x + dx > W + 80) continue; R = rng(seed); for (const c of [g, h]) { c.save(); c.translate(x + dx, y); c.rotate(rot); } fn(); g.restore(); h.restore(); } };
  const radial = (c, r, inner, outer) => { const gr = c.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r * 1.05); gr.addColorStop(0, inner); gr.addColorStop(1, outer); return gr; };

  // 1) scum film: soft brown-olive blotches wherever the field is non-zero (binds the bits to the water)
  for (let i = 0; i < 9000; i++) {
    const u = rnd(), v = rnd(), d = matDensity(u, v);
    if (rnd() > d) continue;
    const x = u * W, y = v * H, r = 18 + rnd() * 50;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const c = pick(['74,64,40', '86,78,48', '62,58,36', '98,86,58']);
    gr.addColorStop(0, `rgba(${c},${0.1 + d * 0.22})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 2) the pieces, by rejection sampling against the field
  let placed = 0;
  for (let i = 0; i < 60000 && placed < 6500; i++) {
    const u = rnd(), v = rnd(), d = matDensity(u, v);
    if (rnd() > Math.pow(d, 1.6)) continue;
    placed++;
    const x = u * W, y = v * H, rot = rnd() * 6.2832, t = rnd();
    if (t < 0.34) {                                   // bag: shaded blob, folds, wet rim
      const r = 7 + rnd() ** 1.7 * 20, c = pick(BAG);
      at(x, y, rot, () => {
        const bs = 1 + Math.floor(R() * 1e9), sq = 0.45 + R() * 0.5; blobPath(g, r, rng(bs), 13, sq); g.fillStyle = radial(g, r, shade(c, 1.18), shade(c, 0.8)); g.globalAlpha = 0.86 + R() * 0.14; g.fill();
        g.globalAlpha = 1; g.lineWidth = 1.3; g.strokeStyle = 'rgba(38,34,22,0.45)'; g.stroke();
        for (let k = 0; k < 2 + R() * 3; k++) {
          const a = R() * 6.28, l = r * (0.4 + R() * 0.5);
          g.beginPath(); g.moveTo(Math.cos(a) * l * 0.2, Math.sin(a) * l * 0.2); g.quadraticCurveTo(R() * r - r / 2, R() * r - r / 2, Math.cos(a) * l, Math.sin(a) * l * 0.8);
          g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 1.2; g.stroke();
          g.translate(0.8, 0.8); g.strokeStyle = 'rgba(255,255,255,0.16)'; g.stroke(); g.translate(-0.8, -0.8);
        }
        blobPath(h, r, rng(bs), 13, sq); h.fillStyle = radial(h, r, '#fff', '#555'); h.fill();
      });
    } else if (t < 0.46) {                            // PET bottle: cylinder shading, highlight, cap
      const L = 18 + rnd() * 12, R = 3 + rnd() * 1.8, c = pick(BOTTLE);
      at(x, y, rot, () => {
        const gr = g.createLinearGradient(0, -R, 0, R); gr.addColorStop(0, shade(c, 0.7)); gr.addColorStop(0.35, shade(c, 1.25)); gr.addColorStop(1, shade(c, 0.6));
        g.globalAlpha = 0.85; g.fillStyle = gr; g.beginPath(); g.roundRect(-L / 2, -R, L * 0.8, R * 2, R); g.fill();
        g.beginPath(); g.roundRect(L * 0.28, -R * 0.45, L * 0.2, R * 0.9, R * 0.3); g.fill();
        g.globalAlpha = 1; g.fillStyle = pick(['#c0392b', '#2e5fa0', '#e8e8e0', '#2e7d32']); g.fillRect(L * 0.46, -R * 0.4, 2.5, R * 0.8);
        g.fillStyle = 'rgba(255,255,255,0.4)'; g.fillRect(-L * 0.4, -R * 0.55, L * 0.6, 1);
        h.fillStyle = '#ddd'; h.beginPath(); h.roundRect(-L / 2, -R, L * 0.95, R * 2, R); h.fill();
      });
    } else if (t < 0.6) {                             // wrapper / packet: crinkled quad
      const a = 6 + rnd() * 9, b = 4 + rnd() * 6, c = pick(WRAP);
      at(x, y, rot, () => {
        const gr = g.createLinearGradient(-a, -b, a, b); gr.addColorStop(0, shade(c, 1.1)); gr.addColorStop(0.5, shade(c, 0.8)); gr.addColorStop(1, shade(c, 1.0));
        g.fillStyle = gr; g.beginPath(); g.moveTo(-a, -b * 0.8); g.lineTo(a * 0.9, -b); g.lineTo(a, b * 0.7); g.lineTo(-a * 0.8, b); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-a * 0.5, -b); g.lineTo(-a * 0.2, b); g.moveTo(a * 0.3, -b); g.lineTo(a * 0.5, b); g.stroke();
        h.fillStyle = '#888'; h.fillRect(-a, -b, a * 2, b * 2);
      });
    } else if (t < 0.68) {                            // foam / thermocol lump
      const r = 8 + rnd() * 16;
      at(x, y, rot, () => {
        const fs = 1 + Math.floor(R() * 1e9); blobPath(g, r, rng(fs), 7, 0.7); g.fillStyle = radial(g, r, '#f1eee6', '#bdb7a8'); g.fill();
        g.fillStyle = 'rgba(120,110,90,0.25)'; for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(R() * r - r / 2, R() * r * 0.6 - r * 0.3, 1 + R() * 2, 0, 7); g.fill(); }
        blobPath(h, r, rng(fs), 7, 0.7); h.fillStyle = '#eee'; h.fill();
      });
    } else if (t < 0.9) {                             // organics: leaves, twigs, husk fibre
      const c = pick(ORGANIC), kind = rnd();
      at(x, y, rot, () => {
        if (kind < 0.55) { const a = 4 + R() * 8; g.fillStyle = radial(g, a, shade(c, 1.15), shade(c, 0.7)); g.beginPath(); g.ellipse(0, 0, a, a * 0.45, 0, 0, 7); g.fill(); h.fillStyle = '#333'; h.beginPath(); h.ellipse(0, 0, a, a * 0.45, 0, 0, 7); h.fill(); }
        else if (kind < 0.85) { const l = 12 + R() * 30; g.strokeStyle = shade(c, 0.8); g.lineWidth = 1.5 + R() * 2; g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(0, R() * 6 - 3, l / 2, R() * 4 - 2); g.stroke(); h.strokeStyle = '#666'; h.lineWidth = 2; h.beginPath(); h.moveTo(-l / 2, 0); h.lineTo(l / 2, 0); h.stroke(); }
        else { const r = 7 + R() * 6; g.fillStyle = radial(g, r, '#8a6a42', '#4a3520'); g.beginPath(); g.ellipse(0, 0, r, r * 0.75, 0, 0, 7); g.fill(); g.strokeStyle = 'rgba(160,130,80,0.35)'; g.lineWidth = 0.7; for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(k) * r * 1.2, Math.sin(k) * r); g.stroke(); } h.fillStyle = '#bbb'; h.beginPath(); h.ellipse(0, 0, r, r * 0.75, 0, 0, 7); h.fill(); }
      });
    } else if (t < 0.95) {                            // froth: soft off-white foam clots
      const r = 6 + rnd() * 14;
      at(x, y, rot, () => { const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); gr.addColorStop(0, 'rgba(232,228,214,0.75)'); gr.addColorStop(1, 'rgba(200,194,176,0)'); g.fillStyle = gr; g.fillRect(-r, -r, r * 2, r * 2); });
    } else {                                          // cup
      const r = 4 + rnd() * 3;
      at(x, y, rot, () => { g.fillStyle = radial(g, r, '#f3f0ea', '#b8b2a6'); g.beginPath(); g.ellipse(0, 0, r, r * 0.8, 0, 0, 7); g.fill(); g.fillStyle = 'rgba(80,70,50,0.45)'; g.beginPath(); g.ellipse(0.5, 0.5, r * 0.55, r * 0.42, 0, 0, 7); g.fill(); h.fillStyle = '#ccc'; h.beginPath(); h.ellipse(0, 0, r, r * 0.8, 0, 0, 7); h.fill(); });
    }
  }
  // 3) grime: low-frequency dirt over the pieces only (source-atop keeps the alpha)
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 1400; i++) {
    const x = rnd() * W, y = rnd() * H, r = 20 + rnd() * 70, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(70,58,34,${0.05 + rnd() * 0.1})`); gr.addColorStop(1, 'rgba(70,58,34,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-over';
  // 4) normal map from the height canvas (central differences, wraps in x)
  const hd = h.getImageData(0, 0, W, H).data, nc = document.createElement('canvas'); nc.width = W; nc.height = H;
  const nctx = nc.getContext('2d'), nimg = nctx.createImageData(W, H), nd = nimg.data, S = 2.2;
  for (let y = 0; y < H; y++) {
    const ym = Math.max(0, y - 1), yp = Math.min(H - 1, y + 1);
    for (let x = 0; x < W; x++) {
      const xm = (x - 1 + W) % W, xp = (x + 1) % W;
      const dx = (hd[(y * W + xp) * 4] - hd[(y * W + xm) * 4]) / 255 * S, dy = (hd[(yp * W + x) * 4] - hd[(ym * W + x) * 4]) / 255 * S;
      const l = Math.hypot(dx, dy, 1), o = (y * W + x) * 4;
      nd[o] = (-dx / l * 0.5 + 0.5) * 255; nd[o + 1] = (dy / l * 0.5 + 0.5) * 255; nd[o + 2] = (1 / l * 0.5 + 0.5) * 255; nd[o + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);
  const map = new THREE.CanvasTexture(col), normalMap = new THREE.CanvasTexture(nc);
  for (const t of [map, normalMap]) { t.wrapS = THREE.RepeatWrapping; t.flipY = false; t.anisotropy = 8; }   // row 0 = v 0 = the bank
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, normalMap };
}

// the two strips: [bank z, width (m) out into the river, direction into the river, metres per repeat]
const STRIPS = [
  { z0: Rv.north, w: 9, dir: -1, rep: 20 },
  { z0: Rv.south, w: 6, dir: 1, rep: 20 * 6 / 9 },     // same texture, same pixel size per metre
];
STRIPS.forEach((s) => { s.speed = flowAt(s.z0 + s.dir * s.w * 0.4); });

export function createTrashMats(parent, setupMaterial) {
  const { map, normalMap } = paintMat();
  const strips = [];
  for (const S of STRIPS) {
    const m1 = map.clone(), n1 = normalMap.clone();
    for (const t of [m1, n1]) { t.needsUpdate = true; t.repeat.set(900 / S.rep, 1); }
    const m = new THREE.MeshStandardMaterial({ map: m1, normalMap: n1, normalScale: new THREE.Vector2(1, 1), color: '#f2eee6', roughness: 0.42,
      transparent: true, depthWrite: false, alphaTest: 0.02 });
    m.userData.patchKey = 'river-mat';
    setupMaterial(m);
    const geo = new THREE.PlaneGeometry(900, S.w).rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv, pos = geo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setY(i, S.dir < 0 ? (pos.getZ(i) > 0 ? 0 : 1) : (pos.getZ(i) < 0 ? 0 : 1));
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(0, Rv.water + 0.012, S.z0 + S.dir * S.w / 2);
    mesh.receiveShadow = true; mesh.renderOrder = 1;
    parent.add(mesh);
    strips.push({ textures: [m1, n1], S });
  }
  return { update(dt) { for (const s of strips) for (const t of s.textures) t.offset.x -= (s.S.speed * dt) / s.S.rep; } };
}

// ------------------------------------------------------------------ 3D pieces
function jitterGeo(g, amp, freq, seed, flat = 1) {
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * freq + seed) * Math.sin(v.y * freq * 1.3 + seed * 2) * Math.sin(v.z * freq * 0.9 + seed * 3)
            + 0.5 * Math.sin(v.x * freq * 2.7 + v.z * freq * 1.9 + seed);
    v.multiplyScalar(1 + n * amp);
    p.setXYZ(i, v.x, v.y * flat, v.z);
  }
  g.computeVertexNormals();
  return g;
}
const GEO = {
  bag: () => jitterGeo(new THREE.IcosahedronGeometry(0.2, 3), 0.28, 11, 1.7, 0.22),
  bottle: () => new THREE.LatheGeometry([[0, -0.12], [0.031, -0.119], [0.035, -0.105], [0.035, 0.045], [0.029, 0.072], [0.014, 0.093], [0.0135, 0.112], [0.016, 0.114], [0.016, 0.126], [0, 0.127]].map(([r, y]) => new THREE.Vector2(r, y)), 12).rotateZ(Math.PI / 2),
  foam: () => jitterGeo(new THREE.BoxGeometry(0.26, 0.1, 0.2, 5, 3, 4), 0.22, 21, 0.4),   // broken thermocol chunk
  cup: () => jitterGeo(new THREE.CylinderGeometry(0.045, 0.033, 0.09, 10, 3, true).rotateX(Math.PI / 2.3), 0.18, 23, 2.2),
  husk: () => jitterGeo(new THREE.SphereGeometry(0.09, 9, 7).scale(1, 0.75, 1.25), 0.15, 19, 0.8),
  wrapper: () => jitterGeo(new THREE.PlaneGeometry(0.17, 0.11, 4, 3).rotateX(-Math.PI / 2), 0.0, 1, 0).translate(0, 0, 0),
  stick: () => jitterGeo(new THREE.CylinderGeometry(0.018, 0.024, 0.8, 6, 4).rotateZ(Math.PI / 2), 0.12, 9, 1.1),
};
// crumple the wrapper (a flat plane can't be crumpled by radial jitter)
{ const make = GEO.wrapper; GEO.wrapper = () => { const g = make(), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) * 61 + p.getZ(i) * 37) * 0.012); g.computeVertexNormals(); return g; }; }

// kind: geometry, material params, colours, sink (centre height relative to the surface), share of bank pieces
const KINDS = [
  { name: 'bag', geo: 'bag', mat: { roughness: 0.55 }, colours: BAG, sink: -0.008, bank: 0.42, mid: 0.3 },
  { name: 'bottle', geo: 'bottle', mat: { roughness: 0.12, transparent: true, opacity: 0.72 }, colours: BOTTLE, sink: -0.012, bank: 0.16, mid: 0.25 },
  { name: 'foam', geo: 'foam', mat: { roughness: 0.95 }, colours: ['#ece9e0', '#ddd8cc', '#c9c3b4'], sink: 0.0, bank: 0.08, mid: 0.08 },
  { name: 'wrapper', geo: 'wrapper', mat: { roughness: 0.35, side: THREE.DoubleSide }, colours: WRAP, sink: 0.004, bank: 0.12, mid: 0.17 },
  { name: 'cup', geo: 'cup', mat: { roughness: 0.7, side: THREE.DoubleSide }, colours: ['#f1eee8', '#dcd6ca'], sink: -0.01, bank: 0.08, mid: 0.08 },
  { name: 'husk', geo: 'husk', mat: { roughness: 0.95 }, colours: ['#6b4f2a', '#7d6036', '#4f3a22'], sink: -0.03, bank: 0.08, mid: 0.07 },
  { name: 'stick', geo: 'stick', mat: { roughness: 1 }, colours: ['#5a4a36', '#4d4030', '#6b5a44'], sink: -0.012, bank: 0.06, mid: 0.05 },
];
const N_BANK = [800, 420], N_MID = 380;

export function createRubbish(parent, setupMaterial) {
  const rnd = rng(7);
  const items = [];
  // decide every piece first, then build one InstancedMesh per kind
  const choose = (field) => { let r = rnd(); for (const K of KINDS) { r -= K[field]; if (r <= 0) return K; } return KINDS[0]; };
  const place = (K, x, z, speed, k) => items.push({
    K, x, z, speed, k, yaw: rnd() * 6.28, spin: (rnd() - 0.5) * 0.25, ph: rnd() * 6.28,
    sc: new THREE.Vector3(0.75 + rnd() * 0.7, 0.7 + rnd() * 0.6, 0.75 + rnd() * 0.7).multiplyScalar(K.name === 'bag' ? 0.6 + rnd() * 0.55 : K.name === 'foam' ? 0.6 + rnd() * 0.5 : 1),
    tilt: (rnd() - 0.5) * 0.5,
  });
  // on the mats: sample the same density field the texture was painted with, at the texture's own coords
  STRIPS.forEach((S, si) => {
    let n = 0;
    for (let i = 0; i < 40000 && n < N_BANK[si]; i++) {
      const u = rnd(), v = rnd() * 0.95;
      if (rnd() > matDensity(u, v)) continue;
      // texture u = frac((x + 450) / rep) at offset 0 → pick the copy inside the window
      let x = -450 + u * S.rep; x += Math.ceil((X0 - x) / S.rep) * S.rep; x += Math.floor(rnd() * ((X1 - X0) / S.rep)) * S.rep;
      place(choose('bank'), x, S.z0 + S.dir * v * S.w, S.speed, 1);
      n++;
    }
  });
  // mid-river: singles and little strings, carried by the local current
  for (let i = 0; i < N_MID;) {
    const x = X0 + rnd() * (X1 - X0), z = Rv.south + 6 + rnd() * (Rv.north - Rv.south - 15), m = 1 + Math.floor(rnd() ** 3 * 6);
    for (let k = 0; k < m && i < N_MID; k++, i++) place(choose('mid'), x + (rnd() - 0.5) * 2.5, z + (rnd() - 0.5) * 0.8, null, 0.85 + rnd() * 0.3);
  }
  const meshes = new Map();
  for (const K of KINDS) {
    const list = items.filter((it) => it.K === K);
    const mat = new THREE.MeshStandardMaterial({ ...K.mat });
    setupMaterial(mat);
    const mesh = new THREE.InstancedMesh(GEO[K.geo](), mat, list.length);
    mesh.name = `rubbish_${K.name}`; mesh.frustumCulled = false; mesh.receiveShadow = true;
    const c = new THREE.Color();
    list.forEach((it, i) => { it.mesh = mesh; it.i = i; mesh.setColorAt(i, c.set(K.colours[Math.floor(rnd() * K.colours.length)]).multiplyScalar(0.85 + rnd() * 0.2)); });
    parent.add(mesh); meshes.set(K, mesh);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3();
  return {
    items,
    /** drift (mat pieces exactly with their mat), bob a little, get nudged aside by a swimmer */
    update(dt, t, pusher) {
      for (const it of items) {
        it.x += (it.speed ?? flowAt(it.z) * it.k) * dt;
        if (it.x > X1) it.x -= X1 - X0;
        it.yaw += it.spin * dt * 0.3;
        if (pusher) {
          const dx = it.x - pusher.x, dz = it.z - pusher.z, d2 = dx * dx + dz * dz;
          if (d2 < 0.55 && d2 > 1e-6) {
            const d = Math.sqrt(d2), f = (0.75 - d) * 3 * dt;
            it.x += (dx / d) * f; it.z = Math.min(Rv.north - 0.15, Math.max(Rv.south + 0.15, it.z + (dz / d) * f));
          }
        }
        const bob = Math.sin(t * 1.3 + it.ph) * 0.008;
        pos.set(it.x, Rv.water + it.K.sink + bob, it.z);
        q.setFromEuler(e.set(it.tilt * 0.3 + Math.sin(t * 1.1 + it.ph) * 0.05, it.yaw, it.tilt * 0.2 + Math.cos(t * 0.9 + it.ph) * 0.04));
        it.mesh.setMatrixAt(it.i, m4.compose(pos, q, it.sc));
      }
      for (const m of meshes.values()) m.instanceMatrix.needsUpdate = true;
    },
  };
}

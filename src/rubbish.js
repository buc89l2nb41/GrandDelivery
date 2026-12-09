// River rubbish (METHODS §30). Two layers that share one density field so they agree:
//  1) bank mats: a painted, normal-mapped, alpha-blended strip on the water along each bank. Thousands of
//     shaded bits (dirty bags with folds, PET bottles, wrappers, foam, leaves, twigs, husks) sit on a soft
//     brown scum film, gathered into clumps and lines by a periodic fbm field, not a uniform band.
//  2) 3D pieces: crumpled bags, lathe-turned translucent bottles, chipped foam, crushed cups, husks, sticks,
//     half sunk in the water (the opaque water hides the submerged part), mostly placed *on* the mat clumps
//     and drifting at exactly the mat's scroll speed so they stay on them; a sparse scatter rides mid-river.
import * as THREE from 'three';
import { fit } from './lowmem.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RIVER, riverFlowAt as flowAt, groundAt } from './world.js';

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
const BAG = ['#eeebe4', '#e6e3dc', '#f4f2ec', '#dcd9d1', '#f0ede6', '#e9e6df', '#a9c8dc', '#bcd4e4', '#9cbcd6', '#e6b6c4', '#d9a0b4', '#2c2b29', '#d8cb9c'];
const BOTTLE = ['#b9cdd0', '#a9c3c9', '#6f9a74', '#6b4a2a', '#6c95c4'];
const WRAP = ['#b86a30', '#b9a24a', '#9a9a96', '#9a4a40', '#557a52', '#5a6a9a', '#cfcfc8'];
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
  // 2) the pieces, by rejection sampling against the field. Everything is lit from one texture-space direction
  //    (the mat never rotates, so the sun side stays consistent), sits in a wet dark halo instead of a drawn
  //    outline, and gets one edge washed with water colour where it dips under the surface.
  const LX = -0.55, LY = -0.83;                       // towards the light, texture space
  const WATER = '52,50,32';
  const halo = (path, r, lx, ly, k = 0.38) => {        // wet contact shadow, offset away from the light
    g.save(); g.translate(-lx * r * 0.22, -ly * r * 0.22); g.scale(1.22, 1.22); path(g);
    const hg = g.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.15); hg.addColorStop(0, `rgba(${WATER},${k})`); hg.addColorStop(1, `rgba(${WATER},0)`);
    g.fillStyle = hg; g.fill(); g.restore();
  };
  const lit = (r, lx, ly, c, hi = 1.22, lo = 0.76) => { const lg = g.createLinearGradient(lx * r, ly * r, -lx * r, -ly * r); lg.addColorStop(0, shade(c, hi)); lg.addColorStop(0.5, shade(c, (hi + lo) / 2 + 0.05)); lg.addColorStop(1, shade(c, lo)); return lg; };
  const dunk = (r, k) => {                            // call inside a clip: one side sinks into the water
    const a = R() * 6.2832, sx = Math.cos(a) * r, sy = Math.sin(a) * r, sg = g.createLinearGradient(-sx * 0.2, -sy * 0.2, sx, sy);
    sg.addColorStop(0, `rgba(${WATER},0)`); sg.addColorStop(1, `rgba(${WATER},${k})`); g.fillStyle = sg; g.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6);
  };
  const crease = (r, lx, ly, n) => {                  // a fold: shadow line plus a lit line on its sun side
    for (let k = 0; k < n; k++) {
      const a = R() * 6.28, l = r * (0.35 + R() * 0.55), x0 = (R() - 0.5) * r * 0.5, y0 = (R() - 0.5) * r * 0.5;
      const x1 = x0 + Math.cos(a) * l, y1 = y0 + Math.sin(a) * l, cx = (x0 + x1) / 2 + (R() - 0.5) * r * 0.5, cy = (y0 + y1) / 2 + (R() - 0.5) * r * 0.5;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1);
      g.strokeStyle = 'rgba(30,28,20,0.26)'; g.lineWidth = 1.2 + R() * 1.6; g.stroke();
      g.save(); g.translate(lx * 1.1, ly * 1.1); g.strokeStyle = 'rgba(255,255,250,0.32)'; g.lineWidth = 0.8; g.stroke(); g.restore();
    }
  };
  const glint = (r, lx, ly) => {                      // short specular streak on the sun-facing side of wet plastic
    const x = lx * r * (0.2 + R() * 0.35) + (R() - 0.5) * r * 0.3, y = ly * r * (0.2 + R() * 0.35) + (R() - 0.5) * r * 0.3, l = r * (0.15 + R() * 0.3), a = Math.atan2(ly, lx) + 1.57 + (R() - 0.5);
    g.beginPath(); g.moveTo(x - Math.cos(a) * l, y - Math.sin(a) * l); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.strokeStyle = `rgba(255,255,250,${0.35 + R() * 0.4})`; g.lineWidth = 0.8 + R() * 1.2; g.lineCap = 'round'; g.stroke();
  };
  let placed = 0;
  for (let i = 0; i < 70000 && placed < 7200; i++) {
    const u = rnd(), v = rnd(), d = matDensity(u, v);
    if (rnd() > Math.pow(d, 1.6)) continue;
    placed++;
    const x = u * W, y = v * H, rot = rnd() * 6.2832, t = rnd();
    const lx = LX * Math.cos(rot) + LY * Math.sin(rot), ly = -LX * Math.sin(rot) + LY * Math.cos(rot);   // light in piece space
    if (t < 0.36) {                                   // bag: puffed, lit, creased, partly translucent, one side dunked
      const r = 5 + rnd() ** 2.2 * 24, c = pick(BAG), thin = rnd() < 0.35;
      at(x, y, rot, () => {
        const bs = 1 + Math.floor(R() * 1e9), sq = 0.5 + R() * 0.45, path = (c2) => blobPath(c2, r, rng(bs), 13, sq);
        halo(path, r, lx, ly);
        path(g); g.save(); g.clip();
        g.globalAlpha = thin ? 0.62 + R() * 0.15 : 0.93; g.fillStyle = lit(r, lx, ly, c); g.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6); g.globalAlpha = 1;
        crease(r, lx, ly, 2 + Math.floor(R() * 4));
        if (R() < 0.8) glint(r, lx, ly);
        dunk(r, 0.2 + R() * 0.32);
        g.restore();
        path(g); g.strokeStyle = `rgba(${WATER},0.3)`; g.lineWidth = 1; g.stroke();
        path(h); const hg = h.createRadialGradient(lx * r * 0.2, ly * r * 0.2, 0, 0, 0, r); hg.addColorStop(0, '#fff'); hg.addColorStop(1, '#444'); h.fillStyle = hg; h.fill();
      });
    } else if (t < 0.5) {                             // shred: torn strip of film or paper
      const l = 6 + rnd() * 18, w = 1.5 + rnd() * 4, c = pick(BAG);
      at(x, y, rot, () => {
        const pts = []; for (let k = 0; k <= 6; k++) { const s = k / 6 * l - l / 2; pts.push([s, -w * (0.5 + R() * 0.6)]); } for (let k = 6; k >= 0; k--) { const s = k / 6 * l - l / 2; pts.push([s + (R() - 0.5) * 2, w * (0.5 + R() * 0.6)]); }
        const path = (c2) => { c2.beginPath(); pts.forEach((p, k) => (k ? c2.lineTo(p[0], p[1]) : c2.moveTo(p[0], p[1]))); c2.closePath(); };
        halo(path, l * 0.5, lx, ly, 0.35);
        path(g); g.globalAlpha = 0.85; g.fillStyle = lit(l * 0.5, lx, ly, c, 1.1, 0.75); g.fill(); g.globalAlpha = 1;
        path(h); h.fillStyle = '#777'; h.fill();
      });
    } else if (t < 0.58) {                            // PET bottle: see-through body, label band, cap, glint
      const L = 18 + rnd() * 12, Rb = 3 + rnd() * 1.8, c = pick(BOTTLE), lab = rnd() < 0.6 ? pick(WRAP) : null;
      at(x, y, rot, () => {
        const path = (c2) => { c2.beginPath(); c2.roundRect(-L / 2, -Rb, L * 0.78, Rb * 2, Rb); c2.roundRect(L * 0.26, -Rb * 0.45, L * 0.22, Rb * 0.9, Rb * 0.3); };
        halo(path, L * 0.45, lx, ly, 0.45);
        const gr = g.createLinearGradient(0, -Rb, 0, Rb); gr.addColorStop(0, shade(c, 0.75)); gr.addColorStop(0.3, shade(c, 1.3)); gr.addColorStop(1, shade(c, 0.55));
        path(g); g.save(); g.clip(); g.globalAlpha = 0.55; g.fillStyle = gr; g.fillRect(-L, -Rb * 2, L * 2, Rb * 4); g.globalAlpha = 1;
        if (lab) { g.fillStyle = shade(lab, 0.9); g.fillRect(-L * 0.25, -Rb, L * 0.28, Rb * 2); }
        g.fillStyle = 'rgba(255,255,250,0.55)'; g.fillRect(-L * 0.42, -Rb * 0.55, L * 0.62, 1);
        dunk(L * 0.5, 0.35 + R() * 0.3); g.restore();
        g.fillStyle = pick(['#c0392b', '#2e5fa0', '#e8e8e0', '#2e7d32']); g.fillRect(L * 0.46, -Rb * 0.4, 2.5, Rb * 0.8);
        path(h); h.fillStyle = '#ddd'; h.fill();
      });
    } else if (t < 0.67) {                            // wrapper: crumpled foil-backed packet, sharp creases
      const a = 5 + rnd() * 9, b = 3.5 + rnd() * 6, c = pick(WRAP), foil = rnd() < 0.4;
      at(x, y, rot, () => {
        const pts = []; for (let k = 0; k < 7; k++) { const an = k / 7 * 6.2832 + (R() - 0.5) * 0.5; pts.push([Math.cos(an) * a * (0.7 + R() * 0.4), Math.sin(an) * b * (0.7 + R() * 0.4)]); }
        const path = (c2) => { c2.beginPath(); pts.forEach((p, k) => (k ? c2.lineTo(p[0], p[1]) : c2.moveTo(p[0], p[1]))); c2.closePath(); };
        halo(path, a, lx, ly, 0.4);
        path(g); g.save(); g.clip(); g.fillStyle = lit(a, lx, ly, foil ? '#b8b8b2' : c, foil ? 1.35 : 1.1, 0.55); g.fillRect(-a * 1.3, -a * 1.3, a * 2.6, a * 2.6);
        crease(a, lx, ly, 2 + Math.floor(R() * 3)); if (foil) glint(a, lx, ly); dunk(a, 0.25 + R() * 0.3); g.restore();
        path(h); h.fillStyle = '#888'; h.fill();
      });
    } else if (t < 0.74) {                            // thermocol chunk: matte, faceted, sits high (little dunk)
      const r = 6 + rnd() * 16;
      at(x, y, rot, () => {
        const fs = 1 + Math.floor(R() * 1e9), path = (c2) => blobPath(c2, r, rng(fs), 7, 0.7);
        halo(path, r, lx, ly, 0.55);
        path(g); g.save(); g.clip(); g.fillStyle = lit(r, lx, ly, '#e6e2d8', 1.1, 0.68); g.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6);
        g.fillStyle = 'rgba(110,98,74,0.22)'; for (let k = 0; k < 5; k++) { g.beginPath(); g.arc((R() - 0.5) * r, (R() - 0.5) * r * 0.6, 1 + R() * 2, 0, 7); g.fill(); }
        dunk(r, 0.15 + R() * 0.2); g.restore();
        path(h); h.fillStyle = '#eee'; h.fill();
      });
    } else if (t < 0.78) {                            // marigolds: loose heads and broken garland strings
      const n = rnd() < 0.8 ? 1 + Math.floor(rnd() * 3) : 5 + Math.floor(rnd() * 8), len = n * 5.5, bend = (rnd() - 0.5) * len * 0.8, old = rnd() < 0.3;
      at(x, y, rot, () => {
        for (let k = 0; k < n; k++) {
          const s = n > 1 ? k / (n - 1) : 0.5, bx = (s - 0.5) * len + (R() - 0.5) * 2, by = 4 * s * (1 - s) * bend + (R() - 0.5) * 2, br = 2.4 + R() * 1.6;
          const col = old ? pick(['#8a5a22', '#7a4e1e', '#9a6a2a']) : pick(['#e88a12', '#f0a21a', '#d9720e', '#f2b82a']);
          const gr = g.createRadialGradient(bx, by, br * 1.8, bx, by, br * 3); gr.addColorStop(0, `rgba(${WATER},0.4)`); gr.addColorStop(1, `rgba(${WATER},0)`); g.fillStyle = gr; g.fillRect(bx - br * 3, by - br * 3, br * 6, br * 6);
          g.fillStyle = shade(col, 0.7); g.beginPath(); g.arc(bx - lx * 0.5, by - ly * 0.5, br, 0, 7); g.fill();
          g.fillStyle = shade(col, 1.1); g.beginPath(); g.arc(bx + lx * 0.6, by + ly * 0.6, br * 0.72, 0, 7); g.fill();
          g.fillStyle = 'rgba(90,50,10,0.35)'; for (let p = 0; p < 3; p++) { g.beginPath(); g.arc(bx + (R() - 0.5) * br, by + (R() - 0.5) * br, 0.6, 0, 7); g.fill(); }
          h.fillStyle = '#bbb'; h.beginPath(); h.arc(bx, by, br, 0, 7); h.fill();
        }
      });
    } else if (t < 0.91) {                            // organics: leaves, twigs, husk fibre
      const c = pick(ORGANIC), kind = rnd() * 0.93;
      at(x, y, rot, () => {
        if (kind < 0.55) { const a = 4 + R() * 8, path = (c2) => { c2.beginPath(); c2.ellipse(0, 0, a, a * 0.45, 0, 0, 7); }; halo(path, a, lx, ly, 0.3); path(g); g.fillStyle = lit(a, lx, ly, c, 1.15, 0.7); g.fill(); g.strokeStyle = 'rgba(30,26,14,0.35)'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(-a, 0); g.lineTo(a, 0); g.stroke(); path(h); h.fillStyle = '#333'; h.fill(); }
        else if (kind < 0.85) { const l = 12 + R() * 30, bend = R() * 6 - 3; g.strokeStyle = shade(c, 0.75); g.lineWidth = 1.5 + R() * 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(0, bend, l / 2, R() * 4 - 2); g.stroke(); g.save(); g.translate(lx * 0.7, ly * 0.7); g.strokeStyle = 'rgba(200,180,130,0.25)'; g.lineWidth = 0.7; g.stroke(); g.restore(); h.strokeStyle = '#666'; h.lineWidth = 2; h.beginPath(); h.moveTo(-l / 2, 0); h.lineTo(l / 2, 0); h.stroke(); }
        else { const r = 7 + R() * 6, path = (c2) => { c2.beginPath(); c2.ellipse(0, 0, r, r * 0.75, 0, 0, 7); }; halo(path, r, lx, ly, 0.45); path(g); g.fillStyle = lit(r, lx, ly, '#7a5a36', 1.2, 0.6); g.fill(); g.strokeStyle = 'rgba(160,130,80,0.35)'; g.lineWidth = 0.7; for (let k = 0; k < 7; k++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(k) * r * 1.25, Math.sin(k) * r); g.stroke(); } path(h); h.fillStyle = '#bbb'; h.fill(); }
      });
    } else if (t < 0.98) {                            // froth: soft off-white foam clots with a bubbly edge
      const r = 6 + rnd() * 14;
      at(x, y, rot, () => {
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); gr.addColorStop(0, 'rgba(226,222,206,0.7)'); gr.addColorStop(1, 'rgba(200,194,176,0)'); g.fillStyle = gr; g.fillRect(-r, -r, r * 2, r * 2);
        g.fillStyle = 'rgba(236,232,218,0.5)'; for (let k = 0; k < 6; k++) { const a = R() * 6.28, rr = r * (0.4 + R() * 0.5); g.beginPath(); g.arc(Math.cos(a) * rr, Math.sin(a) * rr, 0.8 + R() * 1.6, 0, 7); g.fill(); }
      });
    } else {                                          // cup: lit rim, dark wet inside
      const r = 4 + rnd() * 3;
      at(x, y, rot, () => {
        const path = (c2) => { c2.beginPath(); c2.ellipse(0, 0, r, r * 0.8, 0, 0, 7); }; halo(path, r, lx, ly, 0.5);
        path(g); g.fillStyle = lit(r, lx, ly, '#ece8e0', 1.12, 0.7); g.fill(); g.fillStyle = 'rgba(70,62,44,0.55)'; g.beginPath(); g.ellipse(-lx * 0.8, -ly * 0.8, r * 0.58, r * 0.45, 0, 0, 7); g.fill();
        path(h); h.fillStyle = '#ccc'; h.fill();
      });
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
  hgt.width = hgt.height = 0;                                  // heights are baked into the normal map: free them now
  const map = new THREE.CanvasTexture(fit(col)), normalMap = new THREE.CanvasTexture(fit(nc));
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
    const m = new THREE.MeshStandardMaterial({ map: m1, normalMap: n1, normalScale: new THREE.Vector2(1, 1), color: '#f2eee6', roughness: 0.42, side: THREE.DoubleSide,
      transparent: true, depthWrite: false, alphaTest: 0.02 });
    m.userData.patchKey = 'river-mat-' + (S.dir < 0 ? 'n' : 's');
    m.forceSinglePass = true;   // two-pass double-sided transparency drops the underside (see river.js water)
    // coplanar with the water and pulled forward in depth, so it wins against the surface from above *and* below
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
    // the ghats are where people bathe and wash: the carpet thins out there (swept aside), so the submerged
    // steps and the shelf show through the water (METHODS §31)
    const zc = S.z0 + S.dir * S.w / 2, [g0, g1] = S.dir < 0 ? Rv.ghat : Rv.farGhat;
    m.userData.extraPatch = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vMP;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMP = vec2(position.x, position.z + ${zc.toFixed(2)});`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vMP;')
        .replace('#include <map_fragment>', `#include <map_fragment>
{
  float wob = sin(vMP.y * 1.7 + vMP.x * 0.3) * 0.8 + sin(vMP.y * 4.1) * 0.35;
  float clear = smoothstep(${(g0 - 1).toFixed(1)}, ${(g0 + 3).toFixed(1)}, vMP.x + wob) * (1.0 - smoothstep(${(g1 - 3).toFixed(1)}, ${(g1 + 1).toFixed(1)}, vMP.x - wob));
  diffuseColor.a *= 1.0 - clear * 0.85;
  if (!gl_FrontFacing) diffuseColor.rgb *= 0.12;   // from under the water: a dark silhouette against the light
}`);
    };
    setupMaterial(m);
    const geo = new THREE.PlaneGeometry(900, S.w).rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv, pos = geo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setY(i, S.dir < 0 ? (pos.getZ(i) > 0 ? 0 : 1) : (pos.getZ(i) < 0 ? 0 : 1));
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(0, Rv.water, S.z0 + S.dir * S.w / 2);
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
  // weld the seams so the normals are smooth: faceted crumpled bags read as rocks, especially from below
  const m = mergeVertices(g.index ? g : (g.deleteAttribute('uv'), g.deleteAttribute('normal'), g), 1e-4);
  m.computeVertexNormals();
  return m;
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
    // undersides face the dark water, not the sky: darken down-facing normals so from below the pieces read as
    // backlit silhouettes against the bright surface (METHODS §31.2); from above you never see them
    mat.userData.patchKey = 'rubbish-' + K.name;
    mat.userData.extraPatch = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
diffuseColor.rgb *= mix(0.22, 1.0, smoothstep(-0.55, 0.35, dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz))));`);
    };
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

// ------------------------------------------------------------------ sunken debris (METHODS §31)
/** what you see through the shallows: silted bags, bottles, bricks, a few tyres, clay cup shards and sticks lying
 *  on the shelves and ghat steps, half buried and tinted toward the silt. Static (one InstancedMesh per kind). */
const SUNK = [
  { geo: () => jitterGeo(new THREE.IcosahedronGeometry(0.22, 2), 0.3, 9, 3.1, 0.12), colours: BAG, n: 520, rough: 0.8 },
  { geo: GEO.bottle, colours: BOTTLE, n: 180, rough: 0.3, lift: 0.025 },
  { geo: () => jitterGeo(new THREE.BoxGeometry(0.23, 0.075, 0.11, 2, 1, 1), 0.05, 13, 0.6), colours: ['#8a4a32', '#7a4030', '#93583c'], n: 220, rough: 0.95, lift: 0.02 },
  { geo: () => new THREE.TorusGeometry(0.28, 0.09, 8, 18).rotateX(Math.PI / 2), colours: ['#232220', '#2b2a27'], n: 16, rough: 0.9, lift: 0.05 },
  { geo: () => jitterGeo(new THREE.CylinderGeometry(0.05, 0.035, 0.08, 9, 1, true, 0, 3.6).rotateX(1.3), 0.1, 17, 1.9), colours: ['#a0583a', '#8e4c30'], n: 200, rough: 0.9, side: THREE.DoubleSide },
  { geo: GEO.stick, colours: ['#4d4030', '#3f3527'], n: 120, rough: 1, lift: 0.015 },
];
export function createSunken(parent, setupMaterial) {
  const rnd = rng(911), silt = new THREE.Color('#5d5638'), c = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pos = new THREE.Vector3(), sc = new THREE.Vector3();
  for (const K of SUNK) {
    const mat = new THREE.MeshStandardMaterial({ roughness: K.rough, side: K.side ?? THREE.FrontSide });
    setupMaterial(mat);
    const mesh = new THREE.InstancedMesh(K.geo(), mat, K.n);
    mesh.receiveShadow = true;
    for (let i = 0; i < K.n; i++) {
      // mostly on the shelves within a few metres of either wall (where the water is shallow enough to see them)
      const north = rnd() < 0.6, dw = 0.3 + rnd() ** 1.8 * 6, z = north ? RIVER.north - dw : RIVER.south + dw;
      const x = -70 + rnd() * 100, g = groundAt(x, z);
      if (g > RIVER.water - 0.12) { i--; continue; }   // keep everything under water
      const s = 0.7 + rnd() * 0.6;
      pos.set(x, g + (K.lift ?? 0) * s - 0.01, z);
      q.setFromEuler(e.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3));
      mesh.setMatrixAt(i, m4.compose(pos, q, sc.set(s, s, s)));
      mesh.setColorAt(i, c.set(K.colours[Math.floor(rnd() * K.colours.length)]).lerp(silt, 0.35 + rnd() * 0.3));
    }
    parent.add(mesh);
  }
}

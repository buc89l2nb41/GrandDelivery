// Railway tunnels at both ends of the line (METHODS §69).
// The train used to pop out of thin air 120 m past the north end of the street and vanish 200 m past the
// south end (behind the haze, but plainly visible on a clear day or from the far bank). Now the line runs
// into a hill at each end through a masonry portal: the train comes out of the north tunnel, runs south and
// is swallowed by the south tunnel; it is moved back only while it is wholly inside (main.js, TUNNEL).
//   hill     a heightfield ridge across the line (≈ 26 m high, ~300 m wide, gently noisy), with a cutting
//            in front of the portal and at least 11 m of cover over the bore behind it
//   portal   an extruded brick facade with an arched opening (6.4 m wide, 8.4 m to the crown), a stone
//            band and coping, and short wing walls holding back the sides of the cutting
//   bore     the inside: an arched shell (fog off, near black) long enough for the whole train (190 m),
//            a black cap at the end, and a few translucent black veils so the train fades into the dark
//            instead of staying sunlit all the way in
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr } from './materials.js';
import { LAYOUT } from './world.js';

/** portal planes (street z): the train leaves the north tunnel heading -z and enters the south one */
export const TUNNEL = { north: 165, south: -335, bore: 190 };

const HALF_W = 3.2, SPRING = 4.2;
const mulberry = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };           // opening half width, wall height to the springing of the arch
const FACADE_W = 30, FACADE_H = 12, FACADE_T = 2.0;

/** hill height at (rx = x - railX, u = metres into the hill past the portal plane). `foot` (§71, north end only):
 *  where a steep front face starts (u), so the street dead-ends against the hillside instead of open ground */
function hillHeight(rx, u, seed, foot = null) {
  const s = (a) => Math.sin(a + seed);
  const front = foot === null
    ? THREE.MathUtils.smoothstep(u, -38, 45)                            // rises from the plain to the crest
    : 0.55 * THREE.MathUtils.smoothstep(u, foot, foot + 16) + 0.45 * THREE.MathUtils.smoothstep(u, foot + 10, 45);   // ≈ 50° at the foot
  const back = 1 - THREE.MathUtils.smoothstep(u, 240, 330);
  const side = 1 - THREE.MathUtils.smoothstep(Math.abs(rx + 8 * s(u * 0.01)), 70, 150);
  const lumps = 1 + 0.18 * s(rx * 0.045) * s(u * 0.031 + 1.7) + 0.1 * s(rx * 0.11 + u * 0.07);
  let h = 26 * front * back * side * lumps;
  if (u < 1.0) {
    // the cutting: flat for the embankment, steep (≈ 50°) sides; the facade covers its end
    // (steeper on the street side at the north end, §71, so the street meets a face, not a shallow valley)
    h = Math.min(h, Math.max(0, (Math.abs(rx) - 5.2) * (foot !== null && rx < 0 ? 1.9 : 1.2)));
  } else {
    if (Math.abs(rx) < 9) h = Math.max(h, LAYOUT.embankH + SPRING + HALF_W + 3.2);   // cover over the bore
    // just behind the facade the ground stays under the coping and climbs from there: otherwise the hill's front
    // edge (and the cutting-to-cover step) stands above the parapet, showing its underside / a stretched sheet
    if (u < 12 && Math.abs(rx) < FACADE_W / 2 + 0.3) h = Math.min(h, FACADE_H + 0.4 + (u - 1) * 1.2);
  }
  return h;
}

/** u rows: dense near the portal (the cutting / cover step sits between u = 0.9 and 1.1, inside the facade) */
function rows(foot) {
  const u = [];
  if (foot !== null) for (let v = foot - 6; v < foot + 22; v += 1.5) u.push(v);   // the steep foot, finely
  for (let v = foot !== null ? foot + 22 : -60; v < -6; v += 4) u.push(v);
  for (let v = -6; v < 0.9; v += 1.5) u.push(v);
  u.push(0.9, 1.1, 2.5, 4, 6);
  for (let v = 9; v <= 340; v += 5) u.push(v);
  return u;
}
function cols() {
  const x = [];
  for (let v = -170; v < -14; v += 6) x.push(v);
  for (let v = -14; v <= 14; v += 1) x.push(v);
  for (let v = 20; v <= 170; v += 6) x.push(v);
  return x;
}

function hillGeometry(dir, z0, seed, foot) {
  const U = rows(foot), X = cols(), nx = X.length;
  const pos = [], uv = [], idx = [];
  for (const u of U) for (const rx of X) {
    const x = LAYOUT.railX + rx, z = z0 + dir * u;
    pos.push(x, hillHeight(rx, u, seed, foot) - 0.05, z);
    uv.push(x / 9, z / 9);
  }
  for (let j = 0; j < U.length - 1; j++) for (let i = 0; i < nx - 1; i++) {
    // the step from the cutting up to the cover (u 0.9 → 1.1) would be a sheet straight across the tunnel mouth:
    // leave that strip out behind the facade (the coping hides the slit from above)
    if (U[j] === 0.9 && Math.abs(X[i]) < 9 && Math.abs(X[i + 1]) < 9.01) continue;
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    if (dir > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);   // keep the faces up
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** the facade outline with the arched opening as a hole (x across the line, y up from the ground) */
function facadeGeometry() {
  const base = LAYOUT.embankH, w = FACADE_W / 2;
  const sh = new THREE.Shape();
  sh.moveTo(-w, 0); sh.lineTo(w, 0); sh.lineTo(w, FACADE_H); sh.lineTo(-w, FACADE_H); sh.lineTo(-w, 0);
  const hole = new THREE.Path();
  hole.moveTo(-HALF_W, base - 0.3); hole.lineTo(HALF_W, base - 0.3); hole.lineTo(HALF_W, base + SPRING);
  hole.absarc(0, base + SPRING, HALF_W, 0, Math.PI, false);
  hole.lineTo(-HALF_W, base - 0.3);
  sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth: FACADE_T, bevelEnabled: false, curveSegments: 20 });
  // world-ish UVs (metres / 2.2) on every face so the bricks keep their size on the reveal too
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const nz = Math.abs(n.getZ(i)), nx = Math.abs(n.getX(i));
    const a = nz > 0.5 ? p.getX(i) : nx > 0.5 ? p.getZ(i) : p.getX(i) + p.getZ(i);
    uv.setXY(i, a / 2.2, p.getY(i) / 2.2);
  }
  return g;
}

/** the inside of the bore: two walls and the vault, faces turned inwards; local z = 0..len into the hill */
function boreGeometry(len) {
  const base = LAYOUT.embankH - 0.3, parts = [];
  const vault = new THREE.CylinderGeometry(HALF_W, HALF_W, len, 18, 1, true, -Math.PI / 2, Math.PI);
  vault.rotateX(-Math.PI / 2); vault.translate(0, base + 0.3 + SPRING, len / 2);
  parts.push(vault);
  for (const sx of [-1, 1]) {
    const wall = new THREE.PlaneGeometry(len, SPRING + 0.3);
    wall.rotateY(sx * Math.PI / 2); wall.translate(sx * HALF_W, base + (SPRING + 0.3) / 2, len / 2);
    parts.push(wall);
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()), false);
  return g;
}

/**
 * Builds both tunnels into `parent` (the street group). Returns `{ veils }`: the translucent fade planes, which
 * the GTAO prepass must not see (its override material would draw them opaque, see main.js).
 */
export function buildTunnels(parent) {
  const ground = pbr('dry_ground_rocks', { tile: 9, color: '#c9b79b' });
  const brick = pbr('red_brick_03', { tile: 2.2, color: '#c7a184' });
  const stone = pbr('concrete_floor_02', { tile: 2, color: '#cdbb9f', bright: 1.1 });
  const dark = new THREE.MeshBasicMaterial({ color: 0x0b0a09, side: THREE.BackSide, fog: false });
  const black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, side: THREE.DoubleSide });
  const veilMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const veils = [];
  const facadeGeo = facadeGeometry();
  [[TUNNEL.north, 1, 0.0, LAYOUT.northEnd + 1.6 - TUNNEL.north], [TUNNEL.south, -1, 2.3, null]].forEach(([z0, dir, seed, foot]) => {
    const g = new THREE.Group();
    g.name = dir > 0 ? 'tunnel-north' : 'tunnel-south';
    const hill = new THREE.Mesh(hillGeometry(dir, z0, seed, foot), ground);
    hill.receiveShadow = true; hill.castShadow = true;
    g.add(hill);
    // boulders tumbled to the foot of the north face (§71): break the line where the street meets the slope
    if (foot !== null) {
      const rock = pbr('dry_ground_rocks', { tile: 2.5, color: '#9c8f80' });
      const rng = mulberry(7);
      const geo = new THREE.IcosahedronGeometry(1, 1);
      { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.8 + 0.35 * Math.sin(p.getX(i) * 3.1 + p.getY(i) * 2.3) * Math.cos(p.getZ(i) * 2.7); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } geo.computeVertexNormals(); }
      const n = 26, im = new THREE.InstancedMesh(geo, rock, n), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      for (let i = 0; i < n; i++) {
        const x = -9 + rng() * 19.5, du = rng() ** 1.6 * 9, u = foot + 0.6 + du, rx = x - LAYOUT.railX;
        const sc = 0.5 + rng() * (i < 8 ? 1.6 : 0.9);
        const y = hillHeight(rx, u, seed, foot) * 0.6 + sc * 0.15;
        q.setFromEuler(e.set(rng() * 3, rng() * 6, rng() * 3));
        m4.compose(new THREE.Vector3(x, y, z0 + dir * u), q, new THREE.Vector3(sc * (1 + rng() * 0.5), sc * (0.6 + rng() * 0.3), sc * (1 + rng() * 0.4)));
        im.setMatrixAt(i, m4);
      }
      im.castShadow = im.receiveShadow = true;
      g.add(im);
    }
    // portal: the facade's front face sits 0.5 m out of the portal plane, the rest goes into the hill
    const yaw = dir > 0 ? 0 : Math.PI;                     // local +z runs into the hill
    const at = (o, x, y, u) => { o.position.set(LAYOUT.railX + x, y, z0 + dir * u); o.rotation.y = yaw; return o; };
    const facade = at(new THREE.Mesh(facadeGeo, brick), 0, 0, -0.5);
    facade.castShadow = facade.receiveShadow = true;
    g.add(facade);
    const box = (m, w, h, d, x, y, u) => { const b = at(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m), x, y, u); b.castShadow = b.receiveShadow = true; g.add(b); return b; };
    box(stone, FACADE_W + 0.6, 0.6, FACADE_T + 0.5, 0, FACADE_H + 0.3, 0.5);                       // coping
    box(stone, FACADE_W + 0.2, 0.35, 0.3, 0, LAYOUT.embankH + SPRING + HALF_W + 1.0, -0.62);         // string course
    box(stone, 1.1, 1.3, 0.35, 0, LAYOUT.embankH + SPRING + HALF_W - 0.35, -0.6);                  // keystone
    for (const sx of [-1, 1]) {
      box(stone, 0.7, SPRING + 0.4, 0.3, sx * (HALF_W + 0.35), LAYOUT.embankH + (SPRING + 0.4) / 2 - 0.2, -0.62);   // jambs
      box(brick, 1.4, FACADE_H, 0.5, sx * (HALF_W + 3.0), FACADE_H / 2, -0.75);                       // pilasters
      box(stone, 1.6, 0.4, 0.7, sx * (HALF_W + 3.0), FACADE_H - 0.6, -0.8);                           // their caps
    }
    // bore and darkness
    g.add(at(new THREE.Mesh(boreGeometry(TUNNEL.bore), dark), 0, 0, 0.6));
    const cap = at(new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2.2, SPRING + HALF_W + 2), black), 0, LAYOUT.embankH + (SPRING + HALF_W) / 2, TUNNEL.bore);
    g.add(cap);
    for (const u of [3, 7, 12, 18, 26, 36]) {
      const v = at(new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2.1, SPRING + HALF_W + 1.5), veilMat), 0, LAYOUT.embankH + (SPRING + HALF_W) / 2 - 0.4, u);
      v.renderOrder = 2;
      g.add(v); veils.push(v);
    }
    parent.add(g);
  });
  return { veils };
}

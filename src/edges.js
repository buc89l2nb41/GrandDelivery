// The edges of the playable area made visible (METHODS §71). Every limit used to be a bare clamp: you walked into
// an invisible wall on open ground. Now something you can see stands on each line the player cannot cross:
//   north end      the hill (tunnels.js: its face comes down to LAYOUT.northEnd, boulders at the foot)
//   railway side   a precast-concrete railway boundary fence (posts every 2.4 m, three rails) along the whole
//                  street and the ghat plaza, turning into the cutting at the north end; on the far bank too
//   west / north   plastered compound walls with a brick coping and closed iron gates: across the west end of the
//   of the plaza   ghat plaza, along its north side in front of the back-street houses, and on the far bank
//   river          bathing-area float lines (rope with orange/white floats, bamboo poles) across the river at the
//                  west and east limits of where you can swim
//   far bank       a closed iron gate in the one alley through the row of shops
// Walls and gates are also walk colliders (box solids, controls.js pushOut), so the body stops at their face.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, applyWorldUV } from './materials.js';
import { LAYOUT, RIVER, embankAt } from './world.js';

/** where the clamps are (river.js rig.bounds / controls.js zMax use the same numbers) */
export const EDGE = {
  fenceX: 10.4,            // street + plaza railway fence (player stops at 10.05)
  farFenceX: 9.95,         // far-bank railway fence (player bound RIVER.xMax 9.6)
  westX: -34.6,            // west compound walls (player bound RIVER.xMin -34)
  plazaWallZ: -165.9,      // north side of the plaza, west of the street (bounds switch at RIVER.plaza - 0.6)
};

export function buildEdges(parent) {
  const solids = [];
  const parts = new Map();            // material -> geometries, merged at the end (few draw calls)
  const put = (mat, geo) => { if (!parts.has(mat)) parts.set(mat, []); parts.get(mat).push(geo); };
  const box = (mat, w, h, d, x, y, z, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    put(mat, mat.userData.tile ? applyWorldUV(g, mat.userData.tile) : g);
  };
  const concrete = pbr('concrete_floor_02', { tile: 1.2, color: '#b9b2a6' });
  const plaster = pbr('painted_plaster_wall', { tile: 2.5, color: '#d8c6a6' });
  const brick = pbr('red_brick_03', { tile: 1.6, color: '#b98d72' });
  const iron = pbr('corrugated_iron', { tile: 1.5, color: '#7f8a86', metalness: 0.4 });
  const rust = pbr('rusty_metal_02', { tile: 1.2, color: '#8c6f5e', metalness: 0.5 });

  // ---- railway boundary fence: x fixed, z0..z1, posts on the embankment slope (embankAt), three precast rails
  function fenceAlongZ(x, z0, z1) {
    const n = Math.ceil((z1 - z0) / 2.4);
    for (let i = 0; i <= n; i++) {
      const z = z0 + ((z1 - z0) * i) / n, y0 = embankAt(x, z) - 0.15;
      box(concrete, 0.16, 1.55, 0.16, x, y0 + 0.78, z);
      if (i < n) {
        const zm = z + (z1 - z0) / n / 2, ym = embankAt(x, zm) - 0.15;
        for (const h of [0.35, 0.8, 1.25]) box(concrete, 0.07, 0.13, (z1 - z0) / n - 0.16, x, ym + h, zm);
      }
    }
  }
  function fenceAlongX(z, x0, x1, ground) {
    const n = Math.max(1, Math.ceil((x1 - x0) / 2.4));
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, y0 = ground(x) - 0.15;
      box(concrete, 0.16, 1.55, 0.16, x, y0 + 0.78, z);
      if (i < n) {
        const xm = x + (x1 - x0) / n / 2, ym = ground(xm) - 0.15;
        for (const h of [0.35, 0.8, 1.25]) box(concrete, (x1 - x0) / n - 0.16, 0.13, 0.07, xm, ym + h, z);
      }
    }
  }
  const north = LAYOUT.northEnd + 1.6;
  fenceAlongZ(EDGE.fenceX, RIVER.north + 0.4, north);
  fenceAlongX(north, LAYOUT.railX - 5.4, EDGE.fenceX, (x) => embankAt(x, north - 1));   // into the cutting
  fenceAlongZ(EDGE.farFenceX, RIVER.farEnd + 0.3, RIVER.south - 0.4);

  // ---- compound walls: 1.9 m plastered, brick coping, a closed iron gate somewhere along it
  function wall(x0, z0, x1, z1, gateAt = null) {
    const L = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, H = 1.9, T = 0.28;
    const seg = (a, b) => {                       // wall from a to b metres along it
      if (b - a < 0.05) return;
      const m = (a + b) / 2 - L / 2, x = cx + Math.sin(ry) * m, z = cz + Math.cos(ry) * m;
      box(plaster, T, H, b - a, x, H / 2, z, ry);
      box(brick, T + 0.1, 0.14, b - a, x, H + 0.07, z, ry);
    };
    if (gateAt === null) seg(0, L);
    else {
      const g0 = gateAt - 1.4, g1 = gateAt + 1.4;
      seg(0, g0); seg(g1, L);
      for (const e of [g0, g1]) {                 // brick gate piers
        const m = e - L / 2, x = cx + Math.sin(ry) * m, z = cz + Math.cos(ry) * m;
        box(brick, 0.5, 2.4, 0.5, x, 1.2, z, ry);
      }
      const m = gateAt - L / 2, x = cx + Math.sin(ry) * m, z = cz + Math.cos(ry) * m;
      box(iron, 0.06, 2.0, g1 - g0 - 0.5, x, 1.08, z, ry);              // the gate leaf, shut
      box(rust, 0.09, 0.08, g1 - g0 - 0.5, x, 2.05, z, ry);             // its top rail
    }
    // walk collider: the wall's footprint in its own frame (box solids turn by c/s about its centre)
    solids.push({ px: cx, pz: cz, c: Math.cos(ry), s: Math.sin(ry), x0: -T / 2 - 0.05, x1: T / 2 + 0.05, z0: -L / 2, z1: L / 2 });
  }
  wall(EDGE.westX, RIVER.plaza - 0.6, EDGE.westX, RIVER.north - 0.1, 3.4);              // west end of the north plaza
  wall(EDGE.westX, RIVER.plaza - 0.9 + 0.15, -5.9, RIVER.plaza - 0.9 + 0.15, 15.5);       // plaza north side
  wall(EDGE.westX, RIVER.south + 0.1, EDGE.westX, RIVER.farEnd - 0.4, 14);               // far bank west end
  // far bank: the alley between the shops at x ≈ -20 gets a shut gate (piers + leaf), the same as the walls'
  {
    const z = RIVER.farEnd - 0.35;
    box(brick, 0.5, 2.6, 0.5, -20.9, 1.3, z); box(brick, 0.5, 2.6, 0.5, -18.1, 1.3, z);
    box(iron, 2.3, 2.2, 0.06, -19.5, 1.15, z); box(rust, 2.3, 0.08, 0.09, -19.5, 2.25, z);
    solids.push({ px: -19.5, pz: z, c: 1, s: 0, x0: -1.65, x1: 1.65, z0: -0.2, z1: 0.2 });
  }

  for (const [mat, geos] of parts) {
    const m = new THREE.Mesh(mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false), mat);
    m.castShadow = m.receiveShadow = true;
    m.name = 'edges';
    parent.add(m);
  }

  // ---- float lines across the river (instanced floats, a rope, bamboo poles)
  const floats = [];
  for (const x of [RIVER.xMin - 0.2, RIVER.xMax + 0.25]) {
    const z0 = RIVER.north - 0.3, z1 = RIVER.south + 0.3, y = RIVER.water + 0.06;
    for (let z = z0; z >= z1; z -= 1.3) floats.push([x, y, z]);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, z0 - z1, 5), new THREE.MeshStandardMaterial({ color: '#d9c9a0', roughness: 0.9 }));
    rope.rotation.x = Math.PI / 2; rope.position.set(x, y + 0.04, (z0 + z1) / 2);
    parent.add(rope);
    const bamboo = new THREE.MeshStandardMaterial({ color: '#b59a5c', roughness: 0.8 });
    for (let z = z0; z >= z1 - 0.1; z -= 10) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 3.4, 6), bamboo);
      p.position.set(x, RIVER.water + 0.55, z); p.rotation.z = 0.04; p.castShadow = true;
      parent.add(p);
    }
  }
  const fg = new THREE.SphereGeometry(0.16, 10, 6); fg.scale(1, 0.75, 1);
  const fm = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  const im = new THREE.InstancedMesh(fg, fm, floats.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  floats.forEach(([x, y, z], i) => { im.setMatrixAt(i, m4.makeTranslation(x, y, z)); im.setColorAt(i, col.set(i % 2 ? '#f2efe6' : '#e2662a')); });
  parent.add(im);

  return { solids };
}

// Real scanned props (PolyHaven CC0 -> Blender headless cleanup -> KTX2 + meshopt GLB) scattered
// along the shop fronts: crates, jerrycans, tyres, barrels, stools, pots, boxes.
import * as THREE from 'three';
import { loaders } from './materials.js';

const PROPS = {
  Barrel_01: 1, brass_pot_01: 1, cardboard_box_01: 1.2, ceramic_pot: 1, metal_jerrycan: 1,
  old_tyre: 1, painted_wooden_stool: 1, plastic_crate_01: 1.3, plastic_crate_02: 1.3, plastic_jerrycan: 1,
};

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function loadProps(world, layout, setupMaterial) {
  const rng = mulberry32(555);
  const R = (a, b) => a + (b - a) * rng();
  const names = Object.keys(PROPS);
  const src = {};
  await Promise.all(names.map(async (n) => {
    const gltf = await loaders.gltf.loadAsync(`/models/${n}.glb`);
    gltf.scene.traverse((o) => {
      if (o.isMesh) { o.castShadow = o.receiveShadow = true; setupMaterial(o.material); }
    });
    src[n] = gltf.scene;
  }));
  const group = new THREE.Group();
  let count = 0;
  // clusters of 2-5 props in front of shops on both sides
  for (let z = layout.zMax - 2; z > layout.zMin; z -= R(3, 7)) {
    for (const side of [-1, 1]) {
      if (rng() < 0.35) continue;
      const baseX = side < 0 ? layout.leftFront + R(0.9, 1.4) : layout.rightKioskFront - R(0.7, 1.2);
      const n = 2 + Math.floor(rng() * 4);
      const kind = names[Math.floor(rng() * names.length)];
      for (let i = 0; i < n; i++) {
        const k = rng() < 0.6 ? kind : names[Math.floor(rng() * names.length)];
        const o = src[k].clone();
        const s = PROPS[k] * R(0.9, 1.1);
        o.scale.setScalar(s);
        o.position.set(baseX + R(-0.35, 0.35), 0, z + R(-1.2, 1.2));
        o.rotation.y = R(0, Math.PI * 2);
        // stack crates / boxes sometimes
        if ((k.startsWith('plastic_crate') || k === 'cardboard_box_01') && rng() < 0.4) {
          const top = o.clone(); top.position.y = 0.32 * s; top.rotation.y += R(-0.3, 0.3); group.add(top);
        }
        group.add(o);
        count++;
      }
    }
  }
  world.add(group);
  return count;
}

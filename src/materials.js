// PBR materials from PolyHaven CC0 textures, shipped as KTX2 (Basis ETC1S colour/roughness,
// UASTC normals) built by tools/build_assets.mjs. Static geometry gets world-space box-projected
// UVs (applyWorldUV), so a material's userData.tile is "metres per texture repeat".
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const loaders = { ktx2: null, gltf: null };
const pending = [];

export function initLoaders(renderer) {
  loaders.ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer);
  loaders.gltf = new GLTFLoader().setKTX2Loader(loaders.ktx2).setMeshoptDecoder(MeshoptDecoder);
  for (const fn of pending.splice(0)) fn();
}

// Loads /tex/<file>.ktx2 and assigns it to material[slot] when ready.
const texCache = new Map();
export function assignTex(material, slot, file, srgb) {
  const run = () => {
    if (!texCache.has(file)) {
      texCache.set(file, new Promise((res, rej) => loaders.ktx2.load(`/tex/${file}.ktx2`, (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        res(t);
      }, undefined, rej)));
    }
    texCache.get(file).then((t) => { material[slot] = t; material.needsUpdate = true; });
  };
  loaders.ktx2 ? run() : pending.push(run);
}
export function texPromise(file) { return texCache.get(file); }

const matCache = new Map();
/**
 * @param id PolyHaven texture id (expects <id>_diff/_nor_gl/_rough.ktx2)
 * @param opts tile (m per repeat), color (tint), bright (albedo multiplier), metalness, normal, grime (darken near ground)
 */
export function pbr(id, { tile = 2, color = '#ffffff', metalness = 0, normal = 1, roughness = 1, grime = false, bright = 1 } = {}) {
  const key = `${id}|${tile}|${color}|${metalness}|${normal}|${roughness}|${grime}|${bright}`;
  if (matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, metalness, roughness, normalScale: new THREE.Vector2(normal, normal) });
  assignTex(m, 'map', `${id}_diff`, true);
  assignTex(m, 'normalMap', `${id}_nor_gl`, false);
  assignTex(m, 'roughnessMap', `${id}_rough`, false);
  m.color.multiplyScalar(bright); // >1 brightens dark scans to match the dusty reference
  m.userData.tile = tile;
  m.userData.grime = grime;
  matCache.set(key, m);
  return m;
}

// Bark / leaves for the procedural trees (textures from PolyHaven island_tree_01)
export function barkMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#d8ccbc', roughness: 1 });
  assignTex(m, 'map', 'bark_diff', true);
  assignTex(m, 'normalMap', 'bark_nor_gl', false);
  return m;
}
export function leafMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#c8d0a0', roughness: 0.8, alphaTest: 0.45, side: THREE.DoubleSide });
  assignTex(m, 'map', 'leaf_cluster', true);
  return m;
}

// Box-projected UVs in the geometry's own (street) space, chosen per triangle by its face normal.
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3();
export function applyWorldUV(geo, tile) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 3) {
    _a.fromBufferAttribute(pos, i); _b.fromBufferAttribute(pos, i + 1); _c.fromBufferAttribute(pos, i + 2);
    _n.subVectors(_c, _b).cross(_t.subVectors(_a, _b)).normalize();
    const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? _a : k === 1 ? _b : _c;
      let u, v;
      if (ax >= ay && ax >= az) { u = p.z * Math.sign(_n.x || 1); v = p.y; }
      else if (ay >= az) { u = p.x; v = p.z; }
      else { u = -p.x * Math.sign(_n.z || 1); v = p.y; }
      uv[(i + k) * 2] = u / tile;
      uv[(i + k) * 2 + 1] = v / tile;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

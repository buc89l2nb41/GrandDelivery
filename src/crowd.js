// GPU-instanced skinned crowd (METHODS §18.6).
// Each crowd variant GLB (tools/bl_human.py "atlas" mode) is ONE skinned mesh with ONE atlas material.
// At load we play every clip through three's own AnimationMixer/Skeleton once and store the per-frame
// bone matrices in a float DataTexture (one row per frame, 4 texels per bone) — "runtime-baked
// animation texture". An InstancedMesh then skins every instance in the vertex shader by fetching
// its frame rows, so 150 animated people cost one draw call per variant (+ shadow passes).
// Per instance: aFrame = (rowA, rowB, blend) and two clothing tints (atlas cells 1 = top, 2 = bottom).
import * as THREE from 'three';
import { loaders } from './materials.js';

const FPS = 30;
// bones whose per-frame transforms are also kept on the CPU (METHODS §41): props held in a hand follow the
// instanced, GPU-skinned body exactly because they read the same baked frames
const SOCKETS = ['hand_r', 'hand_l'];

const SKIN_GLSL = /* glsl */`
attribute vec4 skinIndex; attribute vec4 skinWeight;
attribute vec3 aFrame;
uniform highp sampler2D uBones;
mat4 cBone(int row, float i) {
  int x = int(i) * 4;
  return mat4(texelFetch(uBones, ivec2(x, row), 0), texelFetch(uBones, ivec2(x + 1, row), 0),
              texelFetch(uBones, ivec2(x + 2, row), 0), texelFetch(uBones, ivec2(x + 3, row), 0));
}
mat4 cSkinRow(int row) {
  return cBone(row, skinIndex.x) * skinWeight.x + cBone(row, skinIndex.y) * skinWeight.y
       + cBone(row, skinIndex.z) * skinWeight.z + cBone(row, skinIndex.w) * skinWeight.w;
}
mat4 cSkin() { return cSkinRow(int(aFrame.x)) * (1.0 - aFrame.z) + cSkinRow(int(aFrame.y)) * aFrame.z; }
`;

function bake(src) {
  let sm = null;
  src.scene.traverse((o) => { if (o.isSkinnedMesh && !sm) sm = o; });
  const mixer = new THREE.AnimationMixer(src.scene);
  const nb = sm.skeleton.bones.length;
  const clips = {};
  let rows = 0;
  for (const c of src.animations) { clips[c.name] = { start: rows, frames: Math.max(2, Math.round(c.duration * FPS) + 1), duration: c.duration }; rows += clips[c.name].frames; }
  const data = new Float32Array(nb * 16 * rows);
  const m = new THREE.Matrix4();
  // sockets: the bone's transform in the mesh's own space (bindMatrixInverse · bone.matrixWorld), 16 floats a row
  const sockets = {};
  for (const n of SOCKETS) { const b = sm.skeleton.bones.find((o) => o.name === n); if (b) sockets[n] = { bone: b, data: new Float32Array(16 * rows) }; }
  for (const c of src.animations) {
    const info = clips[c.name];
    const action = mixer.clipAction(c).play();
    for (let f = 0; f < info.frames; f++) {
      mixer.setTime(Math.min(f / FPS, c.duration));
      src.scene.updateMatrixWorld(true);
      sm.skeleton.update();
      for (let b = 0; b < nb; b++) {
        m.fromArray(sm.skeleton.boneMatrices, b * 16);
        m.premultiply(sm.bindMatrixInverse).multiply(sm.bindMatrix);
        m.toArray(data, ((info.start + f) * nb + b) * 16);
      }
      for (const S of Object.values(sockets)) m.copy(sm.bindMatrixInverse).multiply(S.bone.matrixWorld).toArray(S.data, (info.start + f) * 16);
    }
    action.stop();
  }
  const tex = new THREE.DataTexture(data, nb * 4, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return { sm, tex, clips, sockets };
}

export class CrowdVariant {
  constructor(name, src, max, setupMaterial) {
    const { sm, tex, clips, sockets } = bake(src);
    this.name = name; this.clips = clips; this.sockets = sockets;
    this.max = max; this.used = 0;
    this.inst = [];                   // last pose per instance (for socket())
    const geo = sm.geometry.clone();
    this.aFrame = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aTint = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    this.aTint2 = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    geo.setAttribute('aFrame', this.aFrame); geo.setAttribute('aTint', this.aTint); geo.setAttribute('aTint2', this.aTint2);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.2);

    const mat = sm.material.clone();
    mat.side = THREE.DoubleSide; mat.alphaTest = 0.5; mat.transparent = false;
    mat.vertexColors = false;
    mat.roughness = 0.82; mat.envMapIntensity = 0.8;
    const uBones = { value: tex };
    mat.userData.patchKey = 'crowdskin';
    mat.userData.extraPatch = (shader) => {
      shader.uniforms.uBones = uBones;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${SKIN_GLSL}\nattribute vec3 aTint; attribute vec3 aTint2; varying vec3 vTint; varying vec3 vTint2;`)
        .replace('#include <beginnormal_vertex>', `mat4 crowdSk = cSkin();\nvec3 objectNormal = normalize(mat3(crowdSk) * normal);\nvTint = aTint; vTint2 = aTint2;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = (crowdSk * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTint; varying vec3 vTint2;')
        .replace('#include <color_fragment>', `#include <color_fragment>
#ifdef USE_MAP
  { // atlas cell -> garment tint (three uv: row 0 = top cells: skin | top | bottom)
    float cx = floor(vMapUv.x * 3.0), cy = floor(vMapUv.y * 2.0);
    if (cy < 0.5 && cx > 0.5) diffuseColor.rgb *= (cx < 1.5 ? vTint : vTint2);
  }
#endif`);
    };
    setupMaterial(mat);
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.count = 0;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;

    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.5, side: THREE.DoubleSide });
    depth.onBeforeCompile = (shader) => {
      shader.uniforms.uBones = uBones;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${SKIN_GLSL}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = (cSkin() * vec4(position, 1.0)).xyz;');
    };
    depth.customProgramCacheKey = () => 'crowdskin-depth';
    this.mesh.customDepthMaterial = depth;
  }

  add(top, bottom) {
    const i = this.used++;
    const c = new THREE.Color(top); this.aTint.setXYZ(i, c.r, c.g, c.b);
    c.set(bottom); this.aTint2.setXYZ(i, c.r, c.g, c.b);
    this.aTint.needsUpdate = this.aTint2.needsUpdate = true;
    return i;
  }

  /** clip name + phase in [0,1): picks the two neighbouring baked rows and the blend between them */
  set(i, pos, yaw, scale, clip, phase, tilt = 0) {
    if (tilt) {                       // knocked down (METHODS §36): tipped backwards about the feet, lifted by the back's depth
      _q.setFromAxisAngle(_up, yaw).multiply(_qt.setFromAxisAngle(_x, -tilt));
      _p.copy(pos); _p.y += 0.13 * Math.sin(tilt);
      _m.compose(_p, _q, _s.setScalar(scale));
    } else _m.compose(pos, _q.setFromAxisAngle(_up, yaw), _s.setScalar(scale));
    this.mesh.setMatrixAt(i, _m);
    const c = this.clips[clip] || this.clips.idle;
    const f = (((phase % 1) + 1) % 1) * (c.frames - 1);
    const f0 = Math.floor(f);
    const rA = c.start + f0, rB = c.start + Math.min(f0 + 1, c.frames - 1), w = f - f0;
    this.aFrame.setXYZ(i, rA, rB, w);
    const I = this.inst[i] || (this.inst[i] = { m: new THREE.Matrix4() });
    I.m.copy(_m); I.rA = rA; I.rB = rB; I.w = w;
  }

  /**
   * Where bone `name` of instance i is right now, in the crowd mesh's parent space (the street group), written
   * to `out` (Matrix4). Uses the frame rows and blend of the last set() call, i.e. exactly what the vertex
   * shader draws. Returns null if the bone was not kept (SOCKETS) or the instance was never set.
   */
  socket(i, name, out) {
    const S = this.sockets[name], I = this.inst[i];
    if (!S || !I) return null;
    const a = S.data, oA = I.rA * 16, oB = I.rB * 16, e = out.elements;
    // blend the two rows element-wise (neighbouring frames 1/30 s apart: the rotation part stays near-orthonormal)
    for (let k = 0; k < 16; k++) e[k] = a[oA + k] * (1 - I.w) + a[oB + k] * I.w;
    return out.premultiply(I.m);
  }

  flush() {
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aFrame.needsUpdate = true;
  }
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _qt = new THREE.Quaternion(), _x = new THREE.Vector3(1, 0, 0), _p = new THREE.Vector3();

/** loads /chars/<name>.glb for each variant; resolves to { name: CrowdVariant } */
export async function loadCrowd(spec, setupMaterial) {
  const out = {};
  await Promise.all(Object.entries(spec).map(async ([name, max]) => {
    const g = await loaders.gltf.loadAsync(`/chars/${name}.glb`);
    out[name] = new CrowdVariant(name, g, max, setupMaterial);
  }));
  return out;
}

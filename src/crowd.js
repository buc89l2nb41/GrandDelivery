// GPU-instanced skinned crowd (METHODS §18.6).
// Each crowd variant GLB (tools/bl_human.py "atlas" mode) is ONE skinned mesh with ONE atlas material.
// At load we play every clip through three's own AnimationMixer/Skeleton once and store the per-frame
// bone matrices in a float DataTexture (one row per frame, 4 texels per bone) — "runtime-baked
// animation texture". An InstancedMesh then skins every instance in the vertex shader by fetching
// its frame rows, so 150 animated people cost one draw call per variant (+ shadow passes).
// Per instance: aFrame = (rowA, rowB, blend) and two clothing tints (atlas cells 1 = top, 2 = bottom).
import * as THREE from 'three';
import { poseSwing } from './baton.js';
import { loaders } from './materials.js';

const FPS = 30;
// bones whose per-frame transforms are also kept on the CPU (METHODS §41): props held in a hand follow the
// instanced, GPU-skinned body exactly because they read the same baked frames
const SOCKETS = ['hand_r', 'hand_l', 'head'];   // head: a retching pedestrian's mouth (§52)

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

// closed fists (METHODS §42): the GLB clips leave the fingers straight. While baking, finger bones are curled on
// top of the clip: every 'punch' frame gets both fists, and a variant may ask for '<clip>_grip' copies of other
// clips with the right hand closed (the constable holding his lathi). Curl = rotation about each finger bone's
// local x (bone +y runs along the finger), radians per segment 01 / 02 / 03.
export const CURL = { finger: [1.3, 1.6, 1.1], thumb: [0.35, 0.6, 0.6], thumbAxis: [1, 0, 0.6], sign: 1 };
const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb'];

function bake(src, grip = []) {
  let sm = null;
  src.scene.traverse((o) => { if (o.isSkinnedMesh && !sm) sm = o; });
  const mixer = new THREE.AnimationMixer(src.scene);
  const nb = sm.skeleton.bones.length;
  const clips = {};
  let rows = 0;
  // what to bake: every clip once ('punch' with both fists), plus right-fist copies of the clips in `grip`
  const jobs = src.animations.map((c) => ({ name: c.name, c, fist: c.name === 'punch' ? 'lr' : '' }));
  for (const n of grip) {
    // 'baton' (§76): no such clip in the GLB: the lathi swing is posed on top of 'idle' while baking (baton.js),
    // one blow per second of clip so the phase is the swing's u
    if (n === 'baton') { const c = src.animations.find((a) => a.name === 'idle'); if (c) jobs.push({ name: 'baton_grip', c, fist: 'r', swing: true, dur: 1 }); continue; }
    const c = src.animations.find((a) => a.name === n); if (c) jobs.push({ name: `${n}_grip`, c, fist: 'r' });
  }
  for (const J of jobs) { const dur = J.dur ?? J.c.duration; clips[J.name] = { start: rows, frames: Math.max(2, Math.round(dur * FPS) + 1), duration: dur }; rows += clips[J.name].frames; }
  const swingBones = { spine: sm.skeleton.bones.find((b) => b.name === 'spine_02'), arm: ['upperarm_r', 'lowerarm_r', 'hand_r'].map((n) => sm.skeleton.bones.find((b) => b.name === n)) };
  // finger bones by side, with their rest rotation (reset every frame so a curl never accumulates)
  const fingers = { l: [], r: [] };
  for (const b of sm.skeleton.bones) {
    const mm = /^(index|middle|ring|pinky|thumb)_0([123])_([lr])$/.exec(b.name);
    if (mm) fingers[mm[3]].push({ b, thumb: mm[1] === 'thumb', seg: +mm[2] - 1, rest: b.quaternion.clone() });
  }
  const fx = new THREE.Vector3(1, 0, 0), tAx = new THREE.Vector3(...CURL.thumbAxis).normalize(), cq = new THREE.Quaternion();
  const data = new Float32Array(nb * 16 * rows);
  const m = new THREE.Matrix4();
  // sockets: the bone's transform in the mesh's own space (bindMatrixInverse · bone.matrixWorld), 16 floats a row
  const sockets = {};
  for (const n of SOCKETS) { const b = sm.skeleton.bones.find((o) => o.name === n); if (b) sockets[n] = { bone: b, data: new Float32Array(16 * rows) }; }
  for (const J of jobs) {
    const c = J.c, info = clips[J.name];
    const action = mixer.clipAction(c).play();
    for (let f = 0; f < info.frames; f++) {
      for (const side of 'lr') for (const F of fingers[side]) F.b.quaternion.copy(F.rest);
      mixer.setTime(J.swing ? 0 : Math.min(f / FPS, c.duration - 1e-4));   // not == duration: a repeating action wraps to frame 0 there, and one-shot clips (§57) end on their last pose
      if (J.swing) { src.scene.updateMatrixWorld(true); poseSwing(swingBones, src.scene, f / (info.frames - 1)); }
      for (const side of J.fist) for (const F of fingers[side]) {
        const ang = CURL.sign * (F.thumb ? CURL.thumb : CURL.finger)[F.seg];
        F.b.quaternion.multiply(cq.setFromAxisAngle(F.thumb ? tAx : fx, ang));
      }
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
  for (const side of 'lr') for (const F of fingers[side]) F.b.quaternion.copy(F.rest);
  const tex = new THREE.DataTexture(data, nb * 4, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return { sm, tex, clips, sockets };
}

export class CrowdVariant {
  constructor(name, src, max, setupMaterial, grip = []) {
    const { sm, tex, clips, sockets } = bake(src, grip);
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
    if (tilt < 0) {                   // swimming (§52): tipped FORWARD about the hips (0.95 m), like the player's swim tilt
      const a = -tilt, H = 0.95 * scale;
      _q.setFromAxisAngle(_up, yaw).multiply(_qt.setFromAxisAngle(_x, a));
      _p.set(0, H - H * Math.cos(a), -H * Math.sin(a)).applyAxisAngle(_up, yaw).add(pos);
      _m.compose(_p, _q, _s.setScalar(scale));
    } else if (tilt) {                       // knocked down (METHODS §36): tipped backwards about the feet, lifted by the back's depth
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

/**
 * loads /chars/<name>.glb for each variant; resolves to { name: CrowdVariant }.
 * grip: { variantName: [clip, ...] } → also bake '<clip>_grip' (right fist closed) for those clips
 */
export async function loadCrowd(spec, setupMaterial, grip = {}) {
  const out = {};
  await Promise.all(Object.entries(spec).map(async ([name, max]) => {
    const g = await loaders.gltf.loadAsync(`/chars/${name}.glb`);
    out[name] = new CrowdVariant(name, g, max, setupMaterial, grip[name]);
  }));
  return out;
}

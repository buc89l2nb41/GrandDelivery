import * as THREE from 'three';
import { armIK, rotateBoneWorld } from './ik.js';

// The lathi swing (METHODS §76), shared by the constable (baked into his crowd clip 'baton_grip', crowd.js) and by
// you once you have taken his lathi (melee.js, posed on top of the mixer every frame).
//
// One blow is a loop u ∈ [0, 1): wound up with the fist above and behind the right shoulder (u = 0), the chop
// comes over and down to the hit in front of the chest (u = 0.25, police.js HIT_PH), follows through low and
// across (0.45), then the arm comes back up (0.7) to the wind-up. The wrist goes along a closed Catmull-Rom curve
// through those key points (model space: the character faces +z, its right is −x, y up from the feet); the arm
// follows by two-bone IK (elbow out to the right and back), the chest turns away on the wind-up and into the
// blow and bends forward at the hit. The cane's own direction is keyed the same way (up-back cocked, forward-down
// at the hit), set in the hand's frame by whoever draws it.

const K = [   // u, wrist (model space), cane direction (model space)
  [0.0, [-0.24, 1.86, -0.12], [0.15, 0.55, -0.82]],
  [0.14, [-0.24, 1.72, 0.2], [0.05, 0.95, 0.3]],
  [0.25, [-0.12, 1.22, 0.45], [0.05, -0.35, 0.94]],
  [0.45, [0.0, 1.08, 0.3], [0.45, -0.75, 0.48]],
  [0.7, [-0.3, 1.45, 0.08], [-0.1, 0.9, -0.42]],
];
const curve = new THREE.CatmullRomCurve3(K.map((k) => new THREE.Vector3(...k[1])), true, 'centripetal');
// the curve's own parameter is by arc length; map u → curve t through the key times so the hit lands at 0.25
const kt = K.map((k, i) => i / K.length);
function curveT(u) {
  u = ((u % 1) + 1) % 1;
  for (let i = 0; i < K.length; i++) {
    const u0 = K[i][0], u1 = i + 1 < K.length ? K[i + 1][0] : 1;
    if (u < u1) { const f = (u - u0) / (u1 - u0); return kt[i] + f * (1 / K.length); }
  }
  return 0;
}
const dirs = K.map((k) => new THREE.Vector3(...k[2]).normalize());
/** wrist position at phase u, model space */
export function swingWrist(u, out = new THREE.Vector3()) { return curve.getPoint(curveT(u) % 1, out); }
/** cane direction at phase u, model space */
export function swingDir(u, out = new THREE.Vector3()) {
  u = ((u % 1) + 1) % 1;
  let i = 0; while (i + 1 < K.length && u >= K[i + 1][0]) i++;
  const u0 = K[i][0], u1 = i + 1 < K.length ? K[i + 1][0] : 1, f = (u - u0) / (u1 - u0);
  const s = f * f * (3 - 2 * f);
  return out.copy(dirs[i]).lerp(dirs[(i + 1) % K.length], s).normalize();
}
/** chest: turn about up (+ = right shoulder forward) and bend forward, at phase u */
export function swingChest(u) {
  u = ((u % 1) + 1) % 1;
  const hit = Math.exp(-(((u - 0.27 + 1.5) % 1 - 0.5) ** 2) / (2 * 0.08 ** 2));
  const cock = Math.exp(-(((u - 0.0 + 1.5) % 1 - 0.5) ** 2) / (2 * 0.12 ** 2));
  return { turn: 0.45 * hit - 0.35 * cock, bend: 0.3 * hit };
}

const _w = new THREE.Vector3(), _ax = new THREE.Vector3(), _q = new THREE.Quaternion(), _pole = new THREE.Vector3(), _t = new THREE.Vector3();
/**
 * pose a skeleton for phase u, blended in by w (0..1) — call after the clip has posed it and the matrices are
 * current. bones: { spine, arm: [upperarm_r, lowerarm_r, hand_r] }; root: the object whose local frame is the
 * character's model space (faces +z).
 */
export function poseSwing(bones, root, u, w = 1) {
  if (w <= 0 || !bones.arm[0]) return;
  root.updateMatrixWorld(true);
  root.getWorldQuaternion(_q);
  const c = swingChest(u);
  if (bones.spine) {
    rotateBoneWorld(bones.spine, _ax.set(0, 1, 0).applyQuaternion(_q), c.turn * w);    // + about up: the right (−x) shoulder forward
    rotateBoneWorld(bones.spine, _ax.set(1, 0, 0).applyQuaternion(_q), c.bend * w);
  }
  const hand = bones.arm[2];
  hand.getWorldPosition(_t);
  root.localToWorld(swingWrist(u, _w));
  _w.lerp(_t, 1 - w);                                         // partly blended: between the clip's wrist and the swing
  armIK(bones.arm, _w, _pole.set(-1, -0.3, -0.5).applyQuaternion(_q));
}

/** the lathi mesh: a 0.8 m cane along +y from 0.12 m below the grip, dark polished wood with a brass ferrule */
export function makeLathi() {
  const g = new THREE.Group();
  const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, 0.8, 7).translate(0, 0.28, 0), new THREE.MeshStandardMaterial({ color: '#4a3220', roughness: 0.55 }));
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.05, 7).translate(0, 0.66, 0), new THREE.MeshStandardMaterial({ color: '#b08a3a', roughness: 0.35, metalness: 0.8 }));
  cane.castShadow = tip.castShadow = true;
  g.add(cane, tip);
  return g;
}

const _Y = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _qi = new THREE.Quaternion(), _d = new THREE.Vector3();
/**
 * turn `cane` (a child of something whose world rotation is `parentWorldQuat`) so it points along the swing
 * direction for phase u, given the character's world rotation `charQuat`
 */
export function aimCane(cane, parentWorldQuat, charQuat, u) {
  swingDir(u, _d).applyQuaternion(charQuat);
  _qi.copy(parentWorldQuat).invert();
  _d.applyQuaternion(_qi).normalize();
  cane.quaternion.setFromUnitVectors(_Y, _d);
}

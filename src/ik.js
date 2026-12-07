import * as THREE from 'three';

// Two-bone arm IK (METHODS §64, moved here from main.js for the ferryman's oars, §74). Analytic: the elbow goes
// where the upper-arm and forearm lengths meet (law of cosines) on the pole side, then each bone is turned
// (world-space shortest rotation) to point at its new child position. Run it after the mixer update, every frame.
const S = new THREE.Vector3(), E = new THREE.Vector3(), H = new THREE.Vector3(), P = new THREE.Vector3(),
  d = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(),
  q = new THREE.Quaternion(), qw = new THREE.Quaternion(), qp = new THREE.Quaternion();

/** turn `bone` (in world space, shortest arc) so that its `from` direction points along `to` */
export function turnBone(bone, from, to) {
  q.setFromUnitVectors(from.normalize(), to.normalize());
  bone.getWorldQuaternion(qw).premultiply(q);
  bone.parent.getWorldQuaternion(qp);
  bone.quaternion.copy(qp.invert().multiply(qw));
  bone.updateMatrixWorld(true);
}

/** put the wrist of [upperarm, lowerarm, hand] at world point T, elbow toward world direction `pole` */
export function armIK([up, lo, hand], T, pole) {
  if (!up || !lo || !hand) return;
  up.getWorldPosition(S); lo.getWorldPosition(E); hand.getWorldPosition(H);
  const la = S.distanceTo(E), lb = E.distanceTo(H);
  d.subVectors(T, S); const dist = THREE.MathUtils.clamp(d.length(), 0.05, (la + lb) * 0.999); d.normalize();
  const x = (la * la - lb * lb + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, la * la - x * x));
  P.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
  const elbow = a.copy(S).addScaledVector(d, x).addScaledVector(P, h);
  turnBone(up, b.subVectors(E, S), elbow.sub(S));
  lo.getWorldPosition(E); hand.getWorldPosition(H);
  turnBone(lo, a.subVectors(H, E), b.subVectors(T, E));
}

/** [[upperarm_l, lowerarm_l, hand_l], [.._r]] of a rigged character */
export const armBonesOf = (root) => ['l', 'r'].map((s) => ['upperarm_', 'lowerarm_', 'hand_'].map((n) => root.getObjectByName(n + s)));

/** turn `bone` by `angle` about a world-space axis (added on top of whatever the clip posed) */
export function rotateBoneWorld(bone, axis, angle) {
  q.setFromAxisAngle(axis, angle);
  bone.getWorldQuaternion(qw).premultiply(q);
  bone.parent.getWorldQuaternion(qp);
  bone.quaternion.copy(qp.invert().multiply(qw));
  bone.updateMatrixWorld(true);
}

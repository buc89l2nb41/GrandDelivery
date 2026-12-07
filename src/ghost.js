// Time-trial ghost (METHODS §25.2): a translucent copy of the player character, riding a translucent copy of
// the vehicle if the record run was driven. The rig is a SkeletonUtils clone (own skeleton + mixer) with one
// shared MeshBasicMaterial, so it costs one skinned draw (+ vehicle parts) and never touches the player.
// pose(x, z, yaw, kind, speed, dt): kind 0 = on foot (idle/walk/run by speed), 1 = auto, 2 = bike ('ride').
import * as THREE from 'three';
import { Avatar } from './characters.js';
import { vehicleModels } from './vehicles.js';

const SEAT = { 1: [0, 0.22, 0.55], 2: [0, 0.14, -0.05] };

export function createGhost(charSrc, color = '#b388ff') {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, fog: false });
  const root = new THREE.Group();
  root.visible = false;
  let avatar = null, body;
  if (charSrc) {
    avatar = new Avatar(charSrc);
    avatar.root.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; o.receiveShadow = false; } });
    body = avatar.root;
  } else {
    body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 4, 12).translate(0, 0.85, 0), mat);
  }
  root.add(body);
  // translucent vehicles, built from the same templates the instanced fleet uses
  const rides = {};
  for (const [k, kind] of [[1, 'auto'], [2, 'bike']]) {
    const T = vehicleModels[kind];
    if (!T) continue;
    const g = new THREE.Group();
    for (const p of T.body) g.add(new THREE.Mesh(p.geometry, mat));
    for (const w of T.wheels) for (const p of T.wheelParts) { const m = new THREE.Mesh(p.geometry, mat); m.position.copy(w.pos); g.add(m); }
    g.visible = false;
    root.add(g);
    rides[k] = g;
  }

  return {
    root,
    pose(x, z, yaw, kind, speed, dt) {
      root.position.set(x, 0, z);
      root.rotation.y = yaw;
      for (const [k, g] of Object.entries(rides)) g.visible = +k === kind;
      if (kind && SEAT[kind]) body.position.set(...SEAT[kind]); else body.position.set(0, 0, 0);
      if (avatar) {
        if (kind) { avatar.play('ride', 0.2); avatar.mixer.update(dt); } else avatar.update(dt, speed);
      }
    },
  };
}

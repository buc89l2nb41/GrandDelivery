import * as THREE from 'three';
import { PERSON_COLORS } from './world.js';

// The people riding the train (METHODS §80). They used to be a capsule and a ball each; now they are the crowd's
// own rigged people (crowd.js: one GPU-skinned InstancedMesh per body variant, baked clips), drawn at the spots
// createTrain leaves in train.userData.folk:
//   sit    on the edge of the curved roof facing out, pelvis on the roof, legs hanging over the side ('sit')
//   stand  along the middle of the roof, keeping their balance ('idle'; some talking, 'chat')
//   door   two in each open door on the platform side, half out, holding on ('idle')
// Men on the roof (the variants crowd_m1..m3), anyone at the doors. Each has its own clip phase and speed, and
// sways a little with the coach (a slow roll about the train's long axis, different per person), so the rows do
// not move in step. Instances are taken from the crowd variants once (V.add) and set every frame before
// life.update flushes the instance buffers. The crowd mesh is in the street group, as the train is: positions
// are the train's (x railX, z moving) plus the spot.
const MEN = ['crowd_m1', 'crowd_m2', 'crowd_m3'], ANY = ['crowd_m1', 'crowd_m3', 'crowd_f1', 'crowd_f2', 'crowd_f3', 'crowd_f4'];
const BOTTOMS = ['#2f3440', '#4a4036', '#e9e4d8', '#3a3f2e', '#5a4a3a', '#22252b'];
const PELVIS = 0.53;              // the crowd 'sit' clip: pelvis right over the root, 0.53 m up (§74)

export function createTrainFolk(train, crowd) {
  const R = Math.random, pick = (a) => a[Math.floor(R() * a.length)];
  const folk = [];
  for (const s of train.userData.folk || []) {
    const pool = (s.kind === 'door' ? ANY : MEN).filter((n) => crowd[n] && crowd[n].used < crowd[n].max);
    if (!pool.length) continue;
    const V = crowd[pick(pool)];
    const i = V.add(pick(PERSON_COLORS), pick(BOTTOMS));
    const clip = s.kind === 'sit' ? 'sit' : s.kind === 'stand' && R() < 0.4 && V.clips.chat ? 'chat' : 'idle';
    folk.push({ V, i, s, clip, ph: R(), rate: 0.85 + R() * 0.3, sway: R() * 6.28, scale: 0.94 + R() * 0.1,
      y: s.kind === 'sit' ? s.y + 0.04 - PELVIS : s.y });
  }
  const pos = new THREE.Vector3();
  return {
    count: folk.length,
    update(dt, t) {
      const tx = train.position.x, ty = train.position.y, tz = train.position.z;
      for (const f of folk) {
        const c = f.V.clips[f.clip] || f.V.clips.idle;
        f.ph = (f.ph + (dt * f.rate) / Math.max(0.5, c.duration)) % 1;
        // the coach's roll: standing people lean against it a little more than sitting ones
        const roll = Math.sin(t * 1.7 + f.sway) * (f.s.kind === 'stand' ? 0.025 : 0.012);
        pos.set(tx + f.s.x + roll * (f.s.kind === 'sit' ? 0.2 : 0.8), ty + f.y, tz + f.s.z);
        f.V.set(f.i, pos, f.s.yaw, f.scale, f.clip, f.ph);
      }
    },
  };
}

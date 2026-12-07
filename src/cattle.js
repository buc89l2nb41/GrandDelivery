// Street cattle: skinned zebu (tools/bl_cow.py -> /chars/cow.glb) with idle / graze / walk clips.
// Each cow is a SkeletonUtils clone with its own AnimationMixer (only a handful, so no instancing).
// A small state machine alternates idle and graze; "wander" cows also amble a few metres along the
// road and drag their traffic-obstacle entry with them, so autos and bikes keep swerving around them.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loaders } from './materials.js';

const WALK_SPEED = 0.62; // m/s that matches the 1.3 s walk cycle (stride ≈ 0.8 m)

export async function createCattle(world, spots, obstacles, setupMaterial) {
  const g = await loaders.gltf.loadAsync('/chars/cow.glb');
  const clips = Object.fromEntries(g.animations.map((c) => [c.name, c]));
  const cows = spots.map((s, i) => {
    const root = SkeletonUtils.clone(g.scene);
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false;
      o.material = o.material.clone();
      o.material.color.set(s.tint);          // multiplies the painted vertex-colour coat
      o.material.roughness = 0.88;
      setupMaterial(o.material);
    });
    root.position.set(s.x, 0, s.z);
    root.rotation.y = s.ry;
    root.scale.setScalar(0.95 + (i % 3) * 0.04);
    world.add(root);
    const mixer = new THREE.AnimationMixer(root);
    const acts = Object.fromEntries(Object.entries(clips).map(([n, c]) => [n, mixer.clipAction(c)]));
    const ob = obstacles.find((o) => Math.hypot(o.x - s.x, o.z - s.z) < 0.5) || null;
    const cow = { root, mixer, acts, state: null, timer: 0, spot: s, ob, target: null };
    play(cow, i % 2 ? 'graze' : 'idle', 0);
    mixer.update(Math.random() * 8);           // desync
    cow.timer = 4 + Math.random() * 10;
    return cow;
  });

  function play(cow, name, fade = 0.6) {
    if (cow.state === name) return;
    const next = cow.acts[name].reset().play();
    if (cow.state) cow.acts[cow.state].crossFadeTo(next, fade, false);
    cow.state = name;
  }

  // Mission override (missions.js, METHODS §23): c.goal = { pos: Vector3 | () => Vector3, speed, stop, idle }.
  // The cow walks to the goal at `speed` (walk clip sped up to match, so hooves don't slide) and idles
  // within `stop` metres. Clearing c.goal hands it back to the idle/graze/wander loop above.
  function steer(c, dt) {
    const g = c.goal, p = c.root.position;
    const tgt = typeof g.pos === 'function' ? g.pos() : g.pos;
    const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
    if (dist > g.stop) {
      play(c, 'walk', 0.3);
      let dy = Math.atan2(dx, dz) - c.root.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      c.root.rotation.y += dy * Math.min(1, dt * 2.5);
      const step = g.speed * dt * Math.max(0, Math.cos(dy));
      p.x += Math.sin(c.root.rotation.y) * step; p.z += Math.cos(c.root.rotation.y) * step;
      c.acts.walk.timeScale = g.speed / WALK_SPEED;
    } else {
      play(c, g.idle || 'idle', 0.4);
      c.acts.walk.timeScale = 1;
    }
    if (c.ob) { c.ob.x = p.x; c.ob.z = p.z; }
  }

  /**
   * Hit by a vehicle (METHODS §54): (ux, uz) = the way it is thrown (from the vehicle to the cow), speed in m/s.
   * The cow slides 0.6–2.2 m that way while toppling onto its side — a roll of 1.45 rad about its own forward axis
   * (root.rotation.z; Euler order XYZ applies the roll before the heading), towards the side it was struck
   * from — lies 3–5 s, then rolls back up over 1.1 s and stands a while. Lifted by 0.38·sin(roll) so the barrel
   * of the body rests on the ground rather than in it. A cow already down is left alone.
   */
  function knock(c, ux, uz, speed) {
    if (c.down) return false;
    const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
    const yaw = c.root.rotation.y, lx = ux * Math.cos(yaw) - uz * Math.sin(yaw);   // throw along the cow's own +x (its left)?
    const p = c.root.position;
    c.down = { t: 0, x0: p.x, z0: p.z, ux, uz, slide: THREE.MathUtils.clamp(0.4 + speed * 0.18, 0.6, 2.2),
      side: lx >= 0 ? -1 : 1, lie: 3 + Math.random() * 2 };
    c.target = null;
    play(c, 'idle', 0.15);
    return true;
  }
  function downStep(c, dt) {
    const D = c.down, p = c.root.position, FALL = 0.45, UP = 1.1, ease = (u) => u * u * (3 - 2 * u);
    D.t += dt;
    let roll;
    if (D.t < FALL) {
      const u = D.t / FALL, s = D.slide * (1 - (1 - u) * (1 - u));
      p.x = D.x0 + D.ux * s; p.z = D.z0 + D.uz * s;
      roll = 1.45 * u * u;
    } else if (D.t < FALL + D.lie) {
      const k = D.t - FALL;
      roll = 1.45 + 0.06 * Math.exp(-k * 8) * Math.sin(k * 26);      // a thud and a small rock on landing
    } else if (D.t < FALL + D.lie + UP) {
      roll = 1.45 * (1 - ease((D.t - FALL - D.lie) / UP));
    } else {
      c.down = null; c.root.rotation.z = 0; p.y = 0; c.timer = 4 + Math.random() * 4;
      if (c.ob) { c.ob.x = p.x; c.ob.z = p.z; }
      return;
    }
    c.root.rotation.z = D.side * roll;
    p.y = 0.38 * Math.sin(roll);
    if (c.ob) { c.ob.x = p.x; c.ob.z = p.z; }
  }

  function update(dt) {
    for (const c of cows) {
      if (c.down) { downStep(c, dt); c.mixer.update(dt * 0.3); continue; }
      if (c.goal) { steer(c, dt); c.mixer.update(dt); continue; }
      if (c.acts.walk.timeScale !== 1) { c.acts.walk.timeScale = 1; c.target = null; c.timer = 3; play(c, 'idle'); }
      c.timer -= dt;
      if (c.state === 'walk' && c.target) {
        const p = c.root.position;
        const d = c.target.clone().sub(p); d.y = 0;
        const dist = d.length();
        if (dist < 0.15) { c.target = null; play(c, 'graze'); c.timer = 8 + Math.random() * 10; }
        else {
          const yaw = Math.atan2(d.x, d.z); // model faces +z
          let dy = yaw - c.root.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
          c.root.rotation.y += dy * Math.min(1, dt * 1.2);
          const step = WALK_SPEED * dt * Math.max(0, Math.cos(dy));
          p.x += Math.sin(c.root.rotation.y) * step; p.z += Math.cos(c.root.rotation.y) * step;
          if (c.ob) { c.ob.x = p.x; c.ob.z = p.z; }
        }
      } else if (c.timer <= 0) {
        if (c.spot.wander && Math.random() < 0.6) {
          c.target = new THREE.Vector3(THREE.MathUtils.clamp(c.spot.x + (Math.random() - 0.5) * 3, -2.5, 3), 0,
            c.spot.z + (Math.random() - 0.5) * 16);
          play(c, 'walk');
        } else {
          play(c, c.state === 'graze' ? 'idle' : 'graze');
          c.timer = 6 + Math.random() * 12;
        }
      }
      c.mixer.update(dt);
    }
  }
  /** petted (METHODS §24.8): stop wandering, turn the head towards (x, z) and stand quietly for `secs` */
  function calm(c, x, z, secs = 5) {
    if (c.goal) return;
    c.target = null; c.timer = secs;
    let d = Math.atan2(x - c.root.position.x, z - c.root.position.z) - c.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    c.root.rotation.y += d * 0.35;   // a partial turn towards the player
    play(c, 'idle', 0.4);
  }
  return { cows, update, calm, knock };
}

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
   * Hit by a vehicle (METHODS §54, animated §56): (ux, uz) = the way it is thrown (from the vehicle to the cow),
   * speed in m/s. It slides 0.6–2.2 m that way over 0.6 s while playing 'fall<L|R>' (1.0 s, once: front knees
   * buckle, it rolls onto that flank with the legs flailing, lands with a rock), then 'down<L|R>' (lying on its
   * side breathing hard, paddling, trying to lift its head) for 3–5 s, then 'getup<L|R>' (once: rolls onto
   * its chest with the legs folded, hindquarters up first while kneeling in front, then up in front), then idles.
   * All of the body motion is in the clips (tools/bl_cow.py); here only the slide and the clip timing.
   * L = it lands on its left flank (+x in its own frame), i.e. thrown towards its left. A cow already down is left alone.
   */
  // stage lengths come from the clips themselves (§88): the GLB clips are exported 1.25× longer than authored
  // (24 fps export of 30 fps keys), so fixed seconds cut 'getup' at 80% and the cow popped up into 'idle'
  const clipT = (c, name) => c.acts[name].getClip().duration;
  for (const c of cows) for (const n of ['fallL', 'fallR', 'getupL', 'getupR']) if (c.acts[n]) { c.acts[n].setLoop(THREE.LoopOnce, 1); c.acts[n].clampWhenFinished = true; }
  function knock(c, ux, uz, speed) {
    if (c.down || !c.acts.fallL) return false;
    const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
    const yaw = c.root.rotation.y, lx = ux * Math.cos(yaw) - uz * Math.sin(yaw);   // throw along the cow's own +x (its left)
    const p = c.root.position;
    c.down = { t: 0, x0: p.x, z0: p.z, ux, uz, slide: THREE.MathUtils.clamp(0.4 + speed * 0.18, 0.6, 2.2),
      side: lx >= 0 ? 'L' : 'R', lie: 3 + Math.random() * 2, stage: 'fall' };
    c.down.fallT = clipT(c, 'fall' + c.down.side); c.down.upT = clipT(c, 'getup' + c.down.side);
    c.target = null;
    play(c, 'fall' + c.down.side, 0.1);
    return true;
  }
  function downStep(c, dt) {
    const D = c.down, p = c.root.position;
    D.t += dt;
    const u = Math.min(1, D.t / 0.6), s = D.slide * (1 - (1 - u) * (1 - u));
    p.x = D.x0 + D.ux * s; p.z = D.z0 + D.uz * s;
    if (D.stage === 'fall' && D.t >= D.fallT) { D.stage = 'down'; play(c, 'down' + D.side, 0.25); }
    else if (D.stage === 'down' && D.t >= D.fallT + D.lie) { D.stage = 'getup'; play(c, 'getup' + D.side, 0.3); }
    else if (D.stage === 'getup' && D.t >= D.fallT + D.lie + D.upT) { c.down = null; c.timer = 4 + Math.random() * 4; play(c, 'idle', 0.35); }
    if (c.ob) { c.ob.x = p.x; c.ob.z = p.z; }
  }

  function update(dt) {
    for (const c of cows) {
      if (c.down) { downStep(c, dt); c.mixer.update(dt); continue; }
      if (c.ridden) { c.mixer.update(dt); continue; }   // the player rides it (drive.js, §62): moved from there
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
  /** ridden by the player (§62): walk clip at the riding speed (timeScale = speed / WALK_SPEED, so the hooves
   *  keep pace, up to 4.5× for a trot), idle when standing; release() hands it back to its idle/graze loop */
  function ride(c, speed) {
    const sp = Math.abs(speed);
    if (sp > 0.08) { play(c, 'walk', 0.25); c.acts.walk.timeScale = Math.min(4.5, Math.max(0.5, sp / WALK_SPEED)) * Math.sign(speed); }
    else { play(c, 'idle', 0.35); c.acts.walk.timeScale = 1; }
  }
  function release(c) {
    c.ridden = false; c.target = null; c.timer = 3 + Math.random() * 3; c.acts.walk.timeScale = 1; play(c, 'idle', 0.4);
  }
  return { cows, update, calm, knock, ride, release };
}

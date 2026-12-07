// Heat and the traffic constable (METHODS §25.7).
// Taking a vehicle from its riders raises "heat" (★, max 3); ramming things at speed in a vehicle adds a little.
// With ★ ≥ 1 the constable at the north-end post blows his whistle and follows on his white motorbike.
//   chase   steer towards the player (turn rate capped), speed min(10, 2 + 0.8·distance) so he eases in,
//           x/z kept to the street, circle push-out against vehicles and cows (no ramming, no violence)
//   escape  more than 35 m away, heat drains one ★ per 12 s; at 0 he gives up and rides back
//   caught  within 2.6 m while you are slow (< 4 m/s) or on foot for 1.2 s: a challan (fine ₹150 per ★),
//           you are taken off the vehicle (its owners come back for it) and heat resets
// The tone stays light: a whistle, a ticket, a polite line. He never hits anyone and cannot be stolen from.
import * as THREE from 'three';
import { capsule, capsuleHit } from './collide.js';

const R_VEH = { auto: 1.15, bike: 0.8 };

export function createPolice({ life, drive, rig, hud, game, audio, cattle, layout }) {
  const POST = { x: 3.3, z: layout.zMax - 6, yaw: Math.PI };
  const v = life.addPolice(POST.x, POST.z, POST.yaw);
  let heat = 0, mode = 'post', catchT = 0, msgCd = 0, seen = false, chaseT = 0, chaseD = 99;
  if (!v) return { update() {}, addHeat() {}, reset() {}, get heat() { return 0; }, get mode() { return 'none'; } };

  function setHeat(h) { heat = THREE.MathUtils.clamp(h, 0, 3); hud.setHeat(heat, mode === 'chase'); }
  function addHeat(n, why = '') {
    if (rig.mode !== 'third') return;
    setHeat(heat + n);
    if (heat >= 1 && mode !== 'chase') {
      mode = 'chase'; catchT = 0; seen = false; chaseT = 0;
      audio.sfx('whistle');
      hud.toast(`호루라기! 교통경찰이 쫓아옵니다${why ? ` — ${why}` : ''}`, 2.6);
    }
    hud.setHeat(heat, mode === 'chase');
  }

  // obstacles to steer around: cows and every other vehicle, as circles
  const blockers = () => life.vehicles.filter((o) => o !== v && o !== drive.vehicle).map((o) => ({ x: o.x, z: o.z, r: R_VEH[o.kind] }))
    .concat(cattle ? cattle.cows.map((c) => ({ x: c.root.position.x, z: c.root.position.z, r: 0.9 })) : []);
  function steerTo(tx, tz, maxSpeed, dt) {
    let dx = tx - v.x, dz = tz - v.z;
    const d = Math.hypot(dx, dz);
    // look-ahead avoidance: the nearest circle within 6 m ahead and 1.8 m of the path pushes the aim sideways
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    let best = null;
    for (const o of blockers()) {
      const ox = o.x - v.x, oz = o.z - v.z, ahead = ox * fx + oz * fz, side = ox * fz - oz * fx;
      if (ahead > 0 && ahead < Math.min(6, d) && Math.abs(side) < o.r + 1.0 && (!best || ahead < best.ahead)) best = { ahead, side };
    }
    if (best) {
      const away = best.side > 0 ? -1 : 1, lx = fz * away, lz = -fx * away;   // perpendicular, away from it
      const ax = v.x + fx * best.ahead + lx * 2.2, az = v.z + fz * best.ahead + lz * 2.2;
      if (Math.abs(ax) < 5.4) { dx = ax - v.x; dz = az - v.z; }
      else { dx = v.x + fx * best.ahead - lx * 2.2 - v.x; dz = v.z + fz * best.ahead - lz * 2.2 - v.z; }
    }
    let dy = Math.atan2(dx, dz) - v.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    v.yaw += THREE.MathUtils.clamp(dy, -2.2 * dt, 2.2 * dt);
    const want = Math.min(maxSpeed, 2 + d * 0.8) * Math.max(0.2, Math.cos(dy));
    v.fwd += THREE.MathUtils.clamp(want - v.fwd, -10 * dt, 5 * dt);
    v.x += Math.sin(v.yaw) * v.fwd * dt;
    v.z += Math.cos(v.yaw) * v.fwd * dt;
    v.x = THREE.MathUtils.clamp(v.x, -5.2, 5.8);
    v.z = THREE.MathUtils.clamp(v.z, layout.driveZMin ?? layout.zMin - 25, layout.zMax + 12);
    // push out of other vehicles and cows
    // capsule push-out (collide.js, METHODS §27); he slows a little, never bounces
    const bodies = life.vehicles.filter((o) => o !== v).map((o) => capsule(o.kind, o.x, o.z, o.driven || o.parked ? o.yaw : o.g.rotation.y))
      .concat(cattle ? cattle.cows.map((c) => capsule('cow', c.root.position.x, c.root.position.z, c.root.rotation.y)) : []);
    for (const B of bodies) {
      const h = capsuleHit(capsule('bike', v.x, v.z, v.yaw), B);
      if (h) { v.x += h.nx * h.depth; v.z += h.nz * h.depth; v.fwd *= 0.85; }
    }
    return d;
  }

  function ticket() {
    const fine = 150 * Math.ceil(heat);
    game.money = Math.max(0, game.money - fine); hud.setMoney(game.money);
    hud.toast(`교통경찰: "찰란입니다, 다음엔 조심하세요" 벌금 −₹${fine}`, 3.5);
    audio.sfx('whistle');
    const o = drive.vehicle;
    if (o) { drive.exit(true); life.abandon(o, 1.5); }
    setHeat(0); mode = 'return'; catchT = 0;
  }

  function update(dt) {
    msgCd -= dt;
    const p = rig.player.position;
    if (mode === 'chase') {
      if (rig.mode !== 'third') { setHeat(0); mode = 'return'; return; }
      // far away he rides fast to reach you; heat only drains once he has had you in sight (< 25 m)
      const d = steerTo(p.x, p.z, chaseD > 30 ? 13 : 10, dt);
      chaseD = d;
      if (d < 25) seen = true;
      chaseT += dt;
      if (d > 35 && (seen || chaseT > 45)) setHeat(heat - dt / 12);
      if (heat <= 0) { mode = 'return'; hud.toast('따돌렸어요. 교통경찰이 돌아갑니다', 2.2); hud.setHeat(0, false); return; }
      const slow = !drive.active || drive.speed < 4;
      catchT = d < 2.6 && slow ? catchT + dt : Math.max(0, catchT - dt * 0.5);
      if (d < 6 && msgCd <= 0) { hud.toast('교통경찰: "잠깐! 세우세요!"', 1.4); msgCd = 6; }
      if (catchT > 1.2) ticket();
      hud.setHeat(heat, true);
    } else if (mode === 'return') {
      const d = steerTo(POST.x, POST.z, 7, dt);
      if (d < 0.8) { mode = 'post'; v.x = POST.x; v.z = POST.z; v.yaw = POST.yaw; v.fwd = 0; }
    } else {
      v.fwd = 0;
    }
  }

  return {
    vehicle: v, update, addHeat,
    reset() { setHeat(0); if (mode === 'chase') mode = 'return'; catchT = 0; hud.setHeat(0, false); },
    get heat() { return heat; }, get mode() { return mode; },
  };
}

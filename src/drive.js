// Stealing and driving vehicles (METHODS §23).
// F near an auto-rickshaw or motorbike (parked or moving): with someone aboard, a carjack (§60: brake, step to the driver, haul him out); its riders are pushed off (life.steal ->
// they stand and stare, then walk to the footpath), nearby people stop and look (life.alarm), and the
// player sits in the vehicle playing the 'ride' clip. WASD drives it with a small arcade model:
//   speed  fwd += throttle * accel (S brakes, then reverses slowly), rolling drag, top speed per kind
//   steer  bicycle model: yawRate = fwd * tan(steer) / wheelbase; max steer shrinks with speed
//   world  x clamped between the shop fronts and the kiosks (the railway embankment is beyond them),
//          z clamped to the street; vehicles and cows are circles that push back and kill speed.
// F again (below 3 m/s) parks it where it stands; it stays stealable and keeps blocking traffic.
import * as THREE from 'three';
import { capsule, capsuleHit } from './collide.js';

const SPEC = {
  auto: { label: '오토릭샤', max: 11, rev: 3, accel: 3.4, brake: 8, steer: 0.55, wheelbase: 1.9, seat: [0, 0.22, 0.55] },
  bike: { label: '오토바이', max: 16, rev: 2, accel: 5.0, brake: 10, steer: 0.5, wheelbase: 1.3, seat: [0, 0.14, -0.05] },
};
const X_MIN = -5.2, X_MAX = 5.8;
const _up = new THREE.Vector3(0, 1, 0), _fw = new THREE.Vector3(0, 0, 1);

export function createDriving({ rig, life, cattle, hud, layout, onEvent = () => {} }) {
  let v = null;            // the vehicle being driven
  let last = null;         // the one most recently left (retry brings it back, METHODS §25.3)
  let steer = 0, bumpCd = 0, throttle = 0, horn = false, lean = 0, accS = 0, shakeT = 0;
  const seat = new THREE.Vector3();

  const nearest = () => {
    const p = rig.player.position;
    let best = null, bd = 1e9;
    for (const o of life.vehicles) {
      if (o.driven) continue;
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      const reach = o.kind === 'auto' ? 2.4 : 2.0;
      if (d < reach && d < bd) { bd = d; best = o; }
    }
    return best;
  };

  // carjack (METHODS §60): F next to a vehicle with someone on it no longer teleports you aboard. The vehicle
  // brakes hard (o.held, life.js), you step to the driver's side (0.25 s, the side you came from), play the
  // 'jack' clip facing the seat (1.2 s, scrubbed by rig.jackT 0..1 in main.js), and at its yank (0.66) the driver
  // is thrown out along the pull and falls (life.steal pull); you climb on when the clip ends. Interrupted (you
  // are knocked down, the camera mode changes) it is called off; after the yank the vehicle is left parked.
  const SEAT_Z = { auto: 0.55, bike: -0.05 }, DOOR = { auto: 1.12, bike: 0.74 }, APPROACH = 0.25, CLIP = 1.2, YANK = 0.66;
  let jack = null;
  function startJack(o) {
    const p = rig.player.position, yaw = o.g.rotation.y;
    const side = Math.cos(yaw) * (p.x - o.x) - Math.sin(yaw) * (p.z - o.z) >= 0 ? 1 : -1;
    jack = { o, t: 0, side, x0: p.x, z0: p.z, pulled: false, moving: !o.parked && (o.cur ?? o.speed) > 0.5, hadRiders: o.riders.length };
    o.held = true;
    rig.locked = true; rig.jackT = 0;
  }
  function endJack() {
    const J = jack; jack = null;
    J.o.held = false; rig.jackT = null;
    if (!rig.downInfo) rig.locked = false;
    return J;
  }
  function jackStep(dt) {
    const J = jack, o = J.o, p = rig.player.position;
    if (rig.downInfo || rig.mode !== 'third') {                   // knocked down mid-jack / camera switched
      endJack();
      if (J.pulled) { o.driven = false; o.parked = true; o.fwd = 0; life.abandon(o); }
      return;
    }
    J.t += dt;
    const yaw = o.g.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = J.side * DOOR[o.kind], lz = SEAT_Z[o.kind];
    const tx = o.x + c * lx + s * lz, tz = o.z - s * lx + c * lz;      // beside the driver (vehicle frame → street)
    const sx = o.x + s * lz, sz = o.z + c * lz;                        // the seat
    const u = Math.min(1, J.t / APPROACH), e = u * u * (3 - 2 * u);
    p.x = J.x0 + (tx - J.x0) * e; p.z = J.z0 + (tz - J.z0) * e;      // tracks the spot while the vehicle stops
    rig.player.rotation.y = Math.atan2(sx - p.x, sz - p.z);
    rig.jackT = Math.max(0, J.t - APPROACH) / CLIP;
    if (!J.pulled && rig.jackT >= YANK) {
      J.pulled = true;
      // out of the seat and past you toward the back of the vehicle (you turn as you pull): mostly backward, so
      // the body goes by your side instead of through you; starts beside the seat, 0.35 m behind it
      let ux = c * J.side * 0.55 - s * 0.85, uz = -s * J.side * 0.55 - c * 0.85;
      const n = Math.hypot(ux, uz); ux /= n; uz /= n;
      const plx = lx * 0.6, plz = lz - 0.35;
      life.steal(o, { pull: { x: o.x + c * plx + s * plz, z: o.z - s * plx + c * plz, ux, uz } });
      o.fwd = 0;
      onEvent('jack', { vehicle: o });
    }
    if (rig.jackT >= 1) { endJack(); enter(o, J); }
  }

  function enter(o, J = null) {
    const moving = J ? J.moving : !o.parked && (o.cur ?? o.speed) > 0.5;
    const hadRiders = J ? J.hadRiders : o.riders.length;
    if (!J) life.steal(o);
    o.fwd = Math.min(o.fwd || 0, 3);           // the scuffle slows it down
    v = o; steer = 0;
    rig.drive = o;
    rig.sinceDrag = 99;
    life.alarm(o.x, o.z, 14);
    const what = SPEC[o.kind].label;
    hud.toast(hadRiders ? `${what} 탈취! 사람들이 쳐다봅니다` : `${what}에 올라탔습니다`, 2.2);
    onEvent('steal', { vehicle: o, moving, hadRiders });
  }

  function exit(force = false) {
    if (!v) return;
    if (!force && Math.abs(v.fwd) > 3) { hud.toast('속도를 줄여야 내릴 수 있어요', 1.4); return; }
    const o = v;
    o.driven = false; o.parked = true; o.fwd = 0;
    last = o;
    life.abandon(o);          // its owners may come back for it (METHODS §25.5)
    // step off on the left side of the vehicle (the kerb side in left-hand traffic)
    const side = new THREE.Vector3(o.kind === 'auto' ? 1.1 : 0.8, 0, 0).applyAxisAngle(_up, o.yaw);
    rig.player.position.set(o.x + side.x, 0, o.z + side.z);
    rig.player.position.x = THREE.MathUtils.clamp(rig.player.position.x, -5.5, 10.8);
    rig.player.rotation.y = o.yaw;
    rig.drive = null;
    rig.camYaw = o.yaw + Math.PI;
    life.setThreat(null);
    o.lean = 0; rig.player.rotation.z = 0; lean = 0;
    if (horn) { horn = false; onEvent('horn', { on: false }); }
    v = null;
    onEvent('exit', { vehicle: o });
  }

  // G = horn (held). People in front step aside from a wider circle while it sounds.
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyG' && v) { if (!horn) onEvent('horn', { on: true, kind: v.kind }); horn = true; } });
  window.addEventListener('keyup', (e) => { if (e.code === 'KeyG' && horn) { horn = false; onEvent('horn', { on: false }); } });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || rig.mode !== 'third') return;
    if (jack) return;
    if (v) exit();
    else { const o = nearest(); if (o) (o.riders.length && !o.parked ? startJack(o) : enter(o)); }
  });

  function update(dt) {
    if (jack) jackStep(dt);
    if (v && rig.mode !== 'third') exit(true);  // camera preset / free cam pulls the player out
    if (!v) return;
    const S = SPEC[v.kind], a = rig.axis();
    throttle += ((a.f > 0 ? a.f : 0) - throttle) * Math.min(1, dt * 8);
    // longitudinal
    if (a.f > 0) v.fwd += (v.fwd < 0 ? S.brake : S.accel) * dt;
    else if (a.f < 0) v.fwd -= (v.fwd > 0 ? S.brake : S.accel * 0.6) * dt;
    else v.fwd -= Math.sign(v.fwd) * Math.min(Math.abs(v.fwd), (1.2 + 0.04 * v.fwd * v.fwd) * dt);
    v.fwd = THREE.MathUtils.clamp(v.fwd, -S.rev, S.max);
    // body language (§53): nose dips under braking and lifts pulling away (pitch from the smoothed acceleration),
    // a faint road shake that grows with speed, front wheels turned by the steering angle (fleet.set)
    const acc = (v.fwd - (v._f0 ?? v.fwd)) / Math.max(dt, 1e-3); v._f0 = v.fwd;
    accS += (acc - accS) * Math.min(1, dt * 6);
    shakeT += dt * (6 + Math.abs(v.fwd) * 1.3);
    const rough = 0.004 * Math.min(1, Math.abs(v.fwd) / 6) * (v.kind === 'auto' ? 1 : 0.6);
    v.pitchV = THREE.MathUtils.clamp(-accS * 0.012 * Math.sign(v.fwd || 1), -0.04, 0.06) + rough * Math.sin(shakeT) * Math.sin(shakeT * 0.37);
    // lateral: D = right = yaw decreases (model faces +z, so +yaw turns towards +x = the driver's left)
    const maxSteer = S.steer * (1 - 0.55 * Math.min(1, Math.abs(v.fwd) / S.max));
    steer += (-a.r * maxSteer - steer) * Math.min(1, dt * 6);
    const yawRate = v.fwd * Math.tan(steer) / S.wheelbase;
    v.steerV = steer;
    v.yaw += yawRate * dt;
    // lean (METHODS §24.2): a bike leans into the turn by atan(v·ω/g), capped at 0.42 rad; the auto's body
    // rolls slightly *out* of the turn. Positive yawRate turns left (+x), and a roll of -θ about the
    // forward axis tips the top towards +x, hence the minus sign for the bike.
    const ideal = Math.atan(Math.abs(v.fwd) * yawRate * Math.sign(v.fwd || 1) / 9.8);
    const want = v.kind === 'bike' ? -THREE.MathUtils.clamp(ideal, -0.42, 0.42) : THREE.MathUtils.clamp(ideal, -0.4, 0.4) * 0.15;
    lean += (want - lean) * Math.min(1, dt * 5);
    v.lean = lean;
    v.x += Math.sin(v.yaw) * v.fwd * dt;
    v.z += Math.cos(v.yaw) * v.fwd * dt;
    // world bounds: kerb-to-kiosk corridor and the street's ends
    // Collisions (METHODS §27): capsules along each heading (collide.js), and the impact is only the speed
    // *towards* the obstacle along the contact normal. Sliding along a wall or brushing past a cow keeps
    // nearly all the speed; only a real head-on knock bounces you back and counts as a crash.
    bumpCd -= dt;
    const hx = Math.sin(v.yaw), hz = Math.cos(v.yaw);
    let vx = hx * v.fwd, vz = hz * v.fwd, impact = 0;
    const resolve = (nx, nz, ovx = 0, ovz = 0) => {   // n points from the obstacle to us
      const closing = -((vx - ovx) * nx + (vz - ovz) * nz);
      if (closing <= 0) return;
      const e = closing > 4 ? 0.25 : 0;                // a little bounce only on a hard knock
      vx += nx * closing * (1 + e); vz += nz * closing * (1 + e);
      impact = Math.max(impact, closing);
    };
    // walls: the shop fronts / kiosks (x) and the street's ends (z)
    if (v.x < X_MIN) { v.x = X_MIN; resolve(1, 0); }
    if (v.x > X_MAX) { v.x = X_MAX; resolve(-1, 0); }
    const zLo = layout.driveZMin ?? layout.zMin - 25, zHi = layout.zMax + 12;
    if (v.z < zLo) { v.z = zLo; resolve(0, 1); }
    if (v.z > zHi) { v.z = zHi; resolve(0, -1); }
    // other vehicles and cows
    const me = () => capsule(v.kind, v.x, v.z, v.yaw);
    for (const o of life.vehicles) {
      if (o === v) continue;
      const oy = o.driven || o.parked ? o.yaw : o.g.rotation.y;
      const h = capsuleHit(me(), capsule(o.kind, o.x, o.z, oy));
      if (!h) continue;
      v.x += h.nx * h.depth; v.z += h.nz * h.depth;
      const os = o.driven ? o.fwd : o.parked ? 0 : (o.cur ?? o.speed) * o.dir;
      resolve(h.nx, h.nz, o.driven ? Math.sin(oy) * os : 0, o.driven ? Math.cos(oy) * os : o.parked ? 0 : os);
    }
    if (cattle) for (const c of cattle.cows) {
      const p = c.root.position, h = capsuleHit(me(), capsule('cow', p.x, p.z, c.root.rotation.y));
      if (!h) continue;
      v.x += h.nx * h.depth; v.z += h.nz * h.depth;
      // hitting it faster than 4 m/s (towards it) knocks the cow over, thrown along the push (§54; was 2.5, §61)
      const closing = -(vx * h.nx + vz * h.nz);
      if (closing > 4 && cattle.knock(c, -h.nx, -h.nz, closing)) onEvent('cowhit', { cow: c, speed: closing });
      resolve(h.nx, h.nz);
    }
    if (impact > 0) {
      v.fwd = vx * hx + vz * hz;                       // keep the part of the velocity along the heading
      if (impact > 3 && bumpCd <= 0) { bumpCd = 0.6; hud.hit(); onEvent('crash', { speed: impact }); }
    }
    const reach = horn ? 4 : 2;      // the horn clears a longer stretch ahead
    life.setThreat(Math.abs(v.fwd) > 1 || horn ? { x: v.x + Math.sin(v.yaw) * reach, z: v.z + Math.cos(v.yaw) * reach, r: (horn ? 3.6 : 2.2) + Math.abs(v.fwd) * 0.15 } : null);
    // player rides in the seat (same offsets as the crowd riders in life.js), tilted with the lean
    seat.set(...S.seat).applyAxisAngle(_fw, lean).applyAxisAngle(_up, v.yaw);
    rig.player.position.set(v.x + seat.x, seat.y, v.z + seat.z);
    rig.player.rotation.set(0, v.yaw, lean);
  }

  return {
    update,
    exit,
    get active() { return !!v; },
    get vehicle() { return v; },
    get jacking() { return !!jack; },
    get last() { return last; },
    get kind() { return v ? v.kind : null; },
    get speed() { return v ? Math.abs(v.fwd) : 0; },
    get throttle() { return v ? throttle : 0; },
    get horn() { return horn; },
    get max() { return v ? SPEC[v.kind].max : 1; },
    /** the vehicle F would take right now (minimap highlight) */
    nearest: () => (v || jack || rig.mode !== 'third' ? null : nearest()),
    /** hint line for the HUD */
    hint() {
      if (v) return `W/S 가속·브레이크 · A/D 조향 · G 경적 · F 내리기 · ${Math.round(Math.abs(v.fwd) * 3.6)} km/h`;
      if (jack) return null;
      const o = rig.mode === 'third' ? nearest() : null;
      return o ? `F: ${SPEC[o.kind].label} ${o.riders.length ? '훔쳐 타기' : '타기'}` : null;
    },
  };
}

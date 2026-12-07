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
import { groundAt, RIVER } from './world.js';

const SPEC = {
  auto: { label: '오토릭샤', max: 11, rev: 3, accel: 3.4, brake: 8, steer: 0.55, wheelbase: 1.9, seat: [0, 0.22, 0.55] },
  bike: { label: '오토바이', max: 16, rev: 2, accel: 5.0, brake: 10, steer: 0.5, wheelbase: 1.3, seat: [0, 0.14, -0.05] },
  // a cow (§62): walk 1.3 m/s (Shift: a trot, 2.6), turns on the spot, backs up slowly
  cow: { label: '소', max: 2.6, walk: 1.3, rev: 0.5, turn: 1.5 },
};
const X_MIN = -5.2, X_MAX = 5.8;
const COW_SEAT = -0.19;   // player root below the cow's spine0 bone: the saddle clip's hip joints 0.12 m above its back surface (§62, §63)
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
      if (o.driven && !(o.police && o.stealable)) continue;   // the constable's bike when he lets it be (§62)
      if (o.drowned) continue;                                  // on the riverbed (§68)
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

  // ---- riding a cow (METHODS §62). F next to a cow (within 1.6 m; not lying down, not on a mission) when no
  // vehicle is in reach: you climb onto its back. It is driven like a slow vehicle through the same `v` (so the
  // chase camera, HUD, police and traffic all see "the player is riding something"): v = { cow, kind: 'cow', x, z,
  // yaw, fwd }. W walks, Shift trots, S backs up, A/D turn it (on the spot too). The cow's root follows v; cattle
  // plays its walk clip at the matching rate (cattle.ride). You sit on its back bone (spine0, so you rock with its
  // stride) in the 'saddle' clip. F gets you off beside it; knocked over by traffic, it throws you off.
  const nearestCow = () => {
    if (!cattle) return null;
    const p = rig.player.position;
    let best = null, bd = 1.6;
    for (const c of cattle.cows) {
      if (c.down || c.goal || c.ridden) continue;
      const d = Math.hypot(c.root.position.x - p.x, c.root.position.z - p.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  };
  function mountCow(c) {
    const r = c.root;
    v = { cow: c, kind: 'cow', x: r.position.x, z: r.position.z, yaw: r.rotation.y, fwd: 0, riders: [] };
    c.ridden = true; c.target = null;
    rig.drive = v; rig.sinceDrag = 99; steer = 0;
    hud.toast('소에 올라탔습니다 — W 걷기 · Shift 빨리 · A/D 방향', 2.4);
    onEvent('mount', { cow: c });
  }
  const _sp = new THREE.Vector3();
  function cowUpdate(dt) {
    const S = SPEC.cow, c = v.cow, a = rig.axis();
    if (c.down) { exit(true); return; }                      // knocked over under you: thrown off
    const want = a.f > 0 ? (a.fast ? S.max : S.walk) : a.f < 0 ? -S.rev : 0;
    v.fwd += THREE.MathUtils.clamp(want - v.fwd, -2.5 * dt, 1.2 * dt);
    v.yaw += -a.r * S.turn * (0.45 + 0.55 * Math.min(1, Math.abs(v.fwd) / S.walk)) * dt;
    v.x += Math.sin(v.yaw) * v.fwd * dt; v.z += Math.cos(v.yaw) * v.fwd * dt;
    const zLo = layout.driveZMin ?? layout.zMin - 25, zHi = layout.northEnd - 1.2;   // the hill foot (§71)
    v.x = THREE.MathUtils.clamp(v.x, X_MIN, X_MAX); v.z = THREE.MathUtils.clamp(v.z, zLo, zHi);
    // bodies: vehicles and the other cows push it back (capsules, as for vehicles) and stop it
    const me = () => capsule('cow', v.x, v.z, v.yaw);
    for (const o of life.vehicles) {
      const h = capsuleHit(me(), capsule(o.kind, o.x, o.z, o.driven || o.parked ? o.yaw : o.g.rotation.y));
      if (h) { v.x += h.nx * h.depth; v.z += h.nz * h.depth; v.fwd *= 0.5; }
    }
    for (const o of cattle.cows) {
      if (o === c) continue;
      const h = capsuleHit(me(), capsule('cow', o.root.position.x, o.root.position.z, o.root.rotation.y));
      if (h) { v.x += h.nx * h.depth; v.z += h.nz * h.depth; v.fwd *= 0.5; }
    }
    c.root.position.set(v.x, 0, v.z); c.root.rotation.y = v.yaw;
    if (c.ob) { c.ob.x = v.x; c.ob.z = v.z; }
    cattle.ride(c, v.fwd);
    life.setThreat(threatOf(0.45, 0.3, false));   // a ridden cow: people step out of her way too (§70)
    // on its back: the spine bone after this frame's pose would be a frame late; last frame's is close enough
    const b = c.spine || (c.spine = c.root.getObjectByName('spine0'));
    if (b) c.root.parent.worldToLocal(b.getWorldPosition(_sp)); else _sp.set(v.x, 0.93, v.z);   // street-group coords
    rig.player.position.set(_sp.x, _sp.y + COW_SEAT, _sp.z);
    rig.player.rotation.set(0, v.yaw, 0);
  }
  function dismountCow(o) {
    const c = o.cow;
    if (c.down) c.ridden = false; else cattle.release(c);    // knocked over: leave its fall clip alone
    const sx = Math.cos(o.yaw) * 0.95, sz = -Math.sin(o.yaw) * 0.95;    // off on its left side
    rig.player.position.set(o.x + sx, 0, o.z + sz); rig.pushOut(rig.player.position);
    rig.player.rotation.set(0, o.yaw, 0);
    rig.drive = null; rig.camYaw = o.yaw + Math.PI;
    life.setThreat(null);
    v = null;
    onEvent('exit', { vehicle: o });
  }

  function enter(o, J = null) {
    // a dropped bike (§72): you haul it up as you get on — the ride's own lean starts from where it lies and eases
    // back upright (about 0.6 s), its side lifted off the ground meanwhile (righting, below)
    let up = 0;
    if (o.fallen) { up = o.lean; o.fallen = false; o.raising = false; o.righting = true; o.pitchV = 0; hud.toast('오토바이를 일으켜 세웁니다', 1.2); }
    const moving = J ? J.moving : !o.parked && (o.cur ?? o.speed) > 0.5;
    const hadRiders = J ? J.hadRiders : o.riders.length;
    if (!J) life.steal(o);
    o.fwd = Math.min(o.fwd || 0, 3);           // the scuffle slows it down
    v = o; steer = 0;
    if (up) lean = up;
    rig.drive = o;
    rig.sinceDrag = 99;
    life.alarm(o.x, o.z, 14);
    const what = o.police ? '경찰 오토바이' : SPEC[o.kind].label;
    hud.toast(hadRiders ? `${what} 탈취! 사람들이 쳐다봅니다` : `${what}에 올라탔습니다`, 2.2);
    onEvent('steal', { vehicle: o, moving, hadRiders });
  }

  function exit(force = false) {
    if (!v) return;
    if (v.kind === 'cow') { dismountCow(v); return; }
    if (!force && Math.abs(v.fwd) > 3 && !((v.y || 0) < -0.05)) { bail(); return; }   // jumping off at speed (§72); wading: just step off
    const o = v;
    o.driven = false; o.parked = true; o.fwd = 0;
    last = o;
    if (!o.drowned) life.abandon(o);          // its owners may come back for it (METHODS §25.5)
    // step off on the left side of the vehicle (the kerb side in left-hand traffic); in the river (§68) at the
    // height you were sitting, so river.js lets you drop into the water and swim
    const side = new THREE.Vector3(o.kind === 'auto' ? 1.1 : 0.8, 0, 0).applyAxisAngle(_up, o.yaw);
    rig.player.position.set(o.x + side.x, o.drowned ? Math.max(RIVER.water - 0.6, (o.y || 0) + 0.4) : (o.y || 0), o.z + side.z);
    rig.player.position.x = THREE.MathUtils.clamp(rig.player.position.x, -5.5, 10.8);
    rig.player.rotation.y = o.yaw;
    rig.drive = null;
    rig.camYaw = o.yaw + Math.PI;
    life.setThreat(null);
    o.lean = 0; o.righting = false; o.lift = 0; rig.player.rotation.z = 0; lean = 0;
    if (horn) { horn = false; onEvent('horn', { on: false }); }
    v = null;
    onEvent('exit', { vehicle: o });
  }

  /** what people in front react to (§70, life.js evade): where the vehicle is, which way it is going (reversing
   *  flips the heading), how fast, its half width, and whether the horn is sounding. Null when it is creeping
   *  along under `minSpeed` without the horn. */
  function threatOf(half, minSpeed, hornOn) {
    const sp = Math.abs(v.fwd);
    if (sp < minSpeed && !hornOn) return null;
    const sg = v.fwd < 0 ? -1 : 1;
    return { x: v.x, z: v.z, hx: Math.sin(v.yaw) * sg, hz: Math.cos(v.yaw) * sg, speed: sp, half, horn: hornOn };
  }

  // ---- jumping off at speed (§72). F above 3 m/s used to be refused ("slow down first"). Now you bail out: the
  // rider is thrown along the way the vehicle was going and tumbles (main.js, 'bail'), and the vehicle carries on
  // without you. A motorbike goes down on the side it was leaning to (or a random side) over 0.35 s and slides on
  // its side, scraping (5.5 m/s² once down), spinning a little round itself, along the line it was travelling;
  // an auto rolls on upright, braking at 3 m/s². Either stops dead against the street's edges, another vehicle or
  // a cow. While it moves it stays `driven` (unmanned), so walkers in its way are knocked down as by any vehicle;
  // stopped, it is parked where it lies; a fallen bike stays down until somebody stands it up (life.raise).
  const wrecks = new Set();
  function bail() {
    const o = v, sg = Math.sign(o.fwd) || 1, sp = Math.abs(o.fwd);
    const side = o.kind === 'bike' ? (Math.abs(lean) > 0.05 ? Math.sign(lean) : (Math.random() < 0.5 ? -1 : 1)) : 0;
    const hx = Math.sin(o.yaw) * sg, hz = Math.cos(o.yaw) * sg;
    o.wreck = { t: 0, vx: hx * sp, vz: hz * sp, side, spin: side * 0.9 * Math.min(1, sp / 10), sg, hit: false };
    o.unmanned = true; o.righting = false; o.lift = 0;
    wrecks.add(o);
    last = o;
    if (horn) { horn = false; onEvent('horn', { on: false }); }
    life.setThreat(null);
    v = null; rig.drive = null; lean = 0;
    rig.player.rotation.z = 0;
    // thrown off the side away from the way the bike goes down (a bike), a little to the left off an auto
    const lx = Math.cos(o.yaw), lz = -Math.sin(o.yaw), off = o.kind === 'bike' ? -side * 0.25 : 0.35;
    let ux = hx + lx * off, uz = hz + lz * off; const n = Math.hypot(ux, uz); ux /= n; uz /= n;
    onEvent('bail', { vehicle: o, speed: sp, ux, uz });
  }
  function wreckStep(dt) {
    for (const o of wrecks) {
      const W = o.wreck; W.t += dt;
      let sp = Math.hypot(W.vx, W.vz);
      if (o.kind === 'bike') {
        const down = Math.min(1, W.t / 0.35);
        o.lean = W.side * 1.45 * down * down;                    // falls over (accelerating, like a topple)
        o.y = 0.3 * Math.sin(Math.abs(o.lean));                    // its side, not its centre line, on the ground
        if (down >= 1 && !W.hit) { W.hit = true; onEvent('bikedown', { x: o.x, z: o.z, speed: sp }); }
        W.spin *= Math.exp(-dt * 1.2);
        o.yaw += W.spin * dt;
      }
      const dec = o.kind === 'bike' ? (W.t < 0.35 ? 2 : 5.5) : 3;
      const ns = Math.max(0, sp - dec * dt);
      if (sp > 0) { W.vx *= ns / sp; W.vz *= ns / sp; }
      sp = ns;
      o.x += W.vx * dt; o.z += W.vz * dt;
      if (o.kind === 'bike' && W.hit && sp > 1.5 && Math.random() < dt * 14) onEvent('scrape', { x: o.x, z: o.z });
      // the wheels turn with the ground speed along the heading; runOver (life.js) reads fwd too
      o.fwd = (W.vx * Math.sin(o.yaw) + W.vz * Math.cos(o.yaw));
      // stops dead against the street edges, a vehicle or a cow
      let stop = false;
      const zHi = layout.northEnd - 1.2, zLo = RIVER.south + 3;
      if (o.x < X_MIN || o.x > X_MAX) { o.x = THREE.MathUtils.clamp(o.x, X_MIN, X_MAX); stop = true; }
      if (o.z > zHi || o.z < zLo) { o.z = THREE.MathUtils.clamp(o.z, zLo, zHi); stop = true; }
      for (const q of life.vehicles) {
        if (q === o) continue;
        const h = capsuleHit(capsule(o.kind, o.x, o.z, o.yaw), capsule(q.kind, q.x, q.z, q.driven || q.parked ? q.yaw : q.g.rotation.y));
        if (h) { o.x += h.nx * h.depth; o.z += h.nz * h.depth; stop = true; }
      }
      if (cattle) for (const c of cattle.cows) {
        const h = capsuleHit(capsule(o.kind, o.x, o.z, o.yaw), capsule('cow', c.root.position.x, c.root.position.z, c.root.rotation.y));
        if (h) { o.x += h.nx * h.depth; o.z += h.nz * h.depth; stop = true; }
      }
      if (stop && sp > 2) onEvent('crash', { speed: 0 });            // the thud of it, no damage to anyone
      if (groundAt(o.x, o.z) < -0.05) stop = true;                    // the ghat edge: it stays on the plaza
      if (stop) { W.vx = W.vz = 0; sp = 0; }
      if (sp < 0.05 && (o.kind !== 'bike' || W.t > 0.35)) {
        wrecks.delete(o); o.wreck = null; o.unmanned = false;
        o.driven = false; o.parked = true; o.fwd = 0;
        if (o.kind === 'bike') o.fallen = true;                       // lies there until somebody stands it up
        else { o.lean = 0; o.y = 0; }
        if (!o.drowned) life.abandon(o);
      }
    }
  }

  // ---- into the river (§68). Vehicles used to stop dead on the ghat plaza (driveZMin). Now the street runs on
  // down the steps: the vehicle keeps its own height v.y on groundAt (the same steps / riverbed the walker uses),
  // falls under gravity where the ground drops away faster than it rolls (off a step edge at speed: a short jump),
  // and climbs a step of up to 0.3 m. In the water the drag grows with depth; once the water is over the
  // floorboards (DROWN: auto 0.6 m, bike 0.5 m) the engine dies, you are tipped out to swim (river.js takes over)
  // and the vehicle sinks nose first to the bed, where it stays: not stealable, never reclaimed by its owners.
  const DROWN = { auto: 0.6, bike: 0.5 };
  const sinking = new Set();
  function waterStep(dt) {
    const g = groundAt(v.x, v.z);
    v.y = v.y || 0; v.vy = v.vy || 0;
    if (g > v.y + 0.3 && v.y > g - 3) {                // a step too high to climb: bounce off it like a kerb
      v.x -= Math.sin(v.yaw) * v.fwd * dt * 1.5; v.z -= Math.cos(v.yaw) * v.fwd * dt * 1.5; v.fwd *= -0.2;
    }
    const g2 = groundAt(v.x, v.z), wasDry = v.y > RIVER.water - 0.05;
    if (v.y > g2 + 0.02 || v.vy > 0) {                 // airborne: off the edge of a step
      v.vy -= 9.8 * dt; v.y += v.vy * dt;
      if (v.y <= g2) { if (v.vy < -3) onEvent('land', { speed: -v.vy }); v.y = g2; v.vy = 0; }
    } else { v.y = g2; v.vy = 0; }
    const depth = RIVER.water - v.y;
    if (depth <= 0) return false;
    if (wasDry && v.y <= RIVER.water - 0.05) {         // hit the water: a splash that grows with speed and drop
      const k = Math.min(1.6, 0.4 + Math.abs(v.fwd) * 0.08 + Math.max(0, -v.vy) * 0.12);
      v.fwd *= Math.abs(v.fwd) > 4 ? 0.45 : 0.8;
      onEvent('splash', { x: v.x, z: v.z, k });
    }
    v.fwd *= Math.exp(-dt * depth * 2.2);              // wading: the deeper, the harder it pushes back
    if (Math.abs(v.fwd) > 1.5 && Math.random() < dt * 6) onEvent('wake', { x: v.x, z: v.z });
    if (depth < DROWN[v.kind]) return false;
    // swamped
    const o = v;
    o.drowned = true; o.fwd = 0; o.sinkV = 0; o.sinkT = 0;
    for (const r of [...o.riders]) if (r.walker) life.release(o, r.walker, o.x + 1, o.z);
    exit(true);
    o.stealable = false;
    sinking.add(o); drowned.push(o);
    hud.toast(o.kind === 'auto' ? '오토릭샤가 물에 잠겼어요 — 헤엄쳐 나가세요' : '오토바이가 물에 잠겼어요 — 헤엄쳐 나가세요', 2.6);
    onEvent('drown', { vehicle: o });
    return true;
  }
  /** swamped vehicles settle to the riverbed nose first, letting out bubbles for a while */
  function sinkStep(dt) {
    for (const o of sinking) {
      if (!o.drowned) { sinking.delete(o); continue; }              // fished out (police.js) or a retry (missions.js)
      o.sinkT += dt;
      const bed = groundAt(o.x, o.z) - 0.15;
      o.sinkV = Math.min(0.9, o.sinkV + dt * 0.6);
      o.y = Math.max(bed, o.y - o.sinkV * dt);
      o.x += RIVER.flow * 0.3 * Math.max(0, 1 - o.sinkT / 4) * dt;   // drifts a little with the current at first
      o.pitchV = Math.min(0.28, (o.pitchV || 0) + dt * 0.12);        // nose down
      o.lean = Math.sin(o.sinkT * 0.8) * 0.06 * Math.max(0, 1 - o.sinkT / 5);
      if (o.sinkT < 6 && Math.random() < dt * (10 - o.sinkT * 1.5)) onEvent('bubble', { x: o.x, y: Math.min(RIVER.water - 0.1, o.y + 0.6), z: o.z });
      if (o.y <= bed && o.sinkT > 6) sinking.delete(o);
    }
  }

  // G = horn (held). People in front step aside from a wider circle while it sounds.
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyG' && v && v.kind !== 'cow') { if (!horn) onEvent('horn', { on: true, kind: v.kind }); horn = true; } });
  window.addEventListener('keyup', (e) => { if (e.code === 'KeyG' && horn) { horn = false; onEvent('horn', { on: false }); } });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || rig.mode !== 'third') return;
    if (jack) return;
    if (v) exit();
    else if (!rig.locked) {
      const o = nearest();
      if (o) (o.riders.length && (!o.parked || o.police) ? startJack(o) : enter(o));
      else { const c = nearestCow(); if (c) mountCow(c); }
    }
  });

  // a swimmer can't pass through a sunken vehicle whose roof is near the surface: pushed out sideways (§68)
  const drowned = [];
  function solidWrecks() {
    if (v) return;
    const p = rig.player.position;
    for (const o of drowned) {
      if (!o.drowned || p.y > (o.y || 0) + (o.kind === 'auto' ? 1.9 : 1.1)) continue;     // fished out / over the roof
      const h = capsuleHit({ ax: p.x, az: p.z, bx: p.x, bz: p.z, r: 0.35 }, capsule(o.kind, o.x, o.z, o.yaw));
      if (h) { p.x += h.nx * h.depth; p.z += h.nz * h.depth; }
    }
  }

  function update(dt) {
    if (wrecks.size) wreckStep(dt);
    if (sinking.size) sinkStep(dt);
    if (drowned.length) solidWrecks();
    if (jack) jackStep(dt);
    if (v && rig.mode !== 'third') exit(true);  // camera preset / free cam pulls the player out
    if (!v) return;
    if (v.kind === 'cow') { cowUpdate(dt); return; }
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
    if (v.righting) {                                     // standing a dropped bike up (§72): lift its side with the lean
      const k = (Math.sin(Math.abs(lean)) - Math.sin(0.42)) / (1 - Math.sin(0.42));
      if (k <= 0) { v.righting = false; v.lift = 0; } else v.lift = 0.3 * k;
    }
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
    const zLo = RIVER.south + 3, zHi = layout.northEnd - 1.5;   // §68: on past the plaza, down the ghat, into the river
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
    if (waterStep(dt)) return;       // swamped: you are out and swimming (§68)
    life.setThreat(threatOf(v.kind === 'auto' ? 0.75 : 0.45, 1, horn));
    // player rides in the seat (same offsets as the crowd riders in life.js), tilted with the lean
    seat.set(...S.seat).applyAxisAngle(_fw, lean).applyAxisAngle(_up, v.yaw);
    rig.player.position.set(v.x + seat.x, seat.y + (v.y || 0), v.z + seat.z);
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
      if (v && v.kind === 'cow') return 'W 걷기 · Shift 빨리 · S 뒤로 · A/D 방향 · F 내리기';
      if (v) return `W/S 가속·브레이크 · A/D 조향 · G 경적 · F 내리기 · ${Math.round(Math.abs(v.fwd) * 3.6)} km/h`;
      if (jack) return null;
      const o = rig.mode === 'third' ? nearest() : null;
      if (o) return `F: ${o.police ? '경찰 오토바이' : SPEC[o.kind].label} ${o.riders.length ? '훔쳐 타기' : '타기'}`;
      return rig.mode === 'third' && !rig.locked && nearestCow() ? 'F: 소 타기' : null;
    },
  };
}

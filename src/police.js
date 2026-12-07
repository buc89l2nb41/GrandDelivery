// Heat and the traffic constable (METHODS §25.7, §40).
// Hitting people, taking a vehicle from its riders or ramming things raises "heat" (★, max 3).
// With ★ ≥ 1 the constable at the north-end post blows his whistle and follows on his white motorbike.
//   chase   steer towards the player (turn rate capped), speed min(10, 2 + 0.8·distance) so he eases in,
//           x/z kept to the street, circle push-out against vehicles and cows
//   escape  more than 35 m away, heat drains one ★ per 12 s; at 0 he gives up and rides back
//   arrest  (§40) within 4 m while you are slow (< 4 m/s) or on foot: he pulls you off any vehicle, gets off his
//           bike and comes at you with his lathi (baton). A blow every 0.62 s (6–8 damage); every fourth one knocks
//           you flat for 1.8 s, then he goes on. There is no fine (§42): he beats you until you pay him (E) or die
//           (hospital, respawn.)
//           Hitting back: he takes 8 points of punches (a jab 1, the combo hook 2) before he goes down (each one +0.5★, flooring him +1★); he gets up
//           after 6 s angrier. Running further than 30 m sends him back to his bike to chase again.
//   settle  (§40) E within 3 m of him on foot (or his bike) while he is after you: hand over ₹200 per ★ and he
//           lets it go. Not enough money: he keeps going. It is the only way to end an arrest short of dying or
//           out-running him.
import * as THREE from 'three';
import { RIVER } from './world.js';
const LAYOUT_PLAZA = RIVER.plaza - 1.5;   // where a drowned bike is put back (§68)
import { capsule, capsuleHit } from './collide.js';
import { makeLathi, aimCane } from './baton.js';
import { groundAt } from './world.js';

const R_VEH = { auto: 1.15, bike: 0.8 };
// the punch clip jabs the right hand at phase 0.25 and the left at 0.75 (tools/anim_gait.py pose_punch): only the
// right one, the hand with the lathi, lands a blow; the left jab is just a shove of the guard
const HIT_PH = [0.25];
const DOWN = 2.6;                                    // seconds you lie on the ground after every fourth blow
// the cane in the right-hand bone's frame (bone +y runs wrist → fingers, +x out of the back of the hand, +z
// toward the thumb): held through the palm. REST points it up over the shoulder (guard, and slung back while he
// runs); STRIKE snaps the wrist so it chops forward-down along the jab. Picked by eye in the pane (§41).
const GRIP = { pos: [0, 0.085, 0.02], rest: new THREE.Vector3(0.7, 0.15, 0.7).normalize(), strike: new THREE.Vector3(-0.35, 0.88, 0.3).normalize() };
const _Y = new THREE.Vector3(0, 1, 0), _hp = new THREE.Vector3(), _hs = new THREE.Vector3(), _hq = new THREE.Quaternion(), _cq = new THREE.Quaternion();

export function createPolice({ life, drive, rig, hud, game, audio, cattle, layout, world, blood = null, onHit = () => {} }) {
  const POST = { x: 3.3, z: layout.zMax - 6, yaw: Math.PI };
  const v = life.addPolice(POST.x, POST.z, POST.yaw);
  let heat = 0, mode = 'post', catchT = 0, msgCd = 0, seen = false, chaseT = 0, chaseD = 99;
  if (!v) return { update() {}, addHeat() {}, reset() {}, footTarget() { return null; }, hurtCop() { return 'stagger'; }, bribeHint() { return null; }, bribe() { return false; }, lathiNear() { return false; }, takeLathi() { return false; }, get heat() { return 0; }, get mode() { return 'none'; } };
  const rider = v.riders[0];

  // the constable on foot: drawn with the rider's own crowd instance while he is off the bike
  const cop = { V: rider.V, idx: rider.idx, pos: new THREE.Vector3(), yaw: 0, scale: 1, phase: 0, hp: 8, state: 'off', t: 0, ph: 0, strikes: 0, stag: null, down: false, hidden: false, busy: false, police: true };
  let onFoot = false, playerDown = 0;
  // the lathi: a 0.8 m cane in his right hand, swung from over the shoulder down through the blow
  // §41: it hangs off a "hand" node that copies the right-hand bone of his instanced body every frame (crowd.js
  // socket()), so it moves with the baked punch / run clips exactly. The cane runs along the fist's grip axis,
  // 0.12 m of butt below the fist and 0.68 m above it.
  const hand = new THREE.Object3D(); hand.matrixAutoUpdate = false; hand.visible = false;
  const baton = makeLathi();
  baton.position.set(...GRIP.pos); baton.quaternion.setFromUnitVectors(_Y, GRIP.rest);
  hand.add(baton);
  if (world) world.add(hand);
  // §76: floored by your fists he drops the lathi; it lies where it fell (`dropped`) for you to take (E, main.js)
  // or for him to pick up again when he is back on his feet. Without it he fights with his fists ('punch' clip,
  // both jabs land, 3–4 damage, he does not knock you down). Back on his bike he has a spare.
  let armed = true, dropped = null;
  function dropLathi(ux, uz) {
    armed = false;
    const m = makeLathi();
    const x = cop.pos.x + ux * 0.7 + uz * 0.3, z = cop.pos.z + uz * 0.7 - ux * 0.3;
    m.position.set(x, groundAt(x, z) + 0.02, z);
    m.rotation.set(0, Math.random() * Math.PI * 2, Math.PI / 2, 'YXZ');   // lying flat
    if (world) world.add(m);
    dropped = { mesh: m, x, z };
    hud.toast('경찰이 곤봉을 떨어뜨렸어요 — 가까이 가서 E로 주울 수 있어요', 2.4);
  }
  function removeDropped() { if (dropped) { dropped.mesh.removeFromParent(); dropped = null; } }

  function setHeat(h) { heat = THREE.MathUtils.clamp(h, 0, 3); hud.setHeat(heat, mode === 'chase' || mode === 'arrest'); }
  function addHeat(n, why = '') {
    if (rig.mode !== 'third') return;
    setHeat(heat + n);
    if (heat >= 1 && mode !== 'chase' && mode !== 'arrest') {
      mode = 'chase'; catchT = 0; seen = false; chaseT = 0;
      audio.sfx('whistle');
      hud.toast(`호루라기! 교통경찰이 쫓아옵니다${why ? ` — ${why}` : ''}`, 2.6);
    }
    hud.setHeat(heat, mode === 'chase' || mode === 'arrest');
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
    v.z = THREE.MathUtils.clamp(v.z, layout.driveZMin ?? layout.zMin - 25, layout.northEnd - 1.5);
    // capsule push-out (collide.js, METHODS §27); he slows a little, never bounces
    const bodies = life.vehicles.filter((o) => o !== v).map((o) => capsule(o.kind, o.x, o.z, o.driven || o.parked ? o.yaw : o.g.rotation.y))
      .concat(cattle ? cattle.cows.map((c) => capsule('cow', c.root.position.x, c.root.position.z, c.root.rotation.y)) : []);
    for (const B of bodies) {
      const h = capsuleHit(capsule('bike', v.x, v.z, v.yaw), B);
      if (h) { v.x += h.nx * h.depth; v.z += h.nz * h.depth; v.fwd *= 0.85; }
    }
    return d;
  }

  // ---- on foot (§40)
  function dismount() {
    onFoot = true; v.fwd = 0; v.riders = [];
    const sx = Math.cos(v.yaw), sz = -Math.sin(v.yaw);           // his right side of the bike
    cop.pos.set(v.x - sx * 0.7, 0, v.z - sz * 0.7);
    cop.yaw = v.yaw; cop.state = 'off'; cop.t = 0; cop.ph = 0; cop.strikes = 0; cop.stag = null; cop.down = false; cop.hp = 8;
    hand.visible = true;
  }
  function mount() {
    armed = true;                                                   // a spare lathi on the bike (§76)
    onFoot = false; v.riders = [rider]; hand.visible = false; cop.down = false; cop.stag = null;
  }
  // ---- his bike stolen (§62). drive.js may take it while he is off it (on foot), or haul him off it while it is
  // standing still (the carjack, §60; life.steal calls v.onSteal). Hauled off, he is thrown down along the pull
  // and gets up 3 s later; either way the heat goes up and he comes after you on foot (no bike to chase with).
  // Out of reach (> 30 m) he waits and the heat drains; once you leave the bike he walks (runs, if far) back to
  // it, gets on and rides back to his post.
  const stolen = () => drive.vehicle === v;
  v.onSteal = (pull) => {
    if (!onFoot) dismount();
    if (pull) {
      cop.pos.set(pull.x, 0, pull.z);
      cop.down = true; cop.state = 'down'; cop.t = 0; cop.getup = 3; hand.visible = false;
      cop.fall = { ux: pull.ux, uz: pull.uz, x0: pull.x, z0: pull.z, slide: 1.3 };
    }
    if (playerDown > 0) { playerDown = 0; release(); }
    if (mode === 'arrest') mode = 'chase';
    addHeat(pull ? 1.5 : 1, '경찰 오토바이를 훔쳤어요');
  };
  function release() {                                              // the player gets back up / is let go
    if (playerDown > 0) { playerDown = 0; }
    rig.downTilt = 0; rig.locked = false; rig.downInfo = null;
  }
  function done(msg) {                                              // the matter is closed: he goes back
    setHeat(0); hud.setHeat(0, false);
    if (msg) hud.toast(msg, 3.2);
    if (onFoot) { cop.state = 'back'; cop.t = 0; }
    mode = 'return'; catchT = 0;
  }
  function arrest() {
    const o = drive.vehicle;
    if (o) { drive.exit(true); life.abandon(o, 1.5); }
    mode = 'arrest'; dismount();
    hud.toast('교통경찰: "꼼짝 마!" — 곤봉을 꺼냅니다 (E: 돈 주고 무마)', 2.6);
  }

  /** the player punches him (melee.js) */
  function hurtCop(ax, az, dmg) {
    if (!onFoot || cop.down) return 'block';
    cop.hp -= dmg;
    addHeat(0.5);
    const d = Math.hypot(cop.pos.x - ax, cop.pos.z - az) || 1;
    if (cop.hp <= 0) {
      cop.down = true; cop.state = 'down'; cop.t = 0; hand.visible = false;
      cop.fall = { ux: (cop.pos.x - ax) / d, uz: (cop.pos.z - az) / d, x0: cop.pos.x, z0: cop.pos.z };
      if (armed) dropLathi(cop.fall.ux, cop.fall.uz);
      addHeat(1); hud.toast('경찰을 쓰러뜨렸습니다 — 수배 상승!', 2);
      return 'down';
    }
    cop.stag = { t: 0, ux: (cop.pos.x - ax) / d, uz: (cop.pos.z - az) / d, x0: cop.pos.x, z0: cop.pos.z, dist: dmg > 1 ? 0.45 : 0.22 };
    return 'stagger';
  }

  function drawCop(clip, phase, tilt = 0) {
    // in the river (§77): his feet on the floor there (the ghat steps, the riverbed when wading), and out of his
    // depth he swims — the walk / run becomes the swim stroke tipped forward, standing still is treading water
    const W = life.wadeAt(cop.pos.x, cop.pos.z);
    cop.pos.y = W.swim ? W.y + 0.04 * Math.sin(cop.t * 3) : W.y;
    if (W.swim && !cop.down) {
      if (W.swim && !cop.swam) life.hooks.splash(cop);
      if (clip === 'walk' || clip === 'run') { clip = cop.V.clips.swim ? 'swim' : 'idle'; tilt = cop.V.clips.swim ? -1.0 : 0; phase = cop.t / (cop.V.clips.swim ? cop.V.clips.swim.duration : 1.3); }
      else { clip = cop.V.clips.tread ? 'tread' : 'idle'; tilt = 0; phase = cop.t / (cop.V.clips.tread ? cop.V.clips.tread.duration : 2); }
    }
    cop.swam = W.swim;
    // his right fist stays closed round the lathi: the '<clip>_grip' copies baked for crowd_m2 (crowd.js, §42)
    cop.V.set(cop.idx, cop.pos, cop.yaw, 1, cop.V.clips[`${clip}_grip`] ? `${clip}_grip` : clip, phase, tilt);
    // the cane goes wherever his right hand is in this exact frame (also when he staggers)
    const ok = cop.V.socket(cop.idx, 'hand_r', hand.matrix);
    if (clip === 'baton' && ok) {
      // the swing (§76): the cane points where the baked swing says, in his frame, converted into the hand's
      hand.matrix.decompose(_hp, _hq, _hs); _cq.setFromAxisAngle(_Y, cop.yaw);
      aimCane(baton, _hq, _cq, phase);
    } else baton.quaternion.setFromUnitVectors(_Y, GRIP.rest);
    if (ok) hand.matrixWorldNeedsUpdate = true;
    hand.visible = !!ok && onFoot && !cop.down && armed;
  }

  function footUpdate(dt) {
    const p = rig.player.position;
    cop.t += dt;
    const dx = p.x - cop.pos.x, dz = p.z - cop.pos.z, d = Math.hypot(dx, dz) || 1e-3;
    if (cop.state === 'down') {                                      // floored: lies 6 s (3 s hauled off his bike, §62)
      const F = cop.fall, LIE = cop.getup ?? 6, FALL = 0.8, UP = 1.6, u = Math.min(1, cop.t / (cop.V.clips.fall ? FALL : 0.5));
      const sl = (F.slide ?? 0.6) * (1 - (1 - u) ** 2);
      cop.pos.x = F.x0 + F.ux * sl; cop.pos.z = F.z0 + F.uz * sl;
      if (cop.V.clips.fall) {                                        // the baked knock-down clips (§57)
        cop.yaw = Math.atan2(-F.ux, -F.uz);                          // facing back along the blow: falls with it
        if (cop.t < FALL) drawCop('fall', Math.min(0.999, u));
        else if (cop.t < LIE) drawCop('lie', (cop.t - FALL) / 3);
        else drawCop('getup', Math.min(0.999, (cop.t - LIE) / UP));
      } else {
        const up = cop.t > LIE ? Math.min(1, (cop.t - LIE) / 0.8) : 0;
        drawCop('idle', 0.1, 1.45 * u * u * (1 - up));
      }
      if (cop.t >= LIE + (cop.V.clips.fall ? UP : 0.8)) {
        cop.down = false; cop.hp = 8; cop.getup = null; cop.state = mode === 'arrest' || stolen() ? 'run' : 'back'; cop.t = 0;
        // his lathi still lying close by: he goes and picks it up first (§76)
        if (!armed && dropped && Math.hypot(dropped.x - cop.pos.x, dropped.z - cop.pos.z) < 8) { cop.after = cop.state; cop.state = 'fetch'; }
        hud.toast('교통경찰이 다시 일어납니다', 1.6);
      }
      return;
    }
    if (cop.stag) {                                                  // rocked by a punch
      const S = cop.stag; S.t += dt;
      const u = Math.min(1, S.t / 0.3), push = 1 - (1 - u) ** 2;
      cop.pos.x = S.x0 + S.ux * S.dist * push; cop.pos.z = S.z0 + S.uz * S.dist * push;
      drawCop('idle', 0.1, 0.3 * Math.sin(Math.PI * u));
      if (u >= 1) cop.stag = null;
      return;
    }
    if (cop.state === 'fetch') {                                     // to his dropped lathi, stoops, has it again (§76)
      if (!dropped) { cop.state = cop.after || 'run'; cop.t = 0; return; }   // you took it: fists then
      const ex = dropped.x - cop.pos.x, ez = dropped.z - cop.pos.z, e = Math.hypot(ex, ez);
      if (e < 0.45) {
        cop.yaw = Math.atan2(ex, ez); drawCop('idle', 0.3, 0.5);           // bent over it
        if ((cop.pickT = (cop.pickT || 0) + dt) > 0.5) { cop.pickT = 0; removeDropped(); armed = true; cop.state = cop.after || 'run'; cop.t = 0; }
        return;
      }
      const st = Math.min(e, 2.6 * dt);
      cop.pos.x += (ex / e) * st; cop.pos.z += (ez / e) * st; cop.yaw = Math.atan2(ex, ez);
      cop.phase += (dt * 2.6) / 1.35;
      drawCop('walk', cop.phase);
      return;
    }
    if (cop.state === 'off') {                                       // swings a leg off the bike
      cop.yaw = Math.atan2(dx, dz);
      drawCop('idle', 0.2);
      if (cop.t > 0.6) { cop.state = 'run'; cop.t = 0; }
      return;
    }
    if (cop.state === 'back') {                                      // walks back to his bike and gets on
      if (stolen()) {                                                // you are on it (§62): after you on foot, or waits
        if (heat > 0 && d < 30) { cop.state = 'run'; cop.t = 0; }
        else { cop.yaw = Math.atan2(dx, dz); drawCop('idle', 0.3); return; }
      } else if (v.drowned) {                                        // on the riverbed (§68): waits for it to be fished out
        cop.yaw = Math.atan2(dx, dz); drawCop('idle', 0.3); return;
      } else {
        const bx = v.x - Math.cos(v.yaw) * 0.7, bz = v.z + Math.sin(v.yaw) * 0.7;
        const ex = bx - cop.pos.x, ez = bz - cop.pos.z, e = Math.hypot(ex, ez);
        if (e < 0.25) {
          // his bike lies where you dropped it (§72): he stands it up first (life.raise, about a second)
          if (v.fallen) { life.raise(v); cop.yaw = Math.atan2(v.x - cop.pos.x, v.z - cop.pos.z); drawCop('idle', 0.3); return; }
          mount(); return;
        }
        const Wb = life.wadeAt(cop.pos.x, cop.pos.z);
        const run = e > 8 && !!cop.V.clips.run && Wb.k === 1 && !Wb.swim, sp = Wb.swim ? 1.0 : (run ? 4.4 : 1.5) * Wb.k;   // far from it (you rode it off): runs
        const st = Math.min(e, sp * dt);
        cop.pos.x += (ex / e) * st; cop.pos.z += (ez / e) * st; cop.yaw = Math.atan2(ex, ez);
        cop.phase += (dt * sp) / (run ? 2.38 : 1.35);
        drawCop(run ? 'run' : 'walk', cop.phase);
        return;
      }
    }
    // run at the player / beat
    if (playerDown > 0) {                                            // you are on the ground: he stands over you
      cop.yaw = Math.atan2(dx, dz);
      drawCop('idle', 0.3);
      return;
    }
    if (d > 30) { cop.state = 'back'; cop.t = 0; mode = 'chase'; return; }   // you got away on foot: back to the bike
    cop.yaw = Math.atan2(dx, dz);
    // after you into the river (§77): swims at 1.0 m/s, wades at 55 %; no blows while either of you swims; after
    // 20 s of swimming he has had enough and swims back to his bike
    const W = life.wadeAt(cop.pos.x, cop.pos.z), youSwim = p.y < RIVER.water - 0.9;
    cop.wetT = W.swim ? (cop.wetT || 0) + dt : 0;
    if (cop.wetT > 20) { cop.wetT = 0; cop.state = 'back'; cop.t = 0; mode = 'chase'; hud.toast('교통경찰이 헤엄치다 지쳐 돌아갑니다', 2); return; }
    if ((W.swim || youSwim) && !(d > 1.0 && (W.swim || d > 1.4))) { cop.ph = 0.08; drawCop('idle', 0.3); return; }
    if (d > 1.0) {
      const run = !!cop.V.clips.run && !W.swim && W.k === 1, sp = W.swim ? 1.0 : (run ? 4.4 : 2.0) * W.k, st = Math.min(sp * dt, d - 0.9);
      cop.pos.x += (dx / d) * st; cop.pos.z += (dz / d) * st;
      cop.phase += (dt * sp) / (run ? 2.38 : 1.35);
      cop.ph = 0.08;
      drawCop(run ? 'run' : 'walk', cop.phase);
      return;
    }
    const prev = cop.ph % 1; cop.ph += dt * 1.6;                    // one lathi blow every 0.62 s
    const now = cop.ph % 1;
    // with the lathi: the overhead swing (§76), one blow at 0.25; with bare fists both jabs land
    for (const h of armed ? HIT_PH : [0.25, 0.75]) if (prev < now ? prev < h && h <= now : h > prev || h <= now) blow(d, dx, dz);
    drawCop(armed && cop.V.clips.baton_grip ? 'baton' : cop.V.clips.punch ? 'punch' : 'idle', cop.ph);
  }
  function blow(d, dx, dz) {
    // on his own stolen bike and nearly stopped (§62): he drags you off it, and the beating starts over
    if (drive.active && drive.vehicle === v && drive.speed < 2 && d < 1.6) {
      drive.exit(true); mode = 'arrest'; cop.strikes = 0;
      hud.toast('교통경찰이 오토바이에서 끌어내립니다!', 2); audio.sfx('punchHeavy');
      return;
    }
    if (drive.active || d > 1.35) { audio.sfx('swing'); return; }
    if (!armed) {                                                    // fists (§76): lighter, no knockdown, no blood
      game.health -= 3 + Math.round(Math.random()); game.sinceHit = 0;
      hud.hit(); audio.sfx('punch'); onHit('hit');
      const p = rig.player.position; p.x += (dx / d) * 0.12; p.z += (dz / d) * 0.12; rig.pushOut(p);
      return;
    }
    game.health -= 6 + Math.round(Math.random() * 2); game.sinceHit = 0;
    hud.hit(); audio.sfx('baton'); onHit('heavy');
    const p = rig.player.position;
    // blood (§43): from the head / shoulder he struck, sprayed away from him; more once you are badly hurt
    if (blood) blood.burst(p.x - (dx / d) * 0.08, 1.25 + Math.random() * 0.35, p.z - (dz / d) * 0.08, dx, dz, game.health < 40 ? 1.3 : 1);
    p.x += (dx / d) * 0.22; p.z += (dz / d) * 0.22; rig.pushOut(p);
    cop.strikes++;
    if (cop.strikes >= 4 && game.health > 0) {
      cop.strikes = 0; playerDown = DOWN; rig.locked = true;
      rig.player.rotation.y = Math.atan2(-dx, -dz);   // face him: the 'fall' clip goes over backwards, away from the blow (§57)
      hud.toast(`곤봉에 맞아 쓰러졌습니다 — 돈을 줄 때까지 계속 때립니다 (E: ₹${bribePrice()})`, 2.2);
    }
  }

  function update(dt) {
    msgCd -= dt;
    const p = rig.player.position;
    // the player knocked flat: falls over backwards, lies, gets back up — and he carries on (§42)
    if (playerDown > 0) {
      playerDown -= dt;
      const u = DOWN - playerDown;
      rig.downTilt = 1.4 * Math.min(1, (u / 0.45) ** 2) * (playerDown < 0.6 ? playerDown / 0.6 : 1);
      rig.downInfo = { t: u, left: playerDown };     // drives the avatar's fall / lie / getup clips (main.js, §57)
      if (playerDown <= 0) release();
    }
    // §62: what drive.js may do with his bike. Taken while he is off it; hauled off it only while it stands still
    // and nobody is being beaten (an arrest you have not wriggled out of)
    // you rode it into the river (§68): it lies on the bed until you are 20 m off, then it has been hauled out onto
    // the ghat plaza (the edge of the paving, same x) and he can walk to it again
    if (v.drowned) {
      if ((v.sinkT || 0) > 8 && Math.hypot(p.x - v.x, p.z - v.z) > 20) {
        v.drowned = false; v.y = 0; v.vy = 0; v.pitchV = 0; v.lean = 0; v.z = LAYOUT_PLAZA; v.yaw = 0;
        hud.toast('교통경찰이 강에서 오토바이를 건져냈어요', 2.2);
      } else { v.stealable = false; if (onFoot) footUpdate(dt); hud.setHeat(heat, mode === 'chase' || mode === 'arrest'); return; }
    }
    v.stolen = stolen();
    if (v.stolen) { v.parked = false; v.driven = true; }
    else if (v.parked) { v.parked = false; v.driven = true; v.fwd = 0; v.riders = []; }   // you got off: it is his again
    v.stealable = !v.stolen && (onFoot || (Math.abs(v.fwd) < 1 && mode !== 'arrest'));
    if (onFoot) footUpdate(dt);
    if (v.held || v.stolen) {                                        // being taken / ridden by you: drive.js moves it
      if (mode === 'chase' && onFoot) {
        const p2 = rig.player.position, dd = Math.hypot(p2.x - cop.pos.x, p2.z - cop.pos.z);
        if (dd > 35) setHeat(heat - dt / 12);
        if (heat <= 0) { done('따돌렸어요. 교통경찰이 오토바이를 찾으러 갑니다'); return; }
      }
      hud.setHeat(heat, mode === 'chase' || mode === 'arrest');
      return;
    }
    if (mode === 'chase') {
      if (rig.mode !== 'third') { setHeat(0); mode = 'return'; return; }
      if (onFoot) { if (cop.state !== 'back' && cop.state !== 'down') { cop.state = 'back'; } hud.setHeat(heat, true); return; }   // walking back to the bike first
      // far away he rides fast to reach you; heat only drains once he has had you in sight (< 25 m)
      const d = steerTo(p.x, p.z, chaseD > 30 ? 13 : 10, dt);
      chaseD = d;
      if (d < 25) seen = true;
      chaseT += dt;
      if (d > 35 && (seen || chaseT > 45)) setHeat(heat - dt / 12);
      if (heat <= 0) { mode = 'return'; hud.toast('따돌렸어요. 교통경찰이 돌아갑니다', 2.2); hud.setHeat(0, false); return; }
      const slow = !drive.active || drive.speed < 4;
      catchT = d < 4 && slow ? catchT + dt : Math.max(0, catchT - dt * 0.5);
      if (d < 7 && msgCd <= 0) { hud.toast('교통경찰: "거기 서!"', 1.4); msgCd = 6; }
      if (catchT > 0.6) arrest();
      hud.setHeat(heat, true);
    } else if (mode === 'arrest') {
      if (rig.mode !== 'third') { release(); done(); return; }
      hud.setHeat(heat, true);
    } else if (mode === 'return') {
      if (onFoot) return;                                            // still walking back to the bike
      const d = steerTo(POST.x, POST.z, 7, dt);
      if (d < 0.8) { mode = 'post'; v.x = POST.x; v.z = POST.z; v.yaw = POST.yaw; v.fwd = 0; }
    } else {
      v.fwd = 0;
    }
  }

  // ---- settling (§40): E near him while he is after you
  const bribePrice = () => 200 * Math.max(1, Math.ceil(heat));
  function nearHim() {
    if (mode !== 'chase' && mode !== 'arrest') return false;
    const p = rig.player.position, at = onFoot && !cop.down ? cop.pos : v;
    return Math.hypot(p.x - at.x, p.z - at.z) < 3 && !drive.active;
  }

  return {
    vehicle: v, update, addHeat, hurtCop,
    /** the constable as a melee target while he is on foot */
    footTarget() { return onFoot && !cop.down && cop.state !== 'back' ? cop : null; },
    bribeHint() { return nearHim() ? `E: ₹${bribePrice()} 쥐여주고 무마하기` : null; },
    /** E pressed: true if it was meant for him (handled), false if he is not near */
    bribe() {
      if (!nearHim()) return false;
      const price = bribePrice();
      if (game.money < price) { hud.toast(`돈이 모자라요 — ₹${price} 필요`, 1.8); return true; }
      game.money -= price; hud.setMoney(game.money); audio.sfx('buy');
      release();
      done(`교통경찰: "…이번만 넘어가지." −₹${price}`);
      return true;
    },
    reset() {
      setHeat(0); release(); playerDown = 0;
      if (onFoot) mount();
      if (mode === 'chase' || mode === 'arrest') mode = 'return';
      catchT = 0; hud.setHeat(0, false);
    },
    get heat() { return heat; }, get mode() { return mode; }, get onFoot() { return onFoot; }, cop, grip: baton,
    get armed() { return armed; },
    /** his dropped lathi within reach of the player (§76) */
    lathiNear() { const p = rig.player.position; return !!dropped && !drive.active && Math.hypot(p.x - dropped.x, p.z - dropped.z) < 1.5; },
    /** E: the player picks it up (true if there was one in reach) */
    takeLathi() { if (!this.lathiNear()) return false; removeDropped(); audio.sfx('buy'); return true; },
  };
}

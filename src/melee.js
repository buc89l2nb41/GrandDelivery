// Punching pedestrians (METHODS §36). V / a mouse click without drag / RB / the touch button throws a jab,
// alternating hands. The character has no punch clip, so the arm is posed procedurally on top of the mixer:
// each frame after the clips are applied, the upper arm and forearm are aimed at a point in front of the chest
// (world-space "point this bone at that" rotations, so it does not matter which local axis the rig's bones use),
// and the chest twists into the punch. A walker within reach in front is knocked down (life.knock), people
// nearby run off (life.scare), and the assault is reported (police heat).
import * as THREE from 'three';

const DUR = 0.46;              // one jab, s
const HIT_T = 0.15;            // the fist lands here
const REACH = 1.25, CONE = 0.45;

/** 0 → 1 → 0 weight of the jab over its duration: quick out (snap), short hold, slower return */
function envelope(t) {
  if (t < 0.05) return 0;
  if (t < HIT_T) { const u = (t - 0.05) / (HIT_T - 0.05); return u * u * (3 - 2 * u); }
  if (t < 0.22) return 1;
  if (t < DUR) { const u = (t - 0.22) / (DUR - 0.22); return 1 - u * u * (3 - 2 * u); }
  return 0;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _dir = new THREE.Vector3(), _q = new THREE.Quaternion(),
  _qd = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _id = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

/** rotate `bone` (in world space, by weight w) so the line bone → child points along unit vector `dir` */
function aim(bone, child, dir, w) {
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  const cur = _b.sub(_a).normalize();
  _qw.setFromUnitVectors(cur, dir);
  _qd.slerpQuaternions(_id, _qw, w);       // (target ≠ either input: slerpQuaternions copies qa first)
  bone.getWorldQuaternion(_q).premultiply(_qd);               // new world rotation
  bone.parent.getWorldQuaternion(_qp).invert();
  bone.quaternion.copy(_qp.multiply(_q));                      // back to the parent's space
  bone.updateMatrixWorld(true);
}

/** twist `bone` about world up by angle a */
function twist(bone, a) {
  _qd.setFromAxisAngle(_up, a);
  bone.getWorldQuaternion(_q).premultiply(_qd);
  bone.parent.getWorldQuaternion(_qp).invert();
  bone.quaternion.copy(_qp.multiply(_q));
  bone.updateMatrixWorld(true);
}

export function createMelee({ rig, life, avatar, audio, police, drive, river, canvas, isPaused, onHit = () => {} }) {
  // combo (METHODS §40): jabs thrown within 0.8 s of each other chain; every third is a hook (2 damage, bigger
  // shove, longer hit-stop, the chest turning harder into it)
  let combo = 0, lastT = -9, heavy = false;
  const root = avatar ? avatar.root : null;
  const bone = (n) => (root ? root.getObjectByName(n) : null);
  const B = {
    spine: bone('spine_03'),
    r: [bone('upperarm_r'), bone('lowerarm_r'), bone('hand_r')],
    l: [bone('upperarm_l'), bone('lowerarm_l'), bone('hand_l')],
  };
  const posed = !!(B.spine && B.r[0] && B.r[1] && B.r[2] && B.l[0]);
  let t = DUR, side = 1, struck = true;

  const canPunch = () => rig.mode === 'third' && rig.player.visible && !drive.active && !river.swimming && !river.riding && !river.retching && !rig.airborne && !isPaused();

  /** start a jab (ignored mid-jab after the fist has landed less than 0.3 s ago, so mashing gives a rhythm) */
  function attack() {
    if (!canPunch() || t < 0.3 || rig.downTilt > 0) return;
    t = 0; side = -side; struck = false;
    const now = performance.now() / 1000;
    combo = now - lastT < 0.8 ? combo + 1 : 1; lastT = now;
    heavy = combo % 3 === 0;
    // soft lock-on: turn to face the nearest walker roughly ahead within 1.9 m, so jabs don't whiff past people
    const p = rig.player.position, yaw = rig.player.rotation.y;
    let best = null, bd = 1.9;
    const cop = police.footTarget && police.footTarget();
    for (const w of cop ? life.walkers.concat([cop]) : life.walkers) {
      if (w.hidden || w.down || w.wet) continue;
      const dx = w.pos.x - p.x, dz = w.pos.z - p.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / (d || 1) > 0.2) { bd = d; best = w; }
    }
    if (best) rig.player.rotation.y = Math.atan2(best.pos.x - p.x, best.pos.z - p.z);
  }

  function strike() {
    const p = rig.player.position, yaw = rig.player.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = null, bd = REACH;
    const cop = police.footTarget && police.footTarget();
    for (const w of cop ? life.walkers.concat([cop]) : life.walkers) {
      if (w.hidden || w.down || w.busy || w.wet) continue;
      const dx = w.pos.x - p.x, dz = w.pos.z - p.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * fx + dz * fz) / (d || 1) > CONE) { bd = d; best = w; }
    }
    if (!best) { audio.sfx('swing'); combo = 0; return; }
    const dmg = heavy ? 2 : 1;
    const res = best === cop ? police.hurtCop(p.x, p.z, dmg) : life.hurt(best, p.x, p.z, dmg);
    if (res === 'block') { audio.sfx('block'); onHit(best, 'block'); return; }
    if (best !== cop) {
      life.scare(p.x, p.z, 10, best);
      police.addHeat(res === 'down' ? 0.5 : 0.25, '행인을 때렸다는 신고가 들어왔어요');
    }
    audio.sfx(heavy || res === 'down' ? 'punchHeavy' : 'punch');
    onHit(best, heavy || res === 'down' ? 'heavy' : 'hit');
  }

  // input: Q (rebindable "attack"), a mouse click that was not a drag, gamepad RB (controls.js MAP) and touch
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyQ' && !e.repeat) attack(); });   // Q (rebindable; V is the camera since §45)
  // mouse: with the pointer locked (mouse look, §39) a left press punches at once. Unlocked, a click (not a
  // look-drag) punches, except the click that just locked the pointer: that one only grabs the mouse.
  let down = null;
  const locked = () => document.pointerLockElement === canvas;
  if (canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (locked()) { down = null; attack(); return; }
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || e.pointerType !== 'mouse') return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), held = performance.now() - down.t;
      down = null;
      if (locked()) return;                             // this click took the pointer lock
      if (moved < 12 && held < 500) attack();          // a click, not a look-drag (§36.1: was 6 px / 350 ms, too strict)
    });
  }

  const api = {
    hold: null,          // debugging: a fixed jab time (s) freezes the pose for inspection (app.melee.hold = 0.2)
    attack,
    get punching() { return t < DUR; },
    /** after avatar.update (the mixer has written this frame's pose): hit test and the arm overlay */
    update(dt) {
      if (api.hold != null) { t = api.hold; struck = true; }
      if (t >= DUR) return;
      if (api.hold == null) t += dt;
      if (!struck && t >= HIT_T) { struck = true; if (canPunch()) strike(); }
      if (!posed || !canPunch()) return;
      const w = envelope(t);
      if (w <= 0) return;
      const [up, lo, hand] = side > 0 ? B.r : B.l;
      // chest turns into the punch, the fist goes to a point ~0.55 m ahead of the sternum, slightly to its side
      twist(B.spine, side * (heavy ? 0.55 : 0.32) * w);       // +y turns the right shoulder (−x) forward; the hook turns harder
      const fwd = _dir.set(0, 0, 1).applyQuaternion(root.getWorldQuaternion(_q)).normalize();
      const target = B.spine.getWorldPosition(new THREE.Vector3()).addScaledVector(fwd, 0.62).add(new THREE.Vector3(0, 0.12, 0));
      const right = new THREE.Vector3().crossVectors(_up, fwd).normalize();   // character's left (models face +z)
      target.addScaledVector(right, -side * 0.06);
      aim(up, lo, target.clone().sub(up.getWorldPosition(_a)).normalize(), w);
      aim(lo, hand, target.clone().sub(lo.getWorldPosition(_a)).normalize(), w);
    },
  };
  return api;
}

// Camera rig: free-fly camera and a simple third-person follow camera.
// Coordinates are in "street space" (camera and player are children of the world group).
import * as THREE from 'three';
import { emitKey } from './keys.js';
const _cv = new THREE.Vector3();

export const PRESETS = {
  1: { pos: [-2.2, 1.65, 44], yaw: -0.2, pitch: 0.04 },   // hero: street level, train to the right
  2: { pos: [-2.5, 7.5, 58], yaw: -0.2, pitch: -0.12 },    // elevated street view
  3: { pos: [7.2, 1.7, 10], yaw: -0.4, pitch: 0.08 },        // beside the tracks
  4: { pos: [-55, 48, 80], yaw: -0.75, pitch: -0.5 },      // overview
};

// character camera views, toggled with V (METHODS §45; since §47 just third and first person). dist: boom length on foot, side: over-the-shoulder offset
// to the right, h: pivot height, car: boom scale in a vehicle. The rig eases between them (no jump cut).
export const VIEWS = [
  { name: '3인칭', dist: 4.2, side: 0.6, h: 1.6, car: 1 },
  // first person (§46): the eye rides the avatar's head bone (main.js placeEye, after the animation); here only a
  // fallback position, and on foot the body turns to face where you look
  { name: '1인칭', fp: true, dist: 0, side: 0, h: 1.62, car: 1 },
];

export class CameraRig {
  constructor(camera, dom, playerParent, playerVisual = null) {
    this.camera = camera;
    this.mode = 'free';
    this.yaw = 0; this.pitch = 0;
    this.keys = new Set();
    this.speed = 6;

    // Third-person proxy character (grey capsule)
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.1, 4, 12), new THREE.MeshStandardMaterial({ color: '#8f8a82', roughness: 0.8 }));
    body.position.y = 0.83;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), new THREE.MeshStandardMaterial({ color: '#6a4c38', roughness: 0.7 }));
    head.position.y = 1.62;
    this.player = new THREE.Group();
    if (playerVisual) this.player.add(playerVisual); else this.player.add(body, head);
    this.moveSpeed = 0;
    for (const m of [body, head]) m.castShadow = m.receiveShadow = true;
    this.player.position.set(-1, 0, 38);
    this.player.visible = false;
    playerParent.add(this.player);
    this.camYaw = 0; this.camPitch = -0.12;
    this.view = 0;            // VIEWS index; vd/vs/vh/vc follow it smoothly
    const V0 = VIEWS[0]; this.vd = V0.dist; this.vs = V0.side; this.vh = V0.h; this.vc = V0.car;
    this.sens = 1;            // mouse sensitivity (pause menu)
    this.pad = null;          // analog input from a gamepad, refreshed by pollPad() (METHODS §24.6)
    this.padPrev = [];
    this.drive = null;        // vehicle being driven (drive.js): WASD steers it, camera chases it
    this.sinceDrag = 99;
    // world hooks (main.js fills them from the river module, METHODS §28.3): walkable x range at a given z,
    // floor height under the camera boom, on-foot speeds [walk, run] (water is slower) and a lock while
    // the player rides the ferry
    this.bounds = () => [-5.5, 10.8];
    this.zMax = Infinity;               // set by main.js to LAYOUT.northEnd (§71)
    this.floorAt = () => 0;
    this.solids = [];          // walk colliders set by main.js: turned boxes and circles (METHODS §35)
    this.speeds = null;
    this.locked = false;
    this.jumpReq = false;     // Space: consumed by the river/terrain update (river.js), which owns the height
    this.airborne = false;

    // Mouse look (METHODS §39): on foot / in a vehicle (mode 'third') a click on the view locks the pointer and from
    // then on plain mouse movement turns the camera (Esc frees the cursor; clicks punch, melee.js). Without the
    // lock (free camera, touch, a browser that refuses it) dragging still turns the view as before.
    this.pointerLocked = () => document.pointerLockElement === dom;
    this.lockPointer = () => { if (!this.pointerLocked() && dom.requestPointerLock) { try { const r = dom.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* refused */ } } };
    this.unlockPointer = () => { if (this.pointerLocked()) document.exitPointerLock(); };
    // Hover look (§39.1): some hosts refuse pointer lock (the Claude app's browser pane, iframes without
    // allow-pointer-lock). After the first refusal, in 'third' mode the plain (button-up) mouse movement turns the
    // view, and while the cursor rests in the outer 9 % at the left/right edge the camera keeps turning.
    this.lockRefused = false;
    // §65/§67: know up front when the host refuses every lock request (the Claude app's browser pane), instead of
    // after a click. NOT allowsFeature('pointer-lock') alone: Chrome does not list pointer-lock as a policy
    // feature and answers false for any name it doesn't know, so that test called plain Chrome "blocked" and
    // it never asked for the lock. Blocked = the policy really lists and denies it, or we are in the Claude app.
    const fp = document.featurePolicy;
    const policyDenies = !!(fp && fp.features && fp.features().includes('pointer-lock') && !fp.allowsFeature('pointer-lock'));
    this.lockBlocked = policyDenies || / Claude\//.test(navigator.userAgent);
    if (this.lockBlocked) { this.lockRefused = true; dom.style.cursor = 'crosshair'; }
    this.hover = null;                    // {x, w} cursor x / view width, for edge turning (update)
    document.addEventListener('pointerlockerror', () => {
      if (this.lockRefused) return;
      this.lockRefused = true; dom.style.cursor = 'crosshair';
      this.onLockRefused?.();
    });
    let hx = null, hy = null;
    dom.addEventListener('pointerleave', () => { this.hover = null; hx = hy = null; });
    // one finger drives the look at a time (§83): a second finger on the view (while the first still turns it)
    // is ignored instead of making the camera jump between the two
    let dragging = false, dragId = null, lx = 0, ly = 0;
    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0 && this.mode === 'third' && !this.lockBlocked && !this.pointerLocked() && !this.noLock?.()) this.lockPointer();
      if (this.pointerLocked()) return;
      if (dragging && e.pointerType === 'touch') return;
      dragging = true; dragId = e.pointerId; lx = e.clientX; ly = e.clientY;
      try { dom.setPointerCapture(e.pointerId); } catch (_) { /* a lock request in flight / refused: drag still works */ }
    });
    const lift = (e) => { if (e.pointerId !== dragId) return; dragging = false; dragId = null; try { if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId); } catch (_) { /* gone */ } };
    dom.addEventListener('pointerup', lift); dom.addEventListener('pointercancel', lift);
    dom.addEventListener('pointermove', (e) => {
      let dx, dy;
      if (this.pointerLocked()) { dx = e.movementX * 0.0024 * this.sens; dy = e.movementY * 0.0024 * this.sens; }
      else if (dragging) {
        if (e.pointerId !== dragId) return;
        dx = (e.clientX - lx) * 0.0035 * this.sens; dy = (e.clientY - ly) * 0.0035 * this.sens;
        lx = e.clientX; ly = e.clientY;
      } else {
        if (!(this.lockRefused && this.mode === 'third' && e.pointerType === 'mouse' && !this.noLock?.())) { hx = hy = null; this.hover = null; return; }
        const r = dom.getBoundingClientRect();
        this.hover = { x: e.clientX - r.left, w: r.width };
        if (hx === null) { hx = e.clientX; hy = e.clientY; return; }
        dx = (e.clientX - hx) * 0.0032 * this.sens; dy = (e.clientY - hy) * 0.0032 * this.sens;
        hx = e.clientX; hy = e.clientY;
      }
      if (this.mode === 'free') { this.yaw -= dx; this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -1.5, 1.5); }
      else { this.camYaw -= dx; this.camPitch = THREE.MathUtils.clamp(this.camPitch - dy, -0.9, 0.5); this.sinceDrag = 0; }
    });
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Space' && !e.repeat && this.mode === 'third' && !this.drive && !this.locked) { this.jumpReq = true; e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  setPreset(k) {
    const p = PRESETS[k];
    this.mode = 'free';
    this.player.visible = false;
    this.camera.position.set(...p.pos);
    this.yaw = p.yaw; this.pitch = p.pitch;
  }

  /** Walk collision (METHODS §35): the body is a circle of radius r.
   *  - box {px, pz, c, s, x0..z1}: into the box's own frame (yaw c/s), and if inside the box grown by r it
   *    leaves along the shallowest side, so walking at a wall or cart slides along it; back to street space.
   *  - circle {px, pz, r} (poles, trunks): pushed out radially, so you slip round them.
   *  Two passes settle corners where two colliders meet. Exposed for river.js, which moves the player itself. */
  pushOut(p, r = 0.32) {
    const dyn = this.dynamicSolids ? this.dynamicSolids() : null;   // parked vehicles, which can move (§35.2)
    for (let pass = 0; pass < 2; pass++) {
      for (const b of dyn ? this.solids.concat(dyn) : this.solids) {
        const dx = p.x - b.px, dz = p.z - b.pz;
        if (b.r !== undefined) {
          const R = b.r + r, d2 = dx * dx + dz * dz;
          if (d2 >= R * R) continue;
          const d = Math.sqrt(d2) || 1e-4, k = R / d;
          p.x = b.px + (d2 ? dx * k : R); p.z = b.pz + (d2 ? dz * k : 0);
          continue;
        }
        let lx = b.c * dx - b.s * dz, lz = b.s * dx + b.c * dz;
        if (lx <= b.x0 - r || lx >= b.x1 + r || lz <= b.z0 - r || lz >= b.z1 + r) continue;
        const dl = lx - (b.x0 - r), dr = b.x1 + r - lx, dn = lz - (b.z0 - r), df = b.z1 + r - lz;
        const m = Math.min(dl, dr, dn, df);
        if (m === dl) lx = b.x0 - r; else if (m === dr) lx = b.x1 + r; else if (m === dn) lz = b.z0 - r; else lz = b.z1 + r;
        p.x = b.px + b.c * lx + b.s * lz; p.z = b.pz - b.s * lx + b.c * lz;
      }
    }
  }

  get firstPerson() { return !!VIEWS[this.view].fp; }

  /** V: next character camera view; returns its name (main.js toasts it) */
  cycleView() {
    this.view = (this.view + 1) % VIEWS.length;
    return VIEWS[this.view].name;
  }

  /** the free camera (fly-through, presets 1–4) was dropped from play in §45; kept only for tools/debugging */
  toggleMode() {
    if (this.drive) return;   // get out of the vehicle first (F)
    if (this.mode === 'free') {
      this.mode = 'third';
      this.player.visible = true;
      this.player.position.set(this.camera.position.x, 0, this.camera.position.z - 4);
      this.player.position.x = THREE.MathUtils.clamp(this.player.position.x, ...this.bounds(this.player.position.z));
      this.camYaw = this.yaw;
    } else {
      this.mode = 'free';
      this.unlockPointer();
      this.player.visible = false;
      this.yaw = this.camYaw; this.pitch = this.camPitch;
    }
  }

  /** Camera collision (METHODS §25.4): the follow cameras sit on a boom from the pivot along dir. Where the boom
   *  would cross a wall plane (shop fronts x = -5.7, the embankment/kiosk side x = 12, the ground y = 0.35) it
   *  is shortened to the hit point (minus a margin) instead of sliding the camera sideways, which kept the
   *  character centred but swung the view. It snaps in at once and eases back out (no popping in/out). */
  boomLength(pivot, dir, want, dt) {
    let len = want;
    const hit = (p, d, plane, side) => {        // distance along d to reach coordinate `plane`, if heading out
      if (side * d <= 1e-4) return Infinity;
      return (plane - p) / d;
    };
    const wallL = this.bounds(pivot.z)[0] - 0.2, floor = this.floorAt(pivot.x, pivot.z) + 0.35;
    len = Math.min(len, hit(pivot.x, dir.x, wallL, -1) - 0.25, hit(pivot.x, dir.x, 12, 1) - 0.25, hit(pivot.y, dir.y, floor, -1));
    len = Math.max(0.35, len);
    this.boom = this.boom === undefined ? len : len < this.boom ? len : this.boom + (len - this.boom) * Math.min(1, dt * 3);
    return this.boom;
  }

  axis() {
    const k = this.keys, p = this.pad;
    const a = {
      f: (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0),
      r: (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0),
      u: (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0),
      fast: k.has('ShiftLeft') || k.has('ShiftRight'),
    };
    if (p) {   // keyboard wins when both are pressed
      const f = this.drive ? p.rt - p.lt || -p.ly : -p.ly;
      if (!a.f && Math.abs(f) > 0.15) a.f = f;
      if (!a.r && Math.abs(p.lx) > 0.15) a.r = p.lx;
      a.fast = a.fast || p.run;
    }
    const t = this.touch;   // virtual stick (touch.js)
    if (t) {
      if (!a.f && Math.abs(t.f) > 0.12) a.f = t.f;
      if (!a.r && Math.abs(t.r) > 0.12) a.r = t.r;
      a.fast = a.fast || t.run;
    }
    return a;
  }

  /** Standard-mapping gamepad: sticks/triggers are read as analog axes; buttons are turned into the same
   *  key events the keyboard sends (A=F, X=G horn, Y=E, B=Shift, Back=X, Start=Esc, D-pad up = C, R3 = R,
   *  L3 = Space jump, D-pad down = M map). */
  pollPad(dt) {
    const gp = navigator.getGamepads ? [...navigator.getGamepads()].find((g) => g && g.connected) : null;
    if (!gp) { this.pad = null; return; }
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    const b = (i) => !!gp.buttons[i] && gp.buttons[i].pressed;
    const t = (i) => (gp.buttons[i] ? gp.buttons[i].value : 0);
    this.pad = { lx: dz(gp.axes[0] || 0), ly: dz(gp.axes[1] || 0), rt: t(7), lt: t(6), run: b(1) };
    const rx = dz(gp.axes[2] || 0), ry = dz(gp.axes[3] || 0);
    if (rx || ry) {
      if (this.mode === 'free') { this.yaw -= rx * 2.2 * dt; this.pitch = THREE.MathUtils.clamp(this.pitch - ry * 1.6 * dt, -1.5, 1.5); }
      else { this.camYaw -= rx * 2.6 * dt * this.sens; this.camPitch = THREE.MathUtils.clamp(this.camPitch - ry * 1.6 * dt, -0.9, 0.5); this.sinceDrag = 0; }
    }
    const MAP = { 0: 'KeyF', 2: 'KeyG', 3: 'KeyE', 4: 'KeyC', 5: 'KeyQ', 8: 'KeyX', 9: 'Escape', 12: 'KeyV', 11: 'KeyR', 10: 'Space', 13: 'KeyM' };   // RB attack, LB dive, d-pad up view
    for (const [i, code] of Object.entries(MAP)) {
      const now = b(+i), was = !!this.padPrev[i];
      if (now !== was) emitKey(now ? 'keydown' : 'keyup', code);
      this.padPrev[i] = now;
    }
  }

  update(dt) {
    // hover look: cursor parked at a side edge keeps turning, faster the closer it is (§39.1)
    if (this.hover && this.lockRefused && this.mode === 'third' && !this.noLock?.()) {
      const u = this.hover.x / this.hover.w, E = 0.09;
      const k = u < E ? -(1 - u / E) : u > 1 - E ? (u - (1 - E)) / E : 0;
      if (k) { this.camYaw -= k * 2.4 * this.sens * dt; this.sinceDrag = 0; }
    }
    const a = this.axis();
    { // ease towards the chosen view
      const V = VIEWS[this.view], k = Math.min(1, dt * 6);
      this.vd += (V.dist - this.vd) * k; this.vs += (V.side - this.vs) * k; this.vh += (V.h - this.vh) * k; this.vc += (V.car - this.vc) * k;
    }
    if (this.mode === 'free') {
      const sp = this.speed * (a.fast ? 4 : 1) * dt;
      const fwd = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.camera.position.addScaledVector(fwd, a.f * sp).addScaledVector(right, a.r * sp);
      this.camera.position.y = Math.max(0.3, this.camera.position.y + a.u * sp);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else if (this.drive) {
      // chase camera: swings back behind the vehicle (camYaw = heading + pi) unless the user dragged recently
      const v = this.drive;
      this.moveSpeed = 0;
      this.sinceDrag += dt;
      if (this.sinceDrag > 1.2) {
        let d = v.yaw + Math.PI - this.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
        this.camYaw += d * Math.min(1, dt * 2.5);
        this.camPitch += (-0.16 - this.camPitch) * Math.min(1, dt * 2);
      }
      // the chase pivot trails the vehicle (eased, ~0.12 s behind) and the boom stretches with speed, so pulling
      // away, braking and swerving read as the vehicle moving under the camera, not the camera glued to it (§53)
      const sp = Math.abs(v.fwd || 0);
      const dist = this.firstPerson ? 0.01 : ((v.kind === 'auto' ? 6.2 : 5.0) + Math.min(1.6, sp * 0.12)) * this.vc;
      if (!this.chase || this.chase.distanceTo(_cv.set(v.x, 0, v.z)) > 6) this.chase = new THREE.Vector3(v.x, 0, v.z);
      const kc = this.firstPerson ? 1 : Math.min(1, dt * 8);
      this.chase.x += (v.x - this.chase.x) * kc; this.chase.z += (v.z - this.chase.z) * kc;
      const pivot = new THREE.Vector3(this.chase.x, this.firstPerson ? 1.45 : 1.7, this.chase.z);
      const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
      this.camera.position.copy(pivot).addScaledVector(dir, this.boomLength(pivot, dir, dist, dt));
      this.camera.position.y = Math.max(0.5, this.camera.position.y);
      this.camera.rotation.set(this.camPitch, this.camYaw, 0, 'YXZ');
    } else {
      // walk 1.6 m/s, run 5 m/s (Shift); the avatar matches clip playback rate to this speed
      const [vWalk, vRun] = this.speeds || [1.6, 5.0];
      const sp = (a.fast ? vRun : vWalk) * dt;
      const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
      const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
      const mv = this.locked ? fwd.set(0, 0, 0) : fwd.multiplyScalar(a.f).addScaledVector(right, a.r);
      this.moveSpeed = mv.lengthSq() > 0 ? (a.fast ? vRun : vWalk) : 0;
      this.player.rotation.z = 0;   // drive.js leans the rider with the bike
      if (this.firstPerson) {                      // first person: the body faces the view, you strafe
        let d = this.camYaw + Math.PI - this.player.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.player.rotation.y += d * Math.min(1, dt * 12);
      }
      if (mv.lengthSq() > 0) {
        mv.normalize();
        this.player.position.addScaledVector(mv, sp);
        this.player.position.x = THREE.MathUtils.clamp(this.player.position.x, ...this.bounds(this.player.position.z));
        this.player.position.z = Math.min(this.player.position.z, this.zMax);   // the north hill foot (§71)
        this.pushOut(this.player.position);
        if (!this.firstPerson) {
          const target = Math.atan2(mv.x, mv.z); // character model faces +z
          let d = target - this.player.rotation.y;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          this.player.rotation.y += d * Math.min(1, dt * 10);
        }
      }
      const right2 = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).multiplyScalar(this.vs); // over-the-shoulder
      // diving (river.js §50) lowers the pivot so the follow camera goes under with the swimmer
      const pivot = this.player.position.clone().add(new THREE.Vector3(0, this.vh - (this.pivotDrop || 0), 0)).add(right2);
      const bx = this.bounds(pivot.z);
      pivot.x = THREE.MathUtils.clamp(pivot.x, bx[0], bx[1] + 1);
      const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
      if (this.firstPerson) this.camera.position.copy(this.player.position).y += this.vh;   // main.js moves it to the eyes
      else this.camera.position.copy(pivot).addScaledVector(dir, this.boomLength(pivot, dir, this.vd, dt));
      this.camera.position.y = Math.max(this.floorAt(this.camera.position.x, this.camera.position.z) + 0.4, this.camera.position.y);
      this.camera.rotation.set(this.camPitch, this.camYaw, 0, 'YXZ');
    }
  }
}

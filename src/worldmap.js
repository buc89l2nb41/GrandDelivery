// Full-screen world map (METHODS §29.1). M opens it (the game pauses underneath), drag pans, the wheel zooms,
// a click sets a waypoint that the nav arrow and the minimap route then follow, a right-click clears it.
// The base image is the real world: the first time the map opens, the scene is rendered once from straight
// above with an orthographic camera (haze, sky and dust switched off), read back into a canvas and graded
// into a warm, slightly desaturated "survey map" look. Markers, labels and the player are drawn on top.
import * as THREE from 'three';

const CSS = `
#wmap { position: fixed; inset: 0; display: none; background: #1d1a16; z-index: 1000; font-family: "Segoe UI", "Nirmala UI", system-ui, sans-serif; color: #fff; user-select: none; }
#wmap.on { display: block; }
#wmap canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: grab; }
#wmap canvas.drag { cursor: grabbing; }
#wmap .head { position: absolute; left: 24px; top: 18px; font-size: 13px; letter-spacing: .16em; color: #f2a23a; font-weight: 800; text-shadow: 0 2px 6px rgba(0,0,0,.6); }
#wmap .head b { display: block; font-size: 26px; letter-spacing: .04em; color: #fff; margin-top: 2px; }
#wmap .legend { position: absolute; right: 22px; top: 22px; width: 210px; background: rgba(20,24,28,.78); border-left: 4px solid #f2a23a; border-radius: 4px 10px 10px 4px; padding: 10px 14px; font-size: 13px; }
#wmap .legend div { display: flex; align-items: center; gap: 9px; padding: 3px 0; }
#wmap .legend i { width: 13px; height: 13px; border-radius: 50%; display: inline-block; flex: none; border: 2px solid #1b1b1b; }
#wmap .legend i.ring { background: transparent !important; border: 3px solid; }
#wmap .legend i.sq { border-radius: 2px; }
#wmap .foot { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); font-size: 13px; background: rgba(0,0,0,.55); padding: 6px 16px; border-radius: 16px; white-space: nowrap; }
`;

// map extent in street space (metres) and snapshot resolution
const X0 = -140, X1 = 140, Z0 = -300, Z1 = 145;
const PPM = 4;                               // snapshot pixels per metre

export function createWorldMap({ renderer, scene, world, hide = [], hazeUniforms, labels = [], tints = [], onWaypoint = () => {}, onToggle = () => {} }) {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const el = document.createElement('div'); el.id = 'wmap';
  el.innerHTML = `<canvas></canvas><div class="head">MAP · मानचित्र<b>지도</b></div>
    <div class="legend">
      <div><i style="background:#fff;border-color:#f2a23a"></i>나</div>
      <div><i style="background:#f2a23a"></i>소포 받기</div>
      <div><i style="background:#4fc3f7"></i>배달지</div>
      <div><i class="ring" style="border-color:#ffd54a"></i>사이드 잡 시작</div>
      <div><i class="sq" style="background:#9ccc65"></i>훔칠 수 있는 차</div>
      <div><i class="sq" style="background:#e9d27a"></i>교통</div>
      <div><i class="sq" style="background:#4f7cff"></i>교통경찰</div>
      <div><i style="background:#ff5c8a"></i>웨이포인트</div>
    </div>
    <div class="foot">드래그: 이동 · 휠: 확대/축소 · 클릭: 웨이포인트 · 우클릭: 지우기 · M / Esc: 닫기</div>`;
  document.body.appendChild(el);
  const cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
  let open = false, base = null, view = { x: 0, z: 0, s: 3 }, waypoint = null, data = null;

  /** render the world once from above into an offscreen canvas (lazy: textures are loaded by then) */
  function snapshot() {
    const W = Math.round((X1 - X0) * PPM), H = Math.round((Z1 - Z0) * PPM);
    const cam = new THREE.OrthographicCamera((X0 - X1) / 2, (X1 - X0) / 2, (Z1 - Z0) / 2, (Z0 - Z1) / 2, 1, 900);
    cam.position.set((X0 + X1) / 2, 450, (Z0 + Z1) / 2);
    cam.rotation.set(-Math.PI / 2, 0, 0);    // looking straight down: screen right = +x, screen up = -z
    world.add(cam);
    cam.updateMatrixWorld(true);
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 });
    const keep = { d: hazeUniforms.uFogDensity.value, b: hazeUniforms.uFogBase.value };
    hazeUniforms.uFogDensity.value = 0; hazeUniforms.uFogBase.value = 0;
    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.shadowMap.autoUpdate;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    const px = new Uint8Array(W * H * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevAuto;
    hide.forEach((o, i) => { o.visible = vis[i]; });
    hazeUniforms.uFogDensity.value = keep.d; hazeUniforms.uFogBase.value = keep.b;
    world.remove(cam); rt.dispose();
    // grade: the target holds linear HDR, so tone-map (exp curve) + gamma by hand, then desaturate 35 %,
    // warm the shadows and lift the blacks a touch. readPixels rows are bottom-up and screen-up was -z, so
    // image row y comes from row H-1-y: the image has z = Z0 (the far bank) at the top, like toScreen().
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), img = g.createImageData(W, H), o = img.data;
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) { const v = 1 - Math.exp(-(i / 255) * 3.2); lut[i] = Math.round(255 * Math.pow(v, 1 / 2.2)); }
    for (let y = 0; y < H; y++) {
      const src = (H - 1 - y) * W * 4, dst = y * W * 4;
      for (let x = 0; x < W * 4; x += 4) {
        let r = lut[px[src + x]], gg = lut[px[src + x + 1]], b = lut[px[src + x + 2]];
        const l = 0.3 * r + 0.59 * gg + 0.11 * b;
        r = l + (r - l) * 0.65; gg = l + (gg - l) * 0.65; b = l + (b - l) * 0.65;
        o[dst + x] = 22 + r * 0.92; o[dst + x + 1] = 18 + gg * 0.88; o[dst + x + 2] = 12 + b * 0.8; o[dst + x + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // view <-> screen. The image is -z at the top (the river), the street runs down the middle.
  const toScreen = (x, z) => [cv.width / 2 + (x - view.x) * view.s, cv.height / 2 + (z - view.z) * view.s];
  const toWorld = (sx, sy) => [view.x + (sx - cv.width / 2) / view.s, view.z + (sy - cv.height / 2) / view.s];

  function draw() {
    if (!open) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1d1a16'; ctx.fillRect(0, 0, w, h);
    const [ox, oy] = toScreen(X0, Z0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, ox, oy, (X1 - X0) * view.s, (Z1 - Z0) * view.s);
    // faint 50 m grid
    ctx.strokeStyle = 'rgba(255,240,210,0.07)'; ctx.lineWidth = 1;
    for (let x = Math.ceil(X0 / 50) * 50; x <= X1; x += 50) { const [sx] = toScreen(x, 0); ctx.beginPath(); ctx.moveTo(sx, oy); ctx.lineTo(sx, oy + (Z1 - Z0) * view.s); ctx.stroke(); }
    for (let z = Math.ceil(Z0 / 50) * 50; z <= Z1; z += 50) { const [, sy] = toScreen(0, z); ctx.beginPath(); ctx.moveTo(ox, sy); ctx.lineTo(ox + (X1 - X0) * view.s, sy); ctx.stroke(); }
    const k = dpr;
    // flat colour washes over areas that read badly from above (the river is a pale sky reflection)
    for (const T of tints) { const [a, b] = toScreen(T.x0, T.z0); ctx.fillStyle = T.color; ctx.fillRect(a, b, (T.x1 - T.x0) * view.s, (T.z1 - T.z0) * view.s); }
    // place labels
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const L of labels) {
      const [sx, sy] = toScreen(L.x, L.z);
      ctx.save(); ctx.translate(sx, sy); if (L.rot) ctx.rotate(L.rot);
      ctx.font = `${L.big ? 800 : 700} ${Math.round((L.big ? 17 : 13) * k)}px "Segoe UI", "Nirmala UI", sans-serif`;
      ctx.lineWidth = 4 * k; ctx.strokeStyle = 'rgba(15,12,8,.75)'; ctx.strokeText(L.text, 0, 0);
      ctx.fillStyle = L.color || '#f3e6cc'; ctx.fillText(L.text, 0, 0);
      ctx.restore();
    }
    if (!data) return;
    // vehicles
    for (const v of data.vehicles) {
      const [sx, sy] = toScreen(v.x, v.z);
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(-(v.driven || v.parked ? v.yaw : 0));
      ctx.fillStyle = v.police ? '#4f7cff' : v.driven ? '#ffffff' : v.parked ? '#9ccc65' : '#e9d27a';
      const s = Math.max(3 * k, view.s * 0.7);
      ctx.fillRect(-s * 0.5, -s, s, s * 2); ctx.restore();
    }
    // route line to the objective / waypoint
    const P = data.player;
    const tgt = data.route || waypoint;
    if (tgt) {
      const [a, b] = toScreen(P.x, P.z), [c2, d] = toScreen(tgt.x, tgt.z);
      ctx.setLineDash([8 * k, 6 * k]); ctx.lineWidth = 3 * k; ctx.strokeStyle = tgt.color || '#ff5c8a';
      ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c2, d); ctx.stroke(); ctx.setLineDash([]);
    }
    // markers (+ labels for side jobs)
    const pins = [...data.markers, waypoint && { ...waypoint, label: '웨이포인트' }].filter(Boolean);
    for (const m of pins) {
      const [sx, sy] = toScreen(m.x, m.z);
      ctx.beginPath(); ctx.arc(sx, sy, (m.ring ? 8 : 9) * k, 0, 7);
      if (m.ring) { ctx.lineWidth = 6 * k; ctx.strokeStyle = '#1b1b1b'; ctx.stroke(); ctx.lineWidth = 3.5 * k; ctx.strokeStyle = m.color; ctx.stroke(); }
      else { ctx.fillStyle = m.color; ctx.fill(); ctx.lineWidth = 3 * k; ctx.strokeStyle = '#1b1b1b'; ctx.stroke(); }
      if (m.label && view.s > 2.2) {
        ctx.font = `700 ${Math.round(12 * k)}px "Segoe UI", sans-serif`; ctx.textAlign = 'left';
        ctx.lineWidth = 4 * k; ctx.strokeStyle = 'rgba(15,12,8,.8)'; ctx.strokeText(m.label, sx + 13 * k, sy);
        ctx.fillStyle = '#fff'; ctx.fillText(m.label, sx + 13 * k, sy); ctx.textAlign = 'center';
      }
    }
    // player arrow (points where the camera looks)
    const [px2, py2] = toScreen(P.x, P.z);
    ctx.save(); ctx.translate(px2, py2); ctx.rotate(-data.yaw); ctx.scale(k, k);
    ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(11, 12); ctx.lineTo(0, 6); ctx.lineTo(-11, 12); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#f2a23a'; ctx.stroke();
    ctx.restore();
  }

  function setOpen(v, d) {
    if (v && document.pointerLockElement) document.exitPointerLock();   // the map needs the cursor (METHODS §39)
    if (v === open) return;
    open = v;
    el.classList.toggle('on', v);
    onToggle(v);
    if (v) {
      if (!base) base = snapshot();
      data = d || data;
      if (data) { view.x = data.player.x; view.z = data.player.z; }
      view.s = 3 * Math.min(2, window.devicePixelRatio || 1);
      draw();
    }
  }

  // input
  let drag = null;
  cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0, b: e.button }; cv.classList.add('drag'); try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dpr = cv.width / innerWidth, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
    view.x -= (dx * dpr) / view.s; view.z -= (dy * dpr) / view.s;
    view.x = THREE.MathUtils.clamp(view.x, X0, X1); view.z = THREE.MathUtils.clamp(view.z, Z0, Z1);
    draw();
  });
  cv.addEventListener('pointerup', (e) => {
    cv.classList.remove('drag');
    if (drag && drag.moved < 6) {
      if (drag.b === 2) waypoint = null;
      else {
        const dpr = cv.width / innerWidth, r = cv.getBoundingClientRect();
        const [x, z] = toWorld((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr);
        waypoint = { x, z, color: '#ff5c8a' };
      }
      onWaypoint(waypoint);
      draw();
    }
    drag = null;
  });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dpr = cv.width / innerWidth, r = cv.getBoundingClientRect();
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    const [wx, wz] = toWorld(sx, sy);
    view.s = THREE.MathUtils.clamp(view.s * Math.exp(-e.deltaY * 0.0015), 1.2 * dpr, 14 * dpr);
    view.x = wx - (sx - cv.width / 2) / view.s; view.z = wz - (sy - cv.height / 2) / view.s;   // zoom about the cursor
    draw();
  }, { passive: false });

  return {
    get open() { return open; },
    set: setOpen,
    /** refresh the dynamic layer (called every frame while open) */
    update(d) { if (open) { data = d; draw(); } },
    get waypoint() { return waypoint; },
    clearWaypoint() { waypoint = null; onWaypoint(null); },
    snapshot,
  };
}

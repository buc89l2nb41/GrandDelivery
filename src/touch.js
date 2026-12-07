// Touch controls (METHODS §25.2, reworked for phones in §83). On only for touch-first devices (coarse pointer),
// or forced with ?touch on a desktop.
//   left        a floating virtual stick: touch anywhere in the lower-left zone, drag; the offset (radius 55 px)
//               becomes rig.touch {f, r}, which CameraRig.axis() mixes in like a gamepad (analog walk / throttle
//               and steering)
//   right       the canvas itself: dragging a finger turns the camera (controls.js pointer drag, one finger only)
//   buttons     contextual: a button shows only while it does something, and its label says what, read from the
//               game every few frames through ctx() (main.js). Fixed ones: 때리기 (Q) · 점프 (Space, hold) ·
//               달리기 (toggle) on foot; 경적 (G, hold) in a vehicle; 잠수 (C, hold) swimming. Context pills above
//               them: the E action ('곤봉 줍기', '차이 한 잔'…), the F action ('오토바이 타기' / '내리기'), R retry,
//               X give up. Top right: 지도 (M) · 시점 (V) · ⛶ fullscreen (where the browser allows it) · ☰ (Esc).
//   All of them send logical key events (keys.js emitKey), so the keyboard handlers work unchanged.
//   The quest / ferry offer card's "수락" strip is tappable too (= E).
// Portrait phones get a one-time "turn sideways" banner: the game is framed for a wide view.
import { emitKey } from './keys.js';

const CSS = `
body.touch { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
#touch { position: fixed; inset: 0; pointer-events: none; z-index: 5; font-family: "Segoe UI", system-ui, sans-serif;
  --sl: env(safe-area-inset-left, 0px); --sr: env(safe-area-inset-right, 0px); --sb: env(safe-area-inset-bottom, 0px); }
#touch .pad { position: absolute; left: 0; top: 35%; width: 42%; bottom: 0; pointer-events: auto; touch-action: none; }
#touch .base, #touch .knob { position: absolute; border-radius: 50%; transform: translate(-50%, -50%); display: none; }
#touch .base { width: 120px; height: 120px; background: rgba(255,255,255,.12); border: 2px solid rgba(255,255,255,.35); }
#touch .knob { width: 54px; height: 54px; background: rgba(242,162,58,.75); }
#touch .hintpad { position: absolute; left: calc(var(--sl) + 70px); bottom: calc(var(--sb) + 60px); width: 96px; height: 96px; border-radius: 50%;
  border: 2px dashed rgba(255,255,255,.28); color: rgba(255,255,255,.6); font: 600 11px/1.3 inherit; display: grid; place-items: center; text-align: center; transition: opacity .4s; }
#touch button { border: 2px solid rgba(255,255,255,.42); background: rgba(20,24,28,.62); color: #fff; font: 700 13px/1.1 inherit;
  touch-action: none; user-select: none; -webkit-user-select: none; pointer-events: auto; padding: 0; }
#touch button.on { background: rgba(242,162,58,.85); color: #1b1b1b; }
#touch button[hidden] { display: none; }
#touch .act { position: absolute; right: calc(var(--sr) + 14px); bottom: calc(var(--sb) + 14px); width: 230px; height: 200px; }
#touch .act button { position: absolute; border-radius: 50%; }
#touch .act .atk { right: 0; bottom: 0; width: 84px; height: 84px; font-size: 15px; background: rgba(190,60,40,.7); }
#touch .act .jmp { right: 96px; bottom: 0; width: 64px; height: 64px; }
#touch .act .run { right: 8px; bottom: 98px; width: 64px; height: 64px; }
#touch .act .horn { right: 0; bottom: 0; width: 84px; height: 84px; font-size: 15px; }
#touch .act .dive { right: 96px; bottom: 0; width: 64px; height: 64px; }
#touch .ctx { position: absolute; right: calc(var(--sr) + 250px); bottom: calc(var(--sb) + 18px); display: flex; flex-direction: row-reverse; align-items: flex-end; gap: 8px; }
#touch .ctx button { border-radius: 22px; min-height: 44px; padding: 0 16px; max-width: 32vw; font-size: 14px; background: rgba(242,162,58,.88); color: #1b1b1b; border-color: rgba(255,255,255,.7);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#touch .ctx button.alt { background: rgba(20,24,28,.7); color: #fff; }
#touch .top { position: absolute; right: calc(var(--sr) + 12px); top: 92px; display: flex; gap: 8px; }
#touch .top button { width: 46px; height: 42px; border-radius: 21px; font-size: 12px; white-space: nowrap; }
#touch .turn { position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%); background: rgba(20,24,28,.85); color: #fff; padding: 14px 18px;
  border-radius: 12px; font: 600 14px/1.5 inherit; text-align: center; pointer-events: auto; width: 230px; border: 1px solid rgba(255,255,255,.25); }
#touch .turn b { display: block; font-size: 30px; margin-bottom: 4px; }
#touch .turn small { display: block; opacity: .7; margin-top: 6px; }
/* the HUD on a phone: smaller cards, the minimap up out of the stick's way, the keyboard help gone */
body.touch #help { display: none; }
body.touch #hud .hint { bottom: auto; top: 62px; font-size: 12px; max-width: 60vw; white-space: normal; text-align: center; }
body.touch #hud .offer { bottom: auto; top: 50%; transform: translate(-50%, -50%) scale(.82); }
body.touch #hud .offer .go { pointer-events: auto; padding: 8px 16px; font-size: 15px; }
body.touch #hud .speedo { transform: scale(.6); transform-origin: bottom right; bottom: calc(env(safe-area-inset-bottom, 0px) + 14px); right: calc(env(safe-area-inset-right, 0px) + 112px); }
@media (max-height: 520px), (max-width: 760px) {
  body.touch #hud .mission { width: 220px; padding: 8px 10px; transform: scale(.78); transform-origin: top left; }
  body.touch #hud .map { width: 112px; height: 112px; left: 12px; bottom: auto; top: 128px; }
  body.touch #hud .money { font-size: 22px; } body.touch #hud .bar { width: 140px; }
  body.touch #hud .toast { font-size: 15px; white-space: normal; width: 70vw; text-align: center; padding: 8px 14px; }
}
@media (max-width: 760px) {    /* portrait: the context pills stack above the action buttons */
  #touch .ctx { right: calc(var(--sr) + 14px); bottom: calc(var(--sb) + 222px); flex-direction: column; }
  #touch .ctx button { max-width: 60vw; }
  body.touch #hud .hint { top: 148px; max-width: 86vw; }
  body.touch #hud .map { top: 46%; }
  body.touch #hud .offer { transform: translate(-50%, -50%) scale(.72); }
}
`;

export const isTouchDevice = () => (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && matchMedia('(pointer: coarse)').matches;

/** Press a key the way the keyboard would: down now; up after `ms` (taps) or when the finger lifts (holds). */
function tap(code, ms = 120) { emitKey('keydown', code); setTimeout(() => emitKey('keyup', code), ms); }

/**
 * @param rig   CameraRig (rig.touch is set here)
 * @param force show even on a non-touch device (?touch)
 * @param ctx   () => { E, F, R: string|null labels; X, atk, jump, run, G, C: booleans } — what the game offers right now
 */
export function createTouch(rig, force = false, ctx = () => ({})) {
  if (!force && !isTouchDevice()) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  document.body.classList.add('touch');
  const el = document.createElement('div'); el.id = 'touch';
  el.innerHTML = `<div class="pad"><div class="hintpad">여기를 끌어<br>이동</div><div class="base"></div><div class="knob"></div></div>
    <div class="ctx">
      <button data-k="KeyE" data-slot="E"></button><button data-k="KeyF" data-slot="F"></button>
      <button data-k="KeyR" data-slot="R"></button><button data-k="KeyX" data-slot="X" class="alt">포기</button>
    </div>
    <div class="act">
      <button class="atk" data-k="KeyQ" data-slot="atk">때리기</button><button class="jmp" data-k="Space" data-hold data-slot="jump">점프</button>
      <button class="run" data-run data-slot="run">달리기</button>
      <button class="horn" data-k="KeyG" data-hold data-slot="G">경적</button><button class="dive" data-k="KeyC" data-hold data-slot="C">잠수</button>
    </div>
    <div class="top"><button data-k="KeyM">지도</button><button data-k="KeyV">시점</button><button data-fs>⛶</button><button data-k="Escape">☰</button></div>`;
  document.body.appendChild(el);
  const canvas = document.querySelector('canvas'); if (canvas) canvas.style.touchAction = 'none';
  const pad = el.querySelector('.pad'), base = el.querySelector('.base'), knob = el.querySelector('.knob'), hintpad = el.querySelector('.hintpad');

  // ---- the stick ----
  rig.touch = { f: 0, r: 0, run: false };
  let id = null, ox = 0, oy = 0, used = false;
  const R = 55;
  pad.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId; ox = e.clientX; oy = e.clientY; try { pad.setPointerCapture(id); } catch { /* synthetic pointer */ }
    const top = pad.getBoundingClientRect().top;
    for (const n of [base, knob]) { n.style.display = 'block'; n.style.left = `${ox}px`; n.style.top = `${oy - top}px`; }
    if (!used) { used = true; hintpad.style.opacity = '0'; setTimeout(() => hintpad.remove(), 500); }
    rig.touch.f = rig.touch.r = 0;
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.left = `${ox + dx}px`; knob.style.top = `${oy + dy - pad.getBoundingClientRect().top}px`;
    rig.touch.f = -dy / R; rig.touch.r = dx / R;
  });
  const end = (e) => { if (e.pointerId !== id) return; id = null; base.style.display = knob.style.display = 'none'; rig.touch.f = rig.touch.r = 0; };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);

  // ---- buttons ----
  const runBtn = el.querySelector('[data-run]');
  const fsBtn = el.querySelector('[data-fs]');
  const root = document.documentElement;
  const canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  if (!canFs) fsBtn.hidden = true;            // iPhone Safari: no element fullscreen
  for (const b of el.querySelectorAll('button')) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (b === runBtn) { rig.touch.run = !rig.touch.run; b.classList.toggle('on', rig.touch.run); return; }
      if (b === fsBtn) {
        if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        else {
          const p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: 'hide' });
          if (p && p.then) p.then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
        }
        return;
      }
      b.classList.add('on'); emitKey('keydown', b.dataset.k);
      if (!b.hasAttribute('data-hold')) setTimeout(() => { b.classList.remove('on'); emitKey('keyup', b.dataset.k); }, 120);
    });
    if (b.hasAttribute('data-hold')) {
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { if (b.classList.contains('on')) { b.classList.remove('on'); emitKey('keyup', b.dataset.k); } });
    }
  }
  // the offer card's accept strip (hud.js .offer .go) = E
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest && e.target.closest('#hud .offer .go:not(.off)')) { e.preventDefault(); tap('KeyE'); }
  });

  // ---- portrait banner (once per visit) ----
  let turnShown = false;
  const checkTurn = () => {
    if (turnShown || innerWidth >= innerHeight) return;
    turnShown = true;
    const t = document.createElement('div'); t.className = 'turn';
    t.innerHTML = '<b>⟳</b>휴대폰을 가로로 돌리면<br>거리가 훨씬 넓게 보여요<small>탭해서 닫기</small>';
    t.addEventListener('pointerdown', (e) => { e.preventDefault(); t.remove(); });
    el.appendChild(t);
    setTimeout(() => t.remove(), 6000);
  };
  checkTurn();
  addEventListener('resize', checkTurn);

  // ---- context: which buttons show, with what label ----
  const slots = {};
  for (const b of el.querySelectorAll('[data-slot]')) (slots[b.dataset.slot] ||= []).push(b);
  const show = (name, v) => { for (const b of slots[name] || []) b.hidden = !v; };
  const label = (name, text) => { for (const b of slots[name] || []) { b.hidden = !text; if (text && b.textContent !== text) b.textContent = text; } };
  let acc = 0;
  return {
    el,
    /** called every frame by main.js; re-reads the context 8 times a second */
    update(dt) {
      acc += dt; if (acc < 0.125) return; acc = 0;
      const c = ctx() || {};
      label('E', c.E); label('F', c.F); label('R', c.R); show('X', c.X);
      show('atk', c.atk); show('jump', c.jump); show('run', c.run); show('G', c.G); show('C', c.C);
      if (!c.run && rig.touch.run) { rig.touch.run = false; runBtn.classList.remove('on'); }
    },
  };
}

/** Rewrite a keyboard instruction for a touch player ("E로 주울 수 있어요" → "'곤봉 줍기' 버튼으로…"), used by hud.js
 *  for toasts and the offer card. Only the phrases the game actually uses; anything else passes through. */
export function touchText(s) {
  if (!s) return s;
  return s
    .replace(/^E\s+/, '탭해서 ')
    .replace('클릭(Q)으로', "'때리기' 버튼으로")
    .replace('E로 주울 수 있어요', "'곤봉 줍기' 버튼으로 주울 수 있어요")
    .replace(/\(E: /g, '(버튼: ')
    .replace('W 걷기 · Shift 빨리 · A/D 방향', '스틱으로 걷기 · 달리기 버튼으로 빨리')
    .replace('C 누르고 있기: 내려가기 · Space: 올라가기', "'잠수' 누르고 있기: 내려가기 · '점프': 올라가기")
    .replace(/에 F$/, "에 다가가 '타기' 버튼")
    .replace(/F로 타고/g, "'타기' 버튼으로 타고")
    .replace(/F로/g, "'타기' 버튼으로")
    .replace('조건을 맞추고 E', '조건을 맞추면 탭');
}

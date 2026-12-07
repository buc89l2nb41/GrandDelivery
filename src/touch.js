// Touch controls (METHODS §25.8): shown only on touch-first devices (coarse pointer).
//   left half   a floating virtual stick: touch anywhere, drag; the offset (radius 55 px) becomes rig.touch
//               {f, r} which CameraRig.axis() mixes in like the gamepad (analog throttle/steering)
//   right half  the canvas itself: the existing pointer-drag camera works with fingers (touch-action: none)
//   buttons     F 타기 · G 경적 (hold) · E 사용 · 달리기 (toggle) · X · R · ☰ menu · 플레이(C), sent as logical key
//               events (keys.js emitKey) so every existing handler works unchanged
// On small screens the HUD is scaled down by a media query (hud.js CSS is untouched).
import { emitKey } from './keys.js';

const CSS = `
#touch { position: fixed; inset: 0; pointer-events: none; z-index: 5; font-family: "Segoe UI", system-ui, sans-serif; }
#touch .pad { position: absolute; left: 0; top: 30%; width: 45%; bottom: 0; pointer-events: auto; touch-action: none; }
#touch .base, #touch .knob { position: absolute; border-radius: 50%; transform: translate(-50%, -50%); display: none; }
#touch .base { width: 120px; height: 120px; background: rgba(255,255,255,.12); border: 2px solid rgba(255,255,255,.35); }
#touch .knob { width: 54px; height: 54px; background: rgba(242,162,58,.75); }
#touch .btns { position: absolute; right: 14px; bottom: 16px; display: grid; grid-template-columns: repeat(3, 62px); gap: 10px; pointer-events: auto; }
#touch button { width: 62px; height: 62px; border-radius: 50%; border: 2px solid rgba(255,255,255,.4); background: rgba(20,24,28,.6); color: #fff;
  font: 700 14px/1 inherit; touch-action: none; user-select: none; -webkit-user-select: none; }
#touch button.on { background: rgba(242,162,58,.8); color: #1b1b1b; }
#touch .top { position: absolute; right: 14px; top: 96px; display: flex; gap: 8px; pointer-events: auto; }
#touch .top button { width: 50px; height: 46px; border-radius: 23px; font-size: 12px; white-space: nowrap; }
@media (max-width: 760px) {
  #hud .mission { width: 190px; padding: 8px 10px; transform: scale(.85); transform-origin: top left; }
  #hud .map { width: 120px; height: 120px; left: 12px; bottom: auto; top: 46%; }
  #hud .money { font-size: 22px; } #hud .bar { width: 140px; }
  #hud .toast { font-size: 15px; white-space: normal; width: 80vw; text-align: center; }
  #hud .hint { display: none !important; }
  #hud .speedo { transform: scale(.7); transform-origin: bottom right; bottom: 250px; }
  #help { display: none; }
}
`;

export const isTouchDevice = () => (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && matchMedia('(pointer: coarse)').matches;

export function createTouch(rig, force = false) {
  if (!force && !isTouchDevice()) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const el = document.createElement('div'); el.id = 'touch';
  el.innerHTML = `<div class="pad"><div class="base"></div><div class="knob"></div></div>
    <div class="btns"><button data-k="KeyE">사용</button><button data-k="KeyG" data-hold>경적</button><button data-k="KeyF">타기</button>
      <button data-run>달리기</button><button data-k="KeyX">포기</button><button data-k="KeyR">재도전</button><button data-k="Space" data-hold>점프</button><button data-k="KeyC" data-hold>잠수</button><button data-k="KeyQ">때리기</button><button data-k="KeyM">지도</button></div>
    <div class="top"><button data-k="KeyV">시점</button><button data-k="Escape">☰</button></div>`;
  document.body.appendChild(el);
  document.querySelector('canvas').style.touchAction = 'none';
  const pad = el.querySelector('.pad'), base = el.querySelector('.base'), knob = el.querySelector('.knob');
  rig.touch = null;
  let id = null, ox = 0, oy = 0;
  const R = 55;
  pad.addEventListener('pointerdown', (e) => {
    id = e.pointerId; ox = e.clientX; oy = e.clientY; try { pad.setPointerCapture(id); } catch { /* synthetic pointer */ }
    for (const n of [base, knob]) { n.style.display = 'block'; n.style.left = `${ox}px`; n.style.top = `${oy - pad.getBoundingClientRect().top}px`; }
    rig.touch = { f: 0, r: 0, run: rig.touch?.run || false };
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.left = `${ox + dx}px`; knob.style.top = `${oy + dy - pad.getBoundingClientRect().top}px`;
    rig.touch.f = -dy / R; rig.touch.r = dx / R;
  });
  const end = (e) => { if (e.pointerId !== id) return; id = null; base.style.display = knob.style.display = 'none'; if (rig.touch) { rig.touch.f = 0; rig.touch.r = 0; } };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);

  let running = false;
  for (const b of el.querySelectorAll('button')) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (b.hasAttribute('data-run')) { running = !running; b.classList.toggle('on', running); rig.touch = { f: 0, r: 0, ...(rig.touch || {}), run: running }; return; }
      b.classList.add('on'); emitKey('keydown', b.dataset.k);
      if (!b.hasAttribute('data-hold')) setTimeout(() => { b.classList.remove('on'); emitKey('keyup', b.dataset.k); }, 120);
    });
    if (b.hasAttribute('data-hold')) for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { if (b.classList.contains('on')) { b.classList.remove('on'); emitKey('keyup', b.dataset.k); } });
  }
  return el;
}

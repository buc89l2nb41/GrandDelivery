// Key rebinding (METHODS §25.9). Every handler in the game listens for the *default* key codes (KeyW, KeyF…).
// Instead of touching them all, a capture-phase listener on window translates the physical key into the
// default code of the action it is bound to and re-dispatches the event; the original is stopped.
// A default key that was moved to another action is swallowed, so it does not fire twice.
// Events from the gamepad and the touch buttons are already "logical" and go through untouched (emitKey).
export const ACTIONS = [
  ['forward', 'KeyW', '앞으로 / 가속'], ['back', 'KeyS', '뒤로 / 브레이크'], ['left', 'KeyA', '왼쪽'], ['right', 'KeyD', '오른쪽'],
  ['run', 'ShiftLeft', '달리기'], ['vehicle', 'KeyF', '차량 타기·내리기'], ['horn', 'KeyG', '경적'], ['use', 'KeyE', '상호작용 (차이·소·배·펌프)'],
  ['abandon', 'KeyX', '미션 포기'], ['retry', 'KeyR', '다시 도전'], ['camera', 'KeyV', '카메라 시점 (3인칭 / 1인칭)'],
  ['jump', 'Space', '점프 / 물속에서 떠오르기'], ['dive', 'KeyC', '잠수 (수영 중 누르고 있기)'], ['map', 'KeyM', '전체 지도'], ['attack', 'KeyQ', '때리기 (마우스 클릭이 기본)'],
];
const DEFAULT = Object.fromEntries(ACTIONS.map(([a, c]) => [a, c]));

/** dispatch a logical key event (skips remapping) */
export function emitKey(type, code) {
  const e = new KeyboardEvent(type, { code, key: code === 'Escape' ? 'Escape' : code.slice(-1).toLowerCase() });
  e.logical = true;
  window.dispatchEvent(e);
}

export function createKeymap(settings, onChange = () => {}) {
  // §45: V became the camera view key (was attack; the camera was C). A save from before keeps those old
  // defaults as explicit bindings, which would now clash: forget them once.
  if (settings.keys && !settings.keysV2) {
    if (settings.keys.attack === 'KeyV') delete settings.keys.attack;
    if (settings.keys.camera === 'KeyC') delete settings.keys.camera;
  }
  settings.keysV2 = true;
  settings.keys = { ...DEFAULT, ...(settings.keys || {}) };
  let capture = null;                         // { action, resolve } while waiting for a key in the menu
  let phys2def = new Map(), swallowed = new Set();
  function rebuild() {
    phys2def = new Map(); swallowed = new Set();
    for (const [a, def] of Object.entries(DEFAULT)) {
      const phys = settings.keys[a];
      if (phys !== def) { phys2def.set(phys, def); swallowed.add(def); }
    }
    for (const k of phys2def.keys()) swallowed.delete(k);   // a default code that now belongs to another action
  }
  rebuild();

  function handle(e) {
    if (e.logical || e.target?.tagName === 'INPUT' || e.target?.tagName === 'SELECT') return;
    if (capture) {
      if (e.type !== 'keydown') { e.stopImmediatePropagation(); return; }
      e.stopImmediatePropagation(); e.preventDefault();
      const c = capture; capture = null;
      if (e.code !== 'Escape') {
        // swap if the key is used by another action
        const other = Object.keys(settings.keys).find((a) => settings.keys[a] === e.code && a !== c.action);
        if (other) settings.keys[other] = settings.keys[c.action];
        settings.keys[c.action] = e.code;
        rebuild(); onChange(settings.keys);
      }
      c.resolve(settings.keys[c.action]);
      return;
    }
    const mapped = phys2def.get(e.code);
    if (mapped) {
      e.stopImmediatePropagation();
      const n = new KeyboardEvent(e.type, { code: mapped, key: mapped.slice(-1).toLowerCase(), repeat: e.repeat });
      n.logical = true;
      window.dispatchEvent(n);
    } else if (swallowed.has(e.code)) e.stopImmediatePropagation();
  }
  window.addEventListener('keydown', handle, true);
  window.addEventListener('keyup', handle, true);

  return {
    /** wait for the next key press and bind it to `action` (Esc cancels); resolves to the bound code */
    listen: (action) => new Promise((resolve) => { capture = { action, resolve }; }),
    reset() { settings.keys = { ...DEFAULT }; rebuild(); onChange(settings.keys); },
    label: (code) => code.replace(/^Key/, '').replace(/^Digit/, '').replace('Left', ' L').replace('Right', ' R').replace('Arrow', '방향 '),
    get keys() { return settings.keys; },
  };
}

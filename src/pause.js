// Pause menu (METHODS §24.5): Esc (or the gamepad Start button) freezes the simulation and shows
// controls, side-job records and settings (volume, music, mouse sensitivity, render quality). Settings apply
// immediately and are saved with the game. The menu also opens by itself when the tab is hidden.
const CSS = `
#pause { position: fixed; inset: 0; display: none; place-items: center; background: rgba(10,12,14,.55); backdrop-filter: blur(3px);
  font-family: "Segoe UI", "Nirmala UI", system-ui, sans-serif; color: #fff; z-index: 10; }
#pause.on { display: grid; }
#pause .box { width: 560px; max-width: 92vw; background: rgba(22,26,30,.92); border-left: 4px solid #f2a23a; border-radius: 6px 12px 12px 6px; padding: 18px 22px; }
#pause h1 { margin: 0 0 2px; font-size: 24px; } #pause .sub { color: #e7d9c0; opacity: .8; font-size: 13px; margin-bottom: 12px; }
#pause h2 { font-size: 12px; letter-spacing: .14em; color: #f2a23a; margin: 14px 0 6px; }
#pause table { width: 100%; font-size: 13px; border-collapse: collapse; } #pause td { padding: 3px 4px; } #pause td:last-child { text-align: right; color: #ffe3a3; }
#pause .keys { font-size: 13px; line-height: 1.7; color: #ddd; columns: 2; }
#pause label { display: flex; align-items: center; gap: 10px; font-size: 13px; margin: 6px 0; } #pause label span { width: 120px; }
#pause input[type=range] { flex: 1; } #pause select, #pause button { font: inherit; }
#pause .row { display: flex; gap: 10px; margin-top: 16px; }
#pause button { background: #f2a23a; color: #1b1b1b; border: 0; border-radius: 6px; padding: 8px 16px; font-weight: 700; cursor: pointer; }
#pause .binds { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; font-size: 13px; }
#pause .binds div { display: flex; justify-content: space-between; align-items: center; }
#pause .binds button { padding: 3px 10px; min-width: 64px; background: #39414a; color: #fff; font-weight: 600; }
#pause .binds button.wait { background: #f2a23a; color: #1b1b1b; }
#pause .box { max-height: 92vh; overflow-y: auto; }
#pause button.ghost { background: transparent; color: #ccc; border: 1px solid #666; }
`;

const JOB_FMT = {
  taxi: (r) => `최고 요금 ₹${r.best}`,
  chai: (r) => `최고 남은 시간 ${r.best.toFixed(1)}초`,
  cow: (r) => `최단 ${r.best.toFixed(1)}초`,
  trial: (r) => `최고 기록 ${r.best.toFixed(1)}초`,
  river: (r) => `최단 ${r.best.toFixed(1)}초`,
};

export function createPause({ save, jobs, onSettings, onReset, onResume = () => {}, keymap = null, actions = [] }) {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const el = document.createElement('div'); el.id = 'pause';
  el.innerHTML = `<div class="box">
    <h1>일시정지</h1><div class="sub">विराम · Esc로 계속</div>
    <h2>조작</h2>
    <div class="keys">WASD 이동 · Shift 달리기<br>F 차량 타기/내리기<br>G 경적 (앞사람이 비켜요)<br>E 차이 · 소 · 나룻배 · 손펌프<br>Space 점프 · M 전체 지도<br>수영 중 C 잠수 · Space 떠오르기<br>클릭 / Q 때리기 (근접 공격)<br>
      X 미션 포기 · R 다시 도전<br>V 3인칭 / 1인칭<br>U HUD 숨김 · H 룩 튜닝<br>게임패드: 왼스틱 이동, RT/LT 가속·브레이크, A 타기, X 경적, Y 상호작용, RB 때리기, 십자 위 시점</div>
    <h2>사이드 잡 기록</h2><table class="rec"></table>
    <h2>설정</h2>
    <label><span>밝기</span><input type="range" min="0.6" max="1.4" step="0.05" name="bright"></label>
    <label><span>음량</span><input type="range" min="0" max="1" step="0.05" name="volume"></label>
    <label><span>음악</span><input type="range" min="0" max="1" step="0.05" name="music"></label>
    <label><span>마우스 감도</span><input type="range" min="0.3" max="2.5" step="0.05" name="sens"></label>
    <label><span>화질</span><select name="quality"><option value="high">높음 (그림자 2048)</option><option value="mid">중간</option><option value="low">낮음 (저사양)</option></select></label>
    <h2>키 설정 <small style="color:#aaa;letter-spacing:0">(버튼을 누르고 새 키 · Esc 취소)</small></h2><div class="binds"></div>
    <div class="row"><button class="resume">계속하기</button><button class="ghost keyreset">키 기본값</button><button class="ghost reset">저장 초기화</button></div>
  </div>`;
  document.body.appendChild(el);
  const q = (s) => el.querySelector(s);
  let open = false;

  for (const name of ['bright', 'volume', 'music', 'sens', 'quality']) {
    const input = q(`[name=${name}]`);
    input.addEventListener('input', () => {
      save.settings[name] = name === 'quality' ? input.value : Number(input.value);
      onSettings(save.settings, name);
    });
  }
  // the button click is a user gesture, so the game can take the mouse back right away (§65); Esc cannot (a key
  // press that closes the menu does not let a page lock the pointer), there the next click on the view does it
  q('.resume').addEventListener('click', () => { set(false); onResume(); });
  q('.reset').addEventListener('click', () => { if (confirm('돈과 기록을 모두 지울까요?')) onReset(); });

  if (keymap) q('.keyreset').addEventListener('click', () => { keymap.reset(); render(); });
  else q('.keyreset').style.display = 'none';
  function renderBinds() {
    if (!keymap) return;
    const box = q('.binds');
    box.innerHTML = actions.map(([a, , label]) => `<div><span>${label}</span><button data-a="${a}">${keymap.label(keymap.keys[a])}</button></div>`).join('');
    for (const b of box.querySelectorAll('button')) {
      b.addEventListener('click', async () => {
        b.classList.add('wait'); b.textContent = '키 입력…';
        await keymap.listen(b.dataset.a);
        renderBinds();
      });
    }
  }
  function render() {
    renderBinds();
    for (const name of ['bright', 'volume', 'music', 'sens', 'quality']) q(`[name=${name}]`).value = save.settings[name];
    q('.rec').innerHTML = jobs.map((J) => {
      const r = save.records[J.id];
      return `<tr><td>${J.title}</td><td>${r ? `${(JOB_FMT[J.id] || ((x) => `최고 ${x.best}`))(r)} · ${r.wins}회 성공` : '—'}</td></tr>`;
    }).join('');
  }
  function set(v) { open = v; el.classList.toggle('on', v); if (v) { render(); if (document.pointerLockElement) document.exitPointerLock(); } }   // menu needs the cursor (§39)

  window.addEventListener('keydown', (e) => { if (e.code === 'Escape') set(!open); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) set(true); });
  return { get open() { return open; }, set, toggle: () => set(!open) };
}

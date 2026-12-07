// Original HUD: mission card (top-left), circular minimap (bottom-left), health + rupees (top-right), toasts.
import * as THREE from 'three';

const CSS = `
#hud { position: fixed; inset: 0; pointer-events: none; font-family: "Segoe UI", "Nirmala UI", system-ui, sans-serif; color: #fff; }
#hud .mission { position: absolute; left: 18px; top: 18px; width: 300px; background: linear-gradient(160deg, rgba(20,24,28,.78), rgba(20,24,28,.55));
  border-left: 4px solid #f2a23a; border-radius: 4px 10px 10px 4px; padding: 12px 14px; backdrop-filter: blur(4px); box-shadow: 0 6px 20px rgba(0,0,0,.25); }
#hud .mission .tag { font-size: 11px; letter-spacing: .14em; color: #f2a23a; font-weight: 700; }
#hud .mission .title { font-size: 17px; font-weight: 700; margin: 2px 0 6px; }
#hud .mission .hi { font-size: 12px; color: #e7d9c0; opacity: .85; margin-bottom: 8px; }
#hud .mission ul { list-style: none; margin: 0; padding: 0; font-size: 13px; }
#hud .mission li { padding: 3px 0 3px 22px; position: relative; color: #d8d8d8; }
#hud .mission li::before { content: ''; position: absolute; left: 2px; top: 7px; width: 10px; height: 10px; border: 2px solid #9aa; border-radius: 50%; }
#hud .mission li.active { color: #fff; font-weight: 600; }
#hud .mission li.active::before { border-color: #f2a23a; background: #f2a23a55; }
#hud .mission li.done { color: #8fb996; text-decoration: line-through; }
#hud .mission li.done::before { border-color: #6fbf73; background: #6fbf73; }
/* quest offer (METHODS §66): walking up to a quest giver shows what the job is before you take it */
#hud .offer { position: absolute; left: 50%; bottom: 92px; transform: translate(-50%, 12px); width: 360px; opacity: 0; transition: opacity .18s, transform .18s;
  background: linear-gradient(160deg, rgba(20,24,28,.9), rgba(20,24,28,.72)); border-left: 4px solid #f2a23a; border-radius: 4px 12px 12px 4px; padding: 12px 16px 10px;
  box-shadow: 0 8px 26px rgba(0,0,0,.35); pointer-events: none; }
#hud .offer.show { opacity: 1; transform: translate(-50%, 0); }
#hud .offer .who { font-size: 12px; color: #e7d9c0; opacity: .9; }
#hud .offer .title { font-size: 18px; font-weight: 800; margin: 1px 0 2px; }
#hud .offer .hi { font-size: 12px; color: #e7d9c0; opacity: .7; margin-bottom: 6px; }
#hud .offer .desc { font-size: 13px; color: #eee; line-height: 1.45; margin-bottom: 8px; }
#hud .offer .row { font-size: 12.5px; color: #cfd6dc; margin: 2px 0; }
#hud .offer .row b { color: #fff; font-weight: 700; }
#hud .offer .ok { color: #8fdc93; } #hud .offer .no { color: #ff8a7a; }
#hud .offer .go { margin-top: 9px; font-size: 14px; font-weight: 800; color: #1b1b1b; background: #f2a23a; display: inline-block; padding: 4px 12px; border-radius: 6px; }
#hud .offer .go.off { background: #59636b; color: #dfe3e6; }
#hud .mission .timer { margin-top: 8px; font-size: 13px; color: #ffd08a; font-variant-numeric: tabular-nums; }
#hud .stats { position: absolute; right: 18px; top: 18px; text-align: right; }
#hud .money { font-size: 30px; font-weight: 800; color: #ffe3a3; text-shadow: 0 2px 8px rgba(0,0,0,.5); font-variant-numeric: tabular-nums; }
#hud .money small { font-size: 18px; margin-right: 2px; color: #f2a23a; }
#hud .bar { position: relative; width: 220px; height: 12px; border-radius: 7px; background: rgba(0,0,0,.45); overflow: hidden; margin: 6px 0 0 auto; border: 1px solid rgba(255,255,255,.25); }
#hud .bar > div { position: relative; height: 100%; width: 100%; background: linear-gradient(90deg, #e2463c, #f2a23a); transition: width .12s; }
/* hit feedback on the health bar (METHODS §38) */
#hud .bar > .lag { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; background: #fff3d6; transition: width .5s cubic-bezier(.4,0,.6,1); }
#hud .bar > .flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; }
#hud .bar.hurt > .flash { animation: hpflash .35s ease-out; }
#hud .bar.hurt { animation: hpshake .32s cubic-bezier(.36,.07,.19,.97); border-color: #ff6a55; box-shadow: 0 0 14px rgba(255,70,50,.75); }
#hud .bar.low { border-color: #ff4a3a; animation: hplow .9s ease-in-out infinite; }
#hud .bar.low.hurt { animation: hpshake .32s cubic-bezier(.36,.07,.19,.97); }
#hud .barlabel.low { color: #ff7a66; opacity: 1; animation: hplowtxt .9s ease-in-out infinite; }
#hud .dmg { position: absolute; right: 228px; top: 38px; font-size: 22px; font-weight: 900; color: #ff5040; pointer-events: none; white-space: nowrap;
  text-shadow: 0 0 6px rgba(0,0,0,.8), 0 2px 0 #4a0a05; animation: dmgfly .95s cubic-bezier(.2,.8,.3,1) forwards; }
#hud .dmg.big { font-size: 30px; color: #ff2d1f; }
#hud .dmg.tox { color: #a8c94a; font-size: 18px; text-shadow: 0 0 6px rgba(0,0,0,.8); }
#hud .lowvig { position: absolute; inset: 0; pointer-events: none; opacity: 0; box-shadow: inset 0 0 220px rgba(150,0,0,.6); animation: hplowvig .9s ease-in-out infinite; }
@keyframes hpflash { 0% { opacity: .85; } 100% { opacity: 0; } }
@keyframes hpshake { 10%, 90% { transform: translateX(-2px); } 20%, 80% { transform: translateX(4px); } 30%, 50%, 70% { transform: translateX(-6px); } 40%, 60% { transform: translateX(6px); } }
@keyframes hplow { 0%, 100% { box-shadow: 0 0 4px rgba(255,40,30,.3); } 50% { box-shadow: 0 0 16px rgba(255,40,30,.95); } }
@keyframes hplowtxt { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
@keyframes hplowvig { 0%, 100% { opacity: calc(var(--low, 0) * .35); } 50% { opacity: var(--low, 0); } }
@keyframes dmgfly { 0% { transform: translate(14px, 4px) scale(1.6); opacity: 0; } 12% { transform: translate(0, 0) scale(1); opacity: 1; }
  100% { transform: translate(-26px, -34px) scale(.9); opacity: 0; } }
#hud .barlabel { font-size: 11px; letter-spacing: .12em; opacity: .8; margin-top: 4px; }
#hud .map { position: absolute; left: 22px; bottom: 22px; width: 190px; height: 190px; border-radius: 50%; overflow: hidden;
  border: 3px solid rgba(242,162,58,.9); box-shadow: 0 6px 24px rgba(0,0,0,.35), inset 0 0 0 2px rgba(0,0,0,.4); background: #2b2722; }
#hud .map canvas { width: 100%; height: 100%; }
#hud .toast { position: absolute; left: 50%; top: 16%; transform: translateX(-50%); padding: 12px 26px; border-radius: 8px; font-size: 22px; font-weight: 800;
  background: rgba(20,24,28,.72); border-bottom: 3px solid #f2a23a; opacity: 0; transition: opacity .3s; white-space: nowrap; }
#hud .toast.show { opacity: 1; }
#hud .hint { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); font-size: 14px; background: rgba(0,0,0,.45); padding: 6px 14px; border-radius: 16px; }
#hud .hit { position: absolute; inset: 0; box-shadow: inset 0 0 160px rgba(200,30,20,.0); transition: box-shadow .4s; }
#hud .hit.on { box-shadow: inset 0 0 160px rgba(200,30,20,.55); transition: none; }
#hud .speedo { position: absolute; right: 22px; bottom: 150px; width: 132px; height: 132px; border-radius: 50%; display: none;
  background: radial-gradient(circle, rgba(20,24,28,.82) 58%, transparent 59%), conic-gradient(from 225deg, #f2a23a var(--p, 0%), rgba(255,255,255,.14) 0 75%, transparent 0);
  box-shadow: 0 6px 20px rgba(0,0,0,.3); text-align: center; }
#hud .speedo b { display: block; font-size: 38px; font-weight: 800; margin-top: 34px; font-variant-numeric: tabular-nums; line-height: 1; }
#hud .speedo span { font-size: 11px; letter-spacing: .14em; opacity: .75; }
#hud .nav { position: absolute; left: 50%; top: 18px; transform: translateX(-50%); display: none; align-items: center; gap: 8px;
  background: rgba(20,24,28,.6); padding: 5px 14px 5px 8px; border-radius: 18px; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
#hud .nav i { display: block; width: 26px; height: 26px; transition: transform .08s linear; }
#hud .nav i::before { content: ''; display: block; margin: 2px auto 0; width: 0; height: 0; border-left: 9px solid transparent; border-right: 9px solid transparent; border-bottom: 22px solid var(--c, #f2a23a); }
#hud .heat { margin-top: 6px; font-size: 22px; letter-spacing: 2px; color: rgba(255,255,255,.25); text-shadow: 0 2px 6px rgba(0,0,0,.5); display: none; }
#hud .heat b { color: #ffd54a; font-weight: 400; }
#hud .heat.chase b { animation: blink .5s steps(2) infinite; }
@keyframes blink { 50% { color: #4f7cff; } }
#hud .pops { position: absolute; right: 18px; top: 58px; width: 220px; height: 0; }
#hud .pop { position: absolute; right: 0; font-size: 22px; font-weight: 800; color: #9be37a; text-shadow: 0 2px 6px rgba(0,0,0,.6); animation: pop 1.6s ease-out forwards; }
#hud .pop.neg { color: #ff7a6b; }
#hud .tox { width: 220px; height: 8px; border-radius: 5px; background: rgba(0,0,0,.45); overflow: hidden; margin: 6px 0 0 auto; border: 1px solid rgba(255,255,255,.2); display: none; }
#hud .tox > div { height: 100%; width: 0; background: linear-gradient(90deg, #9ccc65, #827717); transition: width .25s; }
#hud .breath { width: 220px; height: 8px; border-radius: 5px; background: rgba(0,0,0,.45); overflow: hidden; margin: 6px 0 0 auto; border: 1px solid rgba(255,255,255,.2); display: none; }
#hud .breath > div { height: 100%; width: 100%; background: linear-gradient(90deg, #4fc3f7, #b3e5fc); transition: width .2s; }
#hud .breath.low > div { background: linear-gradient(90deg, #ef5350, #ffab91); }
#hud .breathlabel { font-size: 11px; letter-spacing: .12em; opacity: .8; margin-top: 3px; display: none; color: #b3e5fc; }
#hud .toxlabel { font-size: 11px; letter-spacing: .12em; opacity: .8; margin-top: 3px; display: none; color: #c5e1a5; }
#hud .grime { position: absolute; inset: 0; opacity: 0; background: radial-gradient(ellipse at center, transparent 45%, rgba(85,105,30,.65) 100%); }
#hud .under { position: absolute; inset: 0; display: none; overflow: hidden; background: radial-gradient(ellipse at 50% 20%, rgba(120,118,50,.18), rgba(28,30,10,.55) 85%); }
#hud .under::before { content: ''; position: absolute; left: -20%; top: -30%; width: 140%; height: 120%; opacity: .5;
  background: repeating-linear-gradient(100deg, transparent 0 60px, rgba(235,220,140,.10) 70px 95px, transparent 110px 170px);
  -webkit-mask-image: linear-gradient(to bottom, #000, transparent 75%); mask-image: linear-gradient(to bottom, #000, transparent 75%); animation: shafts 7s ease-in-out infinite alternate; }
@keyframes shafts { from { transform: translateX(-40px) skewX(-4deg); } to { transform: translateX(40px) skewX(4deg); } }
/* water on the lens after surfacing (METHODS §32): blurred, rim-lit drops that cling, then slide off */
.lens { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
.lens .sheet { position: absolute; inset: -5% 0 0 0; backdrop-filter: blur(5px) brightness(1.05); -webkit-backdrop-filter: blur(5px) brightness(1.05);
  background: linear-gradient(to bottom, rgba(190,185,140,.10), rgba(110,105,55,.22)); transition: transform .6s cubic-bezier(.55,0,.9,.5), opacity .6s; }
.lens i { position: absolute; border-radius: 50% 50% 47% 53% / 58% 56% 44% 42%;
  backdrop-filter: blur(2px) brightness(1.18) contrast(1.08); -webkit-backdrop-filter: blur(2px) brightness(1.18) contrast(1.08);
  box-shadow: inset 0 -3px 4px rgba(255,252,230,.38), inset 0 3px 5px rgba(20,18,5,.35), 0 1px 3px rgba(0,0,0,.18);
  background: radial-gradient(circle at 35% 70%, rgba(255,255,240,.22), transparent 45%); }
@keyframes pop { 0% { transform: translateY(8px); opacity: 0; } 15% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(-34px); opacity: 0; } }
`;

export function createHUD() {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'hud';
  const lens = document.createElement('div'); lens.className = 'lens'; document.body.appendChild(lens);
  root.innerHTML = `
    <div class="mission"><div class="tag">DELIVERY · डिलीवरी</div><div class="title"></div><div class="hi"></div><ul></ul><div class="timer"></div></div>
    <div class="stats"><div class="money"><small>₹</small><span>0</span></div><div class="bar"><i class="lag"></i><div></div><i class="flash"></i></div><div class="barlabel">HEALTH</div><div class="tox"><div></div></div><div class="toxlabel">오염 · CONTAMINATION</div><div class="breath"><div></div></div><div class="breathlabel">숨 · BREATH</div><div class="heat"></div></div>
    <div class="map"><canvas width="380" height="380"></canvas></div>
    <div class="under"></div><div class="grime"></div><div class="toast"></div><div class="hint"></div><div class="hit"></div><div class="lowvig"></div>
    <div class="speedo"><b>0</b><span>KM/H</span></div><div class="nav"><i></i><span></span></div><div class="pops"></div><div class="offer"></div>`;
  document.body.appendChild(root);
  const q = (s) => root.querySelector(s);
  const mapCtx = q('.map canvas').getContext('2d');
  let toastTimer = 0, moneyShown = 0, moneyTarget = 0, lastMission = '';

  const hp = { v: null, pool: 0, stack: 0, lagT: 0, hurtT: 0 };   // health-bar hit feedback state (§38)
  return {
    // tag/colour let side jobs (missions.js) reuse the card; only touches the DOM when something changed
    setMission(title, hi, steps, activeIdx, tag = 'DELIVERY · डिलीवरी', color = '#f2a23a') {
      const key = [title, hi, steps.join('|'), activeIdx, tag, color].join('#');
      if (key === lastMission) return;
      lastMission = key;
      q('.mission .tag').textContent = tag;
      q('.mission .tag').style.color = color;
      q('.mission').style.borderLeftColor = color;
      q('.mission .title').textContent = title;
      q('.mission .hi').textContent = hi;
      q('.mission ul').innerHTML = steps.map((s, i) => `<li class="${i < activeIdx ? 'done' : i === activeIdx ? 'active' : ''}">${s}</li>`).join('');
    },
    setTimer(text) { q('.mission .timer').textContent = text; },
    /** quest offer card (§66): o = { who, title, hi, desc, need, needOk, needHow, pay, best, color } or null to hide */
    offer(o) {
      const el = q('.offer');
      if (!o) { el.classList.remove('show'); this._offerKey = null; return; }
      const key = o.title + o.needOk + (o.best || '') + (o.go || '') + (o.pay || '');
      const [needL, payL] = o.labels || ['조건', '보상'];
      const tf = (t) => (this.textFilter && t ? this.textFilter(t) : t);   // touch wording (§83)   // the ferryman's card: fare / destination (§74)
      if (this._offerKey !== key) {
        this._offerKey = key;
        el.style.borderLeftColor = o.color;
        el.innerHTML = `<div class="who">${o.who}</div><div class="title" style="color:${o.color}">${o.title}</div><div class="hi">${o.hi}</div>`
          + `<div class="desc">${tf(o.desc)}</div>`
          + `<div class="row">${needL}: <b class="${o.needOk ? 'ok' : 'no'}">${o.need}${o.needOk ? ' ✓' : ''}</b>${o.needOk ? '' : ` — ${tf(o.needHow)}`}</div>`
          + `<div class="row">${payL}: <b>${o.pay}</b>${o.best ? ` · 최고 기록 <b>${o.best}</b>` : ''}</div>`
          + `<div class="go${o.needOk ? '' : ' off'}">${tf(o.go || (o.needOk ? 'E  수락하기' : '조건을 맞추고 E'))}</div>`;
      }
      el.classList.add('show');
    },
    /** health 0..100, called every frame. A drop also plays the hit feedback (METHODS §38): the bar flashes and
     *  shakes, a pale "lost" chunk lingers behind the fill and drains after 0.4 s, and a red damage number pops
     *  out beside the bar. Slow drains (river contamination, a fraction per frame) are pooled and shown as a
     *  small green number every 3 points. Under 30 the bar, its label and a red vignette pulse like a heartbeat. */
    setHealth(h) {
      h = Math.max(0, Math.min(100, h));
      const bar = q('.bar'), fill = q('.bar > div'), lag = q('.bar > .lag');
      const prev = hp.v; hp.v = h;
      fill.style.width = `${h}%`;
      if (prev === null || h >= prev) {                 // first call / healing: the lost chunk follows at once
        if (prev === null || h > prev) { clearTimeout(hp.lagT); lag.style.transition = 'none'; lag.style.width = `${h}%`; }
      } else {
        const d = prev - h;
        if (d >= 0.9) {                                 // a blow
          bar.classList.remove('hurt'); void bar.offsetWidth; bar.classList.add('hurt');
          clearTimeout(hp.hurtT); hp.hurtT = setTimeout(() => bar.classList.remove('hurt'), 360);
          this.damage(d, d >= 12 ? 'big' : '');
          clearTimeout(hp.lagT);
          hp.lagT = setTimeout(() => { lag.style.transition = ''; lag.style.width = `${hp.v}%`; }, 420);
        } else {                                        // a slow drain
          hp.pool += d;
          if (hp.pool >= 3) { this.damage(hp.pool, 'tox'); hp.pool = 0; }
          lag.style.transition = 'none'; lag.style.width = `${h}%`;
        }
      }
      const low = h < 30 && h > 0;
      bar.classList.toggle('low', low); q('.barlabel').classList.toggle('low', low);
      q('.lowvig').style.setProperty('--low', low ? (0.35 + 0.65 * (1 - h / 30)).toFixed(2) : '0');
    },
    /** a floating "−n" next to the health bar */
    damage(n, kind = '') {
      const el = document.createElement('div');
      el.className = 'dmg ' + kind;
      el.textContent = `−${Math.round(n)}`;
      el.style.top = `${36 + (hp.stack++ % 3) * 7}px`;
      q('.stats').appendChild(el);
      setTimeout(() => el.remove(), 1000);
    },
    setMoney(m) { moneyTarget = m; },
    /** river contamination 0..100 (METHODS §28.5): a second bar under health + a sickly green vignette */
    setToxic(v) {
      const on = v > 0.5;
      q('.tox').style.display = q('.toxlabel').style.display = on ? 'block' : 'none';
      if (on) q('.tox > div').style.width = `${Math.min(100, v)}%`;
      q('.grime').style.opacity = Math.min(1, v / 80).toFixed(2);
    },
    /** breath while diving (river.js §50): shown only when not full; red under 25 */
    setBreath(v) {
      const on = v < 99.5;
      q('.breath').style.display = q('.breathlabel').style.display = on ? 'block' : 'none';
      if (on) { q('.breath > div').style.width = `${Math.max(0, v)}%`; q('.breath').classList.toggle('low', v < 25); }
    },
    /** murky full-screen tint while the camera is below the river surface */
    setUnderwater(on) { q('.under').style.display = on ? 'block' : 'none'; },
    /** camera broke the surface: a blurry sheet of water drains down the screen, then drops of different sizes
     *  cling to the lens; the big ones run down (fast, accelerating), the small ones just fade (k = 0..1 strength) */
    lensSplash(k = 1) {
      lens.innerHTML = '';
      const W = innerWidth, H = innerHeight;
      const sheet = document.createElement('div'); sheet.className = 'sheet'; lens.appendChild(sheet);
      requestAnimationFrame(() => requestAnimationFrame(() => { sheet.style.transform = `translateY(${H * 1.05}px)`; sheet.style.opacity = '0.3'; }));
      const n = Math.round(14 + 26 * k);
      for (let i = 0; i < n; i++) {
        const d = document.createElement('i'), big = Math.random() < 0.3, s = big ? 22 + Math.random() * 34 : 5 + Math.random() * 16;
        const run = big ? H * (0.25 + Math.random() * 0.6) : Math.random() * 18, delay = 0.25 + Math.random() * 0.9, dur = big ? 0.9 + Math.random() * 1.2 : 1.6 + Math.random();
        Object.assign(d.style, { left: `${Math.random() * W}px`, top: `${Math.random() * H * 0.9 - s}px`, width: `${s}px`, height: `${s * (big ? 1.15 + Math.random() * 0.3 : 0.9 + Math.random() * 0.2)}px`,
          transition: `transform ${dur}s cubic-bezier(.6,0,1,.7) ${delay}s, opacity ${dur * 0.6}s ease ${delay + dur * 0.4}s` });
        lens.appendChild(d);
        requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform = `translateY(${run}px) scaleY(${big ? 1.25 : 1})`; d.style.opacity = '0'; }));
      }
      clearTimeout(this._lensT); this._lensT = setTimeout(() => { lens.innerHTML = ''; }, 3800);
    },
    setHint(t) { q('.hint').textContent = t; q('.hint').style.display = t ? '' : 'none'; },
    hit() { const el = q('.hit'); el.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('on'))); },
    /** text rewrite for touch players (main.js sets touch.js touchText; keyboard wording → button names, §83) */
    textFilter: null,
    toast(msg, secs = 2.5) { const el = q('.toast'); el.textContent = this.textFilter ? this.textFilter(msg) : msg; el.classList.add('show'); toastTimer = secs; },
    /** speedometer: km/h or null to hide; frac 0..1 fills the dial */
    setSpeed(kmh, frac = 0) {
      const el = q('.speedo');
      if (kmh == null) { el.style.display = 'none'; return; }
      el.style.display = 'block';
      el.style.setProperty('--p', `${Math.min(1, frac) * 75}%`);
      el.firstChild.textContent = Math.round(kmh);
    },
    /** direction arrow towards the current objective: angle (rad, 0 = straight ahead, + = right), metres; null hides */
    setNav(angle, dist, color = '#f2a23a') {
      const el = q('.nav');
      if (angle == null) { el.style.display = 'none'; return; }
      el.style.display = 'flex';
      el.firstChild.style.transform = `rotate(${angle}rad)`;
      el.firstChild.style.setProperty('--c', color);
      el.lastChild.textContent = `${Math.round(dist)} m`;
    },
    /** heat stars (police.js): 0..3, chase = blinking */
    setHeat(h, chase) {
      const el = q('.heat'), n = Math.ceil(h - 1e-3);
      const key = `${n}${chase}`;
      if (el.dataset.k === key) return;
      el.dataset.k = key;
      el.style.display = n > 0 ? 'block' : 'none';
      el.classList.toggle('chase', !!chase);
      el.innerHTML = `<b>${'★'.repeat(n)}</b>${'★'.repeat(3 - n)}`;
    },
    /** floating "+₹500" / "−₹20" under the money counter */
    moneyPop(delta) {
      const el = document.createElement('div');
      el.className = `pop${delta < 0 ? ' neg' : ''}`;
      el.textContent = `${delta < 0 ? '−' : '+'}₹${Math.abs(delta).toLocaleString('en-IN')}`;
      q('.pops').appendChild(el);
      setTimeout(() => el.remove(), 1700);
    },
    setVisible(v) { root.style.display = v ? '' : 'none'; },
    update(dt) {
      if (toastTimer > 0 && (toastTimer -= dt) <= 0) q('.toast').classList.remove('show');
      moneyShown += (moneyTarget - moneyShown) * Math.min(1, dt * 6);
      q('.money span').textContent = Math.round(moneyShown).toLocaleString('en-IN');
    },
    // Top-down map in street space, rotated so the view direction points up.
    drawMap({ player, yaw, layout, markers, vehicles, trainZ, trainLen, route = null, near = null }) {
      const c = mapCtx, W = 380, S = 4.2; // px per metre
      c.save();
      c.fillStyle = '#3a342c'; c.fillRect(0, 0, W, W);
      c.translate(W / 2, W / 2);
      c.rotate(yaw);
      c.scale(S, S);
      c.translate(-player.x, -player.z);
      const z0 = -330, z1 = layout.zMax + 80, rv = layout.river;
      const zs = rv ? rv.plaza : z0;                                                                   // street ends at the plaza
      c.fillStyle = '#5b5045'; c.fillRect(-200, z0, 400, z1 - z0);
      c.fillStyle = '#b89f7c'; c.fillRect(-layout.roadHalf, zs, layout.roadHalf * 2, z1 - zs);       // road
      c.fillStyle = '#8f8678'; c.fillRect(layout.leftFront - 11, zs, 11, z1 - zs);                       // left shops
      c.fillStyle = '#7d756a'; c.fillRect(layout.rightKioskFront, zs, 3, z1 - zs);                       // kiosks
      if (rv) {                                                                                         // river + ghats
        c.fillStyle = '#c9b597'; c.fillRect(rv.xMin, rv.north, rv.xMax - rv.xMin, zs - rv.north); c.fillRect(rv.xMin, rv.farEnd, rv.xMax - rv.xMin, rv.south - rv.farEnd);
        c.fillStyle = '#4b5a45'; c.fillRect(-200, rv.south, 400, rv.north - rv.south);
        c.fillStyle = '#a8957a'; c.fillRect(rv.ghat[0], rv.north - rv.steps * rv.tread, rv.ghat[1] - rv.ghat[0], rv.steps * rv.tread);
        c.fillRect(rv.farGhat[0], rv.south, rv.farGhat[1] - rv.farGhat[0], rv.steps * rv.tread);
      }
      c.fillStyle = '#6d6a66'; c.fillRect(layout.railX - 2.6, z0, 5.2, z1 - z0);                         // railway
      c.strokeStyle = '#4a4744'; c.lineWidth = 0.25;
      for (let z = z0; z < z1; z += 1.5) { c.beginPath(); c.moveTo(layout.railX - 1.2, z); c.lineTo(layout.railX + 1.2, z); c.stroke(); }
      c.fillStyle = '#3d5068'; c.fillRect(layout.railX - 1.5, trainZ, 3, trainLen);                       // train
      for (const v of vehicles) {           // traffic yellow, parked green, yours white, the one F would take pulses
        c.fillStyle = v.police ? '#4f7cff' : v.driven ? '#ffffff' : v === near ? (Date.now() % 600 < 300 ? '#ffffff' : '#9ccc65') : v.parked ? '#9ccc65' : '#e9d27a';
        c.save(); c.translate(v.x, v.z); c.rotate(-(v.driven || v.parked ? v.yaw : 0)); c.fillRect(-0.6, -1.2, 1.2, 2.4); c.restore();
      }
      if (route) {                           // dashed line to the objective
        c.setLineDash([1.2, 0.9]); c.lineWidth = 0.7; c.strokeStyle = route.color;
        c.beginPath(); c.moveTo(player.x, player.z); c.lineTo(route.x, route.z); c.stroke(); c.setLineDash([]);
      }
      c.restore();
      // markers (clamped to the rim)
      for (const m of markers) {
        const dx = m.x - player.x, dz = m.z - player.z;
        const ca = Math.cos(yaw), sa = Math.sin(yaw);
        let px = (dx * ca - dz * sa) * S, py = (dx * sa + dz * ca) * S;
        const r = Math.hypot(px, py), lim = W / 2 - 18;
        if (r > lim) { px *= lim / r; py *= lim / r; }
        c.beginPath(); c.arc(W / 2 + px, W / 2 + py, m.ring ? 9 : 11, 0, 7);
        if (m.ring) {          // side-job start point: hollow ring
          c.lineWidth = 6; c.strokeStyle = '#1b1b1b'; c.stroke(); c.lineWidth = 3.5; c.strokeStyle = m.color; c.stroke();
        } else {
          c.fillStyle = m.color; c.fill(); c.lineWidth = 3; c.strokeStyle = '#1b1b1b'; c.stroke();
        }
      }
      // player arrow
      c.save(); c.translate(W / 2, W / 2);
      c.beginPath(); c.moveTo(0, -14); c.lineTo(10, 11); c.lineTo(0, 5); c.lineTo(-10, 11); c.closePath();
      c.fillStyle = '#ffffff'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#f2a23a'; c.stroke();
      c.restore();
    },
  };
}

// Glowing ground ring + light column marking a mission point.
export function createMarker(color) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
  ring.position.y = 0.05;
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 6, 32, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uColor: { value: new THREE.Color(color) } },
      vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform vec3 uColor; varying float vY; void main(){ gl_FragColor = vec4(uColor * pow(1.0 - vY, 2.0) * 0.8, 1.0); }',
    }));
  col.position.y = 3;
  g.add(ring, col);
  g.userData.ring = ring;
  return g;
}

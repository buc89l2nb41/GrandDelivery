// Side jobs (mini missions) next to the delivery mission (METHODS §23).
// Every job is a small object: start point + colour + requirement (auto / bike / on foot / any) and
// begin() / tick(dt) -> 'run' | 'win' | 'fail'. The manager shows start rings + minimap dots while idle,
// each with a quest giver standing beside it under a floating "!" (§66); walking (or driving) up to the giver
// shows an offer card (what, requirement, reward, record) and E takes the job. It then drives the HUD card
// (steps, timer) and pays ₹ on success. While a job runs, main.js pauses the delivery mission (missions.active).
//   taxi   ऑटो सवारी   steal an auto, pick up a waiting passenger, drop them off before the timer
//   chai   चाय रेस     on a motorbike, hand out chai at five stalls along the street against the clock
//   cow    गौरी को घर  a cow startled by the train horn wanders off; walk up, calm her, lead her home
//   trial  टाइम ट्रायल  north end to south end through five gates; gold / silver / bronze times
//   river  नदी पार     take medicine across the river: ferry (₹30, slow) or swim (quick, but the water is filthy)
import * as THREE from 'three';
import { createMarker } from './hud.js';
import { RIVER } from './world.js';

const NEED_TEXT = { auto: '오토릭샤가 필요해요 — 근처 오토에서 F', bike: '오토바이가 필요해요 — 근처 오토바이에서 F', foot: '걸어서만 할 수 있어요 — F로 내리세요' };

// Records, ghost and retry (METHODS §24.4, §24.7): `save` is the localStorage blob from save.js. Each job
// says how its score is measured (better: 'hi' | 'lo'); a win that beats the record is saved and announced.
// The time trial records the player's path every 0.1 s and replays the best run as a translucent ghost.
// R within 10 s of a failure puts the player (and their vehicle) back on the job's start ring.
const SCORE = {
  taxi: { better: 'hi', of: (J) => J.reward, fmt: (v) => `₹${v}` },
  chai: { better: 'hi', of: (J) => J.timer, fmt: (v) => `${v.toFixed(1)}초 남김` },
  cow: { better: 'lo', of: (J) => 150 - J.timer, fmt: (v) => `${v.toFixed(1)}초` },
  trial: { better: 'lo', of: (J) => J.t, fmt: (v) => `${v.toFixed(1)}초` },
  river: { better: 'lo', of: (J) => 90 - J.timer, fmt: (v) => `${v.toFixed(1)}초` },
};

export function createMissions({ world, life, cattle, drive, rig, hud, game, save = { records: {} }, isPaused = () => false, ghost: ghostObj = null, onChange = () => {}, onEvent = () => {} }) {
  const P = () => rig.player.position;
  const near = (a, b, r) => Math.hypot(a.x - b.x, a.z - b.z) < r;
  const fmt = (s) => `${Math.max(0, s).toFixed(1)}초`;

  // ------------------------------------------------------------------ job definitions
  const JOBS = [
    {
      id: 'taxi', color: '#ffd54a', at: { x: -2.6, z: 47 }, need: 'auto',
      who: '오토 조합원', desc: '사원 앞에서 기다리는 손님을 오토릭샤로 태워 45초 안에 기차역까지 모셔다 주세요.', pay: '₹150 + 남은 시간 보너스',
      title: '오토 손님 모시기', hi: 'ऑटो सवारी — मीटर से चलेंगे', tag: 'SIDE JOB · ऑटो',
      begin(J) {
        J.pick = { x: -3.7, z: 2, name: '하누만 사원 앞' };
        J.drop = { x: 3.9, z: -84, name: '기차역 매표소' };
        J.pax = life.borrowPassenger(J.pick.x, J.pick.z, Math.PI / 2);
        J.stage = 0; J.timer = 0; J.taxi = drive.vehicle;
        if (!J.pax) return false;
        hud.toast('손님이 사원 앞에서 기다려요');
        return true;
      },
      steps: (J) => [`${J.pick.name}에서 손님 태우기 (천천히 정차)`, `${J.drop.name}까지 ${J.limit ?? 45}초 안에`, '요금 받기'],
      target: (J) => (J.stage === 0 ? J.pick : J.drop),
      tick(J, dt) {
        const v = drive.vehicle;
        if (J.stage === 0) {
          if (!v) return fail(J, '오토에서 내려서 손님을 놓쳤어요');
          if (near(v, J.pick, 3) && drive.speed < 2.5) {
            life.board(v, J.pax); J.taxi = v; J.stage = 1; J.limit = 45; J.timer = 45;
            hud.toast('손님: "기차역까지요, 기차 놓치면 안 돼요!"', 3);
          }
          return 'run';
        }
        J.timer -= dt;
        hud.setTimer(`남은 시간 ${fmt(J.timer)}`);
        if (v !== J.taxi) { life.release(J.taxi, J.pax, J.taxi.x + 1.2, J.taxi.z); return fail(J, '손님이 내렸어요'); }
        if (J.timer <= 0) { life.release(v, J.pax, v.x + 1.2, v.z); return fail(J, '시간 초과… 손님이 화가 났어요'); }
        if (near(v, J.drop, 3) && drive.speed < 2.5) {
          life.release(v, J.pax, J.drop.x + 1.3, J.drop.z);
          J.reward = 150 + Math.round(J.timer * 4);
          J.msg = `손님: "덕분에 기차 탔어요!"  +₹${J.reward}`;
          return 'win';
        }
        return 'run';
      },
      cleanup(J) { if (J.pax && J.pax.busy) { J.pax.busy = false; J.pax.pause = 0.5; J.pax.resume = true; } },
    },
    {
      id: 'chai', color: '#8bc34a', at: { x: -1.6, z: 35 }, need: 'bike',
      who: '차이 가게 주인', desc: '오토바이를 타고 거리의 노점 다섯 곳에 뜨거운 차이를 55초 안에 돌려 주세요.', pay: '₹300 + 남은 시간 보너스',
      title: '차이 배달 레이스', hi: 'गरम चाय — पाँच दुकानें', tag: 'SIDE JOB · चाय',
      begin(J) {
        J.stops = [{ x: -4.4, z: 12, name: '재봉집' }, { x: 5.0, z: -9, name: '사이클 수리점' }, { x: -4.5, z: -38, name: '약국' },
          { x: 5.1, z: -64, name: '휴대폰 가게' }, { x: -4.3, z: -94, name: '철물점' }];
        J.i = 0; J.timer = 55;
        hud.toast('뜨거운 차이 다섯 잔! 55초 안에');
        return true;
      },
      steps: (J) => J.stops.map((s) => `${s.name}에 차이`),
      stepIdx: (J) => J.i,
      target: (J) => J.stops[J.i],
      tick(J, dt) {
        J.timer -= dt;
        hud.setTimer(`남은 시간 ${fmt(J.timer)} · ${J.i}/5잔`);
        if (drive.kind !== 'bike') return fail(J, '오토바이에서 내렸어요 — 차이가 식었어요');
        if (J.timer <= 0) return fail(J, '시간 초과… 차이가 식었어요');
        if (near(P(), J.stops[J.i], 2.4)) {
          J.i++;
          if (J.i === J.stops.length) { J.reward = 300 + Math.round(J.timer * 5); J.msg = `차이 배달 완료!  +₹${J.reward}`; return 'win'; }
          hud.toast(`차이 ${J.i}잔 배달`, 1.2);
        }
        return 'run';
      },
    },
    {
      id: 'cow', color: '#ef8a80', at: { x: 1.4, z: -13 }, need: 'foot',
      who: '가우리의 주인', desc: '기차 경적에 놀란 소 가우리가 달아났어요. 걸어서 다가가 이마를 쓰다듬어 달래고 집까지 데려와 주세요.', pay: '₹250',
      title: '가우리를 집으로', hi: 'गौरी को घर ले चलो', tag: 'SIDE JOB · गौरी',
      begin(J) {
        if (!cattle) return false;
        J.home = { x: 2.2, z: -18.5, name: '외양간' };
        J.cow = cattle.cows.reduce((a, c) => (Math.hypot(c.root.position.x - 2.6, c.root.position.z + 20) < Math.hypot(a.root.position.x - 2.6, a.root.position.z + 20) ? c : a));
        J.away = new THREE.Vector3(-1.2, 0, -52);
        J.cow.goal = { pos: J.away, speed: 1.6, stop: 0.4, idle: 'graze' };  // trots off, then grazes
        J.stage = 0; J.timer = 150;
        hud.toast('기차 경적에 놀란 소 가우리가 달아났어요', 3);
        return true;
      },
      steps: () => ['가우리에게 천천히 다가가기', '외양간까지 데려오기 (따라와요)', '보상 받기'],
      target: (J) => (J.stage === 0 ? { x: J.cow.root.position.x, z: J.cow.root.position.z } : J.home),
      tick(J, dt) {
        J.timer -= dt;
        hud.setTimer(`남은 시간 ${fmt(J.timer)}`);
        const cp = J.cow.root.position;
        if (drive.active) return fail(J, '차 소리에 가우리가 겁먹었어요 — 걸어서 다가가요');
        if (J.timer <= 0) return fail(J, '해가 졌어요… 주인이 직접 데려갔어요');
        if (J.stage === 0 && near(P(), cp, 2.3)) {
          J.stage = 1;
          J.cow.goal = { pos: () => P(), speed: 1.25, stop: 2.0 };          // calm now: follows the player
          onEvent('pet', J);
          hud.toast('가우리의 이마를 쓰다듬었어요. 따라옵니다', 2.5);
        }
        if (J.stage === 1 && (near(cp, J.home, 3.4) || (near(P(), J.home, 2.6) && near(cp, P(), 3.2)))) {
          J.reward = 250; J.msg = `가우리가 집에 왔어요!  +₹${J.reward}`;
          return 'win';
        }
        return 'run';
      },
      cleanup(J) {
        if (!J.cow) return;
        // after a win she stays home; after a fail her owner walks her back to the stall
        J.cow.goal = J.result === 'win' ? null : { pos: new THREE.Vector3(J.home.x, 0, J.home.z), speed: 0.9, stop: 0.6 };
        if (J.result !== 'win') setTimeout(() => { J.cow.goal = null; }, 60000);
      },
    },
    {
      id: 'trial', color: '#b388ff', at: { x: 0.6, z: 68 }, need: null,
      who: '동네 레이서', desc: '북쪽 끝에서 남쪽 끝까지 게이트 다섯 개를 통과하세요. 걸어도, 타도 됩니다. 20초 안이면 금, 28초 은, 40초 동.', pay: '금 ₹400 · 은 ₹250 · 동 ₹120',
      title: '골목 타임 트라이얼', hi: 'गली दौड़ — घड़ी चालू', tag: 'SIDE JOB · दौड़',
      begin(J) {
        J.gates = [40, 5, -30, -65, -100].map((z, k) => ({ x: 0, z, name: `게이트 ${k + 1}` }));
        J.i = 0; J.t = 0; J.lastZ = P().z; J.path = []; J.sampleT = 0;
        ghost.root.visible = !!save.ghost;
        hud.toast('출발! 남쪽 끝까지 게이트 5개', 2);
        return true;
      },
      steps: (J) => J.gates.map((g) => `${g.name} 통과`).concat(['기록 확인 (금 20초 · 은 28초 · 동 40초)']),
      stepIdx: (J) => J.i,
      target: (J) => J.gates[J.i],
      tick(J, dt) {
        J.t += dt;
        // path sample: [x, z, 0 foot | 1 auto | 2 bike]
        if ((J.sampleT -= dt) <= 0) { J.sampleT += 0.1; J.path.push([+P().x.toFixed(2), +P().z.toFixed(2), drive.kind === 'auto' ? 1 : drive.kind === 'bike' ? 2 : 0]); }
        if (save.ghost) {                          // replay the best run at the same clock time
          const g = save.ghost.path, f = Math.min(g.length - 1, J.t / 0.1), i = Math.floor(f), k = f - i, n = g[Math.min(g.length - 1, i + 1)];
          const dx = n[0] - g[i][0], dz = n[1] - g[i][1], sp = Math.hypot(dx, dz) / 0.1;
          if (sp > 0.05) J.gYaw = Math.atan2(dx, dz);
          ghost.pose(g[i][0] + dx * k, g[i][1] + dz * k, J.gYaw ?? Math.PI, g[i][2] || 0, sp, dt);
          ghost.root.visible = J.t / 0.1 < g.length + 10;
        }
        hud.setTimer(`기록 ${J.t.toFixed(1)}초`);
        if (J.t > 90) return fail(J, '90초 초과 — 다시 도전하세요');
        const g = J.gates[J.i], z = P().z;
        if (J.lastZ > g.z && z <= g.z && Math.abs(P().x) < 5.6) {   // crossed the gate line heading south
          J.i++;
          if (J.i === J.gates.length) {
            const [medal, pay] = J.t <= 20 ? ['금', 400] : J.t <= 28 ? ['은', 250] : J.t <= 40 ? ['동', 120] : ['완주', 50];
            J.reward = pay; J.msg = `${J.t.toFixed(1)}초 · ${medal}메달  +₹${pay}`;
            return 'win';
          }
        }
        J.lastZ = z;
        return 'run';
      },
    },
    {
      id: 'river', color: '#4dd0e1', at: { x: -2.5, z: RIVER.plaza - 1.5 }, need: 'foot',
      who: '약국 주인', desc: '강 건너 빨래터에 약을 전해 주세요. 나룻배(₹30, 느림)를 타도 되고, 헤엄쳐도 됩니다(빠르지만 물이 더러워요).', pay: '₹200 + 남은 시간 보너스',
      title: '강 건너 약 배달', hi: 'नदी पार — दवा पहुँचाओ', tag: 'SIDE JOB · नदी',
      begin(J) {
        J.drop = { x: -24, z: RIVER.south - 14.5, name: '빨래터 아저씨' };
        J.ghat = { x: (RIVER.farGhat[0] + RIVER.farGhat[1]) / 2, z: RIVER.south + 1.5 };
        J.stage = 0; J.timer = 90; J.toxic0 = game.toxic || 0;
        hud.toast('건너편 빨래터에 약을 전해 주세요 — 나룻배(₹30) 또는 수영', 3);
        return true;
      },
      steps: (J) => ['강 건너기 — 나룻배는 느리고, 수영은 빠르지만 물이 더러워요', `${J.drop.name}께 약 전하기`, '보상 받기'],
      target: (J) => (J.stage === 0 ? J.ghat : J.drop),
      tick(J, dt) {
        J.timer -= dt;
        hud.setTimer(`남은 시간 ${fmt(J.timer)}`);
        if (J.timer <= 0) return fail(J, '시간 초과… 약이 늦었어요');
        if (J.stage === 0 && P().z < RIVER.south + 2.6 && P().y > RIVER.water) { J.stage = 1; hud.toast('건너편 도착! 빨래터로', 1.6); }
        if (J.stage === 1 && near(P(), J.drop, 1.9)) {
          J.reward = 200 + Math.round(J.timer * 3);
          J.msg = (game.toxic || 0) > J.toxic0 + 5 ? `약 전달 완료 (몸은 좀 씻어야겠어요)  +₹${J.reward}` : `약 전달 완료!  +₹${J.reward}`;
          return 'win';
        }
        return 'run';
      },
    },
  ];
  function fail(J, msg) { J.msg = msg; return 'fail'; }

  // ------------------------------------------------------------------ markers
  for (const J of JOBS) {
    J.startMarker = createMarker(J.color);
    J.startMarker.position.set(J.at.x, 0, J.at.z);
    J.targetMarker = createMarker(J.color);
    J.targetMarker.visible = false;
    world.add(J.startMarker, J.targetMarker);
  }

  // ghost (ghost.js): a translucent player copy; fallback = a translucent capsule
  const ghost = ghostObj || (() => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 4, 12).translate(0, 0.85, 0),
      new THREE.MeshBasicMaterial({ color: '#b388ff', transparent: true, opacity: 0.38, depthWrite: false, fog: false }));
    return { root: m, pose(x, z) { m.position.set(x, 0, z); } };
  })();
  ghost.root.visible = false;
  world.add(ghost.root);

  // ---- quest givers (§66). Rings that started a job the moment you crossed them were easy to trip by accident
  // and never said what the job was. Now a person stands at each ring's kerb side (a borrowed walker, life.js
  // borrowPassenger: busy, idle, turned toward you when you come near) with a bobbing "!" in the job's colour
  // above the head. Within 3 m of the giver (on foot or in a vehicle) the offer card shows; E takes the job.
  const bang = (color) => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 8;
    g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 88px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', 64, 70);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false, toneMapped: false }));   // true colour through the haze
    sp.scale.setScalar(0.6); sp.renderOrder = 5;
    return sp;
  };
  for (const J of JOBS) {
    const side = J.at.x < 0 ? -1 : 1;                                  // stand toward the nearer kerb
    J.giverAt = { x: J.at.x + side * 1.15, z: J.at.z };
    J.bang = bang(J.color); world.add(J.bang);
  }
  let givers = false;
  function placeGivers() {
    givers = true;
    for (const J of JOBS) {
      const w = life.borrowPassenger(J.giverAt.x, J.giverAt.z, J.at.x < 0 ? Math.PI / 2 : -Math.PI / 2);
      if (w) { w.giver = J; J.giver = w; }
    }
  }
  let offer = null;
  function offerFor(J) {
    const r = save.records[J.id];
    const needTxt = J.need === 'auto' ? '오토릭샤' : J.need === 'bike' ? '오토바이' : J.need === 'foot' ? '걸어서' : '아무거나';
    const how = J.need === 'auto' ? '근처 오토릭샤에 F로 타고 다시 오세요' : J.need === 'bike' ? '근처 오토바이에 F로 타고 다시 오세요' : 'F로 내려서 걸어오세요';
    return { who: J.who, title: J.title, hi: J.hi, desc: J.desc, need: needTxt, needOk: meets(J.need), needHow: how,
      pay: J.pay, best: r ? SCORE[J.id].fmt(r.best) : null, color: J.color };
  }
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyE' || e.repeat || !offer || active || rig.mode !== 'third' || isPaused()) return;
    e.questHandled = true;                                             // main.js: not also a chai / pet / ferry
    if (!meets(offer.need)) { hud.toast(NEED_TEXT[offer.need], 2.4); return; }
    const J = offer; offer = null; hud.offer(null);
    start(J);
  });

  let active = null, cooldown = 0, nagCd = 0, lastStep = -1, lastFail = null;
  const meets = (need) => (need === 'foot' ? !drive.active : need ? drive.kind === need : true);

  function showCard(J) {
    const steps = J.steps(J);
    const idx = J.stepIdx ? J.stepIdx(J) : J.stage ?? 0;
    hud.setMission(J.title, J.hi, steps, idx, J.tag, J.color);
  }

  function start(J) {
    const state = {};
    Object.setPrototypeOf(state, J);
    if (!J.begin(state)) { hud.toast('지금은 시작할 수 없어요', 1.5); cooldown = 3; return; }
    active = state; lastStep = -1; lastFail = null;
    for (const K of JOBS) K.startMarker.visible = false;
    const rec = save.records[J.id];
    if (rec) setTimeout(() => { if (active === state) hud.toast(`최고 기록 ${SCORE[J.id].fmt(rec.best)} — 도전!`, 2); }, 2600);
    onEvent('start', state);
    showCard(active);
    onChange(active);
  }

  function finish(result) {
    const J = active;
    J.result = result;
    if (J.cleanup) J.cleanup(J);
    J.targetMarker.visible = false;
    ghost.root.visible = false;
    hud.setTimer('');
    let record = false;
    if (result === 'win') {
      const sc = SCORE[J.id], v = sc.of(J), r = save.records[J.id];
      record = !r || (sc.better === 'hi' ? v > r.best : v < r.best);
      save.records[J.id] = { best: record ? v : r.best, wins: (r ? r.wins : 0) + 1 };
      if (record && J.id === 'trial') save.ghost = { path: J.path };
      game.money += J.reward; hud.setMoney(game.money);
      hud.toast(record && r ? `신기록! ${J.msg}` : J.msg, 3.5);
    } else {
      hud.toast(J.msg || '미션 포기', 3);
      if (J.msg !== '미션 포기') lastFail = { J: Object.getPrototypeOf(J), until: performance.now() + 10000 };
    }
    onEvent('finish', J, { result, record });
    active = null; cooldown = 4;
    onChange(null);
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyX' && active) { active.msg = '미션 포기'; finish('fail'); }
    if (e.code === 'KeyR' && !active && lastFail && performance.now() < lastFail.until && rig.mode === 'third') retry(lastFail.J);
  });
  /** back to the start ring (with the vehicle, if driving), ready to go again */
  function retry(J) {
    lastFail = null; cooldown = 0;
    let v = drive.vehicle;
    if (v && J.need === 'foot') { drive.exit(true); v = null; }
    if (v) { v.x = J.at.x; v.z = J.at.z; v.fwd = 0; v.yaw = Math.PI; v.y = 0; v.vy = 0; }
    else {
      // on foot but the job needs a vehicle: bring the one you got off (if it is still free) next to the ring
      const last = drive.last;
      if ((J.need === 'auto' || J.need === 'bike') && last && last.kind === J.need && !last.driven && !last.police) {
        last.x = J.at.x + 1.6; last.z = J.at.z; last.yaw = Math.PI; last.parked = true; last.fwd = 0;
        if (last.drowned) { last.drowned = false; last.y = 0; last.vy = 0; last.pitchV = 0; last.lean = 0; }   // out of the river (§68)
        if (last.fallen) { last.fallen = false; last.raising = false; last.y = 0; last.lean = 0; }   // brought back standing (§72)
        if (last.ob) { last.ob.x = last.x; last.ob.z = last.z; }
        rig.player.position.set(J.at.x + 2.9, 0, J.at.z);
        hud.toast(`다시 도전: ${J.title} — 옆의 ${J.need === 'auto' ? '오토' : '오토바이'}에 F`, 2);
        return;
      }
      rig.player.position.set(J.at.x, 0, J.at.z);
    }
    rig.camYaw = 0;
    hud.toast(`다시 도전: ${J.title}`, 1.5);
  }

  function update(dt, t) {
    cooldown -= dt; nagCd -= dt;
    const playing = rig.mode === 'third';
    for (const J of JOBS) {
      const m = J.startMarker;
      m.visible = !active && cooldown <= 0;
      m.userData.ring.rotation.y = t; m.scale.setScalar(0.85 + Math.sin(t * 3) * 0.04);
    }
    if (!givers && life.walkers.length) placeGivers();
    const idle = !active && cooldown <= 0;
    for (const J of JOBS) {
      J.bang.visible = idle;
      J.bang.position.set(J.giverAt.x, 2.3 + Math.sin(t * 2.6 + J.at.z) * 0.08, J.giverAt.z);
      const w = J.giver;
      if (!w) continue;
      const far = Math.hypot(P().x - J.giverAt.x, P().z - J.giverAt.z);
      // knocked about or wandered off: back on the spot once you are out of sight
      if (!w.down && !w.flee && !w.fight && Math.hypot(w.pos.x - J.giverAt.x, w.pos.z - J.giverAt.z) > 0.6 && far > 25) {
        w.pos.set(J.giverAt.x, 0, J.giverAt.z); w.busy = true; w.standing = true; w.clip = 'idle'; w.pause = 1e9; w.goal = null;
      }
      if (far < 6 && !w.down) w.face = Math.atan2(P().x - w.pos.x, P().z - w.pos.z);   // looks at you as you come
    }
    if (!playing) { if (offer) { offer = null; hud.offer(null); } return; }
    if (!active) {
      let best = null, bd = 3;
      if (cooldown <= 0) for (const J of JOBS) {
        const d = Math.hypot(P().x - J.giverAt.x, P().z - J.giverAt.z);
        if (d < bd) { bd = d; best = J; }
      }
      if (best) hud.offer(offerFor(best));
      else if (offer) hud.offer(null);             // only its own card: the ferryman shares the slot (§74)
      offer = best;
      return;
    }
    if (offer) { offer = null; hud.offer(null); }
    const r = active.tick(active, dt);
    if (r !== 'run') { finish(r); return; }
    const si = active.stepIdx ? active.stepIdx(active) : active.stage ?? 0;
    if (si !== lastStep) { if (lastStep >= 0) onEvent('step', active); lastStep = si; }
    showCard(active);
    const tg = active.target(active);
    const m = active.targetMarker;
    m.visible = !!tg;
    if (tg) { m.position.set(tg.x, 0, tg.z); m.userData.ring.rotation.y = t; m.scale.setScalar(1 + Math.sin(t * 4) * 0.06); }
  }

  /** minimap dots: start points while idle, the current target while a job runs */
  function mapMarkers() {
    if (active) { const tg = active.target(active); return tg ? [{ x: tg.x, z: tg.z, color: active.color }] : []; }
    return cooldown > 0 ? [] : JOBS.map((J) => ({ x: J.at.x, z: J.at.z, color: J.color, ring: true, label: J.title }));
  }

  /** HUD hint near an idle start ring (with the record), or the retry offer after a failure */
  function hint() {
    if (active) return null;
    if (lastFail && performance.now() < lastFail.until) return `R: 다시 도전 — ${lastFail.J.title}`;
    if (cooldown > 0) return null;
    if (offer) return `E: ${offer.title} 수락`;
    for (const J of JOBS) if (near(P(), J.giverAt, 9)) return `${J.who}에게 다가가 보세요 — 의뢰가 있어요`;
    return null;
  }
  /** where the arrow/route should point: current target, else null */
  const objective = () => (active ? { ...active.target(active), color: active.color } : null);

  return { update, mapMarkers, hint, objective, jobs: JOBS, get active() { return active; }, get offer() { return offer; }, start: (id) => start(JOBS.find((J) => J.id === id)) };
}

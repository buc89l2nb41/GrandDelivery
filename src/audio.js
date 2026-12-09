// Procedural sound (METHODS §24.1, §25.1): every sound effect is synthesised with the Web Audio API at runtime,
// so it adds 0 bytes to the download; only the background music (§86) is a file. Browsers only start audio after a user gesture, so unlock() is called on the
// first key press / click.
//   engine   (player) two detuned oscillators (saw + square) through a low-pass; pitch follows speed, the
//            filter opens with throttle; the auto gets a slow "putter" amplitude wobble (two-stroke character)
//   traffic  (§25.1) three pooled engine voices placed on the nearest AI vehicles with PannerNodes
//   horn     two square waves a minor third apart through a band-pass (auto lower, bike higher)
//   ambient  brown-noise crowd murmur + distant honks from random street positions (panned)
//   train    low rumble + a three-note horn, both positioned at the nearest carriage (panned)
//   radio    (§25.1) a chai-stall radio: tanpura-like drone, a plucked melody in an original pentatonic
//            pattern and a light 8-beat hand-drum loop, scheduled ahead of time, positioned at the stall
//   music    (§86) the one audio FILE: "Quiet Bazaar" (TuneSmith, CC0 samples, 84 s seamless loop). Fetched and
//            decoded after the first gesture (ogg, or m4a where Ogg Vorbis cannot play: Safari/iPhone), looped on
//            an AudioBufferSourceNode (no seam click, unlike <audio loop>), on its own gain under master; it
//            ducks near the chai-stall radio so the two tunes do not clash
//   sfx      short one-shots: coin, crash, start, fail, ping, pet, buy, record, whistle, splash, stroke, wash, jump, land, punch, punchHeavy, swing, block, baton, retch, moo
// Positions are in street space (the same space as rig.player / the camera, both children of `world`).
export function createAudio() {
  let ctx = null, master = null, noise = null;
  let volume = 0.8, music = 0.7;
  const MUSIC_GAIN = 0.45;          // music = 0.7 (default) -> 0.315 under master, below engine / crowd / radio
  const st = {};

  function makeNoise(brown) {
    const n = ctx.sampleRate * 2, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }
  const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
  const gainNode = (v = 0, to = master) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
  const filter = (type, f, q = 1) => { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; };
  const osc = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; };
  const ramp = (p, v, tc = 0.05) => p.setTargetAtTime(v, ctx.currentTime, tc);
  /** a 3D point source; ref = distance (m) at which it plays at full gain */
  function panner(ref = 4, roll = 1.2, to = master) {
    const p = ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 400;
    p.connect(to);
    return p;
  }
  const place = (p, x, z, y = 1) => { const t = ctx.currentTime; p.positionX.setTargetAtTime(x, t, 0.03); p.positionY.setTargetAtTime(y, t, 0.03); p.positionZ.setTargetAtTime(z, t, 0.03); };

  function engineVoice(to) {
    const v = {};
    v.out = gainNode(0, to);
    v.lp = filter('lowpass', 500, 2); v.lp.connect(v.out);
    v.put = ctx.createGain(); v.put.gain.value = 1; v.put.connect(v.lp);
    v.a = osc('sawtooth', 40); v.b = osc('square', 40.7);
    const gb = ctx.createGain(); gb.gain.value = 0.5;
    v.a.connect(v.put); v.b.connect(gb); gb.connect(v.put);
    v.lfo = osc('sine', 9); v.depth = ctx.createGain(); v.depth.gain.value = 0;
    v.lfo.connect(v.depth); v.depth.connect(v.put.gain);
    return v;
  }
  function driveVoice(v, kind, speed, throttle, level) {
    const auto = kind === 'auto';
    const f = auto ? 34 + speed * 5.2 + throttle * 6 : 48 + speed * 8.5 + throttle * 10;
    ramp(v.a.frequency, f); ramp(v.b.frequency, f * 1.012);
    ramp(v.lp.frequency, (auto ? 380 : 520) + throttle * 900 + speed * 25);
    ramp(v.out.gain, level, 0.08);
    ramp(v.lfo.frequency, f / 4); ramp(v.depth.gain, auto ? 0.45 : 0.15, 0.1);
  }

  function build() {
    master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
    noise = { white: makeNoise(false), brown: makeNoise(true) };
    st.eng = engineVoice(master);
    st.music = gainNode(0); st.musicDuck = 1;
    loadMusic();
    st.traffic = [0, 1, 2].map(() => { const p = panner(3, 1.4); return { p, v: engineVoice(p) }; });
    // horn
    st.horn = gainNode(0);
    const hb = filter('bandpass', 900, 1.2); hb.connect(st.horn);
    st.hornA = osc('square', 420); st.hornB = osc('square', 500);
    st.hornA.connect(hb); st.hornB.connect(hb);
    // ambient murmur (everywhere) + panned distant honks
    st.amb = gainNode(0.0);
    const ab = filter('bandpass', 420, 0.7); ab.connect(st.amb);
    loop(noise.brown).connect(ab);
    ramp(st.amb.gain, 0.22, 1.5);
    st.honkIn = 3;
    st.honkP = panner(6, 1);
    // train rumble + horn at the nearest carriage
    st.trainP = panner(12, 1);
    st.rumble = gainNode(0, st.trainP);
    const rl = filter('lowpass', 110, 0.8); rl.connect(st.rumble);
    loop(noise.brown).connect(rl);
    st.trainHorned = false;
    // stall radio
    st.radioP = panner(2.5, 1.6);
    st.radio = gainNode(0, st.radioP);
    st.radioNext = ctx.currentTime + 0.2; st.radioStep = 0;
    const drone = filter('lowpass', 900, 0.5); drone.connect(st.radio);
    const dg = ctx.createGain(); dg.gain.value = 0.18; dg.connect(drone);
    for (const f of [146.8, 220, 293.7]) { const o = osc('sawtooth', f); o.detune.value = Math.random() * 6 - 3; o.connect(dg); }
    const trem = osc('sine', 0.35), td = ctx.createGain(); td.gain.value = 0.06; trem.connect(td); td.connect(dg.gain);
  }

  // music: fetch + decode once; a failed load just leaves the game without music
  function loadMusic() {
    const probe = document.createElement('audio');
    const ext = probe.canPlayType('audio/ogg; codecs=vorbis') ? 'ogg' : 'm4a';
    fetch(`${import.meta.env.BASE_URL}audio/music/quiet_bazaar.${ext}`)
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((data) => new Promise((ok, bad) => ctx.decodeAudioData(data, ok, bad)))   // callback form: old Safari
      .then((buf) => {
        const s = ctx.createBufferSource();
        s.buffer = buf; s.loop = true; s.loopStart = 0; s.loopEnd = buf.duration;
        s.connect(st.music); s.start();
        st.musicSrc = s;
        st.music.gain.setValueAtTime(0, ctx.currentTime);
        ramp(st.music.gain, music * MUSIC_GAIN * st.musicDuck, 1.2);          // ~3 s fade in
      })
      .catch((e) => console.warn('music not loaded:', e));
  }
  const musicTarget = () => music * MUSIC_GAIN * st.musicDuck;

  function tone(type, f0, f1, dur, vol, at = 0, to = master, pan = 0, startAt = null) {
    const t = startAt ?? ctx.currentTime + at;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    o.connect(g); out.connect(to); o.start(t); o.stop(t + dur + 0.05);
  }
  function burst(dur, vol, f, at = 0, to = master, startAt = null) {
    const t = startAt ?? ctx.currentTime + at, s = ctx.createBufferSource(); s.buffer = noise.white;
    const lp = filter('lowpass', f, 0.7), g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(lp); lp.connect(g); g.connect(to); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  // radio: 16-step pattern (eighth notes at 92 bpm). Melody uses an original phrase on a major-pentatonic
  // scale (Sa Re Ga Pa Dha) over a D drone; the drum is a low "thump" + a short bright "tak" (noise).
  const SCALE = [293.7, 329.6, 370, 440, 493.9, 587.3, 659.3, 740];
  const PHRASES = [
    [0, -1, 2, 3, 4, -1, 3, 2, 1, -1, 2, -1, 0, -1, -1, -1],
    [3, 4, 5, -1, 4, 3, 2, -1, 3, -1, 4, 3, 2, 1, 0, -1],
    [5, -1, 6, 5, 4, -1, 3, 4, 5, -1, 3, -1, 2, 1, 2, -1],
    [2, 3, 4, 3, 2, -1, 1, 0, 1, 2, -1, 1, 0, -1, -1, -1],
  ];
  const DRUM = 'D.t.D.tDt.D.tD.t'; // D = thump, t = tak
  function radioTick() {
    const step = 60 / 92 / 2;
    while (st.radioNext < ctx.currentTime + 0.25) {
      const k = st.radioStep, t = st.radioNext;
      const n = PHRASES[Math.floor(k / 16) % PHRASES.length][k % 16];
      if (n >= 0) { tone('triangle', SCALE[n] * 2.01, SCALE[n] * 2, 0.35, 0.09, 0, st.radio, 0, t); tone('sine', SCALE[n], SCALE[n], 0.3, 0.07, 0, st.radio, 0, t); }
      const d = DRUM[k % 16];
      if (d === 'D') tone('sine', 110, 55, 0.22, 0.22, 0, st.radio, 0, t);
      if (d === 't') burst(0.06, 0.12, 3200, 0, st.radio, t);
      st.radioStep++; st.radioNext += step;
    }
  }

  const SFX = {
    coin() { tone('sine', 988, 988, 0.12, 0.25); tone('sine', 1319, 1319, 0.35, 0.25, 0.09); },
    crash() { burst(0.35, 0.6, 900); tone('sine', 90, 40, 0.3, 0.5); },
    start() { [523, 659, 784].forEach((f, i) => tone('triangle', f, f, 0.16, 0.18, i * 0.08)); },
    fail() { [392, 330, 262].forEach((f, i) => tone('triangle', f, f * 0.97, 0.22, 0.18, i * 0.12)); },
    ping() { tone('sine', 1568, 1568, 0.22, 0.2); },
    pet() { tone('sine', 660, 880, 0.25, 0.12); tone('sine', 880, 990, 0.3, 0.1, 0.12); },
    buy() { tone('triangle', 740, 740, 0.08, 0.15); tone('triangle', 988, 988, 0.15, 0.15, 0.07); },
    record() { [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.22, 0.2, i * 0.1)); },
    splash() { burst(0.6, 0.55, 1400); burst(0.9, 0.3, 500, 0.08); tone('sine', 180, 60, 0.25, 0.25); },
    scrape() { burst(0.22, 0.09, 3200 + Math.random() * 1500); },              // metal grinding on the road (§72)
    stroke() { burst(0.32, 0.12, 700 + Math.random() * 300); },
    jump() { burst(0.12, 0.12, 900); },
    punch() { burst(0.7, 0.07, 700); tone('sine', 150, 55, 0.13, 0.55); },     // dull thud (§36)
    swing() { burst(0.14, 0.16, 2600); },                                          // a miss: just air
    punchHeavy() { burst(0.9, 0.1, 500); tone('sine', 120, 40, 0.2, 0.7); burst(0.3, 0.05, 2200, 0.02); },   // the hook (§40)
    block() { burst(0.35, 0.05, 1800); tone('triangle', 420, 300, 0.06, 0.2); },   // knuckles on forearms
    baton() { burst(0.8, 0.06, 1100); tone('sine', 180, 70, 0.12, 0.6); },         // lathi blow (§40)
    retch() { tone('sawtooth', 150, 85, 0.38, 0.1); tone('square', 98, 66, 0.32, 0.05, 0.03); burst(0.55, 0.22, 850, 0.2); burst(0.4, 0.14, 380, 0.34); },   // a heave, then the splatter (§51)
    moo() { tone('sawtooth', 150, 118, 0.75, 0.07, 0.05); tone('sine', 76, 60, 0.8, 0.14, 0.05); },   // a startled bellow (§54)
    land() { burst(0.16, 0.3, 500); tone('sine', 120, 60, 0.12, 0.25); },
    wash() { for (let i = 0; i < 4; i++) burst(0.18, 0.18, 2200, i * 0.16); },
    whistle() { for (let i = 0; i < 6; i++) tone('sine', i % 2 ? 2350 : 2700, i % 2 ? 2350 : 2700, 0.07, 0.12, i * 0.07); tone('sine', 2600, 2500, 0.5, 0.1, 0.45); },
  };

  return {
    unlock() {
      if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ctx = new AC(); build(); }
      if (ctx.state === 'suspended') ctx.resume();
    },
    get ready() { return !!ctx && ctx.state === 'running'; },
    get context() { return ctx; },   // debugging (window.app.audio.context)
    get musicInfo() { return st.musicSrc ? { seconds: st.musicSrc.buffer.duration, gain: st.music.gain.value, duck: st.musicDuck } : null; },   // debugging
    setVolume(v) { volume = v; if (master) ramp(master.gain, v, 0.05); },
    /** music level 0..1 (settings) */
    setMusic(v) { music = v; if (st.musicSrc) ramp(st.music.gain, musicTarget(), 0.1); },
    /** the listener = the camera: position + forward/up vectors in street space */
    listener(pos, fwd) {
      if (!ctx) return;
      const L = ctx.listener, t = ctx.currentTime;
      if (L.positionX) {
        L.positionX.setTargetAtTime(pos.x, t, 0.02); L.positionY.setTargetAtTime(pos.y, t, 0.02); L.positionZ.setTargetAtTime(pos.z, t, 0.02);
        L.forwardX.setTargetAtTime(fwd.x, t, 0.02); L.forwardY.setTargetAtTime(fwd.y, t, 0.02); L.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
        L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
      } else { L.setPosition(pos.x, pos.y, pos.z); L.setOrientation(fwd.x, fwd.y, fwd.z, 0, 1, 0); }
    },
    /** kind: 'auto' | 'bike' | null; speed m/s; throttle 0..1 */
    engine(kind, speed, throttle) {
      if (!ctx) return;
      if (!kind) { ramp(st.eng.out.gain, 0, 0.15); ramp(st.eng.depth.gain, 0, 0.1); return; }
      driveVoice(st.eng, kind, speed, throttle, (kind === 'auto' ? 0.16 : 0.13) + throttle * 0.08);
    },
    /** nearest AI vehicles: [{x, z, kind, speed}], up to 3 */
    traffic(list) {
      if (!ctx) return;
      st.traffic.forEach((T, i) => {
        const o = list[i];
        if (!o) { ramp(T.v.out.gain, 0, 0.2); return; }
        place(T.p, o.x, o.z, 0.6);
        driveVoice(T.v, o.kind, o.speed, 0.3, o.kind === 'auto' ? 0.09 : 0.07);
      });
    },
    horn(on, kind = 'auto') {
      if (!ctx) return;
      const f = kind === 'bike' ? 620 : 410;
      st.hornA.frequency.value = f; st.hornB.frequency.value = f * 1.19;
      ramp(st.horn.gain, on ? 0.12 : 0, on ? 0.01 : 0.03);
    },
    /** distant traffic honks around the listener + the stall radio; call every frame */
    ambient(dt, around, radioAt) {
      if (!ctx) return;
      if ((st.honkIn -= dt) <= 0) {
        st.honkIn = 3 + Math.random() * 7;
        const f = 380 + Math.random() * 260;
        st.honkP.positionX.value = (Math.random() < 0.5 ? -2 : 2); st.honkP.positionZ.value = around.z + (Math.random() < 0.5 ? -1 : 1) * (25 + Math.random() * 50);
        tone('square', f, f * 0.98, 0.32, 0.08, 0, st.honkP); tone('square', f * 1.19, f * 1.17, 0.32, 0.06, 0, st.honkP);
      }
      if (radioAt) { place(st.radioP, radioAt.x, radioAt.z, 1.6); ramp(st.radio.gain, 0.5, 0.5); radioTick(); }
      // duck the music to 30% within 6 m of the radio, back to full by 18 m
      const d = radioAt ? Math.hypot(around.x - radioAt.x, around.z - radioAt.z) : 1e9;
      const u = Math.min(1, Math.max(0, (d - 6) / 12));
      st.musicDuck = 0.3 + 0.7 * u * u * (3 - 2 * u);
      if (st.musicSrc) ramp(st.music.gain, musicTarget(), 0.6);
    },
    /** at: nearest carriage point {x, z} or null; approaching: the train is coming closer */
    train(at, dist, approaching) {
      if (!ctx) return;
      if (!at) { ramp(st.rumble.gain, 0, 0.3); return; }
      place(st.trainP, at.x, at.z, 1.5);
      ramp(st.rumble.gain, 0.9, 0.3);
      if (approaching && dist < 140 && dist > 60 && !st.trainHorned) {
        st.trainHorned = true;
        for (const f of [311, 370, 466]) tone('sawtooth', f, f * 0.99, 1.6, 0.12, 0, st.trainP);
      }
      if (dist > 200) st.trainHorned = false;
    },
    sfx(name) { if (ctx && SFX[name]) SFX[name](); },
  };
}

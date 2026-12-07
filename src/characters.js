// Skinned MPFB characters (tools/bl_human.py -> tools/build_chars.mjs -> /chars/*.glb).
// One GLB = mesh parts + game_engine skeleton + clips idle/walk/run/sit/ride/chat (in place).
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loaders } from './materials.js';

const cache = new Map();

/** load once; returns { scene, clips: {name: AnimationClip} } */
export function loadCharacter(name, setupMaterial) {
  if (!cache.has(name)) {
    cache.set(name, loaders.gltf.loadAsync(`/chars/${name}.glb`).then((g) => {
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true;
        o.frustumCulled = false; // skinned bounds are the bind pose; avoid popping
        const m = o.material;
        if (/skin/.test(m.name)) { m.roughness = 0.58; }
        if (m.alphaTest > 0) { m.alphaToCoverage = true; }
        m.envMapIntensity = 0.8;
        setupMaterial(m);
      });
      const clips = Object.fromEntries(g.animations.map((c) => [c.name, c]));
      return { scene: g.scene, clips };
    }));
  }
  return cache.get(name);
}

// natural ground speed (m/s) of each locomotion clip at timeScale 1 (stride length / cycle time)
export const CLIP_SPEED = { walk: 1.35, run: 3.6, swim: 1.1 };

/** an animated instance with idle/walk/run blending driven by ground speed */
export class Avatar {
  constructor(src) {
    this.root = SkeletonUtils.clone(src.scene);
    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const [n, c] of Object.entries(src.clips)) {
      const a = this.mixer.clipAction(c);
      a.enabled = true; a.setEffectiveWeight(0); a.play();
      this.actions[n] = a;
    }
    this.state = null;
    this.play('idle', 0);
  }

  play(name, fade = 0.25) {
    if (this.state === name || !this.actions[name]) return;
    const next = this.actions[name];
    next.reset().setEffectiveWeight(1).play();
    if (this.state) {
      const prev = this.actions[this.state];
      // keep feet in phase when switching walk <-> run
      if (CLIP_SPEED[this.state] && CLIP_SPEED[name]) next.time = (prev.time / prev.getClip().duration) * next.getClip().duration;
      prev.crossFadeTo(next, fade, false);
    }
    this.state = name;
  }

  /** speed in m/s; picks the clip and matches its playback rate so feet don't slide.
   *  swim = true in deep water: tread when still, breaststroke when moving (METHODS §28.4) */
  update(dt, speed, swim = false, air = false) {
    const want = air && this.actions.jump ? 'jump' : swim && this.actions.swim ? (speed < 0.1 ? 'tread' : 'swim') : speed < 0.1 ? 'idle' : speed < 2.6 ? 'walk' : 'run';
    if (want === 'jump' || this.state === 'jump') { this.play(want, 0.12); this.actions[this.state].timeScale = 1; this.mixer.update(dt); return; }
    this.play(want);
    const a = this.actions[this.state];
    if (CLIP_SPEED[want]) a.timeScale = THREE.MathUtils.clamp(speed / CLIP_SPEED[want], 0.6, 1.8);
    else a.timeScale = 1;
    this.mixer.update(dt);
  }
}

// Blood spatter for heavy hits (METHODS §43): the constable's lathi blows.
// burst(x, y, z, dx, dz, k): a spray of drops (THREE.Points) thrown away from the blow along (dx, dz) and up,
// a short red mist, and drops that reach the ground leave small irregular stains (an InstancedMesh pool) that
// stay ~25 s and fade. Everything lives in the street group's coordinates; ground height from a surface probe
// (footprints.js) so stains sit on paving and kerbs too, not under them.
import * as THREE from 'three';
import { makeSurfaceProbe } from './footprints.js';

/** colours of the drops / mist / ground stains; createBlood(parent, VOMIT) is the river-water retch (§51) */
export const BLOOD = { drop: [0.2, 0.01, 0.01], mist: [0.32, 0.03, 0.03], stain: [0.13, 0.008, 0.008], stainA: 0.85, stainR: 1 };
export const VOMIT = { drop: [0.26, 0.22, 0.07], mist: [0.34, 0.3, 0.15], stain: [0.19, 0.16, 0.05], stainA: 0.9, stainR: 1.6 };

/** water: { y, inside(x, z) } — over it the drops stop and pool on the surface (vomit in the river floats, §75) */
export function createBlood(parent, pal = BLOOD, water = null) {
  const ground = makeSurfaceProbe(parent);
  const probe = (x, y, z) => { const g = ground(x, y, z); return water && water.inside(x, z) ? Math.max(g, water.y) : g; };
  const R = Math.random;

  // ---- flying drops and mist (one Points cloud; kind 0 drop, 1 mist puff)
  const N = 500;
  const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), size = new Float32Array(N), alpha = new Float32Array(N);
  const age = new Float32Array(N).fill(99), life = new Float32Array(N), kind = new Uint8Array(N), floor = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 500 }, uDrop: { value: new THREE.Color(...pal.drop) }, uMist: { value: new THREE.Color(...pal.mist) } },
    vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA; varying float vS;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / max(0.1, -mv.z);
        gl_Position = projectionMatrix * mv; vA = aAlpha; vS = aSize; }`,
    // drops: dark, nearly opaque discs with a small wet highlight; mist (large points): soft, thin, lighter red
    fragmentShader: `varying float vA; varying float vS; uniform vec3 uDrop; uniform vec3 uMist;
      void main() { vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5 || vA <= 0.0) discard;
        float mist = step(0.06, vS);
        float hi = (1.0 - mist) * smoothstep(0.2, 0.0, length(c - vec2(-0.14, -0.14)));
        vec3 col = mix(uDrop, uMist, mist) + hi * 0.18;
        float a = mix(smoothstep(0.5, 0.35, d), smoothstep(0.5, 0.0, d) * 0.5, mist);
        gl_FragColor = vec4(col, a * vA); }`,
    transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 3;
  parent.add(pts);
  let next = 0, live = false;
  function emit(k, x, y, z, vx, vy, vz, s, l, a) {
    const i = next; next = (next + 1) % N;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    size[i] = s; age[i] = 0; life[i] = l; kind[i] = k; alpha[i] = a; floor[i] = NaN; live = true;
  }

  // ---- ground stains: unlit round-ish splats, per-instance alpha + seed (lobes so no two look alike)
  const M = 72, HOLD = 25, FADE = 5;
  const sGeo = new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2);
  const aA = new THREE.InstancedBufferAttribute(new Float32Array(M), 1).setUsage(THREE.DynamicDrawUsage);
  const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(M).map(() => R() * 100), 1);
  sGeo.setAttribute('aA', aA); sGeo.setAttribute('aSeed', aSeed);
  const sMat = new THREE.ShaderMaterial({
    vertexShader: `attribute float aA; attribute float aSeed; varying float vA; varying float vSeed; varying vec2 vP;
      void main() { vA = aA; vSeed = aSeed; vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    uniforms: { uCol: { value: new THREE.Color(...pal.stain) }, uA: { value: pal.stainA } },
    fragmentShader: `varying float vA; varying float vSeed; varying vec2 vP; uniform vec3 uCol; uniform float uA;
      void main() { float r = length(vP) * 2.0, th = atan(vP.y, vP.x);
        float edge = 0.84 + 0.06 * sin(th * 3.0 + vSeed) + 0.04 * sin(th * 7.0 + vSeed * 2.3);
        float a = smoothstep(edge, edge - 0.08, r);
        if (a * vA <= 0.01) discard;
        gl_FragColor = vec4(uCol * (0.8 + 0.4 * smoothstep(edge, 0.0, r)), a * vA * uA); }`,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const stains = new THREE.InstancedMesh(sGeo, sMat, M);
  stains.frustumCulled = false; stains.renderOrder = 2; stains.count = M;
  const sAge = new Float32Array(M).fill(HOLD + FADE);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < M; i++) stains.setMatrixAt(i, _m.makeScale(0, 0, 0));
  parent.add(stains);
  let sNext = 0, stainBudget = 0;
  function stain(x, y, z, r) {
    const i = sNext; sNext = (sNext + 1) % M;
    _q.setFromAxisAngle(_up, R() * 6.2832);
    stains.setMatrixAt(i, _m.compose(_p.set(x, y + 0.006, z), _q, _s.set(r * pal.stainR * (0.8 + 0.5 * R()), 1, r * pal.stainR)));
    sAge[i] = 0; aA.setX(i, 1);
    stains.instanceMatrix.needsUpdate = true; aA.needsUpdate = true;
  }

  return {
    /**
     * a blow lands at (x, y, z) in the street group; (dx, dz) points from the attacker to the victim, the way
     * the blood flies. k ≈ 1 a baton blow.
     */
    burst(x, y, z, dx, dz, k = 1) {
      const d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
      const n = Math.round(18 + 22 * k);
      for (let i = 0; i < n; i++) {
        // a cone around the blow direction: mostly forward, some sideways, thrown up a little
        const side = (R() - 0.5) * 1.6, sp = (1.2 + R() * 2.6) * k;
        const vx = (ux - uz * side) * sp, vz = (uz + ux * side) * sp, vy = 0.6 + R() * 2.2;
        emit(0, x + (R() - 0.5) * 0.1, y + (R() - 0.5) * 0.12, z + (R() - 0.5) * 0.1, vx, vy, vz, 0.005 + R() ** 2 * 0.014, 1.6, 1);
      }
      for (let i = 0; i < 4; i++) emit(1, x + ux * 0.1, y, z + uz * 0.1, ux * 0.6 + (R() - 0.5) * 0.4, 0.2 + R() * 0.3, uz * 0.6 + (R() - 0.5) * 0.4, 0.12 + R() * 0.1, 0.45 + R() * 0.2, 0.55);
      // a couple of stains right under the hit, the rest where drops land (update)
      stain(x + ux * 0.25 + (R() - 0.5) * 0.2, probe(x, 0, z), z + uz * 0.25 + (R() - 0.5) * 0.2, 0.09 + 0.06 * R());
      stainBudget = Math.min(10, stainBudget + 6 * k);
    },
    /**
     * a stream poured from a mouth at (x, y, z) facing (ux, uz): call every frame while it runs (k ≈ 1 full flow).
     * Drops leave forward and down in a narrow fan, a few mist puffs; where they land they pool (stains).
     */
    spew(x, y, z, ux, uz, dt, k = 1) {
      const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
      for (let n = Math.floor(360 * k * dt + R()); n > 0; n--) {
        const side = (R() - 0.5) * 0.5, sp = 0.6 + R() * 1.1;
        emit(0, x + (R() - 0.5) * 0.04, y + (R() - 0.5) * 0.04, z + (R() - 0.5) * 0.04,
          (ux - uz * side) * sp, -0.4 - R() * 0.9, (uz + ux * side) * sp, 0.012 + R() ** 2 * 0.026, 1.2, 1);
      }
      if (R() < 8 * dt) emit(1, x + ux * 0.05, y - 0.05, z + uz * 0.05, ux * 0.3, -0.1, uz * 0.3, 0.07 + R() * 0.05, 0.4, 0.4);
      stainBudget = Math.min(10, stainBudget + 9 * k * dt);
      // the puddle itself grows right under the mouth, not only where single drops happen to land
      if (R() < 5 * k * dt) stain(x + ux * (0.12 + R() * 0.2) + (R() - 0.5) * 0.12, probe(x, 0, z), z + uz * (0.12 + R() * 0.2) + (R() - 0.5) * 0.12, 0.07 + 0.05 * R());
    },
    /** a slow pool on the ground around (x, z): one stain of radius ≈ r on the surface (§58: a pedestrian lying
     *  hit by a vehicle bleeds under the head, called a few times a second so it grows from overlapping splats) */
    pool(x, z, r = 0.1) { stain(x + (R() - 0.5) * r, probe(x, 0, z), z + (R() - 0.5) * r, r * (0.7 + 0.6 * R())); },
    /** debug: how many stains are still visible (alpha > 0) */
    get stains() { let n = 0; for (let i = 0; i < M; i++) if (sAge[i] < HOLD + FADE) n++; return n; },
    update(dt, viewH) {
      mat.uniforms.uScale.value = viewH * 0.5 * 1.7;
      // stains: hold, then fade; a faded one is scaled away
      let dirty = false;
      for (let i = 0; i < M; i++) {
        if (sAge[i] >= HOLD + FADE) continue;
        sAge[i] += dt;
        const a = sAge[i] < HOLD ? 1 : Math.max(0, 1 - (sAge[i] - HOLD) / FADE);
        aA.setX(i, a); dirty = true;
        if (a <= 0) { stains.setMatrixAt(i, _m.makeScale(0, 0, 0)); stains.instanceMatrix.needsUpdate = true; }
      }
      if (dirty) aA.needsUpdate = true;
      if (!live) return;
      let any = false;
      for (let i = 0; i < N; i++) {
        if (age[i] >= life[i]) { if (alpha[i]) alpha[i] = 0; continue; }
        any = true; age[i] += dt;
        const o = i * 3, u = age[i] / life[i];
        if (kind[i] === 1) {                                       // mist: drifts, swells, fades fast
          const dr = Math.exp(-dt * 4); vel[o] *= dr; vel[o + 1] *= dr; vel[o + 2] *= dr;
          size[i] += dt * 0.35; alpha[i] = 0.55 * (1 - u) ** 2;
        } else {
          vel[o + 1] -= 9.8 * dt;
          if (Number.isNaN(floor[i])) floor[i] = probe(pos[o], 0, pos[o + 2]);   // once per drop (the ground is near flat over its short flight)
          if (pos[o + 1] <= floor[i] && vel[o + 1] < 0) {          // landed: maybe a stain, then gone
            if (stainBudget >= 1 && size[i] > 0.008) { stainBudget -= 1; stain(pos[o], floor[i], pos[o + 2], 0.03 + size[i] * 4); }
            age[i] = life[i]; alpha[i] = 0; continue;
          }
          alpha[i] = 1 - Math.max(0, u - 0.85) / 0.15;
        }
        pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt;
      }
      live = any;
      geo.attributes.position.needsUpdate = true; geo.attributes.aSize.needsUpdate = true; geo.attributes.aAlpha.needsUpdate = true;
    },
  };
}

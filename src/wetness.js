// Wet body (METHODS §33): after the river, the player's clothes, skin and hair look soaked up to the deepest
// line they were in the water, then dry over about a minute. One shader patch on the character's materials
// (through the patchHaze extraPatch hook, so shadows and haze still apply), driven by four shared uniforms.
//
//  - wet line: the vertex's height above the feet (world y − uFeetY, after skinning) below uWetH, with a ragged
//    edge, so wading wets the legs only and swimming wets everything;
//  - look per material kind: fabric darkens a lot and turns satin, skin darkens a little and turns glossy with
//    water beads, hair darkens and clumps shiny;
//  - drying: uWet fades 1 → 0; skin dries fastest (uWet³), hair next (uWet²), fabric slowest (uWet).
// kind: 0 skin, 1 fabric/shoes, 2 hair; dark = albedo multiplier when soaked, rough = roughness when soaked
const KINDS = [
  { test: /skin/, kind: 0, dark: 0.8, rough: 0.16, dry: 'uWet * uWet * uWet', beads: 1.0 },
  { test: /eyebrow|short|hair/, kind: 2, dark: 0.55, rough: 0.24, dry: 'uWet * uWet', beads: 0.0 },
  { test: /eyes/, kind: -1 },
  { test: /./, kind: 1, dark: 0.62, rough: 0.36, dry: 'uWet', beads: 0.35 },
];

/** patch every mesh material under root; returns { uWet, uWetH, uFeetY } uniforms to drive each frame */
export function applyWetness(root) {
  const U = { uWet: { value: 0 }, uWetH: { value: 0 }, uFeetY: { value: 0 } };
  const f = (v) => v.toFixed(3);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material, K = KINDS.find((k) => k.test.test(m.name));
    if (!K || K.kind < 0 || m.userData.wetPatched) return;
    m.userData.wetPatched = true;
    m.userData.patchKey = `wet${K.kind}`;
    const prev = m.userData.extraPatch;
    m.userData.extraPatch = (shader) => {
      if (prev) prev(shader);
      Object.assign(shader.uniforms, U);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWetW;\nvarying vec3 vRest;')
        .replace('#include <skinning_vertex>', '#include <skinning_vertex>\nvWetW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRest = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform float uWet, uWetH, uFeetY;
varying vec3 vWetW; varying vec3 vRest;
float gWet, gBead;
float wetHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float h = vWetW.y - uFeetY;
  float rag = (wetHash(floor(vRest * 24.0)) - 0.5) * 0.07;                 // ragged wet line, not a ruler edge
  float sub = smoothstep(uWetH + 0.05, uWetH - 0.05, h + rag);
  gWet = sub * (${K.dry});
  // fabric wicks a little above the line: a darker soaked band right at the edge
  float band = ${K.kind === 1 ? '1.0' : '0.0'} * sub * (1.0 - smoothstep(0.0, 0.12, uWetH - h)) * 0.12 * uWet;
  diffuseColor.rgb *= mix(1.0, ${f(K.dark)}, gWet) * (1.0 - band);
  // water beads: round spots in ~2.5 cm cells of the rest-pose surface (they stay put on the skin as it moves)
  vec3 q = vRest * 38.0, c = floor(q), fr = fract(q) - 0.5;
  float bead = step(0.78, wetHash(c)) * (1.0 - smoothstep(0.1, 0.28, length(fr - (vec3(wetHash(c + 3.1), wetHash(c + 5.7), wetHash(c + 9.2)) - 0.5) * 0.3)));
  gBead = gWet * bead * ${f(K.beads)};
}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, ${f(K.rough)}, gWet);
roughnessFactor = mix(roughnessFactor, 0.05, gBead);`);
    };
    m.needsUpdate = true;
  });
  return U;
}

/** per-frame driver: feetY = player's ground height (street y = world y here), inWater = the feet are under the
 *  surface, depth = surface − feet, swimming = fully under; dt seconds. Keeps the highest wet line while still
 *  damp; dries over `dryTime` seconds once out of the water. */
export function updateWetness(U, st, { feetY, inWater, depth, swimming, dt, dryTime = 70 }) {
  U.uFeetY.value = feetY;
  if (inWater) {
    const h = swimming ? 2.2 : Math.max(0, depth + 0.12);                     // + splash up the legs
    st.wetH = U.uWet.value > 0.05 ? Math.max(st.wetH || 0, h) : h;
    U.uWet.value = 1;
  } else {
    U.uWet.value = Math.max(0, U.uWet.value - dt / dryTime);
  }
  U.uWetH.value = st.wetH || 0;
}

/** soak the whole body at once (e.g. washing under the hand pump) */
export function soak(U, st) { st.wetH = 2.2; U.uWet.value = 1; }


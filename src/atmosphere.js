// Atmosphere: HDRI sky dome with matching height fog + sun-directional (Mie-like) haze.
// The same haze function is used for scene materials (patched fog chunks) and for the
// sky, so distant buildings melt into the horizon instead of meeting a hard seam.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export const hazeUniforms = {
  uFogColor: { value: new THREE.Color('#c9a98a') },
  uSunFogColor: { value: new THREE.Color('#ffb46a') },
  uSunDir: { value: new THREE.Vector3(0, 0.2, -1).normalize() },
  uFogDensity: { value: 0.012 },
  uFogHeightFalloff: { value: 0.09 },
  uFogBase: { value: 0.0015 },
  uMieExp: { value: 6.0 },
  uMieStrength: { value: 1.2 },
  uFogMax: { value: 0.97 },
  uFogIntensity: { value: 1.0 },
};

const HAZE_GLSL = /* glsl */ `
uniform vec3 uFogColor;
uniform vec3 uSunFogColor;
uniform vec3 uSunDir;
uniform float uFogDensity;
uniform float uFogHeightFalloff;
uniform float uFogBase;
uniform float uMieExp;
uniform float uMieStrength;
uniform float uFogMax;
uniform float uFogIntensity;
vec4 hazeAt(vec3 camPos, vec3 wp) {
  vec3 V = wp - camPos;
  float dist = length(V);
  vec3 dir = V / max(dist, 1e-4);
  float k = uFogHeightFalloff;
  float y0 = max(camPos.y, 0.0);
  float y1 = max(wp.y, 0.0);
  float dy = y1 - y0;
  float f = abs(dy) > 1e-3 ? (exp(-k * y0) - exp(-k * y1)) / (k * dy) : exp(-k * y0);
  float od = uFogDensity * dist * f + uFogBase * dist;
  float amt = min(1.0 - exp(-od), uFogMax);
  float s = max(dot(dir, uSunDir), 0.0);
  float mie = (pow(s, uMieExp) + 0.25 * pow(s, 1.5)) * uMieStrength;
  vec3 col = (uFogColor + uSunFogColor * mie) * uFogIntensity;
  return vec4(col, amt);
}
`;

// Patch a built-in material so its fog uses hazeAt(). scene.fog must be set (enables USE_FOG).
export function patchHaze(material) {
  if (material.userData.hazePatched) return;
  material.userData.hazePatched = true;
  const prev = material.onBeforeCompile; // e.g. CSM's uniform hook
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(material, shader, renderer);
    if (material.userData.extraPatch) material.userData.extraPatch(shader);
    Object.assign(shader.uniforms, hazeUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <fog_pars_vertex>', '#ifdef USE_FOG\n varying vec3 vFogWorld;\n#endif')
      .replace('#include <fog_vertex>', `#ifdef USE_FOG
  vec4 fogWP = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    fogWP = batchingMatrix * fogWP;
  #endif
  #ifdef USE_INSTANCING
    fogWP = instanceMatrix * fogWP;
  #endif
  vFogWorld = (modelMatrix * fogWP).xyz;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', `#ifdef USE_FOG\n varying vec3 vFogWorld;\n${HAZE_GLSL}\n#endif`)
      .replace('#include <map_fragment>', material.userData.grime ? `#include <map_fragment>
#ifdef USE_FOG
  {
    // grime: damp/dusty band near the ground plus faint vertical streaks
    float gh = smoothstep(0.0, 1.1, vFogWorld.y);
    float streak = fract(sin(floor((vFogWorld.x + vFogWorld.z) * 3.0) * 91.7) * 43758.5);
    float sk = smoothstep(0.75, 1.0, streak) * 0.12 * (1.0 - smoothstep(0.0, 6.0, vFogWorld.y));
    diffuseColor.rgb *= mix(vec3(0.58, 0.5, 0.42), vec3(1.0), gh) * (1.0 - sk);
  }
#endif` : '#include <map_fragment>')
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
  vec4 hz = hazeAt(cameraPosition, vFogWorld);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hz.rgb, hz.a);
#endif`);
  };
  material.customProgramCacheKey = () => `haze1${material.userData.grime ? 'g' : ''}${material.userData.patchKey || ''}`;
  material.needsUpdate = true;
}

export function patchSceneHaze(scene) {
  scene.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial) patchHaze(m);
  });
}

// Sky dome sampling the equirect HDR, then fogged with the same haze model.
export function createSky(hdrTex) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      ...hazeUniforms,
      tSky: { value: hdrTex },
      uSkyIntensity: { value: 1.0 },
      uSkyDist: { value: 900.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w; // at far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tSky;
      uniform float uSkyIntensity;
      uniform float uSkyDist;
      varying vec3 vWorld;
      ${HAZE_GLSL}
      vec2 equirect(vec3 d) {
        return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      }
      void main() {
        vec3 dir = normalize(vWorld - cameraPosition);
        vec3 sd = dir; sd.y = max(sd.y, 0.004); sd = normalize(sd); // mirror-free horizon
        vec3 sky = texture2D(tSky, equirect(sd)).rgb * uSkyIntensity;
        vec3 wp = cameraPosition + dir * uSkyDist;
        vec4 hz = hazeAt(cameraPosition, wp);
        gl_FragColor = vec4(mix(sky, hz.rgb, hz.a), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// Find the sun in the HDR (brightest region) and return its world direction,
// using the same equirect convention as the sky shader.
function findSunDirection(tex) {
  const { data, width, height } = tex.image;
  const half = data instanceof Uint16Array;
  const read = (i) => (half ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]);
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < height / 2; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const l = read(i) * 0.2126 + read(i + 1) * 0.7152 + read(i + 2) * 0.0722;
      if (l > best) { best = l; bx = x; by = y; }
    }
  }
  const u = (bx + 0.5) / width;
  const v = 1 - (by + 0.5) / height; // flipY: image row 0 is v=1
  const phi = (u - 0.5) * Math.PI * 2;
  const el = (v - 0.5) * Math.PI;
  return {
    dir: new THREE.Vector3(Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el)).normalize(),
    peak: best,
    elevationDeg: THREE.MathUtils.radToDeg(el),
  };
}

export async function loadAtmosphere(renderer, url) {
  const tex = await new HDRLoader().loadAsync(url);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  const sun = findSunDirection(tex);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  return { hdrTex: tex, envTex: env, sun };
}

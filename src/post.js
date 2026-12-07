// Post stack: Render -> GTAO (ambient occlusion) -> Bloom -> Output (ACES + sRGB) -> Color grade
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uLift: { value: new THREE.Vector3(0.02, 0.012, 0.0) },
    uGamma: { value: new THREE.Vector3(1.0, 0.98, 0.93) },
    uGain: { value: new THREE.Vector3(1.04, 1.0, 0.92) },
    uSaturation: { value: 0.92 },
    uContrast: { value: 1.06 },
    uVignette: { value: 0.35 },
    uGrain: { value: 0.025 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uLift, uGamma, uGain;
    uniform float uSaturation, uContrast, uVignette, uGrain, uTime;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = uGain * (c + uLift * (1.0 - c));
      c = pow(max(c, 0.0), 1.0 / uGamma);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // split-tone: neutralise the dawn sky's magenta in shadows, keep highlights warm
      float sh = 1.0 - smoothstep(0.0, 0.45, l);
      c = mix(c, vec3(l) * vec3(1.06, 1.0, 0.86), sh * 0.45);
      c = mix(vec3(l), c, uSaturation);
      c = (c - 0.5) * uContrast + 0.5;
      float d = distance(vUv, vec2(0.5));
      c *= mix(1.0, smoothstep(0.95, 0.3, d), uVignette);
      c += (hash(vUv * 1024.0 + fract(uTime) * 97.0) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

// Screen-space light shafts: march from each pixel towards the sun, accumulating the bright
// (unoccluded sky) part of the HDR frame. Trees, wires and rooftops carve the shafts.
const GodRaysShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSun: { value: new THREE.Vector2(0.5, 0.5) },
    uVisible: { value: 0 },
    uIntensity: { value: 0.35 },
    uThreshold: { value: 1.2 },
    uDensity: { value: 0.9 },
    uDecay: { value: 0.965 },
    uTint: { value: new THREE.Color('#ffc890') },
    uAspect: { value: 1.7 },
  },
  vertexShader: GradeShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uVisible, uIntensity, uThreshold, uDensity, uDecay, uAspect; uniform vec3 uTint;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uVisible <= 0.0) { gl_FragColor = base; return; }
      const int N = 56;
      vec2 delta = (vUv - uSun) * uDensity / float(N);
      vec2 uv = vUv; float illum = 1.0; vec3 acc = vec3(0.0);
      for (int i = 0; i < N; i++) {
        uv -= delta;
        vec3 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
        acc += max(s - uThreshold, 0.0) * illum;
        illum *= uDecay;
      }
      vec2 d = (vUv - uSun) * vec2(uAspect, 1.0);
      float falloff = 1.0 / (1.0 + dot(d, d) * 3.0);
      gl_FragColor = vec4(base.rgb + acc / float(N) * uTint * uIntensity * uVisible * falloff * 6.0, base.a);
    }`,
};

export function createPost(renderer, scene, camera, { samples = 4 } = {}) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, rt);

  const renderPass = new RenderPass(scene, camera);
  const gtao = new GTAOPass(scene, camera, size.x, size.y);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1.5, thickness: 2.0, scale: 1.0, samples: 16 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  const godrays = new ShaderPass(GodRaysShader);
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.28, 0.65, 1.1);
  const output = new OutputPass();
  const grade = new ShaderPass(GradeShader);

  composer.addPass(renderPass);
  composer.addPass(gtao);
  composer.addPass(godrays);
  composer.addPass(bloom);
  composer.addPass(output);
  composer.addPass(grade);

  return {
    composer, gtao, bloom, grade, godrays,
    setSize(w, h) {
      composer.setSize(w, h);
    },
  };
}

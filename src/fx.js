// Floating dust motes around the camera: brighter when looking towards the sun (forward scattering).
import * as THREE from 'three';

export function createDust(count = 3500) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set([Math.random() * 50 - 25, Math.random() * 9, Math.random() * 50 - 25], i * 3);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uColor: { value: new THREE.Color('#ffd7a0') }, uIntensity: { value: 1.0 }, uPixel: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime; uniform vec3 uCam; uniform float uPixel;
      varying float vA; varying vec3 vDir;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.13 + aSeed * 40.0) * 1.5 + uTime * 0.25;
        p.y += sin(uTime * 0.21 + aSeed * 17.0) * 0.6;
        p.z += cos(uTime * 0.11 + aSeed * 23.0) * 1.5;
        // wrap the 50x50 m volume around the camera
        vec3 local = mod(p - uCam + 25.0, 50.0) - 25.0;
        vec4 wp = modelMatrix * vec4(uCam + vec3(local.x, 0.0, local.z), 1.0);
        wp.y = p.y;
        vec4 mv = viewMatrix * wp;
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = uPixel * (0.6 + aSeed) * 22.0 / max(d, 0.5);
        vA = smoothstep(0.5, 2.0, d) * (1.0 - smoothstep(14.0, 25.0, d));
        vDir = normalize(wp.xyz - cameraPosition);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform vec3 uSunDir; uniform float uIntensity;
      varying float vA; varying vec3 vDir;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float soft = smoothstep(0.5, 0.0, r);
        float fwd = pow(max(dot(vDir, uSunDir), 0.0), 6.0);
        gl_FragColor = vec4(uColor * (0.04 + 0.9 * fwd) * uIntensity * soft * vA, 1.0);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 5;
  return pts;
}

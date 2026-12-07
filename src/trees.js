// Procedural broadleaf trees (neem / peepal-like): tapered bark limbs + instanced leaf-cluster cards.
// The PolyHaven tree scans are 1-4M triangles, so we keep their bark and leaf textures and
// rebuild the structure cheaply. Leaf cards get "canopy normals" (pointing out of the crown)
// and a gentle wind sway in the vertex shader.
import * as THREE from 'three';
import { barkMaterial, leafMaterial } from './materials.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const leafUniforms = { uTime: { value: 0 } };

export function createTrees(spots) {
  const rng = mulberry32(4242);
  const R = (a, b) => a + (b - a) * rng();
  const pos = [], nor = [], uv = [], idx = [];
  const cards = []; // {p, n, s}
  const up = new THREE.Vector3(0, 1, 0);

  // Tapered, slightly bent limb as rings of vertices
  function limb(p0, dir, len, r0, r1, segs = 6, radial = 8) {
    const base = pos.length / 3;
    const d = dir.clone().normalize();
    const side = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up;
    const tx = new THREE.Vector3().crossVectors(d, side).normalize();
    const ty = new THREE.Vector3().crossVectors(tx, d).normalize();
    const bend = new THREE.Vector3(R(-1, 1), R(-0.2, 0.4), R(-1, 1)).multiplyScalar(len * 0.08);
    let end;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const c = p0.clone().addScaledVector(d, len * t).addScaledVector(bend, Math.sin(t * Math.PI));
      const r = THREE.MathUtils.lerp(r0, r1, t) * (i === 0 ? 1.25 : 1);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const n = tx.clone().multiplyScalar(Math.cos(a)).addScaledVector(ty, Math.sin(a));
        const v = c.clone().addScaledVector(n, r);
        pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z);
        uv.push(j / radial * Math.max(1, r0 * 6), t * len / 1.2);
      }
      end = c;
    }
    for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
      const a = base + i * (radial + 1) + j, b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return end;
  }

  for (const s of spots) {
    const k = s.scale;
    const origin = new THREE.Vector3(s.x, 0, s.z);
    const h = R(2.6, 3.8) * k;
    const r0 = R(0.2, 0.3) * k;
    const lean = new THREE.Vector3(R(-0.15, 0.15), 1, R(-0.15, 0.15));
    const top = limb(origin, lean, h, r0, r0 * 0.7, 6, 10);
    const crownC = top.clone().add(new THREE.Vector3(0, 1.8 * k, 0));
    const rx = R(3.0, 4.0) * k, ry = R(2.0, 2.8) * k;
    const nPrim = 4 + Math.floor(rng() * 3);
    for (let b = 0; b < nPrim; b++) {
      const a = (b / nPrim) * Math.PI * 2 + R(-0.4, 0.4);
      const dir = new THREE.Vector3(Math.cos(a) * R(0.7, 1.1), R(0.7, 1.2), Math.sin(a) * R(0.7, 1.1));
      const len = R(2.2, 3.4) * k;
      const start = top.clone().addScaledVector(lean.clone().normalize(), -R(0, 0.6) * k);
      const tip = limb(start, dir, len, r0 * 0.6, 0.05 * k, 5, 7);
      for (let c = 0; c < 3; c++) {
        const t = R(0.45, 0.9);
        const p = start.clone().lerp(tip, t);
        const d2 = dir.clone().add(new THREE.Vector3(R(-0.8, 0.8), R(0, 0.6), R(-0.8, 0.8)));
        limb(p, d2, R(1.0, 1.9) * k, 0.06 * k, 0.02 * k, 3, 5);
      }
    }
    // Leaf cards: biased towards the crown surface
    const n = Math.round(190 * k * k);
    for (let i = 0; i < n; i++) {
      const dir = new THREE.Vector3(R(-1, 1), R(-0.55, 1), R(-1, 1)).normalize();
      const rr = 0.45 + 0.55 * Math.sqrt(rng());
      const p = crownC.clone().add(new THREE.Vector3(dir.x * rx * rr, dir.y * ry * rr, dir.z * rx * rr));
      cards.push({ p, n: dir, s: R(1.5, 2.3) * k });
    }
  }

  const bark = new THREE.BufferGeometry();
  bark.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bark.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  bark.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bark.setIndex(idx);
  const barkMesh = new THREE.Mesh(bark, barkMaterial());
  barkMesh.castShadow = barkMesh.receiveShadow = true;

  const lm = leafMaterial();
  lm.userData.patchKey = 'leaf';
  lm.userData.extraPatch = (shader) => {
    Object.assign(shader.uniforms, leafUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aDir;\nattribute float aPhase;\nuniform float uTime;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(inverse(mat3(instanceMatrix)) * aDir);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float sway = sin(uTime * 1.7 + aPhase) * 0.05 + sin(uTime * 3.1 + aPhase * 2.3) * 0.02;
        transformed.x += sway; transformed.y += sway * 0.5;`);
    // light passing through leaves: lift back-lit leaves a little
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.06;');
  };
  const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), lm, cards.length);
  const aDir = new Float32Array(cards.length * 3), aPhase = new Float32Array(cards.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), col = new THREE.Color();
  cards.forEach((c, i) => {
    // face roughly outward, with lots of random roll/tilt so the crown reads volumetric from any side
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), c.n.clone().add(new THREE.Vector3(R(-0.9, 0.9), R(-0.5, 0.9), R(-0.9, 0.9))).normalize());
    q.multiply(new THREE.Quaternion().setFromEuler(e.set(0, 0, R(0, Math.PI * 2))));
    leaves.setMatrixAt(i, m4.compose(c.p, q, sc.setScalar(c.s)));
    aDir.set([c.n.x, c.n.y, c.n.z], i * 3);
    aPhase[i] = rng() * 6.28;
    const v = R(0.8, 1.1);
    leaves.setColorAt(i, col.setRGB(v * R(0.92, 1.05), v, v * R(0.85, 1.0)));
  });
  leaves.geometry.setAttribute('aDir', new THREE.InstancedBufferAttribute(aDir, 3));
  leaves.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
  leaves.castShadow = leaves.receiveShadow = true;
  leaves.frustumCulled = false;

  const g = new THREE.Group();
  g.add(barkMesh, leaves);
  return g;
}

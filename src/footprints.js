// Wet footprints (METHODS §34): walking out of the river leaves dark, slightly glossy shoe prints on the dry
// ground that get fainter step by step as the soles run dry, and evaporate over ~25 s.
// A pool of small decal quads (one material each so each print has its own opacity), mirrored for the left foot.
import * as THREE from 'three';

/** canvas sole: heel pad + forefoot joined by a narrower arch, a tread of chevrons, soft damp edge.
 *  Toe at the top (v = 1). White with alpha; the material colour does the darkening. */
function soleTexture() {
  const W = 64, H = 160, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const sole = () => {                                      // each part filled on its own (no winding holes)
    g.beginPath(); g.ellipse(33, 40, 23, 34, 0.06, 0, Math.PI * 2); g.fill();     // forefoot (toe up)
    g.beginPath(); g.ellipse(31, 124, 18, 27, 0, 0, Math.PI * 2); g.fill();       // heel
    g.beginPath(); g.moveTo(14, 60); g.quadraticCurveTo(22, 95, 16, 115); g.lineTo(46, 115); g.quadraticCurveTo(44, 90, 54, 60); g.closePath(); g.fill();
  };
  g.filter = 'blur(2.5px)'; g.fillStyle = 'rgba(255,255,255,0.75)'; sole();     // damp spread
  g.filter = 'none'; g.fillStyle = 'rgba(255,255,255,1)'; g.save(); g.scale(0.94, 0.96); g.translate(2, 3); sole(); g.restore();
  // tread: chevrons and heel bars pressed less wet (lighter alpha)
  g.globalCompositeOperation = 'destination-out'; g.strokeStyle = 'rgba(0,0,0,0.38)'; g.lineWidth = 3;
  for (let y = 14; y < 78; y += 9) { g.beginPath(); g.moveTo(14, y + 5); g.lineTo(33, y); g.lineTo(52, y + 5); g.stroke(); }
  for (let y = 106; y < 146; y += 8) { g.beginPath(); g.moveTo(16, y); g.lineTo(46, y); g.stroke(); }
  // speckle: the ground's grit breaks the print up
  for (let i = 0; i < 150; i++) { g.fillStyle = `rgba(0,0,0,${0.12 + Math.random() * 0.3})`; g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1 + Math.random() * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** the surface a print lands on: groundAt() is the walking height, but paving slabs, kerbs and steps sit a few
 *  cm above it, which hid the first prints. Ray down onto ground-level static meshes (collected once: plain,
 *  opaque, non-skinned meshes whose top is within street level), from just above the feet. */
export function makeSurfaceProbe(parent) {
  let list = null;
  const ray = new THREE.Raycaster(), o = new THREE.Vector3(), dn = new THREE.Vector3(0, -1, 0), box = new THREE.Box3();
  return (x, y, z) => {
    if (!list) {
      list = [];
      parent.updateMatrixWorld(true);
      parent.traverse((m) => {
        if (!m.isMesh || m.isSkinnedMesh || m.isInstancedMesh || !m.visible || (m.material && m.material.transparent) || m.userData.footprint) return;
        box.setFromObject(m);
        if (box.max.y > -3.6 && box.max.y < 0.8 && box.min.y < 0.6) list.push(m);
      });
    }
    ray.set(parent.localToWorld(o.set(x, y + 0.5, z)), dn); ray.far = 1.2;
    const h = ray.intersectObjects(list, false)[0];
    return h ? parent.worldToLocal(h.point).y : y;
  };
}

export function createFootprints(parent, setupMaterial, N = 90) {
  const probe = makeSurfaceProbe(parent);
  const tex = soleTexture();
  const geo = new THREE.PlaneGeometry(0.115, 0.29).rotateX(-Math.PI / 2);   // toe toward local −z
  const pool = [];
  for (let i = 0; i < N; i++) {
    // multiply decal: a lit dark colour vanished on ground already dark in shade (and haze lifted it); water darkens
    // whatever it soaks, so the print scales the framebuffer by (1 − a·DARK): dst·src, src = that factor. No haze
    // patch (the multiply keeps the ground's own haze); written after dithering so tone mapping can't bend it.
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, fog: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
        '#include <dithering_fragment>\n  gl_FragColor = vec4(vec3(1.0 - clamp(diffuseColor.a, 0.0, 1.0) * 0.74), 1.0);');
    };
    m.customProgramCacheKey = () => 'footprint-mul';
    const mesh = new THREE.Mesh(geo, m); mesh.visible = false; mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.userData.footprint = true;
    parent.add(mesh); pool.push({ mesh, age: 0, life: 25, a: 0 });
  }
  let next = 0;
  return {
    /** a print at (x, y, z) facing yaw (toe direction = (−sin yaw, −cos yaw)); side +1 right / −1 left; k = wetness 0..1 */
    step(x, y, z, yaw, side, k) {
      const f = pool[next]; next = (next + 1) % N;
      f.mesh.position.set(x, probe(x, y, z) + 0.006, z);
      f.mesh.rotation.set(0, yaw + (Math.random() - 0.5) * 0.12 + side * 0.06, 0);   // feet toe out a little
      f.mesh.scale.set(side < 0 ? -1 : 1, 1, 0.96 + Math.random() * 0.08);
      f.age = 0; f.a = Math.min(1, 1.1 * k); f.life = 14 + 14 * k; f.mesh.visible = true;
      f.mesh.material.opacity = f.a;
    },
    update(dt) {
      for (const f of pool) {
        if (!f.mesh.visible) continue;
        f.age += dt;
        const u = f.age / f.life;
        if (u >= 1) { f.mesh.visible = false; continue; }
        f.mesh.material.opacity = f.a * Math.min(1, (1 - u) / 0.6);      // evaporates over the last 60%
      }
    },
    clear() { for (const f of pool) f.mesh.visible = false; },
  };
}

// Memory savings for phones (METHODS §87). iPhone Safari reloads the tab when the page uses too much memory, and
// canvas-drawn textures (signs, coaches, boats, river rubbish) cost twice: once on the GPU and once as the
// canvas's own pixel buffer that the browser keeps. So:
//   fit(canvas)          on a phone, a half-size copy of a finished canvas (the full one is freed at once)
//   releaseCanvases(...) after loading, upload every static canvas texture and shrink its canvas to 1×1;
//                        the GPU copy is all that is drawn, so nothing changes on screen
// ?touch forces the phone path on a desktop for testing.
export const LOWMEM = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)
  || (typeof location !== 'undefined' && /[?&]touch\b/.test(location.search));

/** half-size copy on a phone (k = scale); the source canvas is emptied so its memory goes right away */
export function fit(canvas, k = 0.5) {
  if (!LOWMEM) return canvas;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(canvas.width * k)); out.height = Math.max(1, Math.round(canvas.height * k));
  const g = out.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, 0, 0, out.width, out.height);
  canvas.width = canvas.height = 0;
  return out;
}

/** upload the scene's canvas textures now, then drop the canvases' pixels. Textures that redraw their canvas
 *  later must set userData.keepCanvas = true. Returns { textures, mb } freed (CPU side). */
export function releaseCanvases(renderer, scene) {
  const done = new Set(); let n = 0, bytes = 0;
  const visit = (t) => {
    if (!t || !t.isTexture || done.has(t)) return;
    done.add(t);
    const img = t.image;
    if (!(img instanceof HTMLCanvasElement) || t.userData.keepCanvas || img.width <= 1) return;
    renderer.initTexture(t);
    bytes += img.width * img.height * 4; n++;
    img.width = img.height = 1;
  };
  scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (!m) continue;
      for (const k in m) visit(m[k]);
      if (m.uniforms) for (const u in m.uniforms) visit(m.uniforms[u]?.value);
    }
  });
  return { textures: n, mb: +(bytes / 1e6).toFixed(1) };
}

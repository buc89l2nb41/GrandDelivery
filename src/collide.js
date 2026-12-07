// Vehicle / cow collision shapes (METHODS §27). Everything on the street is long and narrow, so each body is a
// 2D capsule: a segment along its heading plus a radius (half its width). Sizes come from the models' bounds:
//   auto 1.42 × 2.84 m, bike 0.76 × 1.92 m, cow about 0.8 × 2.2 m.
// capsuleHit() returns the contact normal (pointing from b to a) and the overlap depth, or null.
export const SHAPE = {
  auto: { r: 0.68, half: 0.72 },
  bike: { r: 0.33, half: 0.6 },
  cow: { r: 0.4, half: 0.7 },
};

/** a capsule at (x, z) facing yaw (models face +z) */
export function capsule(kind, x, z, yaw) {
  const s = SHAPE[kind], hx = Math.sin(yaw) * s.half, hz = Math.cos(yaw) * s.half;
  return { ax: x - hx, az: z - hz, bx: x + hx, bz: z + hz, r: s.r };
}

// closest points between segments p1-q1 and p2-q2 (Ericson, Real-Time Collision Detection §5.1.9, 2D)
function closest(p1x, p1z, q1x, q1z, p2x, p2z, q2x, q2z) {
  const d1x = q1x - p1x, d1z = q1z - p1z, d2x = q2x - p2x, d2z = q2z - p2z, rx = p1x - p2x, rz = p1z - p2z;
  const a = d1x * d1x + d1z * d1z, e = d2x * d2x + d2z * d2z, f = d2x * rx + d2z * rz;
  let s, t;
  if (a < 1e-9 && e < 1e-9) { s = t = 0; }
  else if (a < 1e-9) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = d1x * rx + d1z * rz;
    if (e < 1e-9) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = d1x * d2x + d1z * d2z, den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return [p1x + d1x * s, p1z + d1z * s, p2x + d2x * t, p2z + d2z * t];
}

export function capsuleHit(A, B) {
  const [ax, az, bx, bz] = closest(A.ax, A.az, A.bx, A.bz, B.ax, B.az, B.bx, B.bz);
  let nx = ax - bx, nz = az - bz;
  const d = Math.hypot(nx, nz), min = A.r + B.r;
  if (d >= min) return null;
  if (d < 1e-5) { nx = 1; nz = 0; } else { nx /= d; nz /= d; }
  return { nx, nz, depth: min - d };
}

/** Small 2D helpers for the floor plan (x right, z down on screen). */

export type P2 = [number, number];

export function polygonArea(pts: P2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i]!;
    const [x2, z2] = pts[(i + 1) % pts.length]!;
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

/** Where to put the room's label: the area centroid, or the middle of the bounding box if that falls outside (odd shapes). */
export function labelPoint(pts: P2[]): P2 {
  const a = polygonArea(pts);
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i]!;
    const [x2, z2] = pts[(i + 1) % pts.length]!;
    const f = x1 * z2 - x2 * z1;
    cx += (x1 + x2) * f;
    cz += (z1 + z2) * f;
  }
  const c: P2 = Math.abs(a) > 1e-6 ? [cx / (6 * a), cz / (6 * a)] : pts[0]!;
  if (pointInPolygon(c, pts)) return c;
  const b = bbox(pts);
  return [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
}

export function pointInPolygon([x, z]: P2, pts: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function bbox(pts: P2[]) {
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** Is this outline a plain rectangle lined up with the grid? (Then width/depth can be typed in.) */
export function isAxisRect(pts: P2[]): boolean {
  if (pts.length !== 4) return false;
  const b = bbox(pts);
  return pts.every(([x, z]) => (Math.abs(x - b.x0) < 1e-3 || Math.abs(x - b.x1) < 1e-3) && (Math.abs(z - b.z0) < 1e-3 || Math.abs(z - b.z1) < 1e-3));
}

/** Closest point on segment a–b to p, with the distance. */
export function projectOnSegment(p: P2, a: P2, b: P2): { point: P2; dist: number; t: number } {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  const point: P2 = [a[0] + t * dx, a[1] + t * dz];
  return { point, dist: Math.hypot(p[0] - point[0], p[1] - point[1]), t };
}

/** Direction of a wall in degrees (0–180), from +x toward +z. */
export function wallAngle(a: P2, b: P2): number {
  let deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  return deg > 179.9 ? 0 : deg;
}

export const edgesOf = (pts: P2[]) => pts.map((p, i) => [p, pts[(i + 1) % pts.length]!] as [P2, P2]);

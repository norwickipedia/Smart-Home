/**
 * Turn a room scan (a .glb from Polycam / Apple RoomPlan style apps, whose objects are named
 * "Wall_3", "Floor_Kitchen", "Door_0", "sofa_rect_1"…) into an editable home-designer plan.
 *
 * Works on plain numbers so it can run anywhere: the caller hands over each named mesh with its
 * vertex positions already in world space (meters, y up).
 * Only type imports here, so this file can also be run directly by Node for testing.
 */
import type { HousePlan, PlanDoor, PlanItem, PlanRoom, PlanWall } from "../../api";

export interface ScanMesh {
  /** The object's name in the scan, e.g. "Floor_Living_Room_1". */
  name: string;
  /** x, y, z, x, y, z, … in world space. */
  positions: ArrayLike<number>;
  /** Triangle corner indices; omitted for non-indexed meshes. */
  indices?: ArrayLike<number> | null;
}

export interface ScanImportResult {
  plan: HousePlan;
  summary: { rooms: number; walls: number; doors: number; windows: number; openings: number; items: number; skipped: string[] };
}

type V2 = [number, number];
type Box = { cx: number; cz: number; u: V2; v: V2; lu: number; lv: number; minY: number; maxY: number };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const median = (a: number[]) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};
let counter = 0;
const newId = () => `s${(counter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`.replace(/[^a-z0-9]/g, "").slice(0, 20);

/** "Floor_Living_Room_1" → "living_room"; "storage_cabinet_mid2_4" → "storage_cabinet_mid". */
const baseType = (name: string) =>
  name
    .toLowerCase()
    .replace(/_\d+$/, "")
    .replace(/\d+$/, "");

function points(m: ScanMesh): { x: number; y: number; z: number }[] {
  const out = [];
  for (let i = 0; i + 2 < m.positions.length; i += 3) out.push({ x: m.positions[i]!, y: m.positions[i + 1]!, z: m.positions[i + 2]! });
  return out;
}

function rotate([x, z]: V2, a: number): V2 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - z * s, x * s + z * c];
}

/** Smallest rectangle (seen from above) around the points, tried at 1° steps. */
function orientedBox(pts: { x: number; y: number; z: number }[]): Box | null {
  if (!pts.length) return null;
  let best: { area: number; a: number; x0: number; x1: number; z0: number; z1: number } | null = null;
  // Thin out big meshes; the outline doesn't need every vertex.
  const step = Math.max(1, Math.floor(pts.length / 400));
  for (let deg = 0; deg < 90; deg++) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < pts.length; i += step) {
      const p = pts[i]!;
      const x = p.x * c + p.z * s;
      const z = -p.x * s + p.z * c;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const area = (x1 - x0) * Math.max(z1 - z0, 0.001) + 1e-6 * (x1 - x0 + z1 - z0);
    if (!best || area < best.area) best = { area, a, x0, x1, z0, z1 };
  }
  const { a, x0, x1, z0, z1 } = best!;
  const u: V2 = [Math.cos(a), Math.sin(a)];
  const v: V2 = [-Math.sin(a), Math.cos(a)];
  const mu = (x0 + x1) / 2;
  const mv = (z0 + z1) / 2;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { cx: u[0] * mu + v[0] * mv, cz: u[1] * mu + v[1] * mv, u, v, lu: x1 - x0, lv: z1 - z0, minY, maxY };
}

/** The top face's outline of a floor slab, as a polygon (x, z). */
function floorOutline(m: ScanMesh): V2[] {
  const pts = points(m);
  if (pts.length < 3) return [];
  const top = Math.max(...pts.map((p) => p.y));
  const n = pts.length;
  const idx = m.indices && m.indices.length ? Array.from(m.indices) : Array.from({ length: n }, (_, i) => i);
  // Vertices are often duplicated per face: weld them by position.
  const key = (p: { x: number; z: number }) => `${Math.round(p.x * 1000)},${Math.round(p.z * 1000)}`;
  const weld = new Map<string, number>();
  const welded: V2[] = [];
  const id = (i: number) => {
    const p = pts[i]!;
    const k = key(p);
    let w = weld.get(k);
    if (w === undefined) {
      w = welded.length;
      welded.push([p.x, p.z]);
      weld.set(k, w);
    }
    return w;
  };
  const edges = new Map<string, [number, number, number]>();
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const tri = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
    if (tri.some((i) => Math.abs(pts[i]!.y - top) > 0.02)) continue; // top face only
    const w = tri.map(id);
    if (w[0] === w[1] || w[1] === w[2] || w[0] === w[2]) continue;
    for (let e = 0; e < 3; e++) {
      const a = w[e]!;
      const b = w[(e + 1) % 3]!;
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      const cur = edges.get(k);
      if (cur) cur[2]++;
      else edges.set(k, [a, b, 1]);
    }
  }
  // Outline = edges used by exactly one triangle, chained into loops; keep the biggest loop.
  const next = new Map<number, number[]>();
  for (const [a, b, c] of edges.values()) {
    if (c !== 1) continue;
    (next.get(a) ?? next.set(a, []).get(a)!).push(b);
    (next.get(b) ?? next.set(b, []).get(b)!).push(a);
  }
  const used = new Set<string>();
  let bestLoop: V2[] = [];
  for (const start of next.keys()) {
    const loop: number[] = [start];
    let prev = -1;
    let cur = start;
    for (let guard = 0; guard < 10000; guard++) {
      const options = (next.get(cur) ?? []).filter((x) => x !== prev && !used.has(cur < x ? `${cur}-${x}` : `${x}-${cur}`));
      if (!options.length) break;
      const nx = options[0]!;
      used.add(cur < nx ? `${cur}-${nx}` : `${nx}-${cur}`);
      if (nx === start) break;
      loop.push(nx);
      prev = cur;
      cur = nx;
    }
    const poly = loop.map((i) => welded[i]!);
    if (poly.length >= 3 && Math.abs(area(poly)) > Math.abs(area(bestLoop))) bestLoop = poly;
  }
  if (bestLoop.length >= 3) return bestLoop;
  // No usable faces: fall back to the bounding rectangle.
  const b = orientedBox(pts)!;
  const c = (su: number, sv: number): V2 => [b.cx + (b.u[0] * su * b.lu + b.v[0] * sv * b.lv) / 2, b.cz + (b.u[1] * su * b.lu + b.v[1] * sv * b.lv) / 2];
  return [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)];
}

function area(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i]!;
    const [x2, z2] = p[(i + 1) % p.length]!;
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

/** Drop repeated points and corners that are almost straight. */
function simplify(poly: V2[], minLen = 0.05, maxTurnDeg = 4): V2[] {
  let p = poly;
  for (let pass = 0; pass < 4; pass++) {
    const out: V2[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = out.length ? out[out.length - 1]! : p[(i - 1 + p.length) % p.length]!;
      const b = p[i]!;
      const c = p[(i + 1) % p.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < minLen) continue;
      const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
      let turn = Math.abs(t2 - t1) % (2 * Math.PI);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if ((turn * 180) / Math.PI < maxTurnDeg) continue;
      out.push(b);
    }
    if (out.length === p.length || out.length < 3) {
      p = out.length >= 3 ? out : p;
      break;
    }
    p = out;
  }
  return p;
}

/** Group nearly equal numbers and replace each with its group's average (lines up walls). */
function clusterValues(values: number[], tol: number): (v: number) => number {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const map = new Map<number, number>();
  let group: number[] = [];
  const flush = () => {
    const avg = group.reduce((s, x) => s + x, 0) / group.length;
    for (const g of group) map.set(g, avg);
    group = [];
  };
  for (const v of sorted) {
    if (group.length && v - group[0]! > tol) flush();
    group.push(v);
  }
  if (group.length) flush();
  return (v) => map.get(v) ?? v;
}

function projectOnSegment(p: V2, a: V2, b: V2) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  const q: V2 = [a[0] + t * dx, a[1] + t * dz];
  return { point: q, dist: Math.hypot(p[0] - q[0], p[1] - q[1]), t };
}

function pointInPolygon([x, z]: V2, pts: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const edgeAngle = (a: V2, b: V2) => {
  let d = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  d = ((d % 180) + 180) % 180;
  return d > 179.9 ? 0 : d;
};

function roomName(base: string): string {
  const t = base.replace(/^floor_/, "").replace(/_/g, " ").trim();
  if (!t || t === "other") return "Room";
  return t.replace(/\b\w/g, (c) => c.toUpperCase());
}

function floorFor(name: string): string {
  const n = name.toLowerCase();
  if (/bath|laundry|kitchen|mud|utility/.test(n)) return "tile";
  if (/garage/.test(n)) return "concrete";
  if (/bed/.test(n)) return "carpet";
  return "oak";
}

/** Which designer item a scanned object becomes (null = leave it out). */
function itemType(base: string, b: Box, floorY: number, room: string): string | null {
  const long = Math.max(b.lu, b.lv);
  const short = Math.min(b.lu, b.lv);
  const h = b.maxY - b.minY;
  const lift = b.minY - floorY;
  const wet = /kitchen|laundry|bath|utility/i.test(room);
  if (base.startsWith("sofa")) return base.includes("single") && long < 1.5 ? "armchair" : long > 2.6 && short > 1.4 ? "sectional" : "sofa";
  if (base.startsWith("chair")) return base.includes("swivel") ? "office_chair" : short > 0.72 ? "armchair" : "chair";
  if (base.startsWith("table")) {
    if (base.includes("coffee")) return "coffee_table";
    if (long * short < 0.45) return "side_table";
    if (h < 0.55) return "coffee_table";
    if (base.includes("elliptic") || base.includes("round")) return "round_table";
    if (base.includes("other") && /office|study|bed/i.test(room)) return "desk";
    return "dining_table";
  }
  if (base.startsWith("storage")) {
    if (lift > 0.9) return "wall_cabinet";
    if (h > 1.5) return /office|living|study|den/i.test(room) ? "bookshelf" : "tall_cabinet";
    return wet ? "counter" : "dresser";
  }
  if (base.startsWith("bed")) return short > 1.75 ? "bed_king" : short > 1.2 ? "bed_queen" : "bed_single";
  if (base.startsWith("stairs")) return h < 0.8 ? "steps" : "stairs";
  if (base === "refrigerator" || base === "fridge") return "fridge";
  if (base === "oven") return "stove";
  if (base === "stove") return h < 0.3 ? null : "stove"; // a cooktop sitting on a counter
  if (base === "dishwasher") return "dishwasher";
  if (base.startsWith("washer") || base.startsWith("dryer")) return "washer";
  if (base === "television" || base === "tv") return lift > 0.4 ? "tv_wall" : "tv";
  if (base === "sink") return /bath/i.test(room) ? "vanity" : "sink";
  if (base === "toilet") return "toilet";
  if (base === "bathtub") return "bathtub";
  if (base === "shower") return "shower";
  if (base === "fireplace") return "fireplace";
  if (base === "plant") return "plant";
  return "box";
}

/** Items whose back is the tall side (sofas, chairs, beds, toilets, stairs climb toward the back). */
const BACK_IS_TALL = /sofa|armchair|sectional|chair|bed_|toilet|stairs|steps/;
/** Items whose sides are interchangeable: the long side becomes the width. */
const SYMMETRIC = /table|rug|box|plant|island/;

export function planFromScan(meshes: ScanMesh[]): ScanImportResult {
  const skipped: string[] = [];
  const named = meshes.filter((m) => m.positions.length >= 9);
  const kind = (m: ScanMesh) => baseType(m.name);
  const isFloor = (m: ScanMesh) => /^floor_/i.test(m.name) && !/^floor_transition/i.test(m.name) && !/^floors?$/i.test(m.name);
  const floors = named.filter(isFloor);
  if (!floors.length) throw new Error("This scan has no labelled rooms (no “Floor_…” objects). Try exporting it again in your scanning app's room mode.");

  // Typical floor height and ceiling height.
  const floorTops = floors.map((m) => Math.max(...points(m).map((p) => p.y)));
  const floorY = median(floorTops);
  const ceilings = named.filter((m) => /^ceiling/i.test(m.name)).map((m) => median(points(m).map((p) => p.y)));
  const wallHeight = Math.min(5, Math.max(2, Number.isFinite(median(ceilings)) ? median(ceilings) - floorY : 2.5));

  // Turn the house so its main walls line up with the grid.
  const wallBoxes = named.filter((m) => /^wall_\d/i.test(m.name)).map((m) => orientedBox(points(m))!).filter(Boolean);
  let sx = 0;
  let sz = 0;
  for (const w of wallBoxes) {
    const len = Math.max(w.lu, w.lv);
    const dir = w.lu >= w.lv ? w.u : w.v;
    const a = Math.atan2(dir[1], dir[0]) * 4; // 4× so that 0°, 90°, 180°, 270° agree
    sx += Math.cos(a) * len;
    sz += Math.sin(a) * len;
  }
  const turn = wallBoxes.length ? -Math.atan2(sz, sx) / 4 : 0;
  const rot = (p: V2) => rotate(p, turn);
  const rotBox = (b: Box): Box => ({ ...b, ...((([cx, cz]) => ({ cx, cz }))(rot([b.cx, b.cz]))), u: rot(b.u), v: rot(b.v) });

  // Rooms: floor outlines, straightened and lined up with each other.
  let rooms = floors
    .map((m) => ({ name: roomName(kind(m)), poly: simplify(floorOutline(m).map(rot)) }))
    .filter((r) => r.poly.length >= 3 && Math.abs(area(r.poly)) >= 0.25);
  const fx = clusterValues(rooms.flatMap((r) => r.poly.map((p) => p[0])), 0.15);
  const fz = clusterValues(rooms.flatMap((r) => r.poly.map((p) => p[1])), 0.15);
  rooms = rooms
    .map((r) => ({ ...r, poly: simplify(r.poly.map(([x, z]) => [fx(x), fz(z)] as V2), 0.08, 2) }))
    .filter((r) => r.poly.length >= 3 && Math.abs(area(r.poly)) >= 0.25);

  // Move everything so the house starts near (0.5, 0.5).
  const allX = rooms.flatMap((r) => r.poly.map((p) => p[0]));
  const allZ = rooms.flatMap((r) => r.poly.map((p) => p[1]));
  const ox = Math.min(...allX) - 0.5;
  const oz = Math.min(...allZ) - 0.5;
  const shift = (p: V2): V2 => [p[0] - ox, p[1] - oz];
  rooms = rooms.map((r) => ({ ...r, poly: r.poly.map(shift) }));
  const place = (b: Box): Box => {
    const rb = rotBox(b);
    const [cx, cz] = shift([rb.cx, rb.cz]);
    return { ...rb, cx, cz };
  };

  const level = "ground";
  const planRooms: PlanRoom[] = rooms.map((r) => ({ id: newId(), level, name: r.name, points: r.poly.map(([x, z]) => [r3(x), r3(z)] as V2), floor: floorFor(r.name) }));
  const edges = planRooms.flatMap((r) => r.points.map((p, i) => [p, r.points[(i + 1) % r.points.length]!] as [V2, V2]));
  const nearestEdge = (p: V2, max: number) => {
    let best: { point: V2; angle: number; dist: number; a: V2; b: V2 } | null = null;
    for (const [a, b] of edges) {
      const pr = projectOnSegment(p, a, b);
      if (pr.dist <= max && (!best || pr.dist < best.dist)) best = { point: pr.point, angle: edgeAngle(a, b), dist: pr.dist, a, b };
    }
    return best;
  };
  const roomAt = (p: V2) => planRooms.find((r) => pointInPolygon(p, r.points as V2[]))?.name ?? "";

  // Doors and windows sit on the nearest wall.
  const doors: PlanDoor[] = [];
  let doorCount = 0;
  let windowCount = 0;
  for (const m of named) {
    const k = kind(m);
    const isWindow = k === "window";
    const isDoor = k === "door";
    const isOpening = k === "opening";
    if (!isWindow && !isDoor && !isOpening) continue;
    const raw = orientedBox(points(m));
    if (!raw) continue;
    const b = place(raw);
    const w = Math.max(b.lu, b.lv);
    const dir = b.lu >= b.lv ? b.u : b.v;
    const edge = nearestEdge([b.cx, b.cz], 0.7);
    const d: PlanDoor = {
      id: newId(),
      level,
      kind: isWindow ? "window" : isOpening ? "opening" : "door",
      x: r3(edge ? edge.point[0] : b.cx),
      z: r3(edge ? edge.point[1] : b.cz),
      w: r3(Math.min(12, Math.max(0.3, w))),
      angle: r3(edge ? edge.angle : edgeAngle([0, 0], dir)),
    };
    if (isWindow) {
      d.sill = r3(Math.min(4, Math.max(0, raw.minY - floorY)));
      d.height = r3(Math.min(4, Math.max(0.2, raw.maxY - raw.minY)));
      windowCount++;
    } else doorCount++;
    doors.push(d);
  }

  // Where the scan has no wall along a room edge (open plan), leave the wall out too.
  const scanWalls = wallBoxes.map((wb) => {
    const b = place(wb);
    const len = Math.max(b.lu, b.lv);
    const dir = b.lu >= b.lv ? b.u : b.v;
    return { a: [b.cx - (dir[0] * len) / 2, b.cz - (dir[1] * len) / 2] as V2, b: [b.cx + (dir[0] * len) / 2, b.cz + (dir[1] * len) / 2] as V2, angle: edgeAngle([0, 0], dir) };
  });
  let openings = 0;
  if (scanWalls.length) {
    const covered = (p: V2, angle: number) =>
      scanWalls.some((w) => {
        let diff = Math.abs(w.angle - angle) % 180;
        if (diff > 90) diff = 180 - diff;
        return diff < 12 && projectOnSegment(p, w.a, w.b).dist < 0.3;
      });
    for (const [a, b] of edges) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const angle = edgeAngle(a, b);
      const n = Math.max(2, Math.ceil(len / 0.05));
      let runStart = -1;
      const flush = (endI: number) => {
        const t0 = runStart / n;
        const t1 = endI / n;
        const runLen = (t1 - t0) * len;
        runStart = -1;
        if (runLen < 0.4) return;
        const mid: V2 = [a[0] + (b[0] - a[0]) * ((t0 + t1) / 2), a[1] + (b[1] - a[1]) * ((t0 + t1) / 2)];
        if (doors.some((d) => d.kind === "opening" && Math.hypot(d.x - mid[0], d.z - mid[1]) < 0.3)) return; // same edge from the room next door
        doors.push({ id: newId(), level, kind: "opening", x: r3(mid[0]), z: r3(mid[1]), w: r3(Math.min(12, runLen)), angle: r3(angle) });
        openings++;
      };
      for (let i = 0; i <= n; i++) {
        const p: V2 = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
        const ok = covered(p, angle);
        if (!ok && runStart < 0) runStart = i;
        if (ok && runStart >= 0) flush(i);
      }
      if (runStart >= 0) flush(n);
    }
  }

  // Scanned walls that no room edge covers (a wall jutting into a room, a garage the floor scan missed…)
  // become free-standing wall pieces.
  const freeWalls: PlanWall[] = [];
  const nearRoomEdge = (p: V2, angle: number) =>
    edges.some(([a, b]) => {
      let diff = Math.abs(edgeAngle(a, b) - angle) % 180;
      if (diff > 90) diff = 180 - diff;
      return diff < 12 && projectOnSegment(p, a, b).dist < 0.25;
    });
  for (const w of scanWalls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const n = Math.max(2, Math.ceil(len / 0.05));
    let start = -1;
    const at = (i: number): V2 => [w.a[0] + ((w.b[0] - w.a[0]) * i) / n, w.a[1] + ((w.b[1] - w.a[1]) * i) / n];
    const flush = (end: number) => {
      if ((end - start) / n * len >= 0.4) freeWalls.push({ id: newId(), level, a: at(start).map(r3) as V2, b: at(end).map(r3) as V2 });
      start = -1;
    };
    for (let i = 0; i <= n; i++) {
      const covered = nearRoomEdge(at(i), w.angle);
      if (!covered && start < 0) start = i;
      if (covered && start >= 0) flush(i);
    }
    if (start >= 0) flush(n);
  }

  // Furniture, appliances and fixtures.
  const items: PlanItem[] = [];
  const structural = /^(wall|joint|floor|ceiling|door|window|opening)s?(_|$)/i;
  const groups = /^(walls|doors|windows|openings|floors|ceilings|appliances|fixtures|furniture|objects|polycam|floor_\d+)$/i;
  for (const m of named) {
    if (structural.test(m.name) || groups.test(m.name)) continue;
    const pts = points(m);
    const raw = orientedBox(pts);
    if (!raw || raw.maxY - raw.minY < 0.01) continue;
    const b = place(raw);
    const base = kind(m);
    const type = itemType(base, b, floorY, roomAt([b.cx, b.cz]));
    if (!type) continue;
    if (type === "box") skipped.push(base);

    // Pick which way it faces.
    let front: V2;
    if (BACK_IS_TALL.test(type)) {
      // The back is where the tallest parts are (sofa backs, headboards, the top of the stairs).
      const cut = raw.minY + (raw.maxY - raw.minY) * 0.75;
      let px = 0, pz = 0, cnt = 0;
      for (const p of pts) {
        if (p.y < cut) continue;
        const [x, z] = shift(rot([p.x, p.z]));
        px += x - b.cx;
        pz += z - b.cz;
        cnt++;
      }
      const off: V2 = cnt ? [px / cnt, pz / cnt] : [0, 0];
      const ou = off[0] * b.u[0] + off[1] * b.u[1];
      const ov = off[0] * b.v[0] + off[1] * b.v[1];
      // Stairs always run along their long side.
      const alongU = type === "stairs" || type === "steps" ? b.lu >= b.lv : Math.abs(ou) / b.lu > Math.abs(ov) / b.lv;
      const back: V2 = alongU ? (ou >= 0 ? b.u : [-b.u[0], -b.u[1]]) : ov >= 0 ? b.v : [-b.v[0], -b.v[1]];
      front = [-back[0], -back[1]];
    } else if (SYMMETRIC.test(type)) {
      front = b.lu >= b.lv ? b.v : b.u;
    } else {
      // Cabinets, appliances, TVs: face away from the nearest wall.
      const e = nearestEdge([b.cx, b.cz], 3);
      if (e) {
        const away: V2 = [b.cx - e.point[0], b.cz - e.point[1]];
        const du = away[0] * b.u[0] + away[1] * b.u[1];
        const dv = away[0] * b.v[0] + away[1] * b.v[1];
        front = Math.abs(du) > Math.abs(dv) ? (du >= 0 ? b.u : [-b.u[0], -b.u[1]]) : dv >= 0 ? b.v : [-b.v[0], -b.v[1]];
      } else front = b.lu >= b.lv ? b.v : b.u;
    }
    const frontAlongU = Math.abs(front[0] * b.u[0] + front[1] * b.u[1]) > 0.5;
    const depth = frontAlongU ? b.lu : b.lv;
    const width = frontAlongU ? b.lv : b.lu;
    // Item rotation: degrees clockwise from above; at 0° the front faces +z.
    const rotDeg = ((((Math.atan2(-front[0], front[1]) * 180) / Math.PI) % 360) + 360) % 360;
    items.push({
      id: newId(),
      level,
      type,
      x: r3(b.cx),
      z: r3(b.cz),
      w: r3(Math.min(20, Math.max(0.05, width))),
      d: r3(Math.min(20, Math.max(0.05, depth))),
      rot: Math.round(rotDeg * 10) / 10,
      entity_id: null,
    });
  }

  return {
    plan: { version: 2, wallHeight: r3(wallHeight), levels: [{ id: level, name: "Ground floor" }], rooms: planRooms, walls: freeWalls, doors, items },
    summary: { rooms: planRooms.length, walls: freeWalls.length, doors: doorCount, windows: windowCount, openings, items: items.length, skipped: [...new Set(skipped)] },
  };
}

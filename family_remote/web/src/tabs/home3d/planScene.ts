import { BoxGeometry, ShapeGeometry, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Shape, type Material, type Texture } from "three";
import type { HousePlan, PlanDoor, PlanItem } from "../../api";
import { CATALOG_BY_TYPE, FLOOR_BY_ID, type Part } from "./catalog";
import { floorTexture } from "./floorPatterns";
import { metricUVs, partGeometry, partMaterial } from "./materials";
import { pointInPolygon } from "./geometry";
import { HIGH_LANDING, highLandingTop } from "./catalog";
import type { P2 } from "./geometry";

export const WALL_THICKNESS = 0.12;
const ROOF_COLOR = "#59616d";

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}
export const SLAB = 0.2; // floor thickness between storeys
const DOOR_HEIGHT = 2.05;
const SAME_ANGLE = 0.6; // degrees
const SAME_LINE = 0.03; // meters: edges this close are the same wall
const DOOR_SNAP = 0.3; // a door within this distance of a wall cuts it

/** One straight piece of wall (or of a gap in a wall) from a to b. */
export interface WallSegment {
  a: P2;
  b: P2;
  kind?: PlanDoor["kind"];
  sill?: number;
  height?: number;
  style?: PlanDoor["style"];
  color?: string;
  shutters?: boolean;
}

/** Height of the floor of each storey above the lowest one. */
export function levelElevation(plan: HousePlan, levelId: string): number {
  const i = Math.max(0, plan.levels.findIndex((l) => l.id === levelId));
  return i * (plan.wallHeight + SLAB);
}

/**
 * Walls come from the room outlines: touching rooms share one wall (even at an angle), and doors cut gaps.
 * Used by both the 3D house and the designer's floor plan, so they always match.
 */
/** A wall piece lower than the ceiling (half wall); these don't join up with other walls. */
export interface LowWall {
  a: P2;
  b: P2;
  height: number;
}

/** Is this free-standing wall full height (so it joins the room walls)? */
export const isFullWall = (plan: HousePlan, w: { height?: number }) => w.height == null || w.height >= plan.wallHeight - 0.01;

export function wallSegments(plan: HousePlan, levelId: string): { walls: WallSegment[]; gaps: WallSegment[]; corners: P2[]; low: LowWall[] } {
  type Line = { deg: number; ux: number; uz: number; c: number; spans: [number, number][] };
  const lines: Line[] = [];
  const corners: P2[] = [];
  const low: LowWall[] = [];
  // Every straight wall piece: room outline edges plus full-height free-standing walls.
  const pieces: [P2, P2][] = [];
  for (const room of plan.rooms) {
    if (room.level !== levelId || room.outdoor) continue; // outdoor rooms (a porch) have no walls
    const pts = room.points;
    for (let i = 0; i < pts.length; i++) pieces.push([pts[i]!, pts[(i + 1) % pts.length]!]);
  }
  for (const w of plan.walls ?? []) {
    if (w.level !== levelId) continue;
    if (isFullWall(plan, w)) pieces.push([w.a, w.b]);
    else low.push({ a: w.a, b: w.b, height: w.height! });
  }
  {
    for (const [a, b] of pieces) {
      for (const p of [a, b]) if (!corners.some((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < 0.01)) corners.push(p);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.01) continue;
      let deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      deg = ((deg % 180) + 180) % 180;
      if (deg > 180 - SAME_ANGLE) deg -= 180;
      const r = (deg * Math.PI) / 180;
      const ux = Math.cos(r);
      const uz = Math.sin(r);
      const c = -a[0] * uz + a[1] * ux; // distance of the line from the origin
      const ta = a[0] * ux + a[1] * uz;
      const tb = b[0] * ux + b[1] * uz;
      const line = lines.find((l) => Math.abs(l.deg - deg) < SAME_ANGLE && Math.abs(l.c - c) < SAME_LINE);
      if (line) line.spans.push([Math.min(ta, tb), Math.max(ta, tb)]);
      else lines.push({ deg, ux, uz, c, spans: [[Math.min(ta, tb), Math.max(ta, tb)]] });
    }
  }

  const walls: WallSegment[] = [];
  const gaps: WallSegment[] = [];
  const at = (l: Line, t: number): P2 => [t * l.ux - l.c * l.uz, t * l.uz + l.c * l.ux];
  for (const l of lines) {
    let spans = mergeSpans(l.spans);
    for (const d of plan.doors) {
      if (d.level !== levelId) continue;
      let dd = ((d.angle % 180) + 180) % 180;
      if (dd > 180 - SAME_ANGLE) dd -= 180;
      if (Math.abs(dd - l.deg) > 2) continue;
      if (Math.abs(-d.x * l.uz + d.z * l.ux - l.c) > DOOR_SNAP) continue;
      const t = d.x * l.ux + d.z * l.uz;
      const cut: [number, number] = [t - d.w / 2, t + d.w / 2];
      for (const [a, b] of spans) {
        const ga = Math.max(a, cut[0]);
        const gb = Math.min(b, cut[1]);
        if (gb > ga) gaps.push({ a: at(l, ga), b: at(l, gb), kind: d.kind, sill: d.sill, height: d.height, style: d.style, color: d.color, shutters: d.shutters });
      }
      spans = subtractSpan(spans, cut);
    }
    for (const [a, b] of spans) if (b - a > 0.01) walls.push({ a: at(l, a), b: at(l, b) });
  }
  return { walls, gaps, corners, low };
}

function mergeSpans(spans: [number, number][]): [number, number][] {
  const s = [...spans].sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.001) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

function subtractSpan(spans: [number, number][], [ca, cb]: [number, number]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of spans) {
    if (cb <= a || ca >= b) out.push([a, b]);
    else {
      if (ca > a) out.push([a, ca]);
      if (cb < b) out.push([cb, b]);
    }
  }
  return out;
}

/** Build the designed house as a three.js group (meters, lowest floor at y=0, storeys stacked). */
export function buildPlanScene(plan: HousePlan): Group {
  const root = new Group();
  root.name = "DesignedHouse";
  const mats = new Map<string, MeshStandardMaterial>();
  const mat = (color: string, roughness = 0.85, map?: Texture | null) => {
    const key = `${color}|${roughness}|${map?.uuid ?? ""}`;
    let m = mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color: map ? "#ffffff" : color, roughness, metalness: 0, map: map ?? null });
      mats.set(key, m);
    }
    return m;
  };
  const h = plan.wallHeight;
  const wallColor = "#ecebe7";
  const ext = plan.exterior;
  const outside = { siding: ext?.siding ?? wallColor, trim: ext?.trim ?? "#f6f6f4", roof: ext?.roof ?? ROOF_COLOR };
  const sidingMat = ext ? partMaterial(ext.siding, "siding") : mat(wallColor);
  const glassMat = new MeshStandardMaterial({ color: "#a8d8ff", roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.35 });

  /** A wall-like box from a to b on the floor plan, between heights y0 and y1. */
  const slab = (a: P2, b: P2, y0: number, y1: number, color: string) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mesh = new Mesh(new BoxGeometry(len, y1 - y0, WALL_THICKNESS), mat(color));
    mesh.position.set((a[0] + b[0]) / 2, (y0 + y1) / 2, (a[1] + b[1]) / 2);
    mesh.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    return mesh;
  };

  /** The part of a→b between distances t0 and t1 from a. */
  const part = (a: P2, b: P2, t0: number, t1: number): [P2, P2] => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ux = (b[0] - a[0]) / len;
    const uz = (b[1] - a[1]) / len;
    return [
      [a[0] + ux * t0, a[1] + uz * t0],
      [a[0] + ux * t1, a[1] + uz * t1],
    ];
  };
  /** A thin panel from a to b between heights y0 and y1, `thick` meters deep, pushed `off` toward one face. */
  const panel = (a: P2, b: P2, y0: number, y1: number, thick: number, material: Material, off = 0) => {
    const mesh = slab(a, b, y0, y1, wallColor);
    (mesh as Mesh).material = material;
    mesh.scale.z = thick / WALL_THICKNESS;
    if (off) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      mesh.position.x += (-(b[1] - a[1]) / len) * off;
      mesh.position.z += ((b[0] - a[0]) / len) * off;
    }
    return mesh;
  };
  const frameMat = partMaterial(outside.trim, "paint");
  const knobMat = partMaterial("#b8b2a4", "metal");
  /** The door itself in a door gap: hinged (one or two leaves), sliding glass, or a garage door. */
  const doorMeshes = (gap: WallSegment): Mesh[] => {
    const len = Math.hypot(gap.b[0] - gap.a[0], gap.b[1] - gap.a[1]);
    if (len < 0.3) return [];
    const top = Math.min(DOOR_HEIGHT, h) - 0.01;
    const out: Mesh[] = [];
    const f = 0.05; // frame width
    // Frame: both sides and the top, a little proud of the wall.
    out.push(panel(...part(gap.a, gap.b, 0, f), 0, top, WALL_THICKNESS + 0.02, frameMat));
    out.push(panel(...part(gap.a, gap.b, len - f, len), 0, top, WALL_THICKNESS + 0.02, frameMat));
    out.push(panel(...part(gap.a, gap.b, 0, len), top - f, top, WALL_THICKNESS + 0.02, frameMat));
    const inner = top - f;
    if (gap.style === "slider") {
      // Two glass panels, one sliding behind the other, each in a thin frame.
      const panes: [number, number, number][] = [
        [f, len / 2 + 0.03, -0.025],
        [len / 2 - 0.03, len - f, 0.025],
      ];
      const sashMat = partMaterial(gap.color ?? outside.trim, "paint");
      for (const [t0, t1, off] of panes) {
        const [a, b] = part(gap.a, gap.b, t0, t1);
        const glass = panel(a, b, 0.06, inner - 0.05, 0.02, glassMat, off);
        out.push(glass);
        out.push(panel(...part(gap.a, gap.b, t0, t0 + 0.05), 0, inner, 0.045, sashMat, off));
        out.push(panel(...part(gap.a, gap.b, t1 - 0.05, t1), 0, inner, 0.045, sashMat, off));
        out.push(panel(a, b, 0, 0.06, 0.045, sashMat, off));
        out.push(panel(a, b, inner - 0.05, inner, 0.045, sashMat, off));
      }
      out.push(panel(...part(gap.a, gap.b, len / 2 - 0.2, len / 2 - 0.17), 0.95, 1.1, 0.09, knobMat, -0.025));
      return out;
    }
    const leafMat = partMaterial(gap.color ?? "#f4f2ec", "paint");
    if (gap.style === "garage") {
      // Four horizontal sections with a dark groove between them.
      const groove = partMaterial("#55585c", "matte");
      out.push(panel(...part(gap.a, gap.b, f, len - f), 0, inner, 0.03, groove));
      const n = 4;
      const sec = inner / n;
      for (let i = 0; i < n; i++) out.push(panel(...part(gap.a, gap.b, f, len - f), i * sec + 0.012, (i + 1) * sec - 0.012, 0.06, leafMat));
      return out;
    }
    // Ordinary hinged door: one leaf, or two if it's wide, with a handle on each.
    const leaves = len > 1.3 ? 2 : 1;
    const lw = (len - 2 * f) / leaves;
    for (let k = 0; k < leaves; k++) {
      const t0 = f + k * lw + 0.004;
      const t1 = f + (k + 1) * lw - 0.004;
      out.push(panel(...part(gap.a, gap.b, t0, t1), 0.01, inner, 0.045, leafMat));
      const kt = leaves === 2 ? (k === 0 ? t1 - 0.08 : t0 + 0.05) : t1 - 0.09;
      out.push(panel(...part(gap.a, gap.b, kt, kt + 0.04), 0.93, 0.97, 0.11, knobMat));
    }
    return out;
  };

  /**
   * A piece of wall whose outside face (the side with no room next to it) gets the siding, when outside
   * colours are set. Inside faces stay plain.
   */
  /** Which faces of the wall a→b are outside (no room next to them): +1 = left of a→b, -1 = right. */
  const outsideFaces = (a: P2, b: P2, rooms: P2[][]) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const inRoom = (p: P2) => rooms.some((r) => pointInPolygon(p, r));
    return { plusOut: !inRoom([mid[0] + nx * 0.25, mid[1] + nz * 0.25]), minusOut: !inRoom([mid[0] - nx * 0.25, mid[1] - nz * 0.25]), nx, nz };
  };
  const wall = (a: P2, b: P2, y0: number, y1: number, rooms: P2[][]) => {
    if (!ext) return slab(a, b, y0, y1, wallColor);
    const { plusOut, minusOut } = outsideFaces(a, b, rooms);
    if (!plusOut && !minusOut) return slab(a, b, y0, y1, wallColor);
    // Outside walls that reach the ceiling carry on up past the floor slab, so the siding has no gap
    // between storeys (or under the roof).
    // (Stopping 1 cm under the floor above, so the wall's top never flickers through that floor.)
    const mesh = slab(a, b, y0, y1 >= h - 1e-6 ? h + SLAB - 0.01 : y1, wallColor);
    metricUVs(mesh.geometry, 1.2);
    const inside = mat(wallColor);
    // Box faces: +x, -x, +y, -y, +z (left of a→b), -z (right of a→b).
    (mesh as Mesh).material = [sidingMat, sidingMat, sidingMat, inside, plusOut ? sidingMat : inside, minusOut ? sidingMat : inside];
    return mesh;
  };

  /** How much of a room (0–1) has a room on the floor above it. */
  const coveredAbove = (pts: P2[], levelId: string) => {
    const next = plan.levels[plan.levels.findIndex((l) => l.id === levelId) + 1]?.id;
    if (!next) return 0;
    const above = plan.rooms.filter((r) => r.level === next && !r.outdoor).map((r) => r.points);
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    let n = 0;
    let hit = 0;
    for (let x = Math.min(...xs) + 0.1; x < Math.max(...xs); x += 0.25)
      for (let z = Math.min(...zs) + 0.1; z < Math.max(...zs); z += 0.25) {
        if (!pointInPolygon([x, z], pts)) continue;
        n++;
        if (above.some((a) => pointInPolygon([x, z], a))) hit++;
      }
    return n ? hit / n : 0;
  };
  /** Which ridge ends of a pitched roof run into a room on the floor above. */
  const roofFlush = (it: HousePlan["items"][number]) => {
    const next = plan.levels[plan.levels.findIndex((l) => l.id === it.level) + 1]?.id;
    const above = next ? plan.rooms.filter((r) => r.level === next && !r.outdoor).map((r) => r.points) : [];
    const t = (-it.rot * Math.PI) / 180;
    const world = (lx: number, lz: number): P2 => [it.x + lx * Math.cos(t) + lz * Math.sin(t), it.z - lx * Math.sin(t) + lz * Math.cos(t)];
    const touches = (side: number) =>
      [-0.3, 0, 0.3].some((f) => above.some((a) => pointInPolygon(world(side * (it.w / 2 + 0.2), f * it.d), a)));
    return { start: touches(-1), end: touches(1) };
  };

  for (const level of plan.levels) {
    const y = levelElevation(plan, level.id);
    const g = new Group();
    g.name = level.name;
    g.position.y = y;

    // Floors: the room outline, extruded down into a slab.
    for (const r of plan.rooms) {
      if (r.level !== level.id || r.outdoor) continue;
      const shape = new Shape(r.points.map(([x, z]) => ({ x, y: -z }) as never));
      const thick = y > 0 ? SLAB : 0.04;
      const geo = new ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2); // shape (x, -z) → floor (x, z), extrusion upward
      const finish = FLOOR_BY_ID[r.floor] ?? FLOOR_BY_ID.oak!;
      // With outside colours, the slab's edge (the band between storeys) shows as a trim board.
      const floorMesh = new Mesh(geo, [mat(finish.color, 0.9, floorTexture(finish)), ext ? partMaterial(outside.trim, "matte") : mat(finish.color, 0.9)]);
      floorMesh.position.y = -thick;
      g.add(floorMesh);
    }

    // Roof: a flat slab over every room at ceiling height. Where a room is built on the floor above, that
    // floor's own slab sits 1.5 cm higher and covers this one, so the roof only shows over the top floor and
    // over the parts of lower floors with nothing above them (like a garage). The Walls slider cuts it away.
    for (const r of plan.rooms) {
      if (r.level !== level.id || r.openAbove || r.outdoor) continue; // open to the floor above, or outside: no ceiling or roof
      // A High landing reaches up into this room's ceiling: leave the ceiling out (the floors above cover it).
      if (plan.items.some((it) => it.level === level.id && it.type === "landing_high" && r.points.some(() => true) && overlapsRoom(it, r.points))) continue;
      const shape = new Shape(r.points.map(([x, z]) => ({ x, y: -z }) as never));
      const geo = new ExtrudeGeometry(shape, { depth: SLAB - 0.015, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      metricUVs(geo, 1.6);
      // White underneath (it's the ceiling of the room below); shingles only on top, and only where the
      // floor above doesn't cover it.
      const ceilingMat = mat("#f7f6f2", 0.95);
      const roof = new Mesh(geo, [ceilingMat, ceilingMat]);
      roof.position.y = h;
      roof.name = "roof";
      g.add(roof);
      if (coveredAbove(r.points, level.id) < 0.97) {
        const top = new ShapeGeometry(shape);
        top.rotateX(-Math.PI / 2);
        metricUVs(top, 1.6);
        const shingles = new Mesh(top, partMaterial(outside.roof, "shingle"));
        shingles.position.y = h + SLAB - 0.015 + 0.002;
        shingles.name = "roof";
        g.add(shingles);
      }
    }

    const { walls, gaps, low } = wallSegments(plan, level.id);
    // Inside space on this floor: its rooms, plus rooms below that are open up to it (a two-storey foyer).
    const below = plan.levels[plan.levels.findIndex((l) => l.id === level.id) - 1]?.id;
    const levelRooms = plan.rooms.filter((r) => !r.outdoor && (r.level === level.id || (r.level === below && r.openAbove))).map((r) => r.points);
    // Where a wall end meets another wall (a corner or a T), stretch it by half a wall's thickness so the
    // joint is closed. Ends at doorways and free ends stay exactly where they were drawn.
    const meets = (p: P2, self: WallSegment, list: { a: P2; b: P2 }[]) =>
      list.some((o) => o !== self && distToSegment(p, o.a, o.b) < 0.02);
    const stretched = (w: WallSegment, list: { a: P2; b: P2 }[]): [P2, P2] => {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
      const ux = (w.b[0] - w.a[0]) / len;
      const uz = (w.b[1] - w.a[1]) / len;
      // Inside walls stop just short of an outside wall's face, so their ends never show through the siding.
      const inner = ext && !(({ plusOut, minusOut }) => plusOut || minusOut)(outsideFaces(w.a, w.b, levelRooms));
      const e = WALL_THICKNESS / 2 - (inner ? 0.012 : 0);
      const a: P2 = meets(w.a, w, list) ? [w.a[0] - ux * e, w.a[1] - uz * e] : w.a;
      const b: P2 = meets(w.b, w, list) ? [w.b[0] + ux * e, w.b[1] + uz * e] : w.b;
      return [a, b];
    };
    // High landings sit below the ceiling: walls that run under one stop just beneath it.
    const landings = plan.items.filter((it) => it.level === level.id && it.type === "landing_high");
    const under = highLandingTop(h) - HIGH_LANDING.thick;
    for (const w of walls) {
      const [a, b] = stretched(w, walls);
      let rest: [number, number][] = [[0, 1]];
      const capped: [number, number][] = [];
      for (const it of landings) {
        const span = segmentInRect(a, b, it);
        if (!span) continue;
        const next: [number, number][] = [];
        for (const [s0, s1] of rest) {
          const c0 = Math.max(s0, span[0]);
          const c1 = Math.min(s1, span[1]);
          if (c1 <= c0) {
            next.push([s0, s1]);
            continue;
          }
          if (c0 > s0) next.push([s0, c0]);
          if (s1 > c1) next.push([c1, s1]);
          capped.push([c0, c1]);
        }
        rest = next;
      }
      const at = (t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (const [s0, s1] of rest) g.add(wall(at(s0), at(s1), 0, h, levelRooms));
      for (const [s0, s1] of capped) g.add(wall(at(s0), at(s1), 0, under, levelRooms));
    }
    // Around each High landing: a plain wall on every side, floor to the floor above, except where stairs
    // meet it (there the wall stops beneath the landing). A side already on a full wall gets nothing extra.
    const stairs = plan.items.filter((it) => it.level === level.id && (it.type === "stairs_to_high_landing" || it.type === "steps_from_high_landing"));
    const onWall = (m: P2) => walls.some((w) => distToSegment(m, w.a, w.b) < WALL_THICKNESS / 2 + 0.02);
    for (const it of landings) {
      const r = (it.rot * Math.PI) / 180;
      const world = (lx: number, lz: number): P2 => [it.x + lx * Math.cos(r) - lz * Math.sin(r), it.z + lx * Math.sin(r) + lz * Math.cos(r)];
      const hw = it.w / 2;
      const hd = it.d / 2;
      const t = WALL_THICKNESS / 2;
      // Each side, pushed out by half a wall so its inside face is flush with the landing's edge.
      const sides: [P2, P2, P2][] = [
        [world(-hw - 2 * t, -hd - t), world(hw + 2 * t, -hd - t), world(0, -hd - 0.1)],
        [world(-hw - 2 * t, hd + t), world(hw + 2 * t, hd + t), world(0, hd + 0.1)],
        [world(-hw - t, -hd), world(-hw - t, hd), world(-hw - 0.1, 0)],
        [world(hw + t, -hd), world(hw + t, hd), world(hw + 0.1, 0)],
      ];
      for (const [a, b, probe] of sides) {
        const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (onWall(m)) continue;
        const open = stairs.some((st) => segmentInRect(probe, [probe[0] + 1e-4, probe[1] + 1e-4], { ...st, w: st.w + 0.05, d: st.d + 0.05 }));
        g.add(wall(a, b, 0, open ? under : h + SLAB - 0.01, levelRooms));
      }
    }
    for (const w of low) {
      const [a, b] = stretched(w, [...walls, ...low]);
      g.add(wall(a, b, 0, w.height, levelRooms));
    }
    for (const gap of gaps) {
      if (gap.kind === "window") {
        // Wall below and above the window, with a pane of glass and a sill in between.
        const sill = Math.min(gap.sill ?? 0.9, h - 0.2);
        const top = Math.min(sill + (gap.height ?? 1.2), h);
        if (sill > 0.01) g.add(wall(gap.a, gap.b, 0, sill, levelRooms));
        if (h - top > 0.01) g.add(wall(gap.a, gap.b, top, h, levelRooms));
        const glass = slab(gap.a, gap.b, sill, top, "#9fd4ff");
        glass.scale.z = 0.25;
        glass.material = glassMat;
        g.add(glass);
        if (sill > 0.05) {
          const ledge = slab(gap.a, gap.b, sill - 0.03, sill, outside.trim);
          ledge.scale.z = 1.5;
          g.add(ledge);
        }
        // Shutters either side of the window, on its outside face.
        if (ext?.shutters && gap.shutters) {
          const { plusOut, minusOut, nx, nz } = outsideFaces(gap.a, gap.b, levelRooms);
          const len = Math.hypot(gap.b[0] - gap.a[0], gap.b[1] - gap.a[1]);
          if ((plusOut || minusOut) && len < 2.2) {
            const side = plusOut ? 1 : -1;
            // About a third of the window wide, so same-size windows get same-size shutters that stay on the wall.
            const sw = Math.min(0.4, Math.max(0.25, len * 0.36));
            const off = side * (WALL_THICKNESS / 2 + 0.02);
            const shutterMat = partMaterial(ext.shutters, "paint");
            for (const [t0, t1] of [
              [-sw - 0.03, -0.03],
              [len + 0.03, len + sw + 0.03],
            ] as const) {
              const [a, b] = part(gap.a, gap.b, t0, t1);
              g.add(panel(a, b, sill, top, 0.03, shutterMat, off));
              // Two slim rails across each shutter.
              for (const y of [sill + (top - sill) * 0.33, sill + (top - sill) * 0.66]) g.add(panel(a, b, y - 0.02, y + 0.02, 0.045, shutterMat, off + side * 0.005));
            }
            void nx;
            void nz;
          }
        }
      } else if (gap.kind !== "opening" && h > DOOR_HEIGHT + 0.02) {
        // The bit of wall above doors and doorways (wide openings have none).
        g.add(wall(gap.a, gap.b, DOOR_HEIGHT, h, levelRooms));
      }
      if (gap.kind === "door" || gap.kind === undefined) for (const m of doorMeshes(gap)) g.add(m);
    }

    for (const it of plan.items) {
      if (it.level !== level.id) continue;
      const cat = CATALOG_BY_TYPE[it.type];
      if (!cat) continue;
      const ig = new Group();
      ig.position.set(it.x, 0, it.z);
      ig.rotation.y = (-it.rot * Math.PI) / 180;
      for (const p of cat.parts(it.w, it.d, h, it.type === "roof_gable" ? { flush: roofFlush(it) } : undefined)) addPart(ig, p, outside);
      g.add(ig);
    }
    root.add(g);
  }
  return root;
}

/** Whether an item's footprint overlaps a room outline (any corner or the centre inside, or an edge crossing). */
function overlapsRoom(it: { x: number; z: number; w: number; d: number; rot: number }, pts: P2[]): boolean {
  if (pointInPolygon([it.x, it.z], pts)) return true;
  for (let i = 0; i < pts.length; i++) if (segmentInRect(pts[i]!, pts[(i + 1) % pts.length]!, it)) return true;
  return false;
}

/** The part of a→b (as fractions 0–1) inside an item's footprint, or null. */
function segmentInRect(a: P2, b: P2, it: { x: number; z: number; w: number; d: number; rot: number }): [number, number] | null {
  const r = (-it.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const local = (p: P2): P2 => {
    const x = p[0] - it.x;
    const z = p[1] - it.z;
    return [x * c - z * s, x * s + z * c];
  };
  const p0 = local(a);
  const p1 = local(b);
  let t0 = 0;
  let t1 = 1;
  for (const [i, half] of [
    [0, it.w / 2],
    [1, it.d / 2],
  ] as const) {
    const d = p1[i] - p0[i];
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p0[i]) > half) return null;
      continue;
    }
    let ta = (-half - p0[i]) / d;
    let tb = (half - p0[i]) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t1 <= t0) return null;
  }
  return t1 - t0 > 0.001 ? [t0, t1] : null;
}

function addPart(parent: Group, p: Part, outside: { siding: string; trim: string; roof: string }) {
  const color = p.color === "@siding" ? outside.siding : p.color === "@trim" ? outside.trim : p.color === "@roof" ? outside.roof : p.color;
  const mesh = new Mesh(partGeometry(p), partMaterial(color, p.finish));
  mesh.position.set(...p.at);
  if (p.kind === "box" && p.tilt) mesh.rotation.x = p.tilt;
  parent.add(mesh);
}

/** Where a linked item's device marker floats, in plan coordinates (storeys stacked). */
export function itemMarkerPosition(plan: HousePlan, it: PlanItem): [number, number, number] {
  const cat = CATALOG_BY_TYPE[it.type];
  return [it.x, levelElevation(plan, it.level) + (cat ? cat.markerY(plan.wallHeight) : 1), it.z];
}

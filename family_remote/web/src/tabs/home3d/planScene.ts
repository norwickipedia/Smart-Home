import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Shape, type Material, type Texture } from "three";
import type { HousePlan, PlanDoor, PlanItem } from "../../api";
import { CATALOG_BY_TYPE, FLOOR_BY_ID, type Part } from "./catalog";
import { floorTexture } from "./floorPatterns";
import { metricUVs, partGeometry, partMaterial } from "./materials";
import { pointInPolygon } from "./geometry";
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
    if (room.level !== levelId) continue;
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
        if (gb > ga) gaps.push({ a: at(l, ga), b: at(l, gb), kind: d.kind, sill: d.sill, height: d.height, style: d.style, color: d.color });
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
  const wall = (a: P2, b: P2, y0: number, y1: number, rooms: P2[][]) => {
    const mesh = slab(a, b, y0, y1, wallColor);
    if (!ext) return mesh;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const inRoom = (p: P2) => rooms.some((r) => pointInPolygon(p, r));
    const plusOut = !inRoom([mid[0] + nx * 0.25, mid[1] + nz * 0.25]);
    const minusOut = !inRoom([mid[0] - nx * 0.25, mid[1] - nz * 0.25]);
    if (!plusOut && !minusOut) return mesh;
    metricUVs(mesh.geometry, 1.2);
    const inside = mat(wallColor);
    // Box faces: +x, -x, +y, -y, +z (left of a→b), -z (right of a→b).
    (mesh as Mesh).material = [plusOut || minusOut ? sidingMat : inside, plusOut || minusOut ? sidingMat : inside, inside, inside, plusOut ? sidingMat : inside, minusOut ? sidingMat : inside];
    return mesh;
  };

  for (const level of plan.levels) {
    const y = levelElevation(plan, level.id);
    const g = new Group();
    g.name = level.name;
    g.position.y = y;

    // Floors: the room outline, extruded down into a slab.
    for (const r of plan.rooms) {
      if (r.level !== level.id) continue;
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
      if (r.level !== level.id || r.openAbove) continue; // open to the floor above: no ceiling or roof
      const shape = new Shape(r.points.map(([x, z]) => ({ x, y: -z }) as never));
      const geo = new ExtrudeGeometry(shape, { depth: SLAB - 0.015, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      metricUVs(geo, 1.6);
      const roof = new Mesh(geo, partMaterial(outside.roof, "shingle"));
      roof.position.y = h;
      roof.name = "roof";
      g.add(roof);
    }

    const { walls, gaps, low } = wallSegments(plan, level.id);
    const levelRooms = plan.rooms.filter((r) => r.level === level.id).map((r) => r.points);
    // Where a wall end meets another wall (a corner or a T), stretch it by half a wall's thickness so the
    // joint is closed. Ends at doorways and free ends stay exactly where they were drawn.
    const meets = (p: P2, self: WallSegment, list: { a: P2; b: P2 }[]) =>
      list.some((o) => o !== self && distToSegment(p, o.a, o.b) < 0.02);
    const stretched = (w: WallSegment, list: { a: P2; b: P2 }[]): [P2, P2] => {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
      const ux = (w.b[0] - w.a[0]) / len;
      const uz = (w.b[1] - w.a[1]) / len;
      const e = WALL_THICKNESS / 2;
      const a: P2 = meets(w.a, w, list) ? [w.a[0] - ux * e, w.a[1] - uz * e] : w.a;
      const b: P2 = meets(w.b, w, list) ? [w.b[0] + ux * e, w.b[1] + uz * e] : w.b;
      return [a, b];
    };
    for (const w of walls) {
      const [a, b] = stretched(w, walls);
      g.add(wall(a, b, 0, h, levelRooms));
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
      for (const p of cat.parts(it.w, it.d, h)) addPart(ig, p, outside);
      g.add(ig);
    }
    root.add(g);
  }
  return root;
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

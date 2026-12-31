import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from "three";
import type { HousePlan } from "../../api";
import { CATALOG_BY_TYPE, FLOOR_COLOR, type Part } from "./catalog";

export const WALL_THICKNESS = 0.12;
const DOOR_HEIGHT = 2.05;
const SAME_LINE = 0.02; // edges closer than this are the same wall
const DOOR_SNAP = 0.25; // a door within this distance of a wall cuts it

/** One straight wall piece. axis "x": runs left-right at z = line; "z": runs front-back at x = line. */
export interface WallSegment {
  axis: "x" | "z";
  line: number;
  a: number;
  b: number;
}

/**
 * Walls come from the room outlines: touching rooms share one wall, and doors cut gaps.
 * Used by both the 3D house and the designer's floor plan, so they always match.
 */
export function wallSegments(plan: HousePlan): { walls: WallSegment[]; gaps: WallSegment[] } {
  const edges: WallSegment[] = [];
  for (const r of plan.rooms) {
    edges.push({ axis: "x", line: r.z, a: r.x, b: r.x + r.w });
    edges.push({ axis: "x", line: r.z + r.d, a: r.x, b: r.x + r.w });
    edges.push({ axis: "z", line: r.x, a: r.z, b: r.z + r.d });
    edges.push({ axis: "z", line: r.x + r.w, a: r.z, b: r.z + r.d });
  }
  const walls: WallSegment[] = [];
  const gaps: WallSegment[] = [];
  for (const axis of ["x", "z"] as const) {
    // Group edges that lie on the same line, then merge overlapping pieces.
    const lines: { line: number; spans: [number, number][] }[] = [];
    for (const e of edges.filter((e) => e.axis === axis)) {
      const l = lines.find((g) => Math.abs(g.line - e.line) < SAME_LINE);
      if (l) l.spans.push([e.a, e.b]);
      else lines.push({ line: e.line, spans: [[e.a, e.b]] });
    }
    for (const { line, spans } of lines) {
      let merged = mergeSpans(spans);
      const cuts = plan.doors
        .filter((d) => d.axis === axis && Math.abs((axis === "x" ? d.z : d.x) - line) < DOOR_SNAP)
        .map((d) => {
          const c = axis === "x" ? d.x : d.z;
          return [c - d.w / 2, c + d.w / 2] as [number, number];
        });
      for (const cut of cuts) {
        // Only count the gap where it actually overlaps a wall.
        for (const [a, b] of merged) {
          const ga = Math.max(a, cut[0]);
          const gb = Math.min(b, cut[1]);
          if (gb > ga) gaps.push({ axis, line, a: ga, b: gb });
        }
        merged = subtractSpan(merged, cut);
      }
      for (const [a, b] of merged) if (b - a > 0.01) walls.push({ axis, line, a, b });
    }
  }
  return { walls, gaps };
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

/** Build the designed house as a three.js group (meters, floor at y=0). */
export function buildPlanScene(plan: HousePlan): Group {
  const root = new Group();
  root.name = "DesignedHouse";
  const mats = new Map<string, MeshStandardMaterial>();
  const mat = (color: string, roughness = 0.85) => {
    const key = `${color}|${roughness}`;
    let m = mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color, roughness, metalness: 0 });
      mats.set(key, m);
    }
    return m;
  };
  const addBox = (parent: Group, [sx, sy, sz]: number[], [x, y, z]: number[], color: string, roughness?: number) => {
    const mesh = new Mesh(new BoxGeometry(sx, sy, sz), mat(color, roughness));
    mesh.position.set(x!, y!, z!);
    parent.add(mesh);
    return mesh;
  };

  // Floors
  for (const r of plan.rooms) addBox(root, [r.w, 0.04, r.d], [r.x + r.w / 2, -0.02, r.z + r.d / 2], FLOOR_COLOR[r.floor] ?? FLOOR_COLOR.oak!, 0.9);

  // Walls, stretched by half a wall at each end so corners close up.
  const { walls, gaps } = wallSegments(plan);
  const h = plan.wallHeight;
  const wallColor = "#ecebe7";
  for (const w of walls) {
    const len = w.b - w.a + WALL_THICKNESS;
    const mid = (w.a + w.b) / 2;
    if (w.axis === "x") addBox(root, [len, h, WALL_THICKNESS], [mid, h / 2, w.line], wallColor);
    else addBox(root, [WALL_THICKNESS, h, len], [w.line, h / 2, mid], wallColor);
  }
  // The bit of wall above each door.
  for (const g of gaps) {
    if (h <= DOOR_HEIGHT + 0.02) continue;
    const len = g.b - g.a;
    const mid = (g.a + g.b) / 2;
    const y = (DOOR_HEIGHT + h) / 2;
    if (g.axis === "x") addBox(root, [len, h - DOOR_HEIGHT, WALL_THICKNESS], [mid, y, g.line], wallColor);
    else addBox(root, [WALL_THICKNESS, h - DOOR_HEIGHT, len], [g.line, y, mid], wallColor);
  }

  // Furniture
  for (const it of plan.items) {
    const cat = CATALOG_BY_TYPE[it.type];
    if (!cat) continue;
    const g = new Group();
    g.position.set(it.x, 0, it.z);
    g.rotation.y = (-it.rot * Math.PI) / 180;
    for (const p of cat.parts(it.w, it.d, h)) addPart(g, p, mat);
    root.add(g);
  }
  return root;
}

function addPart(parent: Group, p: Part, mat: (c: string, r?: number) => MeshStandardMaterial) {
  const geo = p.kind === "box" ? new BoxGeometry(...p.size) : new CylinderGeometry(p.r, p.r2 ?? p.r, p.h, p.seg ?? 14);
  const mesh = new Mesh(geo, mat(p.color, 0.7));
  mesh.position.set(...p.at);
  parent.add(mesh);
}

/** Where a linked item's device marker floats, in plan coordinates. */
export function itemMarkerPosition(plan: HousePlan, it: HousePlan["items"][number]): [number, number, number] {
  const cat = CATALOG_BY_TYPE[it.type];
  return [it.x, cat ? cat.markerY(plan.wallHeight) : 1, it.z];
}

/**
 * A house drawn in the app's home designer (instead of a LiDAR scan).
 * Everything is in meters on the floor plane: x to the right, z toward the viewer, y up.
 */

/** One storey. The list is ordered bottom (basement) to top. */
export interface PlanLevel {
  id: string;
  name: string;
}

export interface PlanRoom {
  id: string;
  level: string;
  name: string;
  /** Outline corners in order, [x, z]. Any shape: rectangles, L-shapes, angled walls. */
  points: [number, number][];
  floor: string;
  /** Open to the floor above (a two-storey foyer or great room): no ceiling or roof over it. */
  openAbove?: boolean;
  /** Outside (a porch or deck): a named area for devices, with no walls, floor slab, ceiling or roof of its own. */
  outdoor?: boolean;
}

/**
 * An opening in a wall, centered at x/z, running along the wall's direction (angle, degrees from +x toward +z).
 * door: has a door (drawn with its swing); doorway: no door, wall above; opening: no door and no wall above;
 * window: glass between sill and sill + height, wall below and above.
 */
export interface PlanDoor {
  id: string;
  level: string;
  x: number;
  z: number;
  w: number;
  angle: number;
  kind: "door" | "doorway" | "opening" | "window";
  /** Windows only: height of the bottom of the window above the floor, and the window's own height (meters). */
  sill?: number;
  height?: number;
  /** Doors only: a sliding glass door or a garage door instead of an ordinary hinged one. */
  style?: "slider" | "garage";
  /** Doors only: the door's colour (hex). Missing: white. */
  color?: string;
  /** Windows only: shutters either side, on the outside, in the house's shutter colour. */
  shutters?: boolean;
}

/** A free-standing straight wall from a to b (in addition to the walls around rooms). */
export interface PlanWall {
  id: string;
  level: string;
  a: [number, number];
  b: [number, number];
  /** Meters; omitted = full ceiling height. Lower values make a half wall. */
  height?: number;
}

export interface PlanItem {
  id: string;
  level: string;
  type: string;
  /** Center of the item. */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Degrees, clockwise when seen from above. */
  rot: number;
  /** The Home Assistant device this item controls (lamps → lights or plugs, etc.). */
  entity_id: string | null;
}

export interface HousePlan {
  version: 2;
  wallHeight: number;
  levels: PlanLevel[];
  rooms: PlanRoom[];
  walls: PlanWall[];
  doors: PlanDoor[];
  items: PlanItem[];
  /** Outside colours (hex). Missing: plain white walls and a grey roof. */
  exterior?: PlanExterior;
}

export interface PlanExterior {
  siding: string;
  trim: string;
  roof: string;
  /** Colour of window shutters (on windows that have them turned on). */
  shutters?: string;
}

function hex(v: unknown, what: string) {
  if (typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new PlanError(`${what} colour must look like #a1b2c3`);
  return v.toLowerCase();
}

export const EMPTY_PLAN: HousePlan = { version: 2, wallHeight: 2.5, levels: [{ id: "ground", name: "Ground floor" }], rooms: [], walls: [], doors: [], items: [] };

export const FLOORS = [
  "oak", "maple", "walnut", "gray_wood", "whitewash", "herringbone",
  "tile", "slate", "checker", "terracotta", "marble",
  "carpet", "carpet_blue", "carpet_gray",
  "concrete", "deck", "pavers", "grass",
] as const;

export class PlanError extends Error {}

const LIMITS = { levels: 8, rooms: 200, points: 64, walls: 1000, doors: 400, items: 2000 };
const ID = /^[a-z0-9]{1,24}$/;
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const TYPE = /^[a-z_]{2,24}$/;
const C = 500; // coordinates stay within ±500 m

function num(v: unknown, what: string, min: number, max: number): number {
  const n = typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n) || n < min || n > max) throw new PlanError(`${what} must be a number between ${min} and ${max}`);
  return Math.round(n * 1000) / 1000;
}

function list(v: unknown, what: string, max: number): Record<string, unknown>[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new PlanError(`${what} must be a list of at most ${max}`);
  return v.map((x) => {
    if (!x || typeof x !== "object") throw new PlanError(`bad ${what} entry`);
    return x as Record<string, unknown>;
  });
}

function id(v: unknown, seen: Set<string>): string {
  if (typeof v !== "string" || !ID.test(v) || seen.has(v)) throw new PlanError("bad or repeated id");
  seen.add(v);
  return v;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function outline(r: Record<string, unknown>): [number, number][] {
  // Older rectangle-only designs stored x/z/w/d.
  const raw = r.points ?? (r.w !== undefined ? rectPoints(r) : undefined);
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > LIMITS.points) throw new PlanError(`a room needs 3 to ${LIMITS.points} corners`);
  const pts = raw.map((p) => {
    if (!Array.isArray(p) || p.length !== 2) throw new PlanError("bad room corner");
    return [num(p[0], "corner x", -C, C), num(p[1], "corner z", -C, C)] as [number, number];
  });
  if (Math.abs(area(pts)) < 0.05) throw new PlanError("a room must have some floor area");
  return pts;
}

function rectPoints(r: Record<string, unknown>): [number, number][] {
  const x = num(r.x, "room x", -C, C);
  const z = num(r.z, "room z", -C, C);
  const w = num(r.w, "room width", 0.3, 100);
  const d = num(r.d, "room depth", 0.3, 100);
  return [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
}

/** Shoelace formula. */
export function area(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i]!;
    const [x2, z2] = pts[(i + 1) % pts.length]!;
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

/** Validate an untrusted design from the phone or computer before it is stored. */
export function validatePlan(input: unknown): HousePlan {
  if (!input || typeof input !== "object") throw new PlanError("expected an object");
  const o = input as Record<string, unknown>;
  const seen = new Set<string>();

  let levels = list(o.levels, "levels", LIMITS.levels).map((l) => ({ id: id(l.id, seen), name: text(l.name, 30) || "Floor" }));
  if (levels.length === 0) levels = [{ id: id("ground", seen), name: "Ground floor" }];
  const levelIds = new Set(levels.map((l) => l.id));
  // Things on a level that no longer exists go to the first level.
  const level = (v: unknown) => (typeof v === "string" && levelIds.has(v) ? v : levels[0]!.id);

  const rooms = list(o.rooms, "rooms", LIMITS.rooms).map((r) => ({
    id: id(r.id, seen),
    level: level(r.level),
    name: text(r.name, 40),
    points: outline(r),
    floor: (FLOORS as readonly string[]).includes(String(r.floor)) ? String(r.floor) : "oak",
    ...(r.openAbove === true ? { openAbove: true } : {}),
    ...(r.outdoor === true ? { outdoor: true } : {}),
  }));
  const point = (p: unknown, what: string): [number, number] => {
    if (!Array.isArray(p) || p.length !== 2) throw new PlanError(`bad ${what}`);
    return [num(p[0], what, -C, C), num(p[1], what, -C, C)];
  };
  const walls = list(o.walls, "walls", LIMITS.walls).map((w) => {
    const a = point(w.a, "wall start");
    const b = point(w.b, "wall end");
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) throw new PlanError("a wall must be at least 5 cm long");
    return { id: id(w.id, seen), level: level(w.level), a, b, ...(w.height != null ? { height: num(w.height, "wall height", 0.1, 5) } : {}) };
  });
  const doors = list(o.doors, "doors", LIMITS.doors).map((d) => ({
    id: id(d.id, seen),
    level: level(d.level),
    x: num(d.x, "door x", -C, C),
    z: num(d.z, "door z", -C, C),
    w: num(d.w, "door width", 0.05, 12),
    // Older designs used axis "x" / "z".
    angle: d.angle === undefined ? (d.axis === "z" ? 90 : 0) : ((num(d.angle, "door angle", -720, 720) % 360) + 360) % 360,
    kind: (d.kind === "doorway" || d.kind === "opening" || d.kind === "window" ? d.kind : "door") as PlanDoor["kind"],
    ...(d.kind === "window" ? { sill: num(d.sill ?? 0.9, "window sill", 0, 4), height: num(d.height ?? 1.2, "window height", 0.2, 4) } : {}),
    ...(d.kind === "window" && d.shutters === true ? { shutters: true } : {}),
    ...((d.kind ?? "door") === "door" && (d.style === "slider" || d.style === "garage") ? { style: d.style as "slider" | "garage" } : {}),
    ...((d.kind ?? "door") === "door" && d.color != null ? { color: hex(d.color, "door") } : {}),
  }));
  const items = list(o.items, "items", LIMITS.items).map((it) => {
    if (typeof it.type !== "string" || !TYPE.test(it.type)) throw new PlanError("bad item type");
    const ent = it.entity_id;
    if (ent != null && (typeof ent !== "string" || !ENTITY.test(ent))) throw new PlanError("bad entity_id");
    return {
      id: id(it.id, seen),
      level: level(it.level),
      type: it.type,
      x: num(it.x, "item x", -C, C),
      z: num(it.z, "item z", -C, C),
      w: num(it.w, "item width", 0.05, 20),
      d: num(it.d, "item depth", 0.05, 20),
      rot: ((num(it.rot ?? 0, "item rotation", -3600, 3600) % 360) + 360) % 360,
      entity_id: (ent as string | null | undefined) ?? null,
    };
  });
  let exterior: PlanExterior | undefined;
  if (o.exterior != null) {
    const e = o.exterior as Record<string, unknown>;
    if (typeof e !== "object") throw new PlanError("outside colours are missing");
    exterior = { siding: hex(e.siding, "siding"), trim: hex(e.trim, "trim"), roof: hex(e.roof, "roof"), ...(e.shutters != null ? { shutters: hex(e.shutters, "shutter") } : {}) };
  }
  return { version: 2, wallHeight: num(o.wallHeight ?? 2.5, "wall height", 2, 5), levels, rooms, walls, doors, items, ...(exterior ? { exterior } : {}) };
}

/**
 * A house drawn in the app's home designer (instead of a LiDAR scan).
 * Everything is in meters on the floor plane: x to the right, z toward the viewer, y up.
 */
export interface PlanRoom {
  id: string;
  name: string;
  /** Top-left corner on the plan. */
  x: number;
  z: number;
  w: number;
  d: number;
  floor: string;
}

/** A gap in a wall. axis "x": the wall runs left-right (constant z); "z": it runs front-back (constant x). */
export interface PlanDoor {
  id: string;
  x: number;
  z: number;
  w: number;
  axis: "x" | "z";
}

export interface PlanItem {
  id: string;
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
  version: 1;
  wallHeight: number;
  rooms: PlanRoom[];
  doors: PlanDoor[];
  items: PlanItem[];
}

export const EMPTY_PLAN: HousePlan = { version: 1, wallHeight: 2.5, rooms: [], doors: [], items: [] };

export const FLOORS = ["oak", "maple", "walnut", "tile", "slate", "carpet", "carpet_blue", "concrete", "grass"] as const;

export class PlanError extends Error {}

const LIMITS = { rooms: 150, doors: 300, items: 1500 };
const ID = /^[a-z0-9]{1,24}$/;
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const TYPE = /^[a-z_]{2,24}$/;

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

/** Validate an untrusted design from the phone or computer before it is stored. */
export function validatePlan(input: unknown): HousePlan {
  if (!input || typeof input !== "object") throw new PlanError("expected an object");
  const o = input as Record<string, unknown>;
  const seen = new Set<string>();
  const C = 500; // coordinates stay within ±500 m
  const rooms = list(o.rooms, "rooms", LIMITS.rooms).map((r) => ({
    id: id(r.id, seen),
    name: typeof r.name === "string" ? r.name.trim().slice(0, 40) : "",
    x: num(r.x, "room x", -C, C),
    z: num(r.z, "room z", -C, C),
    w: num(r.w, "room width", 0.3, 100),
    d: num(r.d, "room depth", 0.3, 100),
    floor: (FLOORS as readonly string[]).includes(String(r.floor)) ? String(r.floor) : "oak",
  }));
  const doors = list(o.doors, "doors", LIMITS.doors).map((d) => ({
    id: id(d.id, seen),
    x: num(d.x, "door x", -C, C),
    z: num(d.z, "door z", -C, C),
    w: num(d.w, "door width", 0.3, 6),
    axis: d.axis === "z" ? ("z" as const) : ("x" as const),
  }));
  const items = list(o.items, "items", LIMITS.items).map((it) => {
    if (typeof it.type !== "string" || !TYPE.test(it.type)) throw new PlanError("bad item type");
    const ent = it.entity_id;
    if (ent != null && (typeof ent !== "string" || !ENTITY.test(ent))) throw new PlanError("bad entity_id");
    return {
      id: id(it.id, seen),
      type: it.type,
      x: num(it.x, "item x", -C, C),
      z: num(it.z, "item z", -C, C),
      w: num(it.w, "item width", 0.05, 20),
      d: num(it.d, "item depth", 0.05, 20),
      rot: ((num(it.rot ?? 0, "item rotation", -3600, 3600) % 360) + 360) % 360,
      entity_id: (ent as string | null | undefined) ?? null,
    };
  });
  return { version: 1, wallHeight: num(o.wallHeight ?? 2.5, "wall height", 2, 5), rooms, doors, items };
}

import { describe, expect, it } from "vitest";
import { PlanError, validatePlan } from "../src/home/plan.js";

const good = {
  version: 2,
  wallHeight: 2.5,
  levels: [
    { id: "basement", name: "Basement" },
    { id: "ground", name: "Ground floor" },
  ],
  rooms: [
    // An L-shaped living room
    { id: "r1", level: "ground", name: "  Living Room  ", floor: "herringbone", points: [[0, 0], [6, 0], [6, 3], [3, 3], [3, 5], [0, 5]] },
  ],
  walls: [
    { id: "wa1", level: "ground", a: [6, 3], b: [6, 5] },
    { id: "wa2", level: "ground", a: [1, 1], b: [2.5, 1], height: 1.05 },
  ],
  doors: [
    { id: "d1", level: "ground", x: 1.5, z: 5, w: 0.9, angle: 0, kind: "door" },
    { id: "d2", level: "ground", x: 6, z: 1.5, w: 2.4, angle: 90, kind: "opening" },
    { id: "w1", level: "ground", x: 4, z: 0, w: 1.2, angle: 0, kind: "window", sill: 0.8, height: 1.4 },
    { id: "w2", level: "ground", x: 1.5, z: 0, w: 1, angle: 0, kind: "window" },
  ],
  items: [{ id: "i1", level: "ground", type: "floor_lamp", x: 1, z: 1, w: 0.4, d: 0.4, rot: -90, entity_id: "light.lamp" }],
};

describe("house design checks", () => {
  it("accepts a design with storeys, any-shape rooms and doorways, and tidies it", () => {
    const p = validatePlan(good);
    expect(p.levels.map((l) => l.id)).toEqual(["basement", "ground"]);
    expect(p.rooms[0]!.name).toBe("Living Room");
    expect(p.rooms[0]!.points).toHaveLength(6);
    expect(p.rooms[0]!.floor).toBe("herringbone");
    expect(p.doors.map((d) => d.kind)).toEqual(["door", "opening", "window", "window"]);
    expect(p.doors[2]).toMatchObject({ sill: 0.8, height: 1.4 });
    expect(p.doors[3]).toMatchObject({ sill: 0.9, height: 1.2 }); // defaults
    expect(p.doors[0]!.sill).toBeUndefined();
    expect(p.items[0]!.rot).toBe(270);
    expect(p.walls).toHaveLength(2);
    expect(p.walls[0]!.height).toBeUndefined();
    expect(p.walls[1]!.height).toBe(1.05);
    expect(p.items[0]!.entity_id).toBe("light.lamp");
  });

  it("keeps outdoor rooms like a porch", () => {
    const p = validatePlan({ ...good, rooms: [{ ...good.rooms[0], outdoor: true }, { ...good.rooms[0], id: "r2", outdoor: "yes" }] });
    expect(p.rooms[0]!.outdoor).toBe(true);
    expect(p.rooms[1]!.outdoor).toBeUndefined();
  });

  it("keeps rooms that are open to the floor above", () => {
    const p = validatePlan({ ...good, rooms: [{ ...good.rooms[0], openAbove: true }] });
    expect(p.rooms[0]!.openAbove).toBe(true);
    expect(validatePlan(good).rooms[0]!.openAbove).toBeUndefined();
  });

  it("keeps door styles and colours, only on doors", () => {
    const door = { id: "d1", level: "ground", x: 1, z: 0, w: 0.9, angle: 0 };
    const p = validatePlan({ ...good, doors: [{ ...door, style: "slider", color: "#2E6B3A" }, { ...door, id: "d2", kind: "window", style: "garage", color: "#ffffff" }, { ...door, id: "d3", style: "bogus" }] });
    expect(p.doors[0]).toMatchObject({ style: "slider", color: "#2e6b3a" });
    expect(p.doors[1]!.style).toBeUndefined();
    expect(p.doors[1]!.color).toBeUndefined();
    expect(p.doors[2]!.style).toBeUndefined();
    const w = validatePlan({ ...good, doors: [{ ...door, kind: "window", shutters: true }, { ...door, id: "d2", shutters: true }] });
    expect(w.doors[0]!.shutters).toBe(true);
    expect(w.doors[1]!.shutters).toBeUndefined();
    expect(() => validatePlan({ ...good, doors: [{ ...door, color: "green" }] })).toThrow(/door colour/);
  });

  it("keeps outside colours and checks them", () => {
    const p = validatePlan({ ...good, exterior: { siding: "#E8E1D0", trim: "#ffffff", roof: "#a89a84" } });
    expect(p.exterior).toEqual({ siding: "#e8e1d0", trim: "#ffffff", roof: "#a89a84" });
    expect(validatePlan(good).exterior).toBeUndefined();
    expect(validatePlan({ ...good, exterior: { siding: "#ffffff", trim: "#ffffff", roof: "#000000", shutters: "#2F5E3E" } }).exterior!.shutters).toBe("#2f5e3e");
    expect(() => validatePlan({ ...good, exterior: { siding: "red", trim: "#ffffff", roof: "#000000" } })).toThrow(/siding colour/);
  });

  it("keeps narrow wall gaps (left over when a short wall piece is taken out)", () => {
    const p = validatePlan({ ...good, doors: [{ ...good.doors[1], w: 0.099 }] });
    expect(p.doors[0]!.w).toBe(0.099);
  });

  it("fills in sensible defaults", () => {
    const p = validatePlan({
      rooms: [{ id: "r1", level: "attic", floor: "lava", points: [[0, 0], [2, 0], [2, 2]] }],
      doors: [{ id: "d1", x: 0, z: 0, w: 0.9, kind: "trapdoor" }],
      items: [{ ...good.items[0], level: undefined, entity_id: undefined }],
    });
    expect(p.levels).toEqual([{ id: "ground", name: "Ground floor" }]);
    expect(p.rooms[0]!.level).toBe("ground"); // unknown level → first level
    expect(p.rooms[0]!.floor).toBe("oak");
    expect(p.doors[0]).toMatchObject({ kind: "door", angle: 0, level: "ground" });
    expect(p.items[0]!.entity_id).toBeNull();
    expect(p.walls).toEqual([]);
  });

  it("still reads rectangle-only designs", () => {
    const p = validatePlan({ rooms: [{ id: "r1", x: 1, z: 2, w: 4, d: 3 }], doors: [{ id: "d1", x: 1, z: 3, w: 0.9, axis: "z" }] });
    expect(p.rooms[0]!.points).toEqual([[1, 2], [5, 2], [5, 5], [1, 5]]);
    expect(p.doors[0]!.angle).toBe(90);
  });

  it("rejects bad input", () => {
    expect(() => validatePlan(null)).toThrow(PlanError);
    const room = good.rooms[0]!;
    expect(() => validatePlan({ ...good, rooms: [{ ...room, points: [[0, 0], [1, 1]] }] })).toThrow(/3 to 64 corners/);
    expect(() => validatePlan({ ...good, rooms: [{ ...room, points: [[0, 0], [1, 1], [2, 2]] }] })).toThrow(/floor area/);
    expect(() => validatePlan({ ...good, rooms: [{ ...room, points: [[0, 0], [Infinity, 0], [0, 1]] }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, rooms: [{ ...room, points: Array.from({ length: 65 }, (_, i) => [Math.cos(i), Math.sin(i)]) }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, items: [{ ...good.items[0], type: "<script>" }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, items: [{ ...good.items[0], entity_id: "light.x; drop" }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, doors: [{ ...good.doors[0], id: "r1" }] })).toThrow(/repeated id/);
    expect(() => validatePlan({ ...good, doors: [{ ...good.doors[2], height: 9 }] })).toThrow(/window height/);
    expect(() => validatePlan({ ...good, walls: [{ id: "x1", a: [0, 0], b: [0, 0.01] }] })).toThrow(/5 cm/);
    expect(() => validatePlan({ ...good, doors: [{ ...good.doors[1], w: 0.01 }] })).toThrow(/door width/);
    expect(() => validatePlan({ ...good, walls: [{ id: "x1", a: [0, 0] }] })).toThrow(/wall end/);
    expect(() => validatePlan({ ...good, levels: Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, name: "x" })) })).toThrow(PlanError);
  });
});

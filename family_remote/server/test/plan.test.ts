import { describe, expect, it } from "vitest";
import { PlanError, validatePlan } from "../src/home/plan.js";

const good = {
  version: 1,
  wallHeight: 2.5,
  rooms: [{ id: "r1", name: "  Living Room  ", x: 0, z: 0, w: 5, d: 4, floor: "oak" }],
  doors: [{ id: "d1", x: 2.5, z: 4, w: 0.9, axis: "x" }],
  items: [{ id: "i1", type: "floor_lamp", x: 1, z: 1, w: 0.4, d: 0.4, rot: -90, entity_id: "light.lamp" }],
};

describe("house design checks", () => {
  it("accepts a normal design and tidies it", () => {
    const p = validatePlan(good);
    expect(p.rooms[0]!.name).toBe("Living Room");
    expect(p.items[0]!.rot).toBe(270);
    expect(p.items[0]!.entity_id).toBe("light.lamp");
  });

  it("falls back to a known floor and no device link", () => {
    const p = validatePlan({ ...good, rooms: [{ ...good.rooms[0], floor: "lava" }], items: [{ ...good.items[0], entity_id: undefined }] });
    expect(p.rooms[0]!.floor).toBe("oak");
    expect(p.items[0]!.entity_id).toBeNull();
  });

  it("rejects bad input", () => {
    expect(() => validatePlan(null)).toThrow(PlanError);
    expect(() => validatePlan({ ...good, rooms: [{ ...good.rooms[0], w: Infinity }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, rooms: [{ ...good.rooms[0], w: 1e6 }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, items: [{ ...good.items[0], type: "<script>" }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, items: [{ ...good.items[0], entity_id: "light.x; drop" }] })).toThrow(PlanError);
    expect(() => validatePlan({ ...good, doors: [{ ...good.doors[0], id: "r1" }] })).toThrow(/repeated id/);
    expect(() => validatePlan({ ...good, items: Array.from({ length: 1501 }, (_, i) => ({ ...good.items[0], id: `i${i}` })) })).toThrow(PlanError);
  });
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { House, HouseConfigError, isGlb, validateHouseConfig } from "../src/home/house.js";
import { makeSampleGlb } from "../src/demo/sampleGlb.js";

describe("house config validation", () => {
  it("accepts and normalizes a good config", () => {
    const c = validateHouseConfig({
      markers: [
        { entity_id: "light.kitchen", position: [1, 2, 3] },
        { entity_id: "light.kitchen", position: [9, 9, 9] },
      ],
      rotationY: -90,
    });
    expect(c.markers).toEqual([{ entity_id: "light.kitchen", position: [1, 2, 3] }]);
    expect(c.rotationY).toBe(270);
    expect(c.camera).toBeNull();
  });
  it("rejects bad input", () => {
    expect(() => validateHouseConfig(null)).toThrow(HouseConfigError);
    expect(() => validateHouseConfig({ markers: [{ entity_id: "../etc", position: [0, 0, 0] }] })).toThrow(HouseConfigError);
    expect(() => validateHouseConfig({ markers: [{ entity_id: "light.a", position: [0, "x", 0] }] })).toThrow(HouseConfigError);
    expect(() => validateHouseConfig({ camera: { position: [0, 0, 0] } })).toThrow(HouseConfigError);
  });
});

describe("house model", () => {
  it("rejects non-GLB uploads", async () => {
    const h = new House(mkdtempSync(join(tmpdir(), "fr-")));
    await expect(h.saveModel(Buffer.from("PK\x03\x04 usdz zip..."))).rejects.toThrow(/glb/i);
  });
  it("optimizes and stores a GLB", async () => {
    const h = new House(mkdtempSync(join(tmpdir(), "fr-")));
    const glb = await makeSampleGlb();
    expect(isGlb(glb)).toBe(true);
    const r = await h.saveModel(glb);
    expect(r.optimized).toBe(true);
    expect(h.modelInfo().present).toBe(true);
    h.deleteModel();
    expect(h.modelInfo().present).toBe(false);
  });
});

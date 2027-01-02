import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AutomationError, Automations, validateAutomation } from "../src/home/automations.js";
import { MockHome } from "../src/home/mock.js";

const make = () => {
  const home = new MockHome();
  return { home, auto: new Automations(mkdtempSync(join(tmpdir(), "fr-auto-")), home) };
};
const at = (h: number, m: number) => new Date(2027, 0, 1, h, m, 5);

describe("automations", () => {
  it("checks names, devices and times", () => {
    expect(() => validateAutomation({ name: " ", entity_ids: ["light.kitchen"], times: [] }, "a")).toThrow(AutomationError);
    expect(() => validateAutomation({ name: "Evening", entity_ids: [], times: [] }, "a")).toThrow("Pick at least one device");
    expect(() => validateAutomation({ name: "Evening", entity_ids: ["lock.front_door"], times: [] }, "a")).toThrow(AutomationError);
    expect(() => validateAutomation({ name: "Evening", entity_ids: ["light.kitchen"], times: [{ at: "25:00", action: "on" }] }, "a")).toThrow(AutomationError);
    const a = validateAutomation({ name: "Evening", entity_ids: ["switch.coffee_maker", "light.kitchen"], times: [{ at: "22:00", action: "off" }, { at: "5:00", action: "on" }] }, "a");
    expect(a.times).toEqual([
      { at: "05:00", action: "on" },
      { at: "22:00", action: "off" },
    ]);
    expect(a.enabled).toBe(true);
  });

  it("switches the devices at each time, once, every day", async () => {
    const { home, auto } = make();
    auto.create({ name: "Evening plugs", entity_ids: ["switch.coffee_maker", "light.ceiling"], times: [{ at: "17:00", action: "on" }, { at: "22:00", action: "off" }] });
    await auto.tick(at(16, 59));
    expect(home.calls).toHaveLength(0);
    await auto.tick(at(17, 0));
    await auto.tick(at(17, 0)); // checked twice in the same minute: still once
    expect(home.calls.map((c) => `${c.entityId} ${c.service}`)).toEqual(["switch.coffee_maker turn_on", "light.ceiling turn_on"]);
    await auto.tick(at(22, 0));
    expect(home.calls.slice(2).map((c) => c.service)).toEqual(["turn_off", "turn_off"]);
    const next = new Date(2027, 0, 2, 17, 0, 5);
    await auto.tick(next);
    expect(home.calls).toHaveLength(6);
  });

  it("skips the times while turned off", async () => {
    const { home, auto } = make();
    const a = auto.create({ name: "Evening", entity_ids: ["switch.coffee_maker"], times: [{ at: "17:00", action: "on" }] });
    auto.update(a.id, { ...a, enabled: false });
    await auto.tick(at(17, 0));
    expect(home.calls).toHaveLength(0);
  });

  it("Run now flips the devices: off if any is on, otherwise on", async () => {
    const { home, auto } = make();
    const a = auto.create({ name: "Lamps", entity_ids: ["light.ceiling", "light.living_room_lamp"], times: [] });
    expect(auto.isOn(a)).toBe(true); // the living room lamp starts on
    expect(await auto.runNow(a.id)).toBe("off");
    expect(auto.isOn(a)).toBe(false);
    expect(await auto.runNow(a.id)).toBe("on");
    expect(home.getEntities().filter((e) => a.entity_ids.includes(e.entity_id)).every((e) => e.state === "on")).toBe(true);
  });
});

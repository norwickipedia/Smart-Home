import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { HomeAssistant } from "../src/home/ha.js";

/** Minimal fake of Home Assistant's WebSocket API. */
function fakeHa(token: string) {
  const calls: any[] = [];
  let push: ((m: object) => void) | null = null;
  const http = createServer();
  const wss = new WebSocketServer({ server: http, path: "/api/websocket" });
  wss.on("connection", (ws) => {
    const send = (m: object) => ws.send(JSON.stringify(m));
    push = send;
    send({ type: "auth_required" });
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === "auth") return send(m.access_token === token ? { type: "auth_ok" } : { type: "auth_invalid", message: "bad" });
      const result = (r: unknown) => send({ id: m.id, type: "result", success: true, result: r });
      switch (m.type) {
        case "config/area_registry/list":
          return result([{ area_id: "kitchen", name: "Kitchen" }]);
        case "config/entity_registry/list":
          return result([
            { entity_id: "light.kitchen", area_id: null, device_id: "dev1", hidden_by: null, disabled_by: null, entity_category: null, name: null },
            { entity_id: "switch.hidden", area_id: null, device_id: null, hidden_by: "user", disabled_by: null, entity_category: null, name: null },
          ]);
        case "config/device_registry/list":
          return result([{ id: "dev1", area_id: "kitchen" }]);
        case "get_states":
          return result([
            { entity_id: "light.kitchen", state: "off", attributes: { friendly_name: "Kitchen", brightness: null, secret_attr: "x" } },
            { entity_id: "switch.hidden", state: "on", attributes: {} },
            { entity_id: "sensor.power", state: "12", attributes: {} },
          ]);
        case "subscribe_events":
          return result(null);
        case "call_service":
          calls.push(m);
          return result({});
      }
    });
  });
  return new Promise<{ url: string; calls: any[]; push: (m: object) => void; close: () => void }>((resolve) =>
    http.listen(0, () => resolve({ url: `http://127.0.0.1:${(http.address() as any).port}`, calls, push: (m) => push?.(m), close: () => { wss.close(); http.close(); } })),
  );
}

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("HomeAssistant client", () => {
  it("authenticates, maps areas via devices, filters, and calls services", async () => {
    const ha = await fakeHa("secret");
    close = ha.close;
    const client = new HomeAssistant(ha.url, "secret", []);
    await client.start();
    expect(client.connected).toBe(true);
    const ents = client.getEntities();
    expect(ents.map((e) => e.entity_id)).toEqual(["light.kitchen"]); // hidden + sensor filtered out
    expect(ents[0]).toMatchObject({ name: "Kitchen", area_id: "kitchen", state: "off" });
    expect(ents[0]!.attributes).not.toHaveProperty("secret_attr");

    const changes: string[] = [];
    client.onChange((e) => changes.push(`${e.entity_id}=${e.state}`));
    ha.push({ type: "event", event: { event_type: "state_changed", data: { entity_id: "light.kitchen", new_state: { entity_id: "light.kitchen", state: "on", attributes: { friendly_name: "Kitchen" } } } } });
    await new Promise((r) => setTimeout(r, 50));
    expect(changes).toEqual(["light.kitchen=on"]);

    await client.callService("light", "turn_on", "light.kitchen", { brightness_pct: 50 });
    expect(ha.calls[0]).toMatchObject({ domain: "light", service: "turn_on", service_data: { brightness_pct: 50 }, target: { entity_id: "light.kitchen" } });
    await expect(client.callService("switch", "turn_on", "switch.hidden", {})).rejects.toThrow(/Unknown entity/);
  });
});

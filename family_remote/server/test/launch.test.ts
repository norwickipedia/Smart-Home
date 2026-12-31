import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { SamsungTv } from "../src/tv/samsung.js";
import { SERVICES, actionTypeFor, parseAppOverrides, resolveApp } from "../src/tv/apps.js";

const HULU = "3201601007625";

/**
 * A fake TV that only opens apps by one method, like real models that silently ignore the others.
 * honors: which launch it obeys; "none" ignores all; statusSupported=false means GET /applications 404s.
 */
function fakeTv(honors: "ws:DEEP_LINK" | "ws:NATIVE_LAUNCH" | "rest" | "none", statusSupported = true, loadMs = 0) {
  const tried: string[] = [];
  let visible = false;
  let running = false;
  // Real apps start (running) first and appear on screen (visible) a few seconds later.
  const open = () => {
    running = true;
    if (loadMs) setTimeout(() => (visible = true), loadMs);
    else visible = true;
  };
  const http: Server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/v2/") return res.end(JSON.stringify({ device: { PowerState: "on" } }));
    if (req.url?.startsWith("/api/v2/applications/")) {
      if (req.method === "POST") {
        tried.push("rest");
        if (honors === "rest") open();
        return res.end("true");
      }
      if (!statusSupported) {
        res.statusCode = 404;
        return res.end("{}");
      }
      return res.end(JSON.stringify({ id: HULU, running, visible }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({ event: "ms.channel.connect", data: {} }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.params?.event === "ed.apps.launch") {
        const name = `ws:${m.params.data.action_type}`;
        tried.push(name);
        if (honors === name) open();
      }
    });
  });
  return new Promise<{ base: string; tried: string[]; reset: () => void; close: () => void }>((resolve) => {
    http.listen(0, () => {
      const port = (http.address() as any).port;
      resolve({ base: `127.0.0.1:${port}`, tried, reset: () => { visible = false; running = false; tried.length = 0; }, close: () => { wss.close(); http.close(); } });
    });
  });
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

async function tvFor(t: { base: string; close: () => void }, dataDir = mkdtempSync(join(tmpdir(), "fr-"))) {
  const tv = new SamsungTv({ host: "x", mac: "", name: "FR", dataDir, wsBase: `ws://${t.base}`, restBase: `http://${t.base}` });
  tv.verifyMs = 600;
  tv.startMs = 4000;
  cleanup.push(() => { tv.stop(); t.close(); });
  return tv;
}

describe("openApp", () => {
  it("uses the preferred method when the TV obeys it", async () => {
    const t = await fakeTv("ws:NATIVE_LAUNCH");
    const tv = await tvFor(t);
    expect(await tv.openApp(HULU, "NATIVE_LAUNCH")).toMatchObject({ method: "ws:NATIVE_LAUNCH" });
    expect(t.tried).toEqual(["ws:NATIVE_LAUNCH"]);
  });

  it("falls back to REST when the TV ignores the websocket launch, and remembers it", async () => {
    const t = await fakeTv("rest");
    const tv = await tvFor(t);
    expect(await tv.openApp(HULU, "DEEP_LINK")).toMatchObject({ method: "rest" });
    expect(t.tried).toEqual(["ws:DEEP_LINK", "rest"]);
    t.reset();
    expect(await tv.openApp(HULU, "DEEP_LINK")).toMatchObject({ method: "rest" });
    expect(t.tried).toEqual(["rest"]);
    // ...and still remembers after the add-on restarts.
    const dir = mkdtempSync(join(tmpdir(), "fr-"));
    const first = await tvFor(t, dir);
    t.reset();
    await first.openApp(HULU, "DEEP_LINK");
    first.stop();
    const restarted = await tvFor(t, dir);
    t.reset();
    expect(await restarted.openApp(HULU, "DEEP_LINK")).toMatchObject({ method: "rest" });
    expect(t.tried).toEqual(["rest"]);
  });

  it("tries the other action type last", async () => {
    const t = await fakeTv("ws:NATIVE_LAUNCH");
    const tv = await tvFor(t);
    expect(await tv.openApp(HULU, "DEEP_LINK")).toMatchObject({ method: "ws:NATIVE_LAUNCH" });
    expect(t.tried).toEqual(["ws:DEEP_LINK", "rest", "ws:NATIVE_LAUNCH"]);
  });

  it("waits for a slow app to load instead of re-launching it, and joins repeat taps", async () => {
    const t = await fakeTv("ws:DEEP_LINK", true, 1500); // loads slower than verifyMs (600 in tests)
    const tv = await tvFor(t);
    const [a, b] = await Promise.all([tv.openApp(HULU, "DEEP_LINK"), tv.openApp(HULU, "DEEP_LINK")]);
    expect(a).toMatchObject({ method: "ws:DEEP_LINK" });
    expect(b).toEqual(a);
    expect(t.tried).toEqual(["ws:DEEP_LINK"]);
  });

  it("throws when the TV ignores every method", async () => {
    const t = await fakeTv("none");
    const tv = await tvFor(t);
    await expect(tv.openApp(HULU, "DEEP_LINK")).rejects.toThrow(/didn't open/);
  });

  it("sends once without verifying when the TV can't report app status", async () => {
    const t = await fakeTv("none", false);
    const tv = await tvFor(t);
    expect(await tv.openApp(HULU, "DEEP_LINK")).toMatchObject({ method: "ws:DEEP_LINK (unverified)" });
    await new Promise((r) => setTimeout(r, 50));
    expect(t.tried).toEqual(["ws:DEEP_LINK"]);
  });
});

describe("resolveApp", () => {
  const hulu = SERVICES.find((s) => s.id === "hulu")!;
  it("keeps the TV's app_type and prefers overrides", () => {
    const installed = [{ appId: HULU, name: "Hulu", appType: 4 }, { appId: "custom.hulu", name: "Hulu Beta", appType: 2 }];
    expect(resolveApp(hulu, installed)).toEqual({ appId: HULU, appType: 4, source: "installed" });
    expect(actionTypeFor(4)).toBe("NATIVE_LAUNCH");
    expect(actionTypeFor(2)).toBe("DEEP_LINK");
    expect(resolveApp(hulu, installed, { hulu: "custom.hulu" })).toEqual({ appId: "custom.hulu", appType: 2, source: "override" });
    expect(resolveApp(hulu, [{ appId: "zzz", name: "HULU" }])?.source).toBe("name");
    expect(resolveApp(hulu, null)?.source).toBe("default");
  });
  it("parses tv_app_ids", () => {
    expect(parseAppOverrides(["hulu=abc.123", " prime = xyz ", "bogus=1", "nonsense"])).toEqual({ hulu: "abc.123", prime: "xyz" });
  });
});

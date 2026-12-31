import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { SamsungTv } from "../src/tv/samsung.js";

/** A fake Samsung TV: REST on one port, the remote-control websocket on the same server. */
function fakeTv(opts: { approve: boolean }) {
  const received: any[] = [];
  const urls: string[] = [];
  const http: Server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/v2/") return res.end(JSON.stringify({ device: { PowerState: "on", modelName: "QN65", name: "Living Room TV" } }));
    res.end(JSON.stringify({ visible: false }));
  });
  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws, req) => {
    urls.push(req.url ?? "");
    if (!opts.approve) return ws.send(JSON.stringify({ event: "ms.channel.unauthorized" }));
    ws.send(JSON.stringify({ event: "ms.channel.connect", data: { token: "tok123" } }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      received.push(m);
      if (m.params?.event === "ed.installedApp.get") {
        ws.send(JSON.stringify({ event: "ed.installedApp.get", data: { data: [{ appId: "3201601007625", name: "Hulu" }] } }));
      }
    });
  });
  return new Promise<{ base: string; received: any[]; urls: string[]; close: () => void }>((resolve) => {
    http.listen(0, () => {
      const port = (http.address() as any).port;
      resolve({ base: `127.0.0.1:${port}`, received, urls, close: () => { wss.close(); http.close(); } });
    });
  });
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe("SamsungTv", () => {
  it("pairs, saves the token, and sends correctly-encoded commands", async () => {
    const t = await fakeTv({ approve: true });
    const dataDir = mkdtempSync(join(tmpdir(), "fr-"));
    const tv = new SamsungTv({ host: "x", mac: "", name: "Family Remote", dataDir, wsBase: `ws://${t.base}`, restBase: `http://${t.base}` });
    cleanup.push(() => { tv.stop(); t.close(); });

    await tv.connect();
    expect(tv.status().pairing).toBe("paired");
    expect(JSON.parse(readFileSync(join(dataDir, "tv-token.json"), "utf8")).token).toBe("tok123");
    expect(t.urls[0]).toContain(`name=${encodeURIComponent(Buffer.from("Family Remote").toString("base64"))}`);

    await tv.sendKey("KEY_VOLUP");
    await tv.sendText("Bluey");
    await tv.launch({ appId: "3201601007625", actionType: "DEEP_LINK" });
    const apps = await tv.installedApps();
    await new Promise((r) => setTimeout(r, 50));

    expect(t.received[0]).toEqual({ method: "ms.remote.control", params: { Cmd: "Click", DataOfCmd: "KEY_VOLUP", Option: "false", TypeOfRemote: "SendRemoteKey" } });
    expect(t.received[1].params).toEqual({ Cmd: Buffer.from("Bluey").toString("base64"), DataOfCmd: "base64", TypeOfRemote: "SendInputString" });
    expect(t.received[2].params.TypeOfRemote).toBe("SendInputEnd");
    expect(t.received[3]).toEqual({ method: "ms.channel.emit", params: { event: "ed.apps.launch", to: "host", data: { appId: "3201601007625", action_type: "DEEP_LINK" } } });
    expect(apps).toEqual([{ appId: "3201601007625", name: "Hulu" }]);

    // A second instance reuses the saved token.
    const tv2 = new SamsungTv({ host: "x", mac: "", name: "Family Remote", dataDir, wsBase: `ws://${t.base}`, restBase: `http://${t.base}` });
    cleanup.push(() => tv2.stop());
    await tv2.connect();
    expect(t.urls[1]).toContain("token=tok123");
  });

  it("reports when the TV denies access", async () => {
    const t = await fakeTv({ approve: false });
    const tv = new SamsungTv({ host: "x", mac: "", name: "FR", dataDir: mkdtempSync(join(tmpdir(), "fr-")), wsBase: `ws://${t.base}`, restBase: `http://${t.base}` });
    cleanup.push(() => { tv.stop(); t.close(); });
    await expect(tv.connect()).rejects.toThrow(/denied/);
    expect(tv.status().pairing).toBe("denied");
  });
});

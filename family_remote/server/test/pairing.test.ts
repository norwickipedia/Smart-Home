import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { SamsungTv } from "../src/tv/samsung.js";

/**
 * A fake TV that can be switched on/off and can either answer with a token, rotate it,
 * or stay silent (as if its Allow prompt were up).
 */
function fakeTv() {
  const state = { on: false, mode: "accept" as "accept" | "rotate" | "silent", connects: 0, dropNext: 0, sockets: [] as any[] };
  const http: Server = createServer((req, res) => {
    if (!state.on || state.dropNext > 0) {
      if (state.dropNext > 0) state.dropNext--;
      req.socket.destroy();
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ device: { PowerState: "on" } }));
  });
  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws, req) => {
    state.connects++;
    state.sockets.push(ws);
    const sent = new URL(req.url!, "http://x").searchParams.get("token");
    if (state.mode === "silent") return;
    const token = state.mode === "rotate" ? `new-${state.connects}` : sent || "tok1";
    ws.send(JSON.stringify({ event: "ms.channel.connect", data: { token } }));
  });
  return new Promise<{ base: string; state: typeof state; close: () => void }>((resolve) => {
    http.listen(0, () => resolve({ base: `127.0.0.1:${(http.address() as any).port}`, state, close: () => { wss.close(); http.close(); } }));
  });
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup(token?: string) {
  const t = await fakeTv();
  const dataDir = mkdtempSync(join(tmpdir(), "fr-"));
  if (token) writeFileSync(join(dataDir, "tv-token.json"), JSON.stringify({ token }));
  const tv = new SamsungTv({ host: "x", mac: "", name: "FR", dataDir, wsBase: `ws://${t.base}`, restBase: `http://${t.base}` });
  Object.assign(tv, { bootGraceMs: 600, backoffMs: 1500, connectWaitMs: 400, retryDelayMs: 50 });
  cleanup.push(() => { tv.stop(); t.close(); });
  return { t, tv, dataDir };
}

describe("pairing around power-on", () => {
  it("waits for the TV to finish starting before connecting in the background", async () => {
    const { t, tv } = await setup("tok1");
    tv.startPolling(100); // TV is off when the add-on starts
    await sleep(250);
    t.state.on = true; // user turns the TV on
    await sleep(350);
    expect(tv.status().starting).toBe(true);
    expect(t.state.connects).toBe(0);
    await sleep(700);
    expect(t.state.connects).toBe(1);
    expect(tv.status().pairing).toBe("paired");
  });

  it("connects right away when the add-on starts with the TV already on", async () => {
    const { t, tv } = await setup("tok1");
    t.state.on = true;
    tv.startPolling(100);
    await sleep(300);
    expect(t.state.connects).toBe(1);
    expect(tv.status().starting).toBe(false);
  });

  it("makes only one attempt while the TV is silent, then backs off", async () => {
    const { t, tv } = await setup("tok1");
    t.state.on = true;
    t.state.mode = "silent";
    tv.startPolling(100);
    await sleep(1200); // one 400 ms attempt, then 1.5 s back-off
    expect(t.state.connects).toBe(1);
  });

  it("a tap during start-up waits, then works", async () => {
    const { t, tv } = await setup("tok1");
    tv.startPolling(100);
    await sleep(200);
    t.state.on = true;
    await sleep(250);
    expect(tv.status().starting).toBe(true);
    const t0 = Date.now();
    await tv.sendKey("KEY_HOME");
    expect(Date.now() - t0).toBeGreaterThan(150);
    expect(tv.status().pairing).toBe("paired");
  });

  it("retries once and then gives a friendly error", async () => {
    const { t, tv } = await setup("tok1");
    t.state.on = true;
    t.state.mode = "silent";
    await expect(tv.sendKey("KEY_HOME")).rejects.toThrow(/isn't responding yet/);
    expect(t.state.connects).toBe(2);
  });

  it("saves a rotated token", async () => {
    const { t, tv, dataDir } = await setup("tok1");
    t.state.on = true;
    t.state.mode = "rotate";
    await tv.connect();
    expect(JSON.parse(readFileSync(join(dataDir, "tv-token.json"), "utf8")).token).toBe("new-1");
  });

  it("a slow answer from the TV doesn't drop the connection or restart the start-up wait", async () => {
    const { t, tv } = await setup("tok1");
    t.state.on = true;
    tv.startPolling(100);
    await sleep(300);
    expect(tv.status().pairing).toBe("paired");
    t.state.dropNext = 2; // two checks in a row go unanswered
    await sleep(350);
    expect(tv.status()).toMatchObject({ power: "on", pairing: "paired", starting: false });
    expect(t.state.connects).toBe(1);
  });

  it("notices a connection that has quietly died and opens a fresh one", async () => {
    const { t, tv } = await setup("tok1");
    Object.assign(tv, { heartbeatMs: 100 });
    t.state.on = true;
    await tv.ensureConnected();
    for (const ws of t.state.sockets) (ws as any)._socket.pause(); // the TV stops answering pings
    await sleep(350);
    expect(tv.status().pairing).toBe("disconnected");
    for (const ws of t.state.sockets) (ws as any)._socket.resume();
    await tv.ensureConnected();
    expect(tv.status().pairing).toBe("paired");
    expect(t.state.connects).toBe(2);
  });
});

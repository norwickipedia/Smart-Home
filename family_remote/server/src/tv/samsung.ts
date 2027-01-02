import WebSocket from "ws";
import { JsonStore } from "../store.js";
import type { InstalledApp } from "./apps.js";
import type { ActionType, LaunchRequest, OpenResult, PairingState, TvBackend, TvStatus } from "./types.js";
import { sendMagicPacket } from "./wol.js";
import { sleep } from "../sleep.js";

/** Builders for Tizen remote-control channel messages (exported for tests). */
export const msg = {
  key: (key: string, cmd: "Click" | "Press" | "Release" = "Click") => ({
    method: "ms.remote.control",
    params: { Cmd: cmd, DataOfCmd: key, Option: "false", TypeOfRemote: "SendRemoteKey" },
  }),
  text: (text: string) => ({
    method: "ms.remote.control",
    params: { Cmd: Buffer.from(text, "utf8").toString("base64"), DataOfCmd: "base64", TypeOfRemote: "SendInputString" },
  }),
  textEnd: () => ({ method: "ms.remote.control", params: { TypeOfRemote: "SendInputEnd" } }),
  launch: (r: LaunchRequest) => ({
    method: "ms.channel.emit",
    params: {
      event: "ed.apps.launch",
      to: "host",
      data: { appId: r.appId, action_type: r.actionType, ...(r.metaTag ? { metaTag: r.metaTag } : {}) },
    },
  }),
  installedApps: () => ({ method: "ms.channel.emit", params: { event: "ed.installedApp.get", to: "host" } }),
};

export interface SamsungOptions {
  host: string;
  mac: string;
  name: string;
  dataDir: string;
  /** For tests: override the base URLs (default wss://host:8002 and http://host:8001). */
  wsBase?: string;
  restBase?: string;
}

/**
 * Direct connection to a Samsung Tizen TV (2016+). The first connection makes the TV show an
 * "Allow Family Remote?" prompt; the token it returns is saved so it never asks again.
 */
export class SamsungTv implements TvBackend {
  private ws?: WebSocket;
  private tokenStore: JsonStore<{ token?: string }>;
  private pairing: PairingState = "disconnected";
  private power: TvStatus["power"] = "unknown";
  private info: { model?: string; name?: string } = {};
  private currentService: string | null = null;
  private listeners: ((s: TvStatus) => void)[] = [];
  private connecting?: Promise<void>;
  private appsCache: InstalledApp[] | null = null;
  private appsWaiters: ((apps: InstalledApp[] | null) => void)[] = [];
  private pollTimer?: NodeJS.Timeout;
  private wsBase: string;
  private restBase: string;
  serviceAppIds = new Map<string, string>(); // service id -> resolved app id, set by the server
  private methodStore: JsonStore<Record<string, string>>; // app id -> launch step that worked last time (survives restarts)
  private loggedApps = "";
  /** How long to wait for any sign the TV reacted to a launch attempt before trying another method. */
  verifyMs = 5000;
  /** Once the app has started, how long to let it load (big apps like Hulu take a while) before giving up. */
  startMs = 20000;
  private opening = new Map<string, Promise<OpenResult>>(); // app id -> launch in progress
  /**
   * Samsung TVs that are still booting can treat a saved token as unknown and show the Allow prompt
   * again, so we don't connect until the TV has been on for this long.
   */
  bootGraceMs = 20_000;
  /** After a failed connect, the background loop waits this long before trying again (user taps don't). */
  backoffMs = 60_000;
  /** How long one connection attempt may wait for the TV (covers someone pressing Allow). */
  connectWaitMs = 30_000;
  handshakeMs = 10_000;
  retryDelayMs = 2000;
  /**
   * The TV's web API is often slow while an app opens or closes. Only treat it as switched off after this
   * many missed checks in a row (about 15 s), so one slow answer doesn't drop the connection and make the
   * next tap wait out the 20 s start-up pause.
   */
  offAfterMisses = 3;
  /** Check the connection is alive this often; a socket that stops answering is closed and reopened. */
  heartbeatMs = 20_000;
  /** After closing an app, let the TV finish tearing it down before opening it again. */
  closeSettleMs = 700;
  private missedPolls = 0;
  private heartbeat?: NodeJS.Timeout;
  private onSince: number | null = null; // when we first saw the TV on (null = off / unknown)
  private firstPoll = true;
  private backoffUntil = 0;
  private imeOpen = false; // the TV's own on-screen keyboard is showing (typed text only works then)

  constructor(private opts: SamsungOptions) {
    this.tokenStore = new JsonStore(opts.dataDir, "tv-token.json", {});
    this.methodStore = new JsonStore(opts.dataDir, "tv-launch-methods.json", {});
    this.wsBase = opts.wsBase ?? `wss://${opts.host}:8002`;
    this.restBase = opts.restBase ?? `http://${opts.host}:8001`;
  }

  status(): TvStatus {
    return { configured: true, power: this.power, pairing: this.pairing, ...this.info, currentService: this.currentService, starting: this.booting() };
  }

  /** True while the TV has only just turned on and may not recognise saved approvals yet. */
  booting() {
    return this.power === "on" && this.onSince !== null && Date.now() - this.onSince < this.bootGraceMs;
  }

  private sinceOn() {
    return this.onSince === null ? "TV state unknown" : `${Math.round((Date.now() - this.onSince) / 1000)} s after the TV came on`;
  }

  /**
   * Connect for a user action: wait out the boot grace period instead of connecting too early,
   * retry once if the TV is slow, and turn socket errors into a message people understand.
   */
  async ensureConnected() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.pairing === "paired") return;
    if (this.booting()) {
      const wait = this.onSince! + this.bootGraceMs - Date.now();
      console.log(`[tv] TV is still starting; waiting ${(wait / 1000).toFixed(1)} s before connecting`);
      await sleep(Math.max(0, wait));
    }
    try {
      await this.connect();
    } catch (err) {
      if ((this.pairing as PairingState) === "denied") throw err;
      await sleep(this.retryDelayMs);
      try {
        await this.connect();
      } catch (err2) {
        if ((this.pairing as PairingState) === "denied") throw err2;
        throw new Error("The TV isn't responding yet — try again in a few seconds.");
      }
    }
  }

  onStatus(cb: (s: TvStatus) => void) {
    this.listeners.push(cb);
  }

  private emit() {
    const s = this.status();
    for (const l of this.listeners) l(s);
  }

  /** Background loop: watch power state, keep the socket up while the TV is on, track the open app. */
  startPolling(intervalMs = 5000) {
    const tick = async () => {
      const before = JSON.stringify(this.status());
      await this.refreshPower();
      if (
        this.power === "on" &&
        this.pairing !== "paired" &&
        this.pairing !== "denied" &&
        !this.connecting &&
        !this.booting() &&
        Date.now() >= this.backoffUntil
      ) {
        this.connect().catch(() => {});
      }
      if (this.power === "on") await this.refreshCurrentApp();
      if (JSON.stringify(this.status()) !== before) this.emit();
    };
    tick();
    this.pollTimer = setInterval(tick, intervalMs);
  }

  stop() {
    clearInterval(this.pollTimer);
    clearInterval(this.heartbeat);
    this.ws?.close();
  }

  private async refreshPower() {
    try {
      const res = await fetch(`${this.restBase}/api/v2/`, { signal: AbortSignal.timeout(2000) });
      const body: any = await res.json();
      this.info = { model: body?.device?.modelName, name: body?.device?.name ?? body?.name };
      // 2018+ TVs report PowerState; older ones only answer while on.
      this.power = body?.device?.PowerState === "standby" ? "standby" : "on";
      if (this.power === "on" && this.onSince === null) {
        // If the add-on starts while the TV is already on, it has long finished booting.
        this.onSince = this.firstPoll ? Date.now() - this.bootGraceMs : Date.now();
        if (!this.firstPoll) console.log(`[tv] TV turned on; waiting ${Math.round(this.bootGraceMs / 1000)} s for it to finish starting before connecting`);
      }
      if (this.power !== "on") this.onSince = null;
      this.firstPoll = false;
      this.missedPolls = 0;
    } catch {
      this.firstPoll = false;
      this.missedPolls++;
      // A slow answer, or one missed check while still connected: the TV is busy, not off.
      const connected = this.ws?.readyState === WebSocket.OPEN && this.pairing === "paired";
      if (this.power === "on" && (connected || this.missedPolls < this.offAfterMisses)) return;
      this.onSince = null;
      this.power = "off";
      if (this.pairing === "paired") this.pairing = "disconnected";
    }
  }

  private async refreshCurrentApp() {
    for (const [service, appId] of this.serviceAppIds) {
      try {
        const res = await fetch(`${this.restBase}/api/v2/applications/${appId}`, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) continue;
        const body: any = await res.json();
        if (body?.visible) {
          this.currentService = service;
          return;
        }
      } catch {
        return;
      }
    }
    this.currentService = null;
  }

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.pairing === "paired") return Promise.resolve();
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<void>((resolve, reject) => {
      const name = Buffer.from(this.opts.name).toString("base64");
      const token = this.tokenStore.get().token;
      const url = `${this.wsBase}/api/v2/channels/samsung.remote.control?name=${encodeURIComponent(name)}${token ? `&token=${token}` : ""}`;
      this.pairing = token ? "connecting" : "waiting_for_approval";
      const started = Date.now();
      console.log(`[tv] connecting ${token ? "with the saved approval token" : "for the first time: the TV will ask to Allow 'Family Remote'"} (${this.sinceOn()})`);
      this.emit();
      // The TV uses a self-signed certificate on its LAN-only port 8002.
      const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: this.handshakeMs });
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.terminate();
        finish(new Error("TV did not respond (was the Allow prompt accepted?)"));
      }, this.connectWaitMs);
      let done = false;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.connecting = undefined;
        if (err) {
          this.backoffUntil = Date.now() + this.backoffMs;
          console.warn(`[tv] connect failed after ${((Date.now() - started) / 1000).toFixed(1)} s: ${err.message}`);
          reject(err);
        } else resolve();
      };
      ws.on("message", (raw) => {
        let m: any;
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (m.event === "ms.channel.connect") {
          const newToken = m.data?.token ? String(m.data.token) : null;
          const secs = ((Date.now() - started) / 1000).toFixed(1);
          // A quick answer means no prompt was shown; a slow one means someone pressed Allow.
          const prompted = Date.now() - started > 4000;
          if (newToken && newToken !== token) {
            this.tokenStore.set({ token: newToken });
            console.log(
              token
                ? `[tv] the TV ${prompted ? "did NOT accept the saved token (it asked to Allow)" : "accepted and replaced the saved token"}; saved the new one (${secs} s)`
                : `[tv] approved; saved the TV's token so it won't ask again (${secs} s)`,
            );
          } else if (token) {
            console.log(`[tv] the TV accepted the saved token${prompted ? " after a delay" : " without asking"} (${secs} s, ${this.sinceOn()})`);
          }
          this.backoffUntil = 0;
          this.startHeartbeat(ws);
          this.pairing = "paired";
          this.power = "on";
          this.emit();
          finish();
        } else if (m.event === "ms.channel.unauthorized") {
          console.warn("[tv] the TV refused the connection (ms.channel.unauthorized)");
          this.pairing = "denied";
          this.emit();
          finish(new Error("The TV denied access. Allow 'Family Remote' under Device Connection Manager → Device List."));
        } else if (m.event === "ms.channel.timeOut") {
          console.warn("[tv] the TV's Allow prompt timed out (ms.channel.timeOut)");
          this.pairing = "disconnected";
          this.emit();
          finish(new Error("Pairing timed out on the TV"));
        } else if (m.event === "ms.remote.imeStart" || m.event === "ms.remote.imeUpdate") {
          this.imeOpen = true;
        } else if (m.event === "ms.remote.imeEnd" || m.event === "ms.remote.imeDone") {
          this.imeOpen = false;
        } else if (m.event === "ed.installedApp.get") {
          const list = (m.data?.data ?? []) as { appId: string; name: string }[];
          this.appsCache = list.map((a: any) => ({ appId: String(a.appId), name: String(a.name), appType: a.app_type != null ? Number(a.app_type) : undefined }));
          const summary = this.appsCache.map((a) => `${a.name} → ${a.appId} (type ${a.appType ?? "?"})`).join(", ");
          if (summary !== this.loggedApps) {
            this.loggedApps = summary;
            console.log(`[tv] apps installed on the TV: ${summary || "(the TV didn't list any)"}`);
          }
          for (const w of this.appsWaiters.splice(0)) w(this.appsCache);
        }
      });
      ws.on("close", () => {
        this.imeOpen = false;
        if (this.ws === ws) clearInterval(this.heartbeat);
        if (this.ws === ws) {
          this.ws = undefined;
          if (this.pairing === "paired" || this.pairing === "connecting") this.pairing = "disconnected";
          this.emit();
        }
        finish(new Error("TV connection closed"));
      });
      ws.on("error", (err) => finish(err));
    });
    return this.connecting;
  }

  /**
   * Ping the TV now and then. A connection that has quietly died (Wi-Fi blip, TV asleep) still looks open,
   * and key presses or launches sent on it are lost; if the TV stops answering, close it so the next
   * action opens a fresh one.
   */
  private startHeartbeat(ws: WebSocket) {
    clearInterval(this.heartbeat);
    let alive = true;
    ws.on("pong", () => (alive = true));
    this.heartbeat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return clearInterval(this.heartbeat);
      if (!alive) {
        console.warn("[tv] the TV stopped answering on the open connection; reconnecting on the next action");
        clearInterval(this.heartbeat);
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, this.heartbeatMs);
    this.heartbeat.unref?.();
  }

  /** Whether the TV's own keyboard is up. Apps with their own keyboards (Hulu, Disney+...) never open it. */
  keyboardOpen() {
    return this.imeOpen;
  }

  /** Forget the saved token and pair again (e.g. after removing the device on the TV). */
  async repair() {
    this.tokenStore.set({});
    this.ws?.close();
    this.pairing = "disconnected";
    await this.connect();
  }

  private async sendRaw(payload: object) {
    await this.ensureConnected();
    this.ws!.send(JSON.stringify(payload));
  }

  sendKey(key: string, cmd: "Click" | "Press" | "Release" = "Click") {
    return this.sendRaw(msg.key(key, cmd));
  }
  async sendText(text: string) {
    await this.sendRaw(msg.text(text));
    await this.sendRaw(msg.textEnd());
  }
  launch(req: LaunchRequest) {
    return this.sendRaw(msg.launch(req));
  }

  /** "visible" (on screen), "running" (in background), "stopped", or "unsupported" (TV can't tell us). */
  async appStatus(appId: string): Promise<"visible" | "running" | "stopped" | "unsupported"> {
    try {
      const res = await fetch(`${this.restBase}/api/v2/applications/${encodeURIComponent(appId)}`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return "unsupported";
      const body: any = await res.json();
      if (body?.visible === true) return "visible";
      if (body?.visible === undefined && body?.running === true) return "visible"; // older models only report running
      return body?.running ? "running" : "stopped";
    } catch {
      return "unsupported";
    }
  }

  /**
   * After a launch command: "visible" once the app is on screen; "starting" if it started but is still
   * loading when we stop waiting; "ignored" if the TV showed no reaction at all.
   */
  private async waitForApp(appId: string, wasRunning: boolean): Promise<"visible" | "starting" | "ignored"> {
    const start = Date.now();
    let started = false;
    while (Date.now() - start < (started ? this.startMs : this.verifyMs)) {
      await sleep(400);
      const st = await this.appStatus(appId);
      if (st === "visible") return "visible";
      // Running when it wasn't before = the TV accepted the launch; keep waiting instead of re-launching.
      if (st === "running" && !wasRunning) started = true;
    }
    return started ? "starting" : "ignored";
  }

  async closeApp(appId: string) {
    if ((await this.appStatus(appId)) === "stopped") return;
    const res = await fetch(`${this.restBase}/api/v2/applications/${encodeURIComponent(appId)}`, { method: "DELETE", signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`TV answered ${res.status}`);
    // Give the TV a moment to actually shut the app down.
    for (let i = 0; i < 10 && (await this.appStatus(appId)) !== "stopped"; i++) await sleep(300);
    // "Stopped" can be reported while the app is still closing; a launch sent then is sometimes dropped.
    await sleep(this.closeSettleMs);
    console.log(`[tv] closed ${appId} so it starts fresh`);
  }

  private async restLaunch(appId: string) {
    const res = await fetch(`${this.restBase}/api/v2/applications/${encodeURIComponent(appId)}`, { method: "POST", signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`TV answered ${res.status}`);
  }

  /**
   * Open an app and check it actually came up. Tizen models differ in which launch method they honor,
   * so if the TV ignores one we try the next; the one that worked is remembered for next time.
   */
  async openApp(appId: string, preferred: ActionType, metaTag?: string): Promise<OpenResult> {
    // Extra taps while an app is still opening join the launch in progress instead of starting another.
    const inFlight = this.opening.get(appId);
    if (inFlight) return inFlight;
    const p = this.doOpenApp(appId, preferred, metaTag).finally(() => this.opening.delete(appId));
    this.opening.set(appId, p);
    return p;
  }

  private async doOpenApp(appId: string, preferred: ActionType, metaTag?: string): Promise<OpenResult> {
    const t0 = Date.now();
    await this.ensureConnected();
    const tConnected = Date.now();
    const other: ActionType = preferred === "DEEP_LINK" ? "NATIVE_LAUNCH" : "DEEP_LINK";
    let steps: { name: string; run: () => Promise<void> }[] = [
      { name: `ws:${preferred}`, run: () => this.sendRaw(msg.launch({ appId, actionType: preferred, metaTag })) },
      { name: "rest", run: () => this.restLaunch(appId) },
      { name: `ws:${other}`, run: () => this.sendRaw(msg.launch({ appId, actionType: other, metaTag })) },
    ];
    const remembered = this.methodStore.get()[appId];
    if (remembered) steps = [...steps.filter((x) => x.name === remembered), ...steps.filter((x) => x.name !== remembered)];

    const before = await this.appStatus(appId);
    if (before === "unsupported") {
      // This TV can't report app status, so we can't verify: send the first method and hope.
      await steps[0]!.run();
      console.log(`[tv] sent ${steps[0]!.name} for ${appId} after ${tConnected - t0} ms connecting (this TV can't confirm when apps open)`);
      return { method: `${steps[0]!.name} (unverified)`, coldStart: null };
    }
    let sentAt = Date.now();
    for (const step of steps) {
      try {
        sentAt = Date.now();
        await step.run();
      } catch (err) {
        console.warn(`[tv] ${step.name} launch of ${appId} failed: ${(err as Error).message}`);
        continue;
      }
      const result = await this.waitForApp(appId, before === "running");
      if (result !== "ignored") {
        const secs = (ms: number) => (ms / 1000).toFixed(1);
        console.log(
          `[tv] ${appId} ${result === "visible" ? "on screen" : "started (still loading)"} via ${step.name} after ${secs(Date.now() - t0)} s ` +
            `(connect ${secs(tConnected - t0)} s, launch sent at ${secs(sentAt - t0)} s)`,
        );
        if (remembered !== step.name) this.methodStore.set({ ...this.methodStore.get(), [appId]: step.name });
        return { method: step.name, coldStart: before === "stopped" };
      }
      console.warn(`[tv] the TV ignored ${step.name} for ${appId}`);
    }
    this.appsCache = null; // re-read the TV's app list next time; the ID may be wrong for this model
    throw new Error("The TV didn't open the app");
  }

  async installedApps(): Promise<InstalledApp[] | null> {
    try {
      await this.ensureConnected();
    } catch {
      return this.appsCache;
    }
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(this.appsCache), 4000);
      this.appsWaiters.push((apps) => {
        clearTimeout(t);
        resolve(apps);
      });
      this.ws!.send(JSON.stringify(msg.installedApps()));
    });
  }

  /** Turn on: Wake-on-LAN (needs "Power On with Mobile" enabled on the TV), then wait for it to answer. */
  async powerOn() {
    await this.refreshPower();
    if (this.power === "on") return;
    if (this.power === "standby") {
      // Frame/2018+ in standby still accepts the power key over the socket.
      await this.sendKey("KEY_POWER").catch(() => {});
    } else if (this.opts.mac) {
      await sendMagicPacket(this.opts.mac);
    } else {
      throw new Error("TV is off and no MAC address is configured for Wake-on-LAN");
    }
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      await this.refreshPower();
      if ((this.power as TvStatus["power"]) === "on") break;
      if (i % 4 === 3 && this.opts.mac) await sendMagicPacket(this.opts.mac);
    }
    this.emit();
    if ((this.power as TvStatus["power"]) !== "on") throw new Error("TV did not turn on");
    await this.connect();
  }

  async powerOff() {
    await this.sendKey("KEY_POWER");
    this.power = "standby";
    this.emit();
  }
}

import WebSocket from "ws";
import { JsonStore } from "../store.js";
import type { InstalledApp } from "./apps.js";
import type { ActionType, LaunchRequest, OpenResult, PairingState, TvBackend, TvStatus } from "./types.js";
import { sendMagicPacket } from "./wol.js";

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
  move: (dx: number, dy: number) => ({
    method: "ms.remote.control",
    params: { Cmd: "Move", Position: { x: Math.round(dx), y: Math.round(dy), Time: String(Date.now()) }, TypeOfRemote: "ProcessMouseDevice" },
  }),
  click: () => ({ method: "ms.remote.control", params: { Cmd: "LeftClick", TypeOfRemote: "ProcessMouseDevice" } }),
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

  constructor(private opts: SamsungOptions) {
    this.tokenStore = new JsonStore(opts.dataDir, "tv-token.json", {});
    this.methodStore = new JsonStore(opts.dataDir, "tv-launch-methods.json", {});
    this.wsBase = opts.wsBase ?? `wss://${opts.host}:8002`;
    this.restBase = opts.restBase ?? `http://${opts.host}:8001`;
  }

  status(): TvStatus {
    return { configured: true, power: this.power, pairing: this.pairing, ...this.info, currentService: this.currentService };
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
      if (this.power === "on" && this.pairing !== "paired" && this.pairing !== "waiting_for_approval" && this.pairing !== "denied") {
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
    this.ws?.close();
  }

  private async refreshPower() {
    try {
      const res = await fetch(`${this.restBase}/api/v2/`, { signal: AbortSignal.timeout(2000) });
      const body: any = await res.json();
      this.info = { model: body?.device?.modelName, name: body?.device?.name ?? body?.name };
      // 2018+ TVs report PowerState; older ones only answer while on.
      this.power = body?.device?.PowerState === "standby" ? "standby" : "on";
    } catch {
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
      console.log(token ? "[tv] connecting with the saved approval token" : "[tv] no saved approval yet: the TV will ask to Allow 'Family Remote'");
      this.emit();
      // The TV uses a self-signed certificate on its LAN-only port 8002.
      const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 5000 });
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.terminate();
        finish(new Error("TV did not respond (was the Allow prompt accepted?)"));
      }, 35_000);
      const finish = (err?: Error) => {
        clearTimeout(timer);
        this.connecting = undefined;
        err ? reject(err) : resolve();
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
          if (newToken && newToken !== token) {
            this.tokenStore.set({ token: newToken });
            console.log("[tv] approved; saved the TV's token so it won't ask again");
          }
          this.pairing = "paired";
          this.power = "on";
          this.emit();
          finish();
        } else if (m.event === "ms.channel.unauthorized") {
          this.pairing = "denied";
          this.emit();
          finish(new Error("The TV denied access. Allow 'Family Remote' under Device Connection Manager → Device List."));
        } else if (m.event === "ms.channel.timeOut") {
          this.pairing = "disconnected";
          this.emit();
          finish(new Error("Pairing timed out on the TV"));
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

  /** Forget the saved token and pair again (e.g. after removing the device on the TV). */
  async repair() {
    this.tokenStore.set({});
    this.ws?.close();
    this.pairing = "disconnected";
    await this.connect();
  }

  private async sendRaw(payload: object) {
    await this.connect();
    this.ws!.send(JSON.stringify(payload));
  }

  sendKey(key: string, cmd: "Click" | "Press" | "Release" = "Click") {
    return this.sendRaw(msg.key(key, cmd));
  }
  async sendText(text: string) {
    await this.sendRaw(msg.text(text));
    await this.sendRaw(msg.textEnd());
  }
  moveCursor(dx: number, dy: number) {
    return this.sendRaw(msg.move(dx, dy));
  }
  click() {
    return this.sendRaw(msg.click());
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
      await new Promise((r) => setTimeout(r, 400));
      const st = await this.appStatus(appId);
      if (st === "visible") return "visible";
      // Running when it wasn't before = the TV accepted the launch; keep waiting instead of re-launching.
      if (st === "running" && !wasRunning) started = true;
    }
    return started ? "starting" : "ignored";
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
    await this.connect();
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
      return { method: `${steps[0]!.name} (unverified)` };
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
        return { method: step.name };
      }
      console.warn(`[tv] the TV ignored ${step.name} for ${appId}`);
    }
    this.appsCache = null; // re-read the TV's app list next time; the ID may be wrong for this model
    throw new Error("The TV didn't open the app");
  }

  async installedApps(): Promise<InstalledApp[] | null> {
    try {
      await this.connect();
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
      await new Promise((r) => setTimeout(r, 1000));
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

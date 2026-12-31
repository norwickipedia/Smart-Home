import WebSocket from "ws";
import { JsonStore } from "../store.js";
import type { InstalledApp } from "./apps.js";
import type { LaunchRequest, PairingState, TvBackend, TvStatus } from "./types.js";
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

  constructor(private opts: SamsungOptions) {
    this.tokenStore = new JsonStore(opts.dataDir, "tv-token.json", {});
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
          if (m.data?.token) this.tokenStore.set({ token: String(m.data.token) });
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
          this.appsCache = list.map((a) => ({ appId: String(a.appId), name: String(a.name) }));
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

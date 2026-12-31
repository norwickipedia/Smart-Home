import { SERVICES, type InstalledApp } from "./apps.js";
import type { ActionType, LaunchRequest, OpenResult, TvBackend, TvStatus } from "./types.js";

/** Fake TV for development (MOCK_TV=1, or when no tv_host is set). Records every command. */
export class MockTv implements TvBackend {
  log: { type: string; [k: string]: unknown }[] = [];
  /** Tests: make the fake TV ignore app launches. */
  refuseLaunch = false;
  /** Tests/demo: whether the fake TV's own keyboard is open. */
  imeOpen = true;
  /** Apps the fake TV has open (a second launch is a resume, not a cold start). */
  openApps = new Set<string>();
  keyboardOpen() {
    return this.imeOpen;
  }
  private s: TvStatus = { configured: false, power: "on", pairing: "paired", name: "Demo TV (mock)", model: "Mock", currentService: null };
  private listeners: ((s: TvStatus) => void)[] = [];

  status() {
    return { ...this.s };
  }
  onStatus(cb: (s: TvStatus) => void) {
    this.listeners.push(cb);
  }
  private emit() {
    for (const l of this.listeners) l(this.status());
  }
  async connect() {}
  async sendKey(key: string) {
    this.log.push({ type: "key", key });
    if (key === "KEY_POWER") {
      this.s.power = this.s.power === "on" ? "standby" : "on";
      this.emit();
    }
    if (key === "KEY_HOME") {
      this.s.currentService = null;
      this.emit();
    }
  }
  async sendText(text: string) {
    this.log.push({ type: "text", text });
  }
  async moveCursor(dx: number, dy: number) {
    this.log.push({ type: "move", dx, dy });
  }
  async click() {
    this.log.push({ type: "click" });
  }
  async launch(req: LaunchRequest) {
    this.log.push({ type: "launch", ...req });
    this.s.currentService = SERVICES.find((s) => s.tizenAppIds.includes(req.appId))?.id ?? null;
    this.emit();
  }
  async openApp(appId: string, actionType: ActionType, metaTag?: string): Promise<OpenResult> {
    if (this.refuseLaunch) throw new Error("The TV didn't open the app");
    const wasOpen = this.openApps.has(appId);
    this.openApps.add(appId);
    await this.launch({ appId, actionType, ...(metaTag ? { metaTag } : {}) });
    return { method: `ws:${actionType}`, coldStart: !wasOpen };
  }
  async closeApp(appId: string) {
    this.log.push({ type: "close", appId });
    this.openApps.delete(appId);
  }
  async installedApps(): Promise<InstalledApp[]> {
    return SERVICES.map((s) => ({ appId: s.tizenAppIds[0]!, name: s.name }));
  }
  async powerOn() {
    this.log.push({ type: "powerOn" });
    this.s.power = "on";
    this.emit();
  }
  async powerOff() {
    this.log.push({ type: "powerOff" });
    this.s.power = "standby";
    this.emit();
  }
}

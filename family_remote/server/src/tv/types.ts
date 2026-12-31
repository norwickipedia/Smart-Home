import type { InstalledApp } from "./apps.js";

export type PairingState = "unconfigured" | "disconnected" | "connecting" | "waiting_for_approval" | "paired" | "denied";

export interface TvStatus {
  configured: boolean;
  power: "on" | "standby" | "off" | "unknown";
  pairing: PairingState;
  model?: string;
  name?: string;
  currentService?: string | null;
  /** The TV just turned on; commands wait a few seconds so it doesn't re-ask for permission. */
  starting?: boolean;
}

export type ActionType = "DEEP_LINK" | "NATIVE_LAUNCH";

export interface LaunchRequest {
  appId: string;
  actionType: ActionType;
  metaTag?: string;
}

export interface OpenResult {
  /** How the app was opened, e.g. "ws:DEEP_LINK", "rest", or "ws:DEEP_LINK (unverified)". */
  method: string;
  /** true = the app started fresh (profile picker likely); false = it was already open; null = can't tell. */
  coldStart?: boolean | null;
}

export interface TvBackend {
  status(): TvStatus;
  connect(): Promise<void>;
  sendKey(key: string, cmd?: "Click" | "Press" | "Release"): Promise<void>;
  sendText(text: string): Promise<void>;
  moveCursor(dx: number, dy: number): Promise<void>;
  click(): Promise<void>;
  launch(req: LaunchRequest): Promise<void>;
  /** Open an app and confirm it came up, trying other launch methods if the TV ignores the first. Throws if none work. */
  openApp(appId: string, preferred: ActionType, metaTag?: string): Promise<OpenResult>;
  installedApps(): Promise<InstalledApp[] | null>;
  /** Close an app so the next launch starts fresh (on its profile screen). Best effort. */
  closeApp(appId: string): Promise<void>;
  /** True while the TV's own on-screen keyboard is showing, the only time sendText reaches the TV. */
  keyboardOpen(): boolean;
  powerOn(): Promise<void>;
  powerOff(): Promise<void>;
  onStatus(cb: (s: TvStatus) => void): void;
}

/** Remote key names the app may send. Anything else is rejected. */
export const KEY_PATTERN = /^KEY_[A-Z0-9_]{1,24}$/;

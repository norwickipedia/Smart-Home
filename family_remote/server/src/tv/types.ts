import type { InstalledApp } from "./apps.js";

export type PairingState = "unconfigured" | "disconnected" | "connecting" | "waiting_for_approval" | "paired" | "denied";

export interface TvStatus {
  configured: boolean;
  power: "on" | "standby" | "off" | "unknown";
  pairing: PairingState;
  model?: string;
  name?: string;
  currentService?: string | null;
}

export interface LaunchRequest {
  appId: string;
  actionType: "DEEP_LINK" | "NATIVE_LAUNCH";
  metaTag?: string;
}

export interface TvBackend {
  status(): TvStatus;
  connect(): Promise<void>;
  sendKey(key: string, cmd?: "Click" | "Press" | "Release"): Promise<void>;
  sendText(text: string): Promise<void>;
  moveCursor(dx: number, dy: number): Promise<void>;
  click(): Promise<void>;
  launch(req: LaunchRequest): Promise<void>;
  installedApps(): Promise<InstalledApp[] | null>;
  powerOn(): Promise<void>;
  powerOff(): Promise<void>;
  onStatus(cb: (s: TvStatus) => void): void;
}

/** Remote key names the app may send. Anything else is rejected. */
export const KEY_PATTERN = /^KEY_[A-Z0-9_]{1,24}$/;

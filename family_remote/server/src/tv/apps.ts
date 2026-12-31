/**
 * Streaming services the app knows about.
 * - tizenAppIds: known Samsung Tizen app IDs (they differ by TV model year, so several are listed;
 *   the server checks the TV's installed-app list and uses whichever is installed, falling back to a name match).
 * - tmdbProviderIds: TMDB "watch provider" IDs used to filter the catalog.
 * - watchmodeNames: source names as Watchmode reports them (optional deep-link lookup).
 */
export interface StreamingService {
  id: string;
  name: string;
  color: string;
  tizenAppIds: string[];
  tizenNameMatch: RegExp;
  tmdbProviderIds: number[];
  watchmodeNames: string[];
}

export const SERVICES: StreamingService[] = [
  { id: "netflix", name: "Netflix", color: "#E50914", tizenAppIds: ["3201907018807", "11101200001"], tizenNameMatch: /netflix/i, tmdbProviderIds: [8], watchmodeNames: ["Netflix"] },
  { id: "hulu", name: "Hulu", color: "#1CE783", tizenAppIds: ["3201601007625"], tizenNameMatch: /hulu/i, tmdbProviderIds: [15], watchmodeNames: ["Hulu"] },
  { id: "disney", name: "Disney+", color: "#113CCF", tizenAppIds: ["3201901017640", "MCmYXNxgcu.DisneyPlus"], tizenNameMatch: /disney/i, tmdbProviderIds: [337], watchmodeNames: ["Disney+"] },
  { id: "prime", name: "Prime Video", color: "#00A8E1", tizenAppIds: ["3201910019365", "3201512006785", "org.tizen.ignition"], tizenNameMatch: /prime video|amazon/i, tmdbProviderIds: [9, 119], watchmodeNames: ["Prime Video", "Amazon Prime"] },
  { id: "max", name: "Max", color: "#002BE7", tizenAppIds: ["3202301029760", "3201601007230"], tizenNameMatch: /^(hbo )?max$|hbo/i, tmdbProviderIds: [1899, 384], watchmodeNames: ["Max", "HBO MAX"] },
  { id: "appletv", name: "Apple TV+", color: "#555555", tizenAppIds: ["3201807016597"], tizenNameMatch: /apple tv/i, tmdbProviderIds: [350], watchmodeNames: ["AppleTV+", "Apple TV+"] },
  { id: "peacock", name: "Peacock", color: "#F5B700", tizenAppIds: ["3202006020991"], tizenNameMatch: /peacock/i, tmdbProviderIds: [386, 387], watchmodeNames: ["Peacock", "Peacock Premium"] },
  { id: "paramount", name: "Paramount+", color: "#0064FF", tizenAppIds: ["3201710015067"], tizenNameMatch: /paramount/i, tmdbProviderIds: [531, 2303], watchmodeNames: ["Paramount+", "Paramount Plus"] },
  { id: "youtube", name: "YouTube", color: "#FF0000", tizenAppIds: ["111299001912"], tizenNameMatch: /^youtube$/i, tmdbProviderIds: [], watchmodeNames: [] },
];

export function getService(id: string): StreamingService | undefined {
  return SERVICES.find((s) => s.id === id);
}

export function servicesForProviderIds(providerIds: number[], enabled: string[]): StreamingService[] {
  return SERVICES.filter((s) => enabled.includes(s.id) && s.tmdbProviderIds.some((p) => providerIds.includes(p)));
}

export interface InstalledApp {
  appId: string;
  name: string;
  /** Tizen app_type from the TV: 2 = open with DEEP_LINK, 4 = open with NATIVE_LAUNCH. */
  appType?: number;
}

export interface ResolvedApp {
  appId: string;
  appType?: number;
  source: "override" | "installed" | "name" | "default";
}

/**
 * Choose which Tizen app to open for a service:
 * the `tv_app_ids` option first, then a known ID the TV reports as installed, then a name match,
 * then (if the TV didn't give us a list) our best-known default ID.
 */
export function resolveApp(service: StreamingService, installed: InstalledApp[] | null, overrides: Record<string, string> = {}): ResolvedApp | null {
  const override = overrides[service.id];
  if (override) {
    const known = installed?.find((a) => a.appId === override);
    return { appId: override, appType: known?.appType, source: "override" };
  }
  if (!installed || installed.length === 0) return service.tizenAppIds[0] ? { appId: service.tizenAppIds[0], source: "default" } : null;
  const byId = installed.find((a) => service.tizenAppIds.includes(a.appId));
  if (byId) return { appId: byId.appId, appType: byId.appType, source: "installed" };
  const byName = installed.find((a) => service.tizenNameMatch.test(a.name));
  return byName ? { appId: byName.appId, appType: byName.appType, source: "name" } : null;
}

/** Back-compat helper: just the app ID. */
export function resolveAppId(service: StreamingService, installed: InstalledApp[] | null): string | null {
  return resolveApp(service, installed)?.appId ?? null;
}

export function actionTypeFor(appType: number | undefined): "DEEP_LINK" | "NATIVE_LAUNCH" {
  return appType === 4 ? "NATIVE_LAUNCH" : "DEEP_LINK";
}

/** Parse the `tv_app_ids` option: ["hulu=3201601007625", ...] → { hulu: "3201601007625" }. */
export function parseAppOverrides(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of list) {
    const m = /^\s*([a-z]+)\s*=\s*(\S+)\s*$/.exec(item);
    if (m && getService(m[1]!)) out[m[1]!] = m[2]!;
  }
  return out;
}

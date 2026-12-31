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
}

/** Choose the Tizen app ID to launch for a service given what's installed on the TV. */
export function resolveAppId(service: StreamingService, installed: InstalledApp[] | null): string | null {
  if (!installed || installed.length === 0) return service.tizenAppIds[0] ?? null;
  const byId = installed.find((a) => service.tizenAppIds.includes(a.appId));
  if (byId) return byId.appId;
  const byName = installed.find((a) => service.tizenNameMatch.test(a.name));
  return byName?.appId ?? null;
}

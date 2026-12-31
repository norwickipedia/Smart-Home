export interface Entity {
  entity_id: string;
  domain: string;
  name: string;
  state: string;
  area_id: string | null;
  attributes: Record<string, any>;
}
export interface Area {
  area_id: string;
  name: string;
}
export interface TvStatus {
  configured: boolean;
  power: "on" | "standby" | "off" | "unknown";
  pairing: "unconfigured" | "disconnected" | "connecting" | "waiting_for_approval" | "paired" | "denied";
  model?: string;
  name?: string;
  currentService?: string | null;
  starting?: boolean;
}
export interface Service {
  id: string;
  name: string;
  color: string;
}
export interface Title {
  id: number;
  mediaType: "tv" | "movie";
  title: string;
  year: string | null;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  rating: number | null;
  services?: string[];
}
export interface TitleDetails extends Title {
  genres: string[];
  runtime: string | null;
  services: string[];
  certification: string | null;
}
export interface Page {
  page: number;
  totalPages: number;
  results: Title[];
}
export interface Favorite {
  id: number;
  mediaType: "tv" | "movie";
  title: string;
  poster: string | null;
  year: string | null;
  addedBy: string | null;
}
export type Vec3 = [number, number, number];
export interface HouseConfig {
  markers: { entity_id: string; position: Vec3 }[];
  camera: { position: Vec3; target: Vec3 } | null;
  cutaway: number | null;
  rotationY: number;
}
export interface HouseInfo {
  model: { present: boolean; bytes: number; updatedAt: string | null };
  config: HouseConfig;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin" };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json" };
  }
  const res = await fetch(url, init);
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("fr:logged-out"));
    throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T = { ok: true }>(url: string, body?: unknown) => request<T>("POST", url, body ?? {}),
  put: <T>(url: string, body: unknown) => request<T>("PUT", url, body),
  del: <T = { ok: true }>(url: string) => request<T>("DELETE", url),
  upload: <T>(url: string, form: FormData) => request<T>("POST", url, form),
};

export const callService = (entity_id: string, service: string, data?: Record<string, unknown>) =>
  api.post("/api/home/call", { entity_id, service, data });

export const tvKey = (key: string) => api.post("/api/tv/key", { key });

export interface Team {
  name: string;
  short: string;
  abbr: string;
  logo: string | null;
  score: string | null;
  record: string | null;
}
export interface Game {
  id: string;
  league: string;
  leagueName: string;
  start: string;
  state: "pre" | "in" | "post";
  detail: string;
  home: Team;
  away: Team;
  broadcasts: string[];
  watch: { service: string; channel: string; search: string }[];
}
export interface League {
  id: string;
  name: string;
}

/**
 * Type into the TV. If the app draws its own keyboard and an admin set up its layout,
 * the server presses the letters with arrows + OK instead (that takes a few seconds).
 */
export async function typeOnTv(text: string, service?: string | null): Promise<string> {
  const r = await api.post<{ mode: "typed" | "keys"; typed?: string; seconds?: number }>("/api/tv/text", { text, service: service ?? undefined });
  return r.mode === "keys" ? `Picking “${r.typed}” on the TV's keyboard… (about ${r.seconds} s)` : "Typed on TV";
}

export type RoutineInfo = { seconds: number } | { skipped: "already_open" } | null | undefined;
/** What to tell people after opening an app for a specific show/game. */
export function routineMessage(name: string, r: RoutineInfo): string | null {
  if (r && "seconds" in r) return `Opening ${name} and going to Search… (about ${r.seconds} s)`;
  if (r && "skipped" in r) return `${name} was already open — go to its Search screen`;
  return null;
}

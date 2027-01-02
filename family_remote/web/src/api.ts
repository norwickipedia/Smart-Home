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
/** One storey, ordered bottom (basement) to top. */
export interface PlanLevel {
  id: string;
  name: string;
}
export interface PlanRoom {
  id: string;
  level: string;
  name: string;
  /** Outline corners in order, [x, z] in meters. */
  points: [number, number][];
  floor: string;
  /** Open to the floor above (a two-storey foyer or great room): no ceiling or roof over it. */
  openAbove?: boolean;
  /** Outside (a porch or deck): no walls, floor slab, ceiling or roof of its own. */
  outdoor?: boolean;
}
/** door: has a door; doorway: no door, wall above; opening: no door, no wall above. angle = wall direction in degrees. */
export interface PlanDoor {
  id: string;
  level: string;
  x: number;
  z: number;
  w: number;
  angle: number;
  kind: "door" | "doorway" | "opening" | "window";
  /** Windows only: bottom of the window above the floor, and its height (meters). */
  sill?: number;
  height?: number;
  /** Doors only: a sliding glass door or a garage door instead of an ordinary hinged one. */
  style?: "slider" | "garage";
  /** Doors only: the door's colour (hex). Missing: white. */
  color?: string;
  /** Windows only: shutters either side, on the outside, in the house's shutter colour. */
  shutters?: boolean;
}
/** A free-standing straight wall from a to b. height omitted = full ceiling height (lower = half wall). */
export interface PlanWall {
  id: string;
  level: string;
  a: [number, number];
  b: [number, number];
  height?: number;
}
export interface PlanItem {
  id: string;
  level: string;
  type: string;
  x: number;
  z: number;
  w: number;
  d: number;
  rot: number;
  entity_id: string | null;
}
/** A house drawn in the home designer. Meters; x right, z toward the viewer. */
export interface HousePlan {
  version: 2;
  wallHeight: number;
  levels: PlanLevel[];
  rooms: PlanRoom[];
  walls: PlanWall[];
  doors: PlanDoor[];
  items: PlanItem[];
  /** Outside colours (hex). Missing: plain white walls and a grey roof. */
  exterior?: PlanExterior;
}

export interface PlanExterior {
  siding: string;
  trim: string;
  roof: string;
  /** Colour of window shutters (on windows that have them turned on). */
  shutters?: string;
}
export interface HouseInfo {
  model: { present: boolean; bytes: number; updatedAt: string | null };
  config: HouseConfig;
  plan: HousePlan;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown, timeoutMs?: number): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json" };
  }
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if ((err as Error).name === "TimeoutError") throw new ApiError("The TV is taking too long to answer. Try again.", 504);
    throw new ApiError("Couldn't reach Family Remote. Check the Wi-Fi and try again.", 0);
  }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("fr:logged-out"));
    throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T = { ok: true }>(url: string, body?: unknown, timeoutMs?: number) => request<T>("POST", url, body ?? {}, timeoutMs),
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
  return r.mode === "keys" ? `Typing “${r.typed}” on the TV…` : "Typed on TV";
}

/** "Type …" for a show or game: the person has the app's Search screen open; the server spells the title there. */
export async function searchOnTv(service: string, text: string): Promise<string> {
  const r = await api.post<{ mode: "typed" | "keys"; typed?: string; seconds: number }>("/api/tv/search", { service, text });
  return `Searching for “${r.typed ?? text}”…`;
}

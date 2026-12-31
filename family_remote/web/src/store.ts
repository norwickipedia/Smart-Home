import { useSyncExternalStore } from "react";
import { api, type Area, type Entity, type League, type Service, type TvStatus } from "./api";

/** One small app-wide store, kept live by the server's WebSocket. */
interface State {
  entities: Record<string, Entity>;
  areas: Area[];
  haConnected: boolean;
  tv: TvStatus | null;
  services: Service[];
  leagues: League[];
  catalogIsSample: boolean;
  deepLinks: boolean;
  live: boolean;
  favoritesVersion: number;
  houseVersion: number;
  toast: { text: string; kind: "info" | "error"; id: number } | null;
}

let state: State = {
  entities: {},
  areas: [],
  haConnected: false,
  tv: null,
  services: [],
  leagues: [],
  catalogIsSample: false,
  deepLinks: false,
  live: false,
  favoritesVersion: 0,
  houseVersion: 0,
  toast: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => select(state),
  );
}

export const getState = () => state;

let toastTimer: number | undefined;
export function toast(text: string, kind: "info" | "error" = "info") {
  set({ toast: { text, kind, id: Date.now() } });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => set({ toast: null }), kind === "error" ? 4500 : 2500);
}

/** Optimistically show a change before Home Assistant confirms it. */
export function patchEntity(id: string, patch: Partial<Entity>) {
  const e = state.entities[id];
  if (e) set({ entities: { ...state.entities, [id]: { ...e, ...patch, attributes: { ...e.attributes, ...(patch.attributes ?? {}) } } } });
}

export async function loadAll() {
  const [home, cfg] = await Promise.all([
    api.get<{ connected: boolean; areas: Area[]; entities: Entity[] }>("/api/home"),
    api.get<{ services: Service[]; catalogIsSample: boolean; deepLinks: boolean; leagues: League[] }>("/api/config"),
  ]);
  set({
    entities: Object.fromEntries(home.entities.map((e) => [e.entity_id, e])),
    areas: home.areas,
    haConnected: home.connected,
    services: cfg.services,
    leagues: cfg.leagues ?? [],
    catalogIsSample: cfg.catalogIsSample,
    deepLinks: cfg.deepLinks,
  });
}

let ws: WebSocket | null = null;
let retry = 1000;
export function connectLive() {
  if (ws) return;
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`;
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => {
    retry = 1000;
    set({ live: true });
    loadAll().catch(() => {}); // resync anything missed while offline
  };
  sock.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "entity") set({ entities: { ...state.entities, [m.entity.entity_id]: m.entity } });
    else if (m.type === "tv") set({ tv: m.status });
    else if (m.type === "favorites") set({ favoritesVersion: state.favoritesVersion + 1 });
    else if (m.type === "house") set({ houseVersion: state.houseVersion + 1 });
  };
  sock.onclose = () => {
    ws = null;
    set({ live: false });
    setTimeout(connectLive, retry);
    retry = Math.min(retry * 2, 15000);
  };
}

// iOS suspends home-screen apps; reconnect immediately when brought back.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (!ws || ws.readyState > 1)) {
    ws?.close();
    ws = null;
    connectLive();
  }
});

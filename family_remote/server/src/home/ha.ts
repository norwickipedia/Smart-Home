import WebSocket from "ws";
import {
  type Area,
  type Entity,
  type HomeBackend,
  domainOf,
  isUsefulEntity,
  makeEntityFilter,
  slimAttributes,
} from "./entities.js";

const FORECAST_REFRESH_MS = 30 * 60_000;

interface HaState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}
interface RegistryEntity {
  entity_id: string;
  area_id: string | null;
  device_id: string | null;
  hidden_by: string | null;
  disabled_by: string | null;
  entity_category: string | null;
  name: string | null;
}
interface RegistryDevice {
  id: string;
  area_id: string | null;
}

/** http://supervisor/core → ws://supervisor/core/websocket; http://ha.local:8123 → ws://ha.local:8123/api/websocket */
export function haWebSocketUrl(httpUrl: string): string {
  const base = httpUrl.replace(/^http/, "ws").replace(/\/+$/, "");
  return /\/core$/.test(base) ? `${base}/websocket` : `${base}/api/websocket`;
}

/**
 * Home Assistant WebSocket API client.
 * Inside the add-on it uses the Supervisor proxy (ws://supervisor/core/websocket + SUPERVISOR_TOKEN);
 * for development point HA_URL / HA_TOKEN at your HA with a long-lived access token.
 */
const REGISTRY_EVENTS: string[] = ["entity_registry_updated", "device_registry_updated", "area_registry_updated"];

export class HomeAssistant implements HomeBackend {
  private ws?: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private entities = new Map<string, Entity>();
  private areas: Area[] = [];
  private registry = new Map<string, RegistryEntity>();
  private deviceAreas = new Map<string, string | null>();
  private listeners: ((e: Entity) => void)[] = [];
  private allowed: (id: string) => boolean;
  /** Today's high/low per weather entity (HA only gives these through a service call). */
  private forecasts = new Map<string, { high?: number; low?: number }>();
  private forecastTimer?: NodeJS.Timeout;
  private retryMs = 1000;
  connected = false;

  constructor(
    private url: string,
    private token: string,
    allowlist: string[],
  ) {
    this.allowed = makeEntityFilter(allowlist);
  }

  async start(): Promise<void> {
    await new Promise<void>((resolveFirst) => {
      let first = true;
      const done = () => {
        if (first) {
          first = false;
          resolveFirst();
        }
      };
      const connect = () => {
        const ws = new WebSocket(haWebSocketUrl(this.url));
        this.ws = ws;
        ws.on("message", (raw) => this.onMessage(JSON.parse(raw.toString()), done));
        ws.on("close", () => {
          this.connected = false;
          for (const p of this.pending.values()) p.reject(new Error("Home Assistant disconnected"));
          this.pending.clear();
          setTimeout(connect, this.retryMs);
          this.retryMs = Math.min(this.retryMs * 2, 30_000);
          done(); // don't block server startup if HA is down
        });
        ws.on("error", (err) => console.error("[ha] websocket error:", err.message));
      };
      connect();
    });
  }

  private async onMessage(msg: any, ready: () => void) {
    switch (msg.type) {
      case "auth_required":
        this.ws?.send(JSON.stringify({ type: "auth", access_token: this.token }));
        return;
      case "auth_invalid":
        console.error("[ha] authentication failed:", msg.message);
        return;
      case "auth_ok":
        this.connected = true;
        this.retryMs = 1000;
        try {
          await this.loadAll();
          await this.send({ type: "subscribe_events", event_type: "state_changed" });
          // New devices, rooms, and devices moved to another room: re-read the lists so they land in the right room.
          for (const event_type of REGISTRY_EVENTS) await this.send({ type: "subscribe_events", event_type });
          console.log(`[ha] connected, ${this.entities.size} entities visible to the app`);
          void this.refreshForecasts();
          if (!this.forecastTimer) {
            this.forecastTimer = setInterval(() => void this.refreshForecasts(), FORECAST_REFRESH_MS);
            this.forecastTimer.unref();
          }
        } catch (err) {
          console.error("[ha] initial load failed:", err);
        }
        ready();
        return;
      case "result": {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.success) p.resolve(msg.result);
        else p.reject(new Error(msg.error?.message ?? "Home Assistant error"));
        return;
      }
      case "event": {
        const ev = msg.event;
        if (REGISTRY_EVENTS.includes(ev?.event_type)) {
          this.scheduleReload();
          return;
        }
        if (ev?.event_type === "state_changed") {
          const ns: HaState | null = ev.data.new_state;
          if (!ns) {
            this.entities.delete(ev.data.entity_id);
            return;
          }
          const ent = this.toEntity(ns);
          if (!ent) return;
          this.entities.set(ent.entity_id, ent);
          for (const l of this.listeners) l(ent);
        }
        return;
      }
    }
  }

  private send(payload: Record<string, unknown>): Promise<any> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.connected) {
      return Promise.reject(new Error("Home Assistant is not connected"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, ...payload }));
    });
  }

  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  /** Re-read rooms and devices shortly after Home Assistant reports a change (changes often come in bursts). */
  private scheduleReload() {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null;
      this.loadAll()
        .then(() => {
          console.log(`[ha] rooms or devices changed, reloaded: ${this.entities.size} entities`);
          for (const ent of this.entities.values()) for (const l of this.listeners) l(ent);
        })
        .catch((err) => console.warn("[ha] reload after a registry change failed:", (err as Error).message));
    }, 1500);
    this.reloadTimer.unref?.();
  }

  private async loadAll() {
    const [areas, ents, devs, states] = await Promise.all([
      this.send({ type: "config/area_registry/list" }) as Promise<Area[]>,
      this.send({ type: "config/entity_registry/list" }) as Promise<RegistryEntity[]>,
      this.send({ type: "config/device_registry/list" }) as Promise<RegistryDevice[]>,
      this.send({ type: "get_states" }) as Promise<HaState[]>,
    ]);
    this.areas = areas.map((a) => ({ area_id: a.area_id, name: a.name }));
    this.registry = new Map(ents.map((e) => [e.entity_id, e]));
    this.deviceAreas = new Map(devs.map((d) => [d.id, d.area_id]));
    this.entities.clear();
    for (const s of states) {
      const e = this.toEntity(s);
      if (e) this.entities.set(e.entity_id, e);
    }
  }

  private toEntity(s: HaState): Entity | null {
    if (!this.allowed(s.entity_id) || !isUsefulEntity(s.entity_id, s.attributes)) return null;
    const reg = this.registry.get(s.entity_id);
    if (reg && (reg.hidden_by || reg.disabled_by || reg.entity_category)) return null;
    const area = reg?.area_id ?? (reg?.device_id ? this.deviceAreas.get(reg.device_id) ?? null : null);
    return {
      entity_id: s.entity_id,
      domain: domainOf(s.entity_id),
      name: String(s.attributes.friendly_name ?? reg?.name ?? s.entity_id),
      state: s.state,
      area_id: area,
      attributes: slimAttributes(this.withForecast(s.entity_id, s.attributes)),
    };
  }

  private withForecast(entityId: string, attrs: Record<string, unknown>): Record<string, unknown> {
    const f = this.forecasts.get(entityId);
    return f ? { ...attrs, forecast_high: f.high, forecast_low: f.low } : attrs;
  }

  /** Ask HA for today's high/low of each weather entity, then push the updated entities to phones. */
  private async refreshForecasts() {
    const ids = [...this.entities.keys()].filter((id) => domainOf(id) === "weather");
    for (const id of ids) {
      try {
        const r = await this.send({
          type: "call_service",
          domain: "weather",
          service: "get_forecasts",
          service_data: { type: "daily" },
          target: { entity_id: id },
          return_response: true,
        });
        const today = r?.response?.[id]?.forecast?.[0];
        if (!today) continue;
        const num = (v: unknown) => (typeof v === "number" ? v : undefined);
        this.forecasts.set(id, { high: num(today.temperature), low: num(today.templow) });
        const e = this.entities.get(id);
        if (!e) continue;
        const next = { ...e, attributes: { ...e.attributes, ...slimAttributes({ forecast_high: num(today.temperature), forecast_low: num(today.templow) }) } };
        this.entities.set(id, next);
        for (const l of this.listeners) l(next);
      } catch {
        // Some weather services have no daily forecast; the app just leaves out high/low.
      }
    }
  }

  async getHistory(entityId: string, hours: number): Promise<{ t: number; v: number }[]> {
    if (!this.entities.has(entityId)) throw new Error(`Unknown entity ${entityId}`);
    const r = await this.send({
      type: "history/history_during_period",
      start_time: new Date(Date.now() - hours * 3_600_000).toISOString(),
      entity_ids: [entityId],
      minimal_response: true,
      no_attributes: true,
      significant_changes_only: false,
    });
    const rows: { s: string; lu: number }[] = r?.[entityId] ?? [];
    return rows
      .map((row) => ({ t: Math.round(row.lu * 1000), v: Number(row.s) }))
      .filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t));
  }

  getEntities(): Entity[] {
    return [...this.entities.values()];
  }
  getAreas(): Area[] {
    return this.areas;
  }
  onChange(cb: (e: Entity) => void) {
    this.listeners.push(cb);
  }

  async callService(domain: string, service: string, entityId: string, data: Record<string, unknown>) {
    if (!this.entities.has(entityId)) throw new Error(`Unknown entity ${entityId}`);
    await this.send({ type: "call_service", domain, service, service_data: data, target: { entity_id: entityId } });
  }
}

import WebSocket from "ws";
import {
  type Area,
  type Entity,
  type HomeBackend,
  domainOf,
  makeEntityFilter,
  slimAttributes,
} from "./entities.js";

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
          console.log(`[ha] connected, ${this.entities.size} entities visible to the app`);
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
    if (!this.allowed(s.entity_id)) return null;
    const reg = this.registry.get(s.entity_id);
    if (reg && (reg.hidden_by || reg.disabled_by || reg.entity_category)) return null;
    const area = reg?.area_id ?? (reg?.device_id ? this.deviceAreas.get(reg.device_id) ?? null : null);
    return {
      entity_id: s.entity_id,
      domain: domainOf(s.entity_id),
      name: String(s.attributes.friendly_name ?? reg?.name ?? s.entity_id),
      state: s.state,
      area_id: area,
      attributes: slimAttributes(s.attributes),
    };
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

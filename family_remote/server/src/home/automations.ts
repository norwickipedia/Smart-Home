import { randomUUID } from "node:crypto";
import { JsonStore } from "../store.js";
import type { Entity, HomeBackend } from "./entities.js";

/** One scheduled time: "at 17:00, turn the devices on". */
export interface AutomationTime {
  /** 24-hour "HH:MM", local time on the Pi. */
  at: string;
  action: "on" | "off";
}

export interface Automation {
  id: string;
  name: string;
  entity_ids: string[];
  times: AutomationTime[];
  /** Off: the times are skipped (Run now still works). */
  enabled: boolean;
}

export class AutomationError extends Error {}

/** Devices an automation can switch on and off. */
export const SWITCHABLE = ["light", "switch", "fan", "input_boolean", "media_player"];
const domainOf = (id: string) => id.split(".")[0] ?? "";

/** Check and tidy what the app sent. Throws AutomationError with a plain message. */
export function validateAutomation(body: unknown, id: string): Automation {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = String(b.name ?? "").trim().slice(0, 60);
  if (!name) throw new AutomationError("Give the automation a name");
  const ids = Array.isArray(b.entity_ids) ? [...new Set(b.entity_ids.map(String))] : [];
  if (ids.length === 0) throw new AutomationError("Pick at least one device");
  if (ids.length > 50) throw new AutomationError("That's too many devices for one automation");
  for (const e of ids) if (!SWITCHABLE.includes(domainOf(e))) throw new AutomationError(`${e} can't be switched on and off`);
  const raw = Array.isArray(b.times) ? b.times : [];
  if (raw.length > 12) throw new AutomationError("That's too many times for one automation");
  const times: AutomationTime[] = raw.map((t) => {
    const at = String((t as Record<string, unknown>)?.at ?? "");
    const m = /^(\d{1,2}):(\d{2})$/.exec(at);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new AutomationError("A time doesn't look right");
    const action = (t as Record<string, unknown>)?.action === "off" ? "off" : "on";
    return { at: `${m[1]!.padStart(2, "0")}:${m[2]}`, action };
  });
  times.sort((x, y) => x.at.localeCompare(y.at));
  return { id, name, entity_ids: ids, times, enabled: b.enabled !== false };
}

const isOn = (e: Entity | undefined) => Boolean(e && (e.domain === "media_player" ? !["off", "standby", "unavailable"].includes(e.state) : e.state === "on"));

/**
 * The family's automations, kept in the add-on's /data and run by the add-on itself: it checks the
 * clock every 20 seconds and switches the devices at each time, every day.
 */
export class Automations {
  private store: JsonStore<Automation[]>;
  private fired = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    dataDir: string,
    private home: HomeBackend,
  ) {
    this.store = new JsonStore<Automation[]>(dataDir, "automations.json", []);
  }

  list(): Automation[] {
    return this.store.get();
  }

  create(body: unknown): Automation {
    const a = validateAutomation(body, randomUUID().slice(0, 8));
    this.store.set([...this.store.get(), a]);
    return a;
  }

  update(id: string, body: unknown): Automation {
    if (!this.store.get().some((a) => a.id === id)) throw new AutomationError("That automation is gone");
    const a = validateAutomation(body, id);
    this.store.set(this.store.get().map((x) => (x.id === id ? a : x)));
    return a;
  }

  remove(id: string): void {
    this.store.set(this.store.get().filter((a) => a.id !== id));
  }

  /** Whether any of its devices is on right now. */
  isOn(a: Automation): boolean {
    const byId = new Map(this.home.getEntities().map((e) => [e.entity_id, e]));
    return a.entity_ids.some((id) => isOn(byId.get(id)));
  }

  /** "Run now": flip the devices. If any is on, turn them all off; otherwise turn them all on. */
  async runNow(id: string): Promise<"on" | "off"> {
    const a = this.store.get().find((x) => x.id === id);
    if (!a) throw new AutomationError("That automation is gone");
    const action = this.isOn(a) ? "off" : "on";
    await this.switch(a, action);
    return action;
  }

  /** Check the clock: run every time that matches this minute, once. */
  async tick(now = new Date()): Promise<void> {
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const day = now.toDateString();
    for (const a of this.store.get()) {
      if (!a.enabled) continue;
      for (const t of a.times) {
        if (t.at !== hhmm) continue;
        const key = `${a.id}|${t.at}|${day}`;
        if (this.fired.has(key)) continue;
        this.fired.add(key);
        console.log(`[auto] ${a.name}: turning ${t.action} at ${t.at}`);
        await this.switch(a, t.action).catch((e) => console.warn(`[auto] ${a.name} failed: ${(e as Error).message}`));
      }
    }
    if (this.fired.size > 500) this.fired = new Set([...this.fired].filter((k) => k.endsWith(day)));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 20_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async switch(a: Automation, action: "on" | "off"): Promise<void> {
    const known = new Set(this.home.getEntities().map((e) => e.entity_id));
    const errors: string[] = [];
    for (const id of a.entity_ids) {
      if (!known.has(id)) continue; // removed from Home Assistant, or not shared with the app
      try {
        await this.home.callService(domainOf(id), action === "on" ? "turn_on" : "turn_off", id, {});
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (errors.length) throw new Error(errors[0]);
  }
}

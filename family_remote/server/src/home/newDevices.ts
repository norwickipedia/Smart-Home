import { JsonStore } from "../store.js";
import type { Entity } from "./entities.js";

interface Saved {
  /** Every device seen so far (null until Home Assistant first reports its devices). */
  known: string[] | null;
  /** Devices that showed up after that, newest last, until they're placed in the 3D design or dismissed. */
  fresh: { entity_id: string; at: string }[];
}

export interface NewDevice {
  entity_id: string;
  name: string;
  domain: string;
  area_id: string | null;
  at: string;
}

/** Things you'd place in a house: not readings, weather, scenes or scripts. */
const isPlaceable = (e: Entity) => !["sensor", "weather", "scene", "script"].includes(e.domain);

/**
 * Notices devices added to Home Assistant after the add-on first saw it, so the 3D view can say
 * "A new smart plug was added. Add it to your 3D view."
 */
export class NewDevices {
  private store: JsonStore<Saved>;

  constructor(dataDir: string) {
    this.store = new JsonStore<Saved>(dataDir, "new-devices.json", { known: null, fresh: [] });
  }

  /** Compare Home Assistant's current devices with the ones seen before. */
  update(entities: Entity[], now = new Date()): void {
    const devices = entities.filter(isPlaceable);
    if (devices.length === 0) return; // not connected yet, or nothing shared: don't treat that as "all removed"
    const saved = this.store.get();
    if (saved.known === null) {
      this.store.set({ known: devices.map((e) => e.entity_id), fresh: [] });
      return;
    }
    const known = new Set(saved.known);
    const added = devices.filter((e) => !known.has(e.entity_id));
    if (added.length === 0) return;
    this.store.set({
      known: [...saved.known, ...added.map((e) => e.entity_id)],
      fresh: [...saved.fresh, ...added.map((e) => ({ entity_id: e.entity_id, at: now.toISOString() }))],
    });
  }

  /** New devices that still exist and aren't placed in the 3D design yet. */
  list(entities: Entity[], placed: Set<string>): NewDevice[] {
    const byId = new Map(entities.map((e) => [e.entity_id, e]));
    return this.store
      .get()
      .fresh.filter((f) => byId.has(f.entity_id) && !placed.has(f.entity_id))
      .map((f) => {
        const e = byId.get(f.entity_id)!;
        return { entity_id: e.entity_id, name: e.name, domain: e.domain, area_id: e.area_id, at: f.at };
      });
  }

  /** Stop mentioning one device (or all of them, with no id). Placed devices drop off by themselves. */
  dismiss(entityId?: string): void {
    const saved = this.store.get();
    this.store.set({ ...saved, fresh: entityId ? saved.fresh.filter((f) => f.entity_id !== entityId) : [] });
  }
}

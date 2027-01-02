import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "../App";
import { api, type Entity } from "../api";
import { Icon, iconForEntity } from "../components/Icon";
import { PinScreen } from "../components/PinScreen";
import { Sheet } from "../components/Sheet";
import { isOn } from "../devices";
import { toast, useStore } from "../store";

interface AutoTime {
  at: string; // 24-hour "HH:MM"
  action: "on" | "off";
}
interface Automation {
  id: string;
  name: string;
  entity_ids: string[];
  times: AutoTime[];
  enabled: boolean;
}
type Draft = Omit<Automation, "id"> & { id?: string };

/** Devices an automation can switch on and off (the server allows the same list). */
const SWITCHABLE = ["light", "switch", "fan", "input_boolean", "media_player"];

/** "17:30" → "5:30 PM" */
export function timeLabel(at: string): string {
  const [h, m] = at.split(":").map(Number) as [number, number];
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function AutomationsTab({ session, onSessionChange }: { session: Session; onSessionChange: () => void }) {
  const entities = useStore((s) => s.entities);
  const [list, setList] = useState<Automation[] | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [unlock, setUnlock] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ automations: Automation[] }>("/api/automations")
      .then((r) => setList(r.automations))
      .catch((e) => toast((e as Error).message, "error"));
  }, []);
  useEffect(load, [load]);

  const create = () => {
    if (!session.admin) return setUnlock(true);
    setEditing({ name: "", entity_ids: [], times: [{ at: "17:00", action: "on" }, { at: "22:00", action: "off" }], enabled: true });
  };

  const run = async (a: Automation) => {
    try {
      const r = await api.post<{ turned: "on" | "off" }>(`/api/automations/${a.id}/run`, {});
      toast(`${a.name}: turned ${r.turned}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="automations">
      <header className="page-head">
        <h1>Automations</h1>
      </header>

      <button className="btn create-automation wide" onClick={create}>
        <Icon name="plus" size={22} /> Create automation
      </button>

      {list === null ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="empty">No automations yet. Make one to switch devices on and off at set times, like the lamps on at 5 PM and off at 10 PM.</p>
      ) : (
        <div className="automation-list">
          {list.map((a) => {
            const devices = a.entity_ids.map((id) => entities[id]).filter((e): e is Entity => Boolean(e));
            const anyOn = devices.some(isOn);
            return (
              <div key={a.id} className={`automation-card ${a.enabled ? "" : "paused"}`}>
                <button className="automation-run" onClick={() => run(a)} aria-label={`${a.name}: turn ${anyOn ? "off" : "on"} now`}>
                  <span className={`run-icon ${anyOn ? "on" : ""}`}>
                    <Icon name="play" size={20} />
                  </span>
                  <span className="grow">
                    <strong>{a.name}</strong>
                    <small className="muted">
                      {a.times.length ? a.times.map((t) => `${t.action === "on" ? "On" : "Off"} at ${timeLabel(t.at)}`).join(" · ") : "No set times"}
                      {!a.enabled && " · paused"}
                    </small>
                    <small className="muted">
                      {devices.length} device{devices.length === 1 ? "" : "s"} · {anyOn ? "on now, tap to turn off" : "off now, tap to turn on"}
                    </small>
                  </span>
                </button>
                <button className="chip" onClick={() => (session.admin ? setEditing(a) : setUnlock(true))}>
                  <Icon name="edit" size={16} /> Edit
                </button>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <AutomationEditor
          draft={editing}
          entities={entities}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      <Sheet open={unlock} onClose={() => setUnlock(false)}>
        <PinScreen
          admin
          title="Automations"
          subtitle="Enter the admin PIN to make or change automations"
          onDone={() => {
            setUnlock(false);
            onSessionChange();
          }}
        />
      </Sheet>
    </div>
  );
}

function AutomationEditor({ draft, entities, onClose, onSaved }: { draft: Draft; entities: Record<string, Entity>; onClose: () => void; onSaved: () => void }) {
  const areas = useStore((s) => s.areas);
  const [d, setD] = useState<Draft>(draft);
  const [busy, setBusy] = useState(false);

  // Switchable devices, grouped by their Home Assistant room.
  const groups = useMemo(() => {
    const names = new Map(areas.map((a) => [a.area_id, a.name]));
    const devices = Object.values(entities)
      .filter((e) => SWITCHABLE.includes(e.domain))
      .sort((a, b) => a.name.localeCompare(b.name));
    const out = new Map<string, Entity[]>();
    for (const e of devices) {
      const room = (e.area_id && names.get(e.area_id)) || "Other";
      out.set(room, [...(out.get(room) ?? []), e]);
    }
    return [...out.entries()].sort(([a], [b]) => (a === "Other" ? 1 : b === "Other" ? -1 : a.localeCompare(b)));
  }, [entities, areas]);

  const toggleDevice = (id: string) => setD({ ...d, entity_ids: d.entity_ids.includes(id) ? d.entity_ids.filter((x) => x !== id) : [...d.entity_ids, id] });
  const setTime = (i: number, t: AutoTime) => setD({ ...d, times: d.times.map((x, j) => (j === i ? t : x)) });

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: d.name, entity_ids: d.entity_ids, times: d.times, enabled: d.enabled };
      if (d.id) await api.put(`/api/automations/${d.id}`, body);
      else await api.post("/api/automations", body);
      toast(`Saved “${d.name.trim()}”`);
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!d.id || !confirm(`Delete “${d.name}”?`)) return;
    try {
      await api.del(`/api/automations/${d.id}`);
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <Sheet open onClose={onClose} className="automation-sheet">
      <h2 className="sheet-title">{d.id ? "Edit automation" : "New automation"}</h2>

      <label className="field">
        <span>Name</span>
        <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Evening lamps" maxLength={60} />
      </label>

      <h3 className="auto-heading">Devices</h3>
      {groups.length === 0 && <p className="muted small">No devices that switch on and off yet.</p>}
      {groups.map(([room, list]) => (
        <div key={room} className="device-group">
          <p className="muted small">{room}</p>
          <div className="chips wrap">
            {list.map((e) => {
              const picked = d.entity_ids.includes(e.entity_id);
              return (
                <button key={e.entity_id} className={`chip ${picked ? "active" : ""}`} onClick={() => toggleDevice(e.entity_id)} aria-pressed={picked}>
                  <Icon name={picked ? "check" : iconForEntity(e.domain, e.state)} size={16} /> {e.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <h3 className="auto-heading">Times (every day)</h3>
      {d.times.map((t, i) => (
        <TimeRow key={i} value={t} onChange={(v) => setTime(i, v)} onRemove={() => setD({ ...d, times: d.times.filter((_, j) => j !== i) })} />
      ))}
      {d.times.length < 12 && (
        <button className="chip" onClick={() => setD({ ...d, times: [...d.times, { at: "12:00", action: d.times.at(-1)?.action === "on" ? "off" : "on" }] })}>
          <Icon name="plus" size={16} /> Add a time
        </button>
      )}

      <label className="field">
        <span>Run at these times</span>
        <div className="segmented">
          <button className={d.enabled ? "active" : ""} onClick={() => setD({ ...d, enabled: true })}>
            On
          </button>
          <button className={!d.enabled ? "active" : ""} onClick={() => setD({ ...d, enabled: false })}>
            Paused
          </button>
        </div>
      </label>

      <button className="btn primary wide" disabled={busy} onClick={save}>
        {busy ? "Saving…" : "Save"}
      </button>
      {d.id && (
        <button className="btn wide danger-btn" onClick={remove}>
          Delete automation
        </button>
      )}
    </Sheet>
  );
}

/** One time: a slider for the time (5-minute steps), AM/PM, and whether it turns the devices on or off. */
function TimeRow({ value, onChange, onRemove }: { value: AutoTime; onChange: (t: AutoTime) => void; onRemove: () => void }) {
  const [h, m] = value.at.split(":").map(Number) as [number, number];
  const pm = h >= 12;
  const step = (h % 12) * 12 + Math.round(m / 5); // 0 = 12:00, 143 = 11:55
  const make = (s: number, isPm: boolean) => {
    const hour = Math.floor(s / 12) + (isPm ? 12 : 0);
    const minute = Math.min(55, (s % 12) * 5);
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  };
  return (
    <div className="time-row">
      <div className="row gap">
        <strong className="time-big grow">{timeLabel(value.at)}</strong>
        <div className="segmented">
          <button className={!pm ? "active" : ""} onClick={() => onChange({ ...value, at: make(step, false) })}>
            AM
          </button>
          <button className={pm ? "active" : ""} onClick={() => onChange({ ...value, at: make(step, true) })}>
            PM
          </button>
        </div>
        <button className="link" onClick={onRemove} aria-label="Remove this time">
          <Icon name="x" size={18} />
        </button>
      </div>
      <input type="range" min={0} max={143} step={1} value={step} onChange={(e) => onChange({ ...value, at: make(Number(e.target.value), pm) })} aria-label="Time" />
      <div className="segmented">
        <button className={value.action === "on" ? "active" : ""} onClick={() => onChange({ ...value, action: "on" })}>
          Turn on
        </button>
        <button className={value.action === "off" ? "active" : ""} onClick={() => onChange({ ...value, action: "off" })}>
          Turn off
        </button>
      </div>
    </div>
  );
}

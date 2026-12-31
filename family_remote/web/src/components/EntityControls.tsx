import { useEffect, useRef, useState } from "react";
import { callService, type Entity } from "../api";
import { confirmText, fillLevel, isOn, isToggleable, primaryAction, stateLabel } from "../devices";
import { patchEntity, toast, useStore } from "../store";
import { Icon, iconForEntity } from "./Icon";
import { Sheet } from "./Sheet";

/** A tappable device tile: tap = toggle/run, long-press or ⋯ = details. */
export function EntityCard({ entity, onDetails }: { entity: Entity; onDetails: (e: Entity) => void }) {
  const on = isOn(entity);
  const [confirming, setConfirming] = useState(false);
  const longPress = useLongPress(() => onDetails(entity));

  const tap = async () => {
    const r = await primaryAction(entity);
    if (r === "confirm") setConfirming(true);
    if (r === "details") onDetails(entity);
  };

  return (
    <>
      <button
        className={`tile ${on ? "on" : ""} ${entity.domain} ${entity.state === "unavailable" ? "unavailable" : ""}`}
        style={{ "--level": `${fillLevel(entity)}%` } as React.CSSProperties}
        onClick={() => !longPress.fired.current && tap()}
        {...longPress.handlers}
      >
        <span className="tile-icon">
          <Icon name={iconForEntity(entity.domain, entity.state, entity.attributes.device_class)} />
        </span>
        <span className="tile-name">{entity.name}</span>
        <span className="tile-state">{stateLabel(entity)}</span>
      </button>
      <ConfirmSheet entity={entity} open={confirming} onClose={() => setConfirming(false)} />
    </>
  );
}

export function ConfirmSheet({ entity, open, onClose }: { entity: Entity; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <h2 className="sheet-title">{confirmText(entity)}</h2>
      <div className="row gap">
        <button className="btn grow" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn primary grow"
          onClick={async () => {
            onClose();
            await primaryAction(entity, { confirmed: true });
          }}
        >
          Yes
        </button>
      </div>
    </Sheet>
  );
}

/** Detail sheet with sliders etc. Reads the live entity so it updates while open. */
export function EntitySheet({ entityId, onClose }: { entityId: string | null; onClose: () => void }) {
  const entity = useStore((s) => (entityId ? s.entities[entityId] : undefined));
  if (!entity) return null;
  return (
    <Sheet open onClose={onClose}>
      <div className="sheet-head">
        <span className={`tile-icon big ${isOn(entity) ? "on" : ""}`}>
          <Icon name={iconForEntity(entity.domain, entity.state, entity.attributes.device_class)} size={30} />
        </span>
        <div>
          <h2 className="sheet-title">{entity.name}</h2>
          <p className="muted">{stateLabel(entity)}</p>
        </div>
      </div>
      <Controls entity={entity} />
    </Sheet>
  );
}

function Controls({ entity: e }: { entity: Entity }) {
  const run = (service: string, data?: Record<string, unknown>) => callService(e.entity_id, service, data).catch((err) => toast(err.message, "error"));
  const [confirming, setConfirming] = useState(false);

  if (e.domain === "light") {
    const dimmable = (e.attributes.supported_color_modes ?? []).some((m: string) => m !== "onoff");
    const pct = e.state === "on" ? Math.round(((e.attributes.brightness ?? 255) / 255) * 100) : 0;
    return (
      <div className="controls">
        {dimmable && (
          <DebouncedSlider
            value={pct}
            min={0}
            max={100}
            label="Brightness"
            format={(v) => `${v}%`}
            onChange={(v) => {
              patchEntity(e.entity_id, { state: v > 0 ? "on" : "off", attributes: { brightness: (v / 100) * 255 } });
              return v === 0 ? run("turn_off") : run("turn_on", { brightness_pct: v });
            }}
          />
        )}
        <PowerRow e={e} run={run} />
      </div>
    );
  }
  if (e.domain === "fan") {
    return (
      <div className="controls">
        <DebouncedSlider value={e.state === "on" ? e.attributes.percentage ?? 100 : 0} min={0} max={100} label="Speed" format={(v) => `${v}%`} onChange={(v) => run("set_percentage", { percentage: v })} />
        <PowerRow e={e} run={run} />
      </div>
    );
  }
  if (e.domain === "climate") {
    const step = e.attributes.target_temp_step ?? 1;
    const t = Number(e.attributes.temperature ?? 70);
    const u = e.attributes.unit_of_measurement ?? "°";
    return (
      <div className="controls">
        <div className="thermo">
          <button className="round" onClick={() => run("set_temperature", { temperature: t - step })} aria-label="Cooler">
            <Icon name="down" />
          </button>
          <div className="thermo-value">
            {t}
            <small>{u}</small>
          </div>
          <button className="round" onClick={() => run("set_temperature", { temperature: t + step })} aria-label="Warmer">
            <Icon name="up" />
          </button>
        </div>
        <div className="chips">
          {(e.attributes.hvac_modes ?? []).map((m: string) => (
            <button key={m} className={`chip ${e.state === m ? "active" : ""}`} onClick={() => run("set_hvac_mode", { hvac_mode: m })}>
              {m.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (e.domain === "cover") {
    return (
      <div className="controls row gap">
        <button className="btn grow" onClick={() => run("open_cover")}>
          Open
        </button>
        <button className="btn grow" onClick={() => run("stop_cover")}>
          Stop
        </button>
        <button className="btn grow" onClick={() => run("close_cover")}>
          Close
        </button>
      </div>
    );
  }
  if (e.domain === "lock") {
    return (
      <div className="controls">
        <button className="btn primary wide" onClick={() => setConfirming(true)}>
          {e.state === "locked" ? "Unlock" : "Lock"}
        </button>
        <ConfirmSheet entity={e} open={confirming} onClose={() => setConfirming(false)} />
      </div>
    );
  }
  if (isToggleable(e)) return <div className="controls"><PowerRow e={e} run={run} /></div>;
  return (
    <div className="controls">
      <button className="btn primary wide" onClick={() => primaryAction(e)}>
        Run
      </button>
    </div>
  );
}

function PowerRow({ e, run }: { e: Entity; run: (s: string) => unknown }) {
  return (
    <div className="row gap">
      <button className={`btn grow ${!isOn(e) ? "selected" : ""}`} onClick={() => run("turn_off")}>
        Off
      </button>
      <button className={`btn grow ${isOn(e) ? "selected" : ""}`} onClick={() => run("turn_on")}>
        On
      </button>
    </div>
  );
}

/** Slider that sends at most a few updates per second while dragging. */
function DebouncedSlider({ value, min, max, label, format, onChange }: { value: number; min: number; max: number; label: string; format: (v: number) => string; onChange: (v: number) => unknown }) {
  const [local, setLocal] = useState(value);
  const dragging = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!dragging.current) setLocal(value);
  }, [value]);
  const send = (v: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(v), 250);
  };
  return (
    <label className="slider">
      <span className="row between">
        <span>{label}</span>
        <span className="muted">{format(local)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={local}
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={() => (dragging.current = false)}
        onChange={(ev) => {
          const v = Number(ev.target.value);
          setLocal(v);
          send(v);
        }}
      />
    </label>
  );
}

export function useLongPress(cb: () => void, ms = 450) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const start = () => {
    fired.current = false;
    timer.current = window.setTimeout(() => {
      fired.current = true;
      cb();
    }, ms);
  };
  const cancel = () => clearTimeout(timer.current);
  return {
    fired,
    handlers: {
      onPointerDown: start,
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: (ev: React.MouseEvent) => ev.preventDefault(),
    },
  };
}

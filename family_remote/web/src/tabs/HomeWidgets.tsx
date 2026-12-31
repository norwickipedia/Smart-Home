import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Entity } from "../api";
import { formatReading } from "../devices";
import { Icon, iconForEntity, iconForSensor, iconForWeather } from "../components/Icon";
import { useLongPress } from "../components/EntityControls";

/* ---------- header: who's using it + today's weather ---------- */

export function HomeHeader({ name, weather }: { name: string | null; weather: Entity | undefined }) {
  const initials = (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <header className="home-head">
      <div className="who">
        <span className="avatar">{initials || <Icon name="home" size={26} />}</span>
        <div>
          <div className="eyebrow">Family Remote</div>
          <div className="who-name">{name ? `Hi, ${name}` : "Home"}</div>
        </div>
      </div>
      {weather && <WeatherBadge weather={weather} />}
    </header>
  );
}

function WeatherBadge({ weather: w }: { weather: Entity }) {
  const t = w.attributes.temperature;
  const hi = w.attributes.forecast_high;
  const lo = w.attributes.forecast_low;
  const label = w.state.replace(/-/g, " ").replace("partlycloudy", "partly cloudy");
  return (
    <div className="weather" aria-label={`${label}, ${t} degrees`}>
      <div className="weather-now">
        {t != null && <span className="weather-temp">{Math.round(Number(t))}°</span>}
        <Icon name={iconForWeather(w.state)} size={34} className="weather-icon" />
      </div>
      {(hi != null || lo != null) && (
        <div className="weather-range">
          {hi != null && <span>H {Math.round(Number(hi))}°</span>}
          {hi != null && lo != null && <span className="sep" />}
          {lo != null && <span>L {Math.round(Number(lo))}°</span>}
        </div>
      )}
    </div>
  );
}

/* ---------- room tabs ---------- */

export interface RoomTab {
  id: string;
  name: string;
  icon: string;
}

export function RoomTabs({ rooms, selected, onSelect, view, onToggleView }: { rooms: RoomTab[]; selected: string; onSelect: (id: string) => void; view: "3d" | "list"; onToggleView: () => void }) {
  const active = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  return (
    <div className="room-bar">
      <div className="room-tabs" role="tablist">
        {rooms.map((r) => {
          const on = view === "list" && r.id === selected;
          return (
            <button key={r.id} ref={on ? active : undefined} role="tab" aria-selected={on} className={`room-tab ${on ? "active" : ""}`} onClick={() => onSelect(r.id)}>
              <Icon name={r.icon} size={18} />
              {r.name}
            </button>
          );
        })}
      </div>
      <button className={`view-toggle ${view === "3d" ? "active" : ""}`} onClick={onToggleView} aria-label={view === "3d" ? "Show list" : "Show 3D house"}>
        <Icon name={view === "3d" ? "list" : "cube"} size={20} />
      </button>
    </div>
  );
}

/* ---------- sensor readings ---------- */

export function SensorPills({ sensors }: { sensors: Entity[] }) {
  if (sensors.length === 0) return null;
  return (
    <div className="pill-row">
      {sensors.map((s) => (
        <div key={s.entity_id} className="pill" title={s.name}>
          <Icon name={iconForSensor(s.attributes.device_class)} size={20} />
          <span className="pill-value">{s.state === "unavailable" ? "—" : formatReading(s.state)}</span>
          <span className="pill-unit">{s.attributes.unit_of_measurement ?? ""}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- thermostat card ---------- */

export function ClimateCard({ entity: e, onDetails }: { entity: Entity; onDetails: (e: Entity) => void }) {
  const longPress = useLongPress(() => onDetails(e));
  const unit = String(e.attributes.unit_of_measurement ?? "°").replace(/^°?/, "°");
  const target = e.attributes.temperature;
  const current = e.attributes.current_temperature;
  const shown = target ?? current;
  const action = e.attributes.hvac_action as string | undefined;
  const status =
    e.state === "unavailable"
      ? "Offline"
      : e.state === "off"
        ? "Off"
        : action === "heating"
          ? "Heating"
          : action === "cooling"
            ? "Cooling"
            : e.state === "heat"
              ? "Heat"
              : e.state === "cool"
                ? "Cool"
                : e.state === "heat_cool" || e.state === "auto"
                  ? "Auto"
                  : e.state.charAt(0).toUpperCase() + e.state.slice(1).replace(/_/g, " ");
  return (
    <button className={`climate-card ${e.state} ${e.state === "unavailable" ? "unavailable" : ""}`} onClick={() => !longPress.fired.current && onDetails(e)} {...longPress.handlers}>
      <span className="tile-icon">
        <Icon name={iconForEntity("climate", e.state)} />
      </span>
      <span className="climate-text">
        <span className="tile-name">{e.name}</span>
        <span className="tile-state">
          {status}
          {current != null && target != null ? ` · now ${formatReading(String(current))}°` : ""}
        </span>
      </span>
      {shown != null && (
        <span className="big-temp">
          {formatReading(String(shown))}
          <small>{unit}</small>
        </span>
      )}
    </button>
  );
}

/* ---------- 24-hour temperature graph ---------- */

interface Point {
  t: number;
  v: number;
}

const W = 160;
const H = 64;

export function TempGraph({ sensor }: { sensor: Entity }) {
  const [points, setPoints] = useState<Point[] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stop = false;
    const load = () =>
      api
        .get<{ points: Point[] }>(`/api/home/history/${encodeURIComponent(sensor.entity_id)}?hours=24`)
        .then((r) => !stop && setPoints(r.points))
        .catch(() => !stop && setPoints([]));
    load();
    const id = window.setInterval(load, 10 * 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [sensor.entity_id]);

  // Keep the line's right end on the live reading between refreshes.
  const data = useMemo(() => {
    const now = Number(sensor.state);
    const base = points ?? [];
    if (!Number.isFinite(now)) return base;
    return [...base, { t: Date.now(), v: now }];
  }, [points, sensor.state]);

  const geo = useMemo(() => {
    if (data.length < 2) return null;
    const t0 = data[0]!.t;
    const t1 = data[data.length - 1]!.t;
    let lo = Math.min(...data.map((p) => p.v));
    let hi = Math.max(...data.map((p) => p.v));
    if (hi - lo < 2) {
      const mid = (hi + lo) / 2;
      lo = mid - 1;
      hi = mid + 1;
    }
    const pad = (hi - lo) * 0.15;
    const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    // The line sits in the lower part of the card, under the big number.
    const y = (v: number) => H - 4 - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * (H * 0.5);
    const xy = data.map((p) => [x(p.t), y(p.v)] as const);
    return { xy, line: smoothPath(xy) };
  }, [data]);

  const unit = String(sensor.attributes.unit_of_measurement ?? "°");
  const shown = hover != null ? data[hover] : undefined;

  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !geo) return;
    const fx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    geo.xy.forEach(([px], i) => {
      if (Math.abs(px - fx) < Math.abs(geo.xy[best]![0] - fx)) best = i;
    });
    setHover(best);
  };

  return (
    <div
      className="graph-card"
      ref={box}
      onPointerDown={(ev) => pick(ev.clientX)}
      onPointerMove={(ev) => (ev.pointerType === "mouse" || ev.buttons) && pick(ev.clientX)}
      onPointerLeave={() => setHover(null)}
      onPointerUp={(ev) => ev.pointerType !== "mouse" && setHover(null)}
      aria-label={`${sensor.name}: ${formatReading(sensor.state)} ${unit}, last 24 hours`}
    >
      <div className="graph-value">
        {shown ? formatReading(String(shown.v)) : formatReading(sensor.state)}
        <small>{unit}</small>
      </div>
      <div className="graph-caption">{shown ? timeLabel(shown.t) : "Last 24 hours"}</div>
      {geo && (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="graph-svg" aria-hidden>
          <defs>
            <linearGradient id="graphFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5b9dff" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#5b9dff" stopOpacity="0.05" />
            </linearGradient>
          </defs>
          <path d={`${geo.line} L${W},${H} L0,${H} Z`} fill="url(#graphFill)" />
          <path d={geo.line} fill="none" stroke="#5b9dff" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
      {geo && hover != null && (
        <>
          <span className="graph-cursor" style={{ left: `${(geo.xy[hover]![0] / W) * 100}%` }} />
          <span className="graph-dot" style={{ left: `${(geo.xy[hover]![0] / W) * 100}%`, top: `${(geo.xy[hover]![1] / H) * 100}%` }} />
        </>
      )}
      {points && data.length < 2 && <div className="graph-empty">No history yet</div>}
    </div>
  );
}

/** Smooth line through the points (Catmull-Rom turned into curves), so it looks like the example. */
function smoothPath(p: readonly (readonly [number, number])[]): string {
  let d = `M${p[0]![0].toFixed(2)},${p[0]![1].toFixed(2)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i]!;
    const b = p[i]!;
    const c = p[i + 1]!;
    const e = p[i + 2] ?? c;
    const c1x = b[0] + (c[0] - a[0]) / 6;
    const c1y = b[1] + (c[1] - a[1]) / 6;
    const c2x = c[0] - (e[0] - b[0]) / 6;
    const c2y = c[1] - (e[1] - b[1]) / 6;
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${c[0].toFixed(2)},${c[1].toFixed(2)}`;
  }
  return d;
}

function timeLabel(t: number): string {
  const d = new Date(t);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay ? `Today ${time}` : `Yesterday ${time}`;
}

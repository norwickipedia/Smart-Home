import { Canvas } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Entity, type HouseConfig, type HousePlan, type PlanDoor, type PlanItem, type PlanRoom } from "../../api";
import { Icon, iconPath } from "../../components/Icon";
import { isDevice } from "../../devices";
import { toast, useStore } from "../../store";
import { CATALOG, CATALOG_BY_TYPE, CATALOG_GROUPS, FLOOR_COLOR, FLOORS, type CatalogItem } from "./catalog";
import { DollhouseControls, Lighting, PlanHouseModel, type ModelBounds } from "./HouseScene";
import { WALL_THICKNESS, wallSegments } from "./planScene";

/* ---------- helpers ---------- */

type Units = "ft" | "m";
type Tool = "select" | "room" | "door";
type Sel = { kind: "room" | "item" | "door"; id: string } | null;
type Pt = { x: number; z: number };

const FT = 0.3048;
const newId = () => (Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5)).replace(/[^a-z0-9]/g, "").slice(0, 20);
const round = (n: number, step: number) => Math.round(n / step) * step;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const GROUP_COLOR: Record<string, string> = {
  Bedroom: "#d4b296",
  Living: "#97aed6",
  "Dining & office": "#c49f78",
  Kitchen: "#cfd2d6",
  Bathroom: "#b2d6e6",
  "Lights & devices": "#ffd24d",
  Other: "#a6bf92",
};

function lengthLabel(m: number, units: Units): string {
  if (units === "m") return `${m.toFixed(m < 10 ? 2 : 1).replace(/\.?0+$/, "")} m`;
  const totalIn = Math.round(m / 0.0254);
  const ft = Math.floor(totalIn / 12);
  const inch = totalIn % 12;
  return inch ? `${ft}′ ${inch}″` : `${ft}′`;
}
const areaLabel = (m2: number, units: Units) => (units === "m" ? `${m2.toFixed(1)} m²` : `${Math.round(m2 / (FT * FT))} sq ft`);

/** Nearest room edge to a point, for placing doors on walls. */
function nearestEdge(plan: HousePlan, p: Pt, maxDist: number): { axis: "x" | "z"; line: number; at: number; a: number; b: number } | null {
  let best: { axis: "x" | "z"; line: number; at: number; a: number; b: number; dist: number } | null = null;
  for (const r of plan.rooms) {
    const edges = [
      { axis: "x" as const, line: r.z, a: r.x, b: r.x + r.w },
      { axis: "x" as const, line: r.z + r.d, a: r.x, b: r.x + r.w },
      { axis: "z" as const, line: r.x, a: r.z, b: r.z + r.d },
      { axis: "z" as const, line: r.x + r.w, a: r.z, b: r.z + r.d },
    ];
    for (const e of edges) {
      const along = e.axis === "x" ? p.x : p.z;
      const across = e.axis === "x" ? p.z : p.x;
      const at = clamp(along, e.a, e.b);
      const dist = Math.hypot(along - at, across - e.line);
      if (dist <= maxDist && (!best || dist < best.dist)) best = { ...e, at, dist };
    }
  }
  return best;
}

/* ---------- the designer ---------- */

export function Designer({ initial, onClose, onSaved }: { initial: HousePlan; onClose: () => void; onSaved: (p: HousePlan) => void }) {
  const entities = useStore((s) => s.entities);
  const areas = useStore((s) => s.areas);
  const [plan, setPlan] = useState<HousePlan>(initial);
  const [past, setPast] = useState<HousePlan[]>([]);
  const [future, setFuture] = useState<HousePlan[]>([]);
  const [saved, setSaved] = useState<HousePlan>(initial);
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<Sel>(null);
  const [mode, setMode] = useState<"plan" | "3d">("plan");
  const [units, setUnits] = useState<Units>(() => (localStorage.getItem("fr:units") as Units) || "ft");
  const [saving, setSaving] = useState(false);
  const dirty = plan !== saved;

  const snapRoom = units === "ft" ? FT / 2 : 0.25; // 6 inches or 25 cm
  const snapItem = units === "ft" ? 0.0254 * 2 : 0.05; // 2 inches or 5 cm

  /** Change the plan and remember the old one for Undo. */
  const commit = useCallback((next: HousePlan, before?: HousePlan) => {
    setPlan((cur) => {
      const prev = before ?? cur;
      if (prev !== next) {
        setPast((p) => [...p.slice(-80), prev]);
        setFuture([]);
      }
      return next;
    });
  }, []);
  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1]!;
      setPlan((cur) => {
        setFuture((f) => [cur, ...f]);
        return prev;
      });
      return p.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      const next = f[0]!;
      setPlan((cur) => {
        setPast((p) => [...p, cur]);
        return next;
      });
      return f.slice(1);
    });
  }, []);

  const selected = useMemo(() => {
    if (!sel) return null;
    if (sel.kind === "room") return plan.rooms.find((r) => r.id === sel.id) ?? null;
    if (sel.kind === "item") return plan.items.find((r) => r.id === sel.id) ?? null;
    return plan.doors.find((r) => r.id === sel.id) ?? null;
  }, [plan, sel]);

  const update = (patch: Partial<PlanRoom & PlanItem & PlanDoor>) => {
    if (!sel) return;
    const key = sel.kind === "room" ? "rooms" : sel.kind === "item" ? "items" : "doors";
    commit({ ...plan, [key]: (plan[key] as { id: string }[]).map((o) => (o.id === sel.id ? { ...o, ...patch } : o)) } as HousePlan);
  };
  const remove = useCallback(() => {
    if (!sel) return;
    const key = sel.kind === "room" ? "rooms" : sel.kind === "item" ? "items" : "doors";
    commit({ ...plan, [key]: (plan[key] as { id: string }[]).filter((o) => o.id !== sel.id) } as HousePlan);
    setSel(null);
  }, [plan, sel, commit]);
  const duplicate = useCallback(() => {
    if (!sel || sel.kind === "door") return;
    const id = newId();
    if (sel.kind === "room") {
      const r = plan.rooms.find((o) => o.id === sel.id);
      if (!r) return;
      commit({ ...plan, rooms: [...plan.rooms, { ...r, id, name: `${r.name} copy`, x: r3(r.x + r.w), z: r.z }] });
    } else {
      const it = plan.items.find((o) => o.id === sel.id);
      if (!it) return;
      commit({ ...plan, items: [...plan.items, { ...it, id, entity_id: null, x: r3(it.x + Math.max(0.3, it.w * 0.6)), z: r3(it.z + 0.2) }] });
    }
    setSel({ kind: sel.kind, id });
  }, [plan, sel, commit]);
  const rotate = useCallback(
    (deg: number) => {
      if (sel?.kind !== "item") return;
      const it = plan.items.find((o) => o.id === sel.id);
      if (it) commit({ ...plan, items: plan.items.map((o) => (o.id === it.id ? { ...o, rot: (((o.rot + deg) % 360) + 360) % 360 } : o)) });
    },
    [plan, sel, commit],
  );
  const nudge = useCallback(
    (dx: number, dz: number) => {
      if (!sel) return;
      const key = sel.kind === "room" ? "rooms" : sel.kind === "item" ? "items" : "doors";
      commit({ ...plan, [key]: (plan[key] as (Pt & { id: string })[]).map((o) => (o.id === sel.id ? { ...o, x: r3(o.x + dx), z: r3(o.z + dz) } : o)) } as HousePlan);
    },
    [plan, sel, commit],
  );

  // Keyboard shortcuts (computer).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove();
      } else if (e.key === "Escape") {
        setTool("select");
        setSel(null);
      } else if (e.key.toLowerCase() === "r" && !mod) {
        rotate(e.shiftKey ? -15 : 90);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const s = e.shiftKey ? 0.5 : snapItem;
        nudge(e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, duplicate, remove, rotate, nudge, snapItem]);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ plan: HousePlan }>("/api/house/plan", plan);
      setSaved(plan);
      onSaved(r.plan);
      toast("House saved");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };
  const close = () => {
    if (dirty && !window.confirm("Close without saving your changes?")) return;
    onClose();
  };
  const setUnitsSaved = (u: Units) => {
    localStorage.setItem("fr:units", u);
    setUnits(u);
  };

  // Where new furniture lands: the selected room's middle, else the middle of the view.
  const viewCenter = useRef<Pt>({ x: 3, z: 3 });
  const addItem = (cat: CatalogItem, at?: Pt) => {
    let p = at;
    if (!p) {
      const room = sel?.kind === "room" ? plan.rooms.find((r) => r.id === sel.id) : undefined;
      p = room ? { x: room.x + room.w / 2, z: room.z + room.d / 2 } : viewCenter.current;
    }
    const it: PlanItem = { id: newId(), type: cat.type, x: r3(round(p.x, snapItem)), z: r3(round(p.z, snapItem)), w: cat.w, d: cat.d, rot: 0, entity_id: null };
    commit({ ...plan, items: [...plan.items, it] });
    setSel({ kind: "item", id: it.id });
    setTool("select");
    setMode("plan");
  };

  return createPortal(
    <div className="designer">
      <header className="designer-top">
        <button className="d-btn" onClick={close} aria-label="Close designer">
          <Icon name="x" size={18} />
        </button>
        <h2>Home designer</h2>
        <div className="segmented">
          <button className={mode === "plan" ? "active" : ""} onClick={() => setMode("plan")}>
            <Icon name="list" size={16} /> Plan
          </button>
          <button className={mode === "3d" ? "active" : ""} onClick={() => setMode("3d")}>
            <Icon name="cube" size={16} /> 3D
          </button>
        </div>
        <span className="grow" />
        <button className="d-btn" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">
          ↶
        </button>
        <button className="d-btn" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)">
          ↷
        </button>
        <button className="btn primary small" onClick={save} disabled={!dirty || saving}>
          {saving ? "Saving…" : dirty ? "Save" : "Saved"}
        </button>
      </header>

      <aside className="designer-palette">
        <div className="tool-row">
          <ToolButton tool="select" current={tool} onPick={setTool} icon="edit" label="Select" />
          <ToolButton tool="room" current={tool} onPick={setTool} icon="cube" label="Draw room" />
          <ToolButton tool="door" current={tool} onPick={setTool} icon="menu" label="Add door" />
        </div>
        {CATALOG_GROUPS.map((g) => (
          <section key={g}>
            <h3>{g}</h3>
            <div className="palette-grid">
              {CATALOG.filter((c) => c.group === g).map((c) => (
                <button
                  key={c.type}
                  className="palette-item"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/x-furniture", c.type)}
                  onClick={() => addItem(c)}
                  title={`Add ${c.label.toLowerCase()} (or drag it onto the plan)`}
                >
                  <span className="palette-swatch" style={{ background: GROUP_COLOR[c.group] }}>
                    <Icon name={c.icon} size={18} />
                  </span>
                  {c.label}
                </button>
              ))}
            </div>
          </section>
        ))}
      </aside>

      <main className="designer-stage">
        {mode === "plan" ? (
          <PlanCanvas
            plan={plan}
            units={units}
            tool={tool}
            sel={sel}
            snapRoom={snapRoom}
            snapItem={snapItem}
            onSelect={setSel}
            onTool={setTool}
            onLive={setPlan}
            onCommit={commit}
            onDropFurniture={(type, p) => CATALOG_BY_TYPE[type] && addItem(CATALOG_BY_TYPE[type]!, p)}
            viewCenter={viewCenter}
          />
        ) : (
          <Preview3D plan={plan} />
        )}
      </main>

      <aside className="designer-inspector">
        <Inspector
          plan={plan}
          sel={sel}
          selected={selected}
          units={units}
          entities={entities}
          areaNames={areas.map((a) => a.name)}
          onUpdate={update}
          onRemove={remove}
          onDuplicate={duplicate}
          onRotate={rotate}
          onUnits={setUnitsSaved}
          onPlan={(p) => commit(p)}
          onClear={() => {
            if (window.confirm("Remove every room, door and piece of furniture from the design?")) {
              commit({ ...plan, rooms: [], doors: [], items: [] });
              setSel(null);
            }
          }}
        />
      </aside>
    </div>,
    document.body,
  );
}

function ToolButton({ tool, current, onPick, icon, label }: { tool: Tool; current: Tool; onPick: (t: Tool) => void; icon: string; label: string }) {
  return (
    <button className={`tool ${current === tool ? "active" : ""}`} onClick={() => onPick(tool)}>
      <Icon name={icon} size={18} />
      {label}
    </button>
  );
}

/* ---------- the floor plan ---------- */

type Drag =
  | { kind: "pan"; sx: number; sy: number; cx: number; cz: number }
  | { kind: "draw"; start: Pt; now: Pt }
  | { kind: "move"; what: "room" | "item" | "door"; id: string; start: Pt; before: HousePlan; moved: boolean }
  | { kind: "resize"; id: string; corner: number; before: HousePlan }
  | { kind: "pinch"; dist: number; mid: { x: number; y: number }; scale: number; cx: number; cz: number };

function PlanCanvas({
  plan,
  units,
  tool,
  sel,
  snapRoom,
  snapItem,
  onSelect,
  onTool,
  onLive,
  onCommit,
  onDropFurniture,
  viewCenter,
}: {
  plan: HousePlan;
  units: Units;
  tool: Tool;
  sel: Sel;
  snapRoom: number;
  snapItem: number;
  onSelect: (s: Sel) => void;
  onTool: (t: Tool) => void;
  onLive: (p: HousePlan) => void;
  onCommit: (p: HousePlan, before?: HousePlan) => void;
  onDropFurniture: (type: string, p: Pt) => void;
  viewCenter: React.MutableRefObject<Pt>;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 }); // measured before the first fit
  const [view, setView] = useState<{ cx: number; cz: number; s: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{ a: Pt; b: Pt } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const planRef = useRef(plan);
  planRef.current = plan;

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // First view: fit the whole house, or a 10 m area when it's empty.
  useEffect(() => {
    if (view || size.w < 50) return;
    setView(fitView(plan, size));
  }, [view, size, plan]);

  const v = view ?? { cx: 5, cz: 4, s: 50 };
  viewCenter.current = { x: v.cx, z: v.cz };

  const toWorld = (clientX: number, clientY: number): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (clientX - r.left - size.w / 2) / v.s + v.cx, z: (clientY - r.top - size.h / 2) / v.s + v.cz };
  };

  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const p = toWorld(clientX, clientY);
    setView((cur) => {
      const c = cur ?? v;
      const s = clamp(c.s * factor, 8, 400);
      const k = c.s / s;
      return { s, cx: p.x - (p.x - c.cx) * k, cz: p.z - (p.z - c.cz) * k };
    });
  };

  // Wheel zoom needs a non-passive listener so the page doesn't scroll.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) > 0) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const onDown = (e: React.PointerEvent) => {
    svg.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { kind: "pinch", dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }, scale: v.s, cx: v.cx, cz: v.cz };
      setDraft(null);
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    const target = (e.target as Element).closest("[data-kind]") as HTMLElement | null;
    const kind = target?.dataset.kind;
    const id = target?.dataset.id ?? "";

    if (e.button === 1 || e.button === 2) {
      drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, cx: v.cx, cz: v.cz };
      return;
    }
    if (tool === "room") {
      const s = { x: round(p.x, snapRoom), z: round(p.z, snapRoom) };
      drag.current = { kind: "draw", start: s, now: s };
      setDraft({ a: s, b: s });
      return;
    }
    if (tool === "door") {
      const edge = nearestEdge(plan, p, 0.8);
      if (!edge) {
        toast("Click on a wall to add a door");
        return;
      }
      const w = units === "ft" ? 3 * FT : 0.9;
      const door: PlanDoor = { id: newId(), axis: edge.axis, w, x: r3(edge.axis === "x" ? round(edge.at, snapItem) : edge.line), z: r3(edge.axis === "x" ? edge.line : round(edge.at, snapItem)) };
      onCommit({ ...plan, doors: [...plan.doors, door] });
      onSelect({ kind: "door", id: door.id });
      onTool("select");
      return;
    }
    if (kind === "handle") {
      drag.current = { kind: "resize", id, corner: Number(target!.dataset.corner), before: plan };
      return;
    }
    if (kind === "item" || kind === "door" || kind === "room") {
      onSelect({ kind, id });
      drag.current = { kind: "move", what: kind, id, start: p, before: plan, moved: false };
      return;
    }
    onSelect(null);
    drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, cx: v.cx, cz: v.cz };
  };

  const onMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pinch") {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const [a, b] = pts;
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const mid = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      const s = clamp((d.scale * dist) / Math.max(d.dist, 1), 8, 400);
      setView({ s, cx: d.cx - (mid.x - d.mid.x) / s, cz: d.cz - (mid.y - d.mid.y) / s });
      return;
    }
    if (d.kind === "pan") {
      setView({ s: v.s, cx: d.cx - (e.clientX - d.sx) / v.s, cz: d.cz - (e.clientY - d.sy) / v.s });
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    if (d.kind === "draw") {
      d.now = { x: round(p.x, snapRoom), z: round(p.z, snapRoom) };
      setDraft({ a: d.start, b: d.now });
      return;
    }
    const before = d.before;
    if (d.kind === "resize") {
      const r = before.rooms.find((o) => o.id === d.id);
      if (!r) return;
      const x0 = r.x;
      const z0 = r.z;
      const x1 = r.x + r.w;
      const z1 = r.z + r.d;
      const sx = round(p.x, snapRoom);
      const sz = round(p.z, snapRoom);
      // Corners: 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left. The opposite corner stays put.
      const nx0 = d.corner === 0 || d.corner === 3 ? Math.min(sx, x1 - snapRoom) : x0;
      const nx1 = d.corner === 1 || d.corner === 2 ? Math.max(sx, x0 + snapRoom) : x1;
      const nz0 = d.corner === 0 || d.corner === 1 ? Math.min(sz, z1 - snapRoom) : z0;
      const nz1 = d.corner === 2 || d.corner === 3 ? Math.max(sz, z0 + snapRoom) : z1;
      onLive({ ...before, rooms: before.rooms.map((o) => (o.id === d.id ? { ...o, x: r3(nx0), z: r3(nz0), w: r3(nx1 - nx0), d: r3(nz1 - nz0) } : o)) });
      return;
    }
    // move
    const dx = p.x - d.start.x;
    const dz = p.z - d.start.z;
    if (!d.moved && Math.hypot(dx, dz) * v.s < 4) return; // a click, not a drag
    d.moved = true;
    if (d.what === "room") {
      const r = before.rooms.find((o) => o.id === d.id);
      if (!r) return;
      const ndx = round(r.x + dx, snapRoom) - r.x;
      const ndz = round(r.z + dz, snapRoom) - r.z;
      const inside = (q: Pt) => q.x >= r.x - 0.01 && q.x <= r.x + r.w + 0.01 && q.z >= r.z - 0.01 && q.z <= r.z + r.d + 0.01;
      // Furniture and doors in the room move with it.
      onLive({
        ...before,
        rooms: before.rooms.map((o) => (o.id === d.id ? { ...o, x: r3(o.x + ndx), z: r3(o.z + ndz) } : o)),
        items: before.items.map((o) => (inside(o) ? { ...o, x: r3(o.x + ndx), z: r3(o.z + ndz) } : o)),
        doors: before.doors.map((o) => (inside(o) ? { ...o, x: r3(o.x + ndx), z: r3(o.z + ndz) } : o)),
      });
    } else if (d.what === "item") {
      onLive({ ...before, items: before.items.map((o) => (o.id === d.id ? { ...o, x: r3(round(o.x + dx, snapItem)), z: r3(round(o.z + dz, snapItem)) } : o)) });
    } else {
      // Doors slide along walls and hop to the nearest wall.
      const edge = nearestEdge(before, p, 1.2);
      if (!edge) return;
      onLive({
        ...before,
        doors: before.doors.map((o) =>
          o.id === d.id ? { ...o, axis: edge.axis, x: r3(edge.axis === "x" ? round(edge.at, snapItem) : edge.line), z: r3(edge.axis === "x" ? edge.line : round(edge.at, snapItem)) } : o,
        ),
      });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "draw") {
      setDraft(null);
      const x = Math.min(d.start.x, d.now.x);
      const z = Math.min(d.start.z, d.now.z);
      const w = Math.abs(d.now.x - d.start.x);
      const dd = Math.abs(d.now.z - d.start.z);
      if (w < 0.5 || dd < 0.5) {
        toast("Drag on the grid to draw a room");
        return;
      }
      const room: PlanRoom = { id: newId(), name: `Room ${plan.rooms.length + 1}`, x: r3(x), z: r3(z), w: r3(w), d: r3(dd), floor: "oak" };
      onCommit({ ...plan, rooms: [...plan.rooms, room] });
      onSelect({ kind: "room", id: room.id });
      onTool("select");
    } else if (d.kind === "resize" || (d.kind === "move" && d.moved)) {
      onCommit(planRef.current, d.before);
    }
  };

  // Grid spacing: 1 ft / 5 ft, or 0.5 m / 1 m. Coarser when zoomed out.
  const minor = units === "ft" ? FT : 0.5;
  const major = units === "ft" ? 5 * FT : 1;
  const showMinor = minor * v.s >= 8;
  const left = v.cx - size.w / 2 / v.s;
  const top = v.cz - size.h / 2 / v.s;
  const px = (n: number) => n / v.s; // screen pixels → meters (for line widths and text)
  const { walls, gaps } = useMemo(() => wallSegments(plan), [plan]);
  const selRoom = sel?.kind === "room" ? plan.rooms.find((r) => r.id === sel.id) : undefined;

  return (
    <div
      className={`plan-wrap tool-${tool}`}
      onDragOver={(e) => e.dataTransfer.types.includes("text/x-furniture") && e.preventDefault()}
      onDrop={(e) => {
        const type = e.dataTransfer.getData("text/x-furniture");
        if (type) {
          e.preventDefault();
          onDropFurniture(type, toWorld(e.clientX, e.clientY));
        }
      }}
    >
      <svg ref={svg} className="plan-svg" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <pattern id="gridMinor" width={minor} height={minor} patternUnits="userSpaceOnUse">
            <path d={`M ${minor} 0 L 0 0 0 ${minor}`} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={px(1)} />
          </pattern>
          <pattern id="gridMajor" width={major} height={major} patternUnits="userSpaceOnUse">
            <path d={`M ${major} 0 L 0 0 0 ${major}`} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={px(1)} />
          </pattern>
        </defs>
        <g transform={`translate(${size.w / 2 - v.cx * v.s} ${size.h / 2 - v.cz * v.s}) scale(${v.s})`}>
          {showMinor && <rect x={left} y={top} width={size.w / v.s} height={size.h / v.s} fill="url(#gridMinor)" />}
          <rect x={left} y={top} width={size.w / v.s} height={size.h / v.s} fill="url(#gridMajor)" />

          {plan.rooms.map((r) => (
            <g key={r.id} data-kind="room" data-id={r.id} className="plan-room">
              <rect x={r.x} y={r.z} width={r.w} height={r.d} fill={FLOOR_COLOR[r.floor] ?? "#c49a6c"} fillOpacity={0.5} />
              <text x={r.x + r.w / 2} y={r.z + r.d / 2} fontSize={px(14)} className="plan-room-name" textAnchor="middle">
                {r.name}
              </text>
              <text x={r.x + r.w / 2} y={r.z + r.d / 2 + px(17)} fontSize={px(11.5)} className="plan-room-area" textAnchor="middle">
                {lengthLabel(r.w, units)} × {lengthLabel(r.d, units)}
              </text>
            </g>
          ))}

          {walls.map((w, i) =>
            w.axis === "x" ? (
              <line key={i} x1={w.a - WALL_THICKNESS / 2} x2={w.b + WALL_THICKNESS / 2} y1={w.line} y2={w.line} className="plan-wall" strokeWidth={WALL_THICKNESS} />
            ) : (
              <line key={i} x1={w.line} x2={w.line} y1={w.a - WALL_THICKNESS / 2} y2={w.b + WALL_THICKNESS / 2} className="plan-wall" strokeWidth={WALL_THICKNESS} />
            ),
          )}

          {plan.doors.map((d) => {
            const isSel = sel?.kind === "door" && sel.id === d.id;
            const hasGap = gaps.some((g) => g.axis === d.axis && Math.abs(g.line - (d.axis === "x" ? d.z : d.x)) < 0.3);
            // A quarter-circle swing, like on real floor plans.
            const [x0, z0] = d.axis === "x" ? [d.x - d.w / 2, d.z] : [d.x, d.z - d.w / 2];
            const swing = d.axis === "x" ? `M ${x0} ${z0} L ${x0} ${z0 + d.w} A ${d.w} ${d.w} 0 0 0 ${x0 + d.w} ${z0}` : `M ${x0} ${z0} L ${x0 + d.w} ${z0} A ${d.w} ${d.w} 0 0 1 ${x0} ${z0 + d.w}`;
            return (
              <g key={d.id} data-kind="door" data-id={d.id} className={`plan-door ${isSel ? "selected" : ""} ${hasGap ? "" : "floating"}`}>
                <path d={swing} strokeWidth={px(1.5)} />
                {d.axis === "x" ? (
                  <rect x={d.x - d.w / 2} y={d.z - 0.15} width={d.w} height={0.3} className="door-hit" />
                ) : (
                  <rect x={d.x - 0.15} y={d.z - d.w / 2} width={0.3} height={d.w} className="door-hit" />
                )}
              </g>
            );
          })}

          {plan.items.map((it) => {
            const cat = CATALOG_BY_TYPE[it.type];
            const isSel = sel?.kind === "item" && sel.id === it.id;
            const iconSize = Math.min(it.w, it.d, 0.9) * 0.62;
            return (
              <g key={it.id} data-kind="item" data-id={it.id} transform={`translate(${it.x} ${it.z}) rotate(${it.rot})`} className={`plan-item ${isSel ? "selected" : ""}`}>
                <title>{cat?.label ?? it.type}</title>
                {cat?.light ? (
                  <ellipse rx={it.w / 2} ry={it.d / 2} fill={GROUP_COLOR[cat.group]} strokeWidth={px(isSel ? 2 : 1)} />
                ) : (
                  <rect x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} rx={Math.min(it.w, it.d) * 0.12} fill={cat ? GROUP_COLOR[cat.group] : "#999"} fillOpacity={it.type === "rug" ? 0.45 : 0.92} strokeWidth={px(isSel ? 2 : 1)} />
                )}
                {/* "Front" edge, so you can see which way it faces. */}
                {!cat?.light && it.type !== "rug" && <line x1={-it.w / 2 + 0.04} x2={it.w / 2 - 0.04} y1={it.d / 2 - px(2)} y2={it.d / 2 - px(2)} className="front-edge" strokeWidth={px(2)} />}
                {iconSize * v.s > 9 && (
                  <g transform={`rotate(${-it.rot}) translate(${-iconSize / 2} ${-iconSize / 2}) scale(${iconSize / 24})`} className="plan-item-icon">
                    <path d={iconPath(cat?.icon ?? "info")} strokeWidth={1.8} />
                  </g>
                )}
                {it.entity_id && <circle cx={it.w / 2 - px(5)} cy={-it.d / 2 + px(5)} r={px(4.5)} className="linked-dot" />}
              </g>
            );
          })}

          {selRoom && (
            <g className="room-select">
              <rect x={selRoom.x} y={selRoom.z} width={selRoom.w} height={selRoom.d} strokeWidth={px(2)} strokeDasharray={`${px(6)} ${px(4)}`} />
              {[
                [selRoom.x, selRoom.z],
                [selRoom.x + selRoom.w, selRoom.z],
                [selRoom.x + selRoom.w, selRoom.z + selRoom.d],
                [selRoom.x, selRoom.z + selRoom.d],
              ].map(([x, z], i) => (
                <rect key={i} data-kind="handle" data-id={selRoom.id} data-corner={i} x={x! - px(7)} y={z! - px(7)} width={px(14)} height={px(14)} rx={px(3)} className={`handle corner-${i}`} strokeWidth={px(2)} />
              ))}
            </g>
          )}

          {draft && (
            <g className="room-draft">
              <rect x={Math.min(draft.a.x, draft.b.x)} y={Math.min(draft.a.z, draft.b.z)} width={Math.abs(draft.b.x - draft.a.x)} height={Math.abs(draft.b.z - draft.a.z)} strokeWidth={px(2)} />
              <text x={(draft.a.x + draft.b.x) / 2} y={(draft.a.z + draft.b.z) / 2} fontSize={px(14)} textAnchor="middle">
                {lengthLabel(Math.abs(draft.b.x - draft.a.x), units)} × {lengthLabel(Math.abs(draft.b.z - draft.a.z), units)}
              </text>
            </g>
          )}
        </g>
      </svg>

      {plan.rooms.length === 0 && !draft && (
        <div className="plan-empty">
          <Icon name="home" size={36} />
          <strong>Start with your first room</strong>
          <span>
            Pick <b>Draw room</b>, then drag on the grid. Each square is {units === "ft" ? "1 foot (bold lines every 5 feet)" : "50 cm (bold lines every metre)"}.
          </span>
          <button className="btn primary small" onClick={() => onTool("room")}>
            Draw room
          </button>
        </div>
      )}
      <div className="plan-zoom">
        <button className="d-btn" onClick={() => { const r = svg.current!.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25); }} aria-label="Zoom in">
          <Icon name="plus" size={18} />
        </button>
        <button className="d-btn" onClick={() => { const r = svg.current!.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8); }} aria-label="Zoom out">
          −
        </button>
        <button className="d-btn" onClick={() => setView(fitView(plan, size))} aria-label="Fit house" title="Fit the whole house">
          <Icon name="cube" size={16} />
        </button>
      </div>
      <div className="plan-hint">
        {tool === "room"
          ? "Drag to draw a room"
          : tool === "door"
            ? "Click on a wall to add a door"
            : "Drag to move · corners resize rooms · R rotates · Delete removes · scroll to zoom · drag empty space to pan"}
      </div>
    </div>
  );
}

function fitView(plan: HousePlan, size: { w: number; h: number }) {
  const xs: number[] = [];
  const zs: number[] = [];
  for (const r of plan.rooms) xs.push(r.x, r.x + r.w), zs.push(r.z, r.z + r.d);
  for (const it of plan.items) xs.push(it.x), zs.push(it.z);
  if (!xs.length) return { cx: 5, cz: 4, s: clamp(Math.min(size.w / 14, size.h / 11), 20, 90) };
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const s = clamp(Math.min(size.w / (x1 - x0 + 2), size.h / (z1 - z0 + 2)), 10, 200);
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, s };
}

/* ---------- 3D preview inside the designer ---------- */

const PREVIEW_CONFIG: HouseConfig = { markers: [], camera: null, cutaway: null, rotationY: 0 };

function Preview3D({ plan }: { plan: HousePlan }) {
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  const [cut, setCut] = useState(Math.min(1.6, plan.wallHeight)); // dollhouse cut so furniture shows
  const controls = useRef<any>(null);
  if (!plan.rooms.length) return <div className="plan-empty static"><strong>Draw a room first</strong><span>The 3D view appears once there's something to show.</span></div>;
  return (
    <div className="preview-3d">
      <Canvas frameloop="demand" dpr={[1, 2]} camera={{ fov: 40, position: [6, 8, 8] }} onCreated={({ gl }) => void (gl.localClippingEnabled = true)}>
        <color attach="background" args={["#161a24"]} />
        <Lighting />
        <Suspense fallback={null}>
          <PlanHouseModel plan={plan} config={PREVIEW_CONFIG} cutaway={cut + 0.01} onBounds={setBounds} />
        </Suspense>
        <DollhouseControls bounds={bounds} saved={null} controlsRef={controls} />
      </Canvas>
      <label className="preview-cut">
        Walls
        <input type="range" min={0.3} max={plan.wallHeight} step={0.05} value={cut} onChange={(e) => setCut(Number(e.target.value))} />
      </label>
    </div>
  );
}

/* ---------- right-hand panel ---------- */

function Inspector({
  plan,
  sel,
  selected,
  units,
  entities,
  areaNames,
  onUpdate,
  onRemove,
  onDuplicate,
  onRotate,
  onUnits,
  onPlan,
  onClear,
}: {
  plan: HousePlan;
  sel: Sel;
  selected: PlanRoom | PlanItem | PlanDoor | null;
  units: Units;
  entities: Record<string, Entity>;
  areaNames: string[];
  onUpdate: (p: Partial<PlanRoom & PlanItem & PlanDoor>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onRotate: (deg: number) => void;
  onUnits: (u: Units) => void;
  onPlan: (p: HousePlan) => void;
  onClear: () => void;
}) {
  if (!sel || !selected) {
    const linked = plan.items.filter((i) => i.entity_id).length;
    return (
      <div className="inspector">
        <h3>House</h3>
        <p className="muted small">
          {plan.rooms.length} room{plan.rooms.length === 1 ? "" : "s"} · {plan.items.length} item{plan.items.length === 1 ? "" : "s"} · {linked} linked to devices
        </p>
        <label className="field">
          <span>Units</span>
          <div className="segmented">
            <button className={units === "ft" ? "active" : ""} onClick={() => onUnits("ft")}>
              Feet
            </button>
            <button className={units === "m" ? "active" : ""} onClick={() => onUnits("m")}>
              Meters
            </button>
          </div>
        </label>
        <LengthField label="Ceiling height" value={plan.wallHeight} units={units} min={2} max={5} onChange={(v) => onPlan({ ...plan, wallHeight: v })} />
        <div className="tips">
          <h4>How it works</h4>
          <ol>
            <li>
              <b>Draw room</b>, then drag out each room. Rooms that touch share a wall.
            </li>
            <li>
              <b>Add door</b> and click a wall to cut a doorway.
            </li>
            <li>Click furniture on the left (or drag it onto the plan).</li>
            <li>Click a lamp or ceiling light and link it to its Home Assistant device, so it glows and can be tapped in the 3D view.</li>
            <li>
              <b>Save</b> when you're done.
            </li>
          </ol>
        </div>
        {(plan.rooms.length > 0 || plan.items.length > 0) && (
          <button className="btn small danger-btn" onClick={onClear}>
            Clear everything
          </button>
        )}
      </div>
    );
  }

  if (sel.kind === "room") {
    const r = selected as PlanRoom;
    return (
      <div className="inspector">
        <h3>Room</h3>
        <label className="field">
          <span>Name</span>
          <input list="ha-areas" value={r.name} maxLength={40} onChange={(e) => onUpdate({ name: e.target.value })} />
          <datalist id="ha-areas">
            {areaNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <div className="field-row">
          <LengthField label="Width" value={r.w} units={units} min={0.3} max={100} onChange={(v) => onUpdate({ w: v })} />
          <LengthField label="Depth" value={r.d} units={units} min={0.3} max={100} onChange={(v) => onUpdate({ d: v })} />
        </div>
        <p className="muted small">{areaLabel(r.w * r.d, units)}</p>
        <div className="field">
          <span>Floor</span>
          <div className="swatches">
            {FLOORS.map((f) => (
              <button key={f.id} className={`swatch ${r.floor === f.id ? "active" : ""}`} style={{ background: f.color }} title={f.label} aria-label={f.label} onClick={() => onUpdate({ floor: f.id })} />
            ))}
          </div>
        </div>
        <div className="inspector-actions">
          <button className="btn small" onClick={onDuplicate}>
            Duplicate
          </button>
          <button className="btn small danger-btn" onClick={onRemove}>
            Delete room
          </button>
        </div>
        <p className="muted small">Moving a room moves the furniture inside it too.</p>
      </div>
    );
  }

  if (sel.kind === "door") {
    const d = selected as PlanDoor;
    return (
      <div className="inspector">
        <h3>Door</h3>
        <LengthField label="Width" value={d.w} units={units} min={0.3} max={6} onChange={(v) => onUpdate({ w: v })} />
        <p className="muted small">Drag the door along a wall to move it.</p>
        <div className="inspector-actions">
          <button className="btn small danger-btn" onClick={onRemove}>
            Delete door
          </button>
        </div>
      </div>
    );
  }

  const it = selected as PlanItem;
  const cat = CATALOG_BY_TYPE[it.type];
  return (
    <div className="inspector">
      <h3>{cat?.label ?? it.type}</h3>
      <div className="field-row">
        <LengthField label="Width" value={it.w} units={units} min={0.05} max={20} onChange={(v) => onUpdate({ w: v })} />
        <LengthField label="Depth" value={it.d} units={units} min={0.05} max={20} onChange={(v) => onUpdate({ d: v })} />
      </div>
      <div className="field">
        <span>Turn</span>
        <div className="row gap">
          <button className="btn small" onClick={() => onRotate(-90)} aria-label="Turn left">
            ⟲ 90°
          </button>
          <button className="btn small" onClick={() => onRotate(90)} aria-label="Turn right">
            ⟳ 90°
          </button>
          <button className="btn small" onClick={() => onRotate(15)} aria-label="Turn a little">
            15°
          </button>
        </div>
      </div>
      <DeviceLink item={it} plan={plan} light={Boolean(cat?.light)} entities={entities} onChange={(entity_id) => onUpdate({ entity_id })} />
      <div className="inspector-actions">
        <button className="btn small" onClick={onDuplicate}>
          Duplicate
        </button>
        <button className="btn small danger-btn" onClick={onRemove}>
          Delete
        </button>
      </div>
    </div>
  );
}

function DeviceLink({ item, plan, light, entities, onChange }: { item: PlanItem; plan: HousePlan; light: boolean; entities: Record<string, Entity>; onChange: (id: string | null) => void }) {
  const devices = Object.values(entities)
    .filter((e) => isDevice(e) && e.domain !== "scene" && e.domain !== "script")
    .sort((a, b) => a.name.localeCompare(b.name));
  const usedBy = new Map(plan.items.filter((i) => i.entity_id && i.id !== item.id).map((i) => [i.entity_id!, i]));
  const groups: [string, (e: Entity) => boolean][] = [
    ["Lights", (e) => e.domain === "light"],
    ["Plugs & switches", (e) => e.domain === "switch" || e.domain === "input_boolean"],
    ["Fans", (e) => e.domain === "fan"],
    ["TV & media", (e) => e.domain === "media_player"],
    ["Other", (e) => !["light", "switch", "input_boolean", "fan", "media_player"].includes(e.domain)],
  ];
  // Lamps list lights and plugs first.
  const ordered = light ? groups : [...groups.slice(2), ...groups.slice(0, 2)];
  const missing = item.entity_id && !entities[item.entity_id];
  return (
    <label className="field">
      <span>Home Assistant device</span>
      <select value={item.entity_id ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Not linked</option>
        {missing && <option value={item.entity_id!}>{item.entity_id} (not found)</option>}
        {ordered.map(([label, test]) => {
          const list = devices.filter(test);
          if (!list.length) return null;
          return (
            <optgroup key={label} label={label}>
              {list.map((e) => (
                <option key={e.entity_id} value={e.entity_id}>
                  {e.name}
                  {usedBy.has(e.entity_id) ? " (linked elsewhere)" : ""}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <small className="muted">{item.entity_id ? "In the 3D view this will glow when on, and tapping it switches it." : light ? "Link this lamp to the plug or light it's on." : "Optional: link a device that sits here."}</small>
    </label>
  );
}

/** A length box that shows feet or meters but always stores meters. */
function LengthField({ label, value, units, min, max, onChange }: { label: string; value: number; units: Units; min: number; max: number; onChange: (m: number) => void }) {
  const factor = units === "ft" ? FT : 1;
  const shown = Math.round((value / factor) * 100) / 100;
  const [text, setText] = useState(String(shown));
  useEffect(() => setText(String(shown)), [shown]);
  const apply = () => {
    const n = Number(text.replace(",", "."));
    if (!Number.isFinite(n)) return setText(String(shown));
    const m = clamp(n * factor, min, max);
    if (Math.abs(m - value) > 0.0005) onChange(r3(m));
    else setText(String(shown));
  };
  return (
    <label className="field">
      <span>
        {label} ({units === "ft" ? "ft" : "m"})
      </span>
      <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
    </label>
  );
}

import { Canvas } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Entity, type HouseConfig, type HousePlan, type PlanDoor, type PlanItem, type PlanLevel, type PlanRoom, type PlanWall } from "../../api";
import { Icon, iconPath } from "../../components/Icon";
import { isDevice } from "../../devices";
import { toast, useStore } from "../../store";
import { CATALOG, CATALOG_BY_TYPE, CATALOG_GROUPS, FLOORS, type CatalogItem } from "./catalog";
import { FloorPatternDefs } from "./floorPatterns";
import { bbox, edgesOf, isAxisRect, labelPoint, pointInPolygon, polygonArea, projectOnSegment, wallAngle, type P2 } from "./geometry";
import { DollhouseControls, Lighting, PlanHouseModel, type ModelBounds } from "./HouseScene";
import { isFullWall, levelElevation, SLAB, WALL_THICKNESS, wallSegments } from "./planScene";
import { readScanFile } from "./readScan";

/* ---------- helpers ---------- */

type Units = "ft" | "m";
type Tool = "select" | "room" | "shape" | "wall" | "door";
type DoorKind = PlanDoor["kind"];
/** "edge" is a piece of a room's outline wall, picked on the plan (identified by its two ends). */
type Sel = { kind: "room" | "item" | "door" | "wall"; id: string } | { kind: "edge"; id: string; a: P2; b: P2 } | null;
type Patch = Partial<PlanRoom & PlanItem & PlanDoor & PlanWall>;
const HALF_WALL = 1.05;
type Pt = { x: number; z: number };

const FT = 0.3048;
const newId = () => (Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5)).replace(/[^a-z0-9]/g, "").slice(0, 20);
const round = (n: number, step: number) => Math.round(n / step) * step;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const rp = (p: P2): P2 => [r3(p[0]), r3(p[1])];

const DOOR_KINDS: { kind: DoorKind; label: string; icon: string; hint: string }[] = [
  { kind: "door", label: "Door", icon: "menu", hint: "An opening with a door" },
  { kind: "doorway", label: "Doorway", icon: "x", hint: "An opening with no door (wall above it)" },
  { kind: "opening", label: "Wide opening", icon: "list", hint: "Open-plan: no door and no wall above" },
  { kind: "window", label: "Window", icon: "cube", hint: "Glass in the wall, with wall below and above" },
];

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

/** Nearest wall (room edge) on this storey, for placing doors. */
function nearestEdge(plan: HousePlan, level: string, p: Pt, maxDist: number): { point: P2; angle: number; dist: number } | null {
  let best: { point: P2; angle: number; dist: number } | null = null;
  for (const r of plan.rooms) {
    if (r.level !== level) continue;
    for (const [a, b] of edgesOf(r.points)) {
      const pr = projectOnSegment([p.x, p.z], a, b);
      if (pr.dist <= maxDist && (!best || pr.dist < best.dist)) best = { point: pr.point, angle: wallAngle(a, b), dist: pr.dist };
    }
  }
  for (const w of plan.walls) {
    if (w.level !== level) continue;
    const pr = projectOnSegment([p.x, p.z], w.a, w.b);
    if (pr.dist <= maxDist && (!best || pr.dist < best.dist)) best = { point: pr.point, angle: wallAngle(w.a, w.b), dist: pr.dist };
  }
  return best;
}

/** Take a piece of room wall out by covering it with wide openings (at most 12 m each). */
function removeEdgePiece(plan: HousePlan, level: string, a: P2, b: P2): HousePlan {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const parts = Math.max(1, Math.ceil(len / 12));
  const doors: PlanDoor[] = [];
  for (let i = 0; i < parts; i++) {
    const t = (i + 0.5) / parts;
    doors.push({ id: newId(), level, kind: "opening", w: r3(len / parts), x: r3(a[0] + (b[0] - a[0]) * t), z: r3(a[1] + (b[1] - a[1]) * t), angle: r3(wallAngle(a, b)) });
  }
  return { ...plan, doors: [...plan.doors, ...doors] };
}

function defaultLevel(plan: HousePlan): string {
  return plan.levels.find((l) => l.id === "ground")?.id ?? plan.levels[0]?.id ?? "ground";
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
  const [doorKind, setDoorKind] = useState<DoorKind>("door");
  const [sel, setSel] = useState<Sel>(null);
  const [level, setLevel] = useState<string>(() => defaultLevel(initial));
  const [mode, setMode] = useState<"plan" | "3d">("plan");
  const [units, setUnits] = useState<Units>(() => (localStorage.getItem("fr:units") as Units) || "ft");
  const [saving, setSaving] = useState(false);
  const [fitKey, setFitKey] = useState(0); // bump to re-fit the plan view
  const dirty = plan !== saved;

  const snapRoom = units === "ft" ? FT / 2 : 0.25; // 6 inches or 25 cm
  const snapItem = units === "ft" ? 0.0254 * 2 : 0.05; // 2 inches or 5 cm

  // If the current storey disappears (undo, delete), fall back to another.
  useEffect(() => {
    if (!plan.levels.some((l) => l.id === level)) setLevel(defaultLevel(plan));
  }, [plan, level]);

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
    if (sel.kind === "wall") return plan.walls.find((r) => r.id === sel.id) ?? null;
    if (sel.kind === "edge") return null;
    return plan.doors.find((r) => r.id === sel.id) ?? null;
  }, [plan, sel]);

  const keyOf = (k: "room" | "item" | "door" | "wall") => (k === "room" ? "rooms" : k === "item" ? "items" : k === "wall" ? "walls" : "doors");
  const update = (patch: Patch) => {
    if (!sel || sel.kind === "edge") return;
    const key = keyOf(sel.kind);
    commit({ ...plan, [key]: (plan[key] as { id: string }[]).map((o) => (o.id === sel.id ? { ...o, ...patch } : o)) } as HousePlan);
  };
  const remove = useCallback(() => {
    if (!sel) return;
    if (sel.kind === "edge") {
      commit(removeEdgePiece(plan, level, sel.a, sel.b));
      setSel(null);
      return;
    }
    const key = keyOf(sel.kind);
    commit({ ...plan, [key]: (plan[key] as { id: string }[]).filter((o) => o.id !== sel.id) } as HousePlan);
    setSel(null);
  }, [plan, sel, commit, level]);
  const duplicate = useCallback(() => {
    if (!sel || sel.kind === "door" || sel.kind === "edge") return;
    const id = newId();
    if (sel.kind === "wall") {
      const w = plan.walls.find((o) => o.id === sel.id);
      if (!w) return;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
      const nx = -(w.b[1] - w.a[1]) / len;
      const nz = (w.b[0] - w.a[0]) / len;
      commit({ ...plan, walls: [...plan.walls, { ...w, id, a: rp([w.a[0] + nx * 0.6, w.a[1] + nz * 0.6]), b: rp([w.b[0] + nx * 0.6, w.b[1] + nz * 0.6]) }] });
    } else if (sel.kind === "room") {
      const r = plan.rooms.find((o) => o.id === sel.id);
      if (!r) return;
      const b = bbox(r.points);
      const dx = b.x1 - b.x0;
      commit({ ...plan, rooms: [...plan.rooms, { ...r, id, name: `${r.name} copy`, points: r.points.map(([x, z]) => rp([x + dx, z])) }] });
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
      commit({ ...plan, items: plan.items.map((o) => (o.id === sel.id ? { ...o, rot: (((o.rot + deg) % 360) + 360) % 360 } : o)) });
    },
    [plan, sel, commit],
  );
  const nudge = useCallback(
    (dx: number, dz: number) => {
      if (!sel) return;
      if (sel.kind === "edge") return;
      if (sel.kind === "room") {
        commit({ ...plan, rooms: plan.rooms.map((o) => (o.id === sel.id ? { ...o, points: o.points.map(([x, z]) => rp([x + dx, z + dz])) } : o)) });
        return;
      }
      if (sel.kind === "wall") {
        commit({ ...plan, walls: plan.walls.map((o) => (o.id === sel.id ? { ...o, a: rp([o.a[0] + dx, o.a[1] + dz]), b: rp([o.b[0] + dx, o.b[1] + dz]) } : o)) });
        return;
      }
      const key = keyOf(sel.kind);
      commit({ ...plan, [key]: (plan[key] as (Pt & { id: string })[]).map((o) => (o.id === sel.id ? { ...o, x: r3(o.x + dx), z: r3(o.z + dz) } : o)) } as HousePlan);
    },
    [plan, sel, commit],
  );

  // Keyboard shortcuts (computer). The floor plan handles keys while drawing a shape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea") || tool === "shape") return;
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
  }, [undo, redo, duplicate, remove, rotate, nudge, snapItem, tool]);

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
  const pickTool = (t: Tool) => {
    setTool(t);
    if (t !== "select") setSel(null);
    setMode("plan");
  };

  // Where new furniture lands: the selected room's middle, else the middle of the view.
  const viewCenter = useRef<Pt>({ x: 3, z: 3 });
  const addItem = (cat: CatalogItem, at?: Pt) => {
    let p = at;
    if (!p) {
      const room = sel?.kind === "room" ? plan.rooms.find((r) => r.id === sel.id) : undefined;
      p = room ? (([x, z]) => ({ x, z }))(labelPoint(room.points)) : viewCenter.current;
    }
    const it: PlanItem = { id: newId(), level, type: cat.type, x: r3(round(p.x, snapItem)), z: r3(round(p.z, snapItem)), w: cat.w, d: cat.d, rot: 0, entity_id: null };
    commit({ ...plan, items: [...plan.items, it] });
    setSel({ kind: "item", id: it.id });
    setTool("select");
    setMode("plan");
  };

  const addLevel = (where: "above" | "below") => {
    const id = newId();
    const names = plan.levels.map((l) => l.name);
    const name = where === "below" ? (names.includes("Basement") ? "Lower floor" : "Basement") : plan.levels.length === 1 ? "Upstairs" : `Floor ${plan.levels.length + 1}`;
    const lv: PlanLevel = { id, name };
    commit({ ...plan, levels: where === "below" ? [lv, ...plan.levels] : [...plan.levels, lv] });
    setLevel(id);
    setSel(null);
  };

  return createPortal(
    <div className="designer">
      {/* Floor patterns, shared by the plan and the swatches. */}
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
        <defs>
          <FloorPatternDefs />
        </defs>
      </svg>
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
        <LevelPicker
          levels={plan.levels}
          current={level}
          onPick={(id) => {
            setLevel(id);
            setSel(null);
          }}
          onAdd={addLevel}
        />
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
          <ToolButton active={tool === "select"} onClick={() => pickTool("select")} icon="edit" label="Select" />
          <ToolButton active={tool === "room"} onClick={() => pickTool("room")} icon="cube" label="Rectangle room" />
          <ToolButton active={tool === "shape"} onClick={() => pickTool("shape")} icon="scene" label="Any shape" />
          <ToolButton active={tool === "wall"} onClick={() => pickTool("wall")} icon="edit" label="Wall" title="Draw straight wall pieces: click where each wall starts and ends" />
        </div>
        <h3>Doors, openings &amp; windows</h3>
        <div className="tool-row">
          {DOOR_KINDS.map((k) => (
            <ToolButton
              key={k.kind}
              active={tool === "door" && doorKind === k.kind}
              onClick={() => {
                setDoorKind(k.kind);
                pickTool("door");
              }}
              icon={k.icon}
              label={k.label}
              title={k.hint}
            />
          ))}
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
            level={level}
            units={units}
            tool={tool}
            doorKind={doorKind}
            sel={sel}
            snapRoom={snapRoom}
            snapItem={snapItem}
            onSelect={setSel}
            onTool={setTool}
            onLive={setPlan}
            onCommit={commit}
            onDropFurniture={(type, p) => CATALOG_BY_TYPE[type] && addItem(CATALOG_BY_TYPE[type]!, p)}
            viewCenter={viewCenter}
            fitKey={fitKey}
          />
        ) : (
          <Preview3D plan={plan} level={level} />
        )}
      </main>

      <aside className="designer-inspector">
        <Inspector
          plan={plan}
          level={level}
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
          onImport={async (file) => {
            try {
              const { plan: imported, summary } = await readScanFile(file);
              if ((plan.rooms.length || plan.items.length) && !window.confirm("Replace your current design with the scan? (You can press Undo to get it back.)")) return;
              commit(imported);
              setSel(null);
              setLevel(imported.levels[0]!.id);
              setMode("plan");
              setFitKey((k) => k + 1);
              toast(`Imported ${summary.rooms} rooms, ${summary.doors} doors, ${summary.windows} windows and ${summary.items} items. Check it over, then Save.`);
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
          onOpenDesign={async (file) => {
            try {
              const opened = readDesignFile(await file.text());
              if ((plan.rooms.length || plan.items.length || plan.walls.length) && !window.confirm("Replace what's in the designer with this file? (You can press Undo to get it back.)")) return;
              commit(opened);
              setSel(null);
              setLevel(defaultLevel(opened));
              setMode("plan");
              setFitKey((k) => k + 1);
              toast("Design opened. It's only in the designer until you press Save.");
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
          onClear={() => {
            if (window.confirm("Remove every room, door and piece of furniture from the design (all floors)?")) {
              commit({ ...plan, rooms: [], walls: [], doors: [], items: [] });
              setSel(null);
            }
          }}
        />
      </aside>
    </div>,
    document.body,
  );
}

function ToolButton({ active, onClick, icon, label, title }: { active: boolean; onClick: () => void; icon: string; label: string; title?: string }) {
  return (
    <button className={`tool ${active ? "active" : ""}`} onClick={onClick} title={title}>
      <Icon name={icon} size={18} />
      {label}
    </button>
  );
}

function LevelPicker({ levels, current, onPick, onAdd }: { levels: PlanLevel[]; current: string; onPick: (id: string) => void; onAdd: (where: "above" | "below") => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="level-picker">
      <div className="segmented">
        {/* Top floor first, like a building directory. */}
        {[...levels].reverse().map((l) => (
          <button key={l.id} className={l.id === current ? "active" : ""} onClick={() => onPick(l.id)}>
            {l.name}
          </button>
        ))}
      </div>
      <button className="d-btn" onClick={() => setOpen((o) => !o)} aria-label="Add a floor" title="Add a floor">
        <Icon name="plus" size={16} />
      </button>
      {open && (
        <div className="level-menu" onMouseLeave={() => setOpen(false)}>
          <button
            onClick={() => {
              setOpen(false);
              onAdd("above");
            }}
          >
            Add floor above
          </button>
          <button
            onClick={() => {
              setOpen(false);
              onAdd("below");
            }}
          >
            Add basement below
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- the floor plan ---------- */

type Drag =
  | { kind: "pan"; sx: number; sy: number; cx: number; cz: number }
  | { kind: "draw"; start: Pt; now: Pt }
  | { kind: "move"; what: "room" | "item" | "door" | "wall"; id: string; start: Pt; before: HousePlan; moved: boolean }
  | { kind: "vertex"; id: string; index: number; before: HousePlan; moved: boolean }
  | { kind: "wend"; id: string; index: 0 | 1; before: HousePlan; moved: boolean }
  | { kind: "edge"; a: P2; b: P2; offset: number; start: Pt; normal: P2; before: HousePlan; moved: boolean; rooms: Map<string, Set<number>>; walls: Map<string, (0 | 1)[]>; doors: Set<string> }
  | { kind: "pinch"; dist: number; mid: { x: number; y: number }; scale: number; cx: number; cz: number };

function PlanCanvas({
  plan,
  level,
  units,
  tool,
  doorKind,
  sel,
  snapRoom,
  snapItem,
  onSelect,
  onTool,
  onLive,
  onCommit,
  onDropFurniture,
  viewCenter,
  fitKey,
}: {
  plan: HousePlan;
  level: string;
  units: Units;
  tool: Tool;
  doorKind: DoorKind;
  sel: Sel;
  snapRoom: number;
  snapItem: number;
  onSelect: (s: Sel) => void;
  onTool: (t: Tool) => void;
  onLive: (p: HousePlan) => void;
  onCommit: (p: HousePlan, before?: HousePlan) => void;
  onDropFurniture: (type: string, p: Pt) => void;
  viewCenter: React.MutableRefObject<Pt>;
  fitKey: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 }); // measured before the first fit
  const [view, setView] = useState<{ cx: number; cz: number; s: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{ a: Pt; b: Pt } | null>(null);
  const [shape, setShape] = useState<P2[] | null>(null); // corners clicked so far with "Any shape"
  const [hover, setHover] = useState<P2 | null>(null);
  const [chain, setChain] = useState<P2 | null>(null); // where the next wall piece starts (Wall tool)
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

  // Re-fit after an import.
  useEffect(() => {
    if (fitKey && size.w >= 50) setView(fitView(planRef.current, size));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // Leaving "Any shape" throws away an unfinished outline.
  useEffect(() => {
    if (tool !== "shape") setShape(null);
    if (tool !== "wall") setChain(null);
  }, [tool]);

  const v = view ?? { cx: 5, cz: 4, s: 50 };
  viewCenter.current = { x: v.cx, z: v.cz };

  const finishShape = useCallback(
    (pts: P2[]) => {
      setShape(null);
      if (pts.length < 3 || Math.abs(polygonArea(pts)) < 0.25) {
        toast("A room needs at least 3 corners");
        return;
      }
      const room: PlanRoom = { id: newId(), level, name: `Room ${planRef.current.rooms.length + 1}`, points: pts.map(rp), floor: "oak" };
      onCommit({ ...planRef.current, rooms: [...planRef.current.rooms, room] });
      onSelect({ kind: "room", id: room.id });
      onTool("select");
    },
    [level, onCommit, onSelect, onTool],
  );

  // Keys while drawing a shape: Enter finishes, Backspace removes the last corner, Esc cancels.
  useEffect(() => {
    if (tool !== "shape") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "Enter" && shape) finishShape(shape);
      else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        setShape((s) => (s && s.length > 1 ? s.slice(0, -1) : null));
      } else if (e.key === "Escape") {
        if (shape) setShape(null);
        else onTool("select");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, shape, finishShape, onTool]);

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
      if (e.deltaY) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const snapPt = (p: Pt): P2 => [round(p.x, snapRoom), round(p.z, snapRoom)];
  /** Grid snap, but prefer an existing corner or wall end within ~12 pixels. */
  /**
   * Where a wall end lands. In order: an existing corner or wall end within ~12 px; otherwise, when the
   * wall's other end (anchor) is known, the nearest 90° / 45° direction if the wall is within 8° of it
   * (always, while Shift is held), with the length rounded to the grid step; otherwise the grid.
   */
  const snapWallPoint = (p: Pt, anchor: P2 | null, lock: boolean, skip?: { id: string; index: number }): P2 => {
    const corner = snapCorner(p, skip, true);
    if (corner) return corner;
    // Nearby walls (room outlines and other wall pieces) that an end can land on.
    const cur = planRef.current;
    const near = 12 / v.s;
    const lines: [P2, P2][] = [];
    for (const r of cur.rooms) if (r.level === level) lines.push(...edgesOf(r.points));
    for (const w of cur.walls) if (w.level === level && w.id !== skip?.id) lines.push([w.a, w.b]);
    if (anchor) {
      const dx = p.x - anchor[0];
      const dz = p.z - anchor[1];
      const len = Math.hypot(dx, dz);
      if (len > 0.05) {
        const ang = Math.atan2(dz, dx);
        const step = Math.PI / 4;
        const snapped = Math.round(ang / step) * step;
        if (lock || Math.abs(ang - snapped) < (8 * Math.PI) / 180) {
          const ux = Math.cos(snapped);
          const uz = Math.sin(snapped);
          // Running into a wall: stop exactly on it.
          for (const [a, b] of lines) {
            const ex = b[0] - a[0];
            const ez = b[1] - a[1];
            const den = ux * ez - uz * ex;
            if (Math.abs(den) < 1e-6) continue; // parallel
            const t = ((a[0] - anchor[0]) * ez - (a[1] - anchor[1]) * ex) / den;
            const sEdge = ((a[0] - anchor[0]) * uz - (a[1] - anchor[1]) * ux) / den;
            if (t <= 0.05 || sEdge < 0 || sEdge > 1) continue;
            const hit: P2 = [anchor[0] + ux * t, anchor[1] + uz * t];
            // Compare along the wall being drawn (the mouse may be a little off to the side).
            if (Math.abs(t - (dx * ux + dz * uz)) < near) return hit;
          }
          const l = Math.max(snapRoom, round(dx * ux + dz * uz, snapRoom));
          return [anchor[0] + ux * l, anchor[1] + uz * l];
        }
      }
    }
    // Dropped on a wall: land on it, at a grid step along it when it runs straight.
    let best: { q: P2; d: number } | null = null;
    for (const [a, b] of lines) {
      const pr = projectOnSegment([p.x, p.z], a, b);
      if (pr.dist < near && (!best || pr.dist < best.d)) {
        let q = pr.point;
        if (Math.abs(a[1] - b[1]) < 1e-3) q = [clamp(round(p.x, snapRoom), Math.min(a[0], b[0]), Math.max(a[0], b[0])), a[1]];
        else if (Math.abs(a[0] - b[0]) < 1e-3) q = [a[0], clamp(round(p.z, snapRoom), Math.min(a[1], b[1]), Math.max(a[1], b[1]))];
        best = { q, d: pr.dist };
      }
    }
    if (best) return best.q;
    return snapPt(p);
  };
  function snapCorner(p: Pt, skip?: { id: string; index: number }): P2;
  function snapCorner(p: Pt, skip: { id: string; index: number } | undefined, onlyCorner: true): P2 | null;
  function snapCorner(p: Pt, skip?: { id: string; index: number }, onlyCorner?: boolean): P2 | null {
    const cur = planRef.current;
    let best: P2 | null = null;
    let bestD = 12 / v.s;
    const consider = (q: P2) => {
      const dd = Math.hypot(q[0] - p.x, q[1] - p.z);
      if (dd < bestD) (bestD = dd), (best = q);
    };
    for (const r of cur.rooms) if (r.level === level) r.points.forEach(consider);
    for (const w of cur.walls) {
      if (w.level !== level) continue;
      if (!(skip && skip.id === w.id && skip.index === 0)) consider(w.a);
      if (!(skip && skip.id === w.id && skip.index === 1)) consider(w.b);
    }
    return best ?? (onlyCorner ? null : snapPt(p));
  }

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
      const s = snapPt(p);
      const pt = { x: s[0], z: s[1] };
      drag.current = { kind: "draw", start: pt, now: pt };
      setDraft({ a: pt, b: pt });
      return;
    }
    if (tool === "shape") {
      const s = snapPt(p);
      if (shape && shape.length >= 3) {
        const first = shape[0]!;
        // Clicking the first corner again closes the room.
        if (Math.hypot(first[0] - s[0], first[1] - s[1]) * v.s < 12) return finishShape(shape);
      }
      const last = shape?.[shape.length - 1];
      if (last && Math.hypot(last[0] - s[0], last[1] - s[1]) < 0.01) return; // same spot twice
      setShape([...(shape ?? []), s]);
      return;
    }
    if (tool === "wall") {
      const s = rp(snapWallPoint(p, chain, e.shiftKey));
      if (chain) {
        if (Math.hypot(chain[0] - s[0], chain[1] - s[1]) < 0.05) {
          setChain(null); // clicked the same spot again: stop
          return;
        }
        const w: PlanWall = { id: newId(), level, a: chain, b: s };
        onCommit({ ...plan, walls: [...plan.walls, w] });
      }
      setChain(s);
      return;
    }
    if (tool === "door") {
      const edge = nearestEdge(plan, level, p, 0.8);
      if (!edge) {
        toast("Click on a wall to add it");
        return;
      }
      const w = doorKind === "opening" ? (units === "ft" ? 6 * FT : 1.8) : doorKind === "window" ? (units === "ft" ? 4 * FT : 1.2) : units === "ft" ? 3 * FT : 0.9;
      const door: PlanDoor = { id: newId(), level, kind: doorKind, w: r3(w), x: r3(edge.point[0]), z: r3(edge.point[1]), angle: r3(edge.angle) };
      if (doorKind === "window") Object.assign(door, units === "ft" ? { sill: r3(3 * FT), height: r3(4 * FT) } : { sill: 0.9, height: 1.2 });
      onCommit({ ...plan, doors: [...plan.doors, door] });
      onSelect({ kind: "door", id: door.id });
      onTool("select");
      return;
    }
    if (kind === "vertex" || kind === "mid") {
      const idx = Number(target!.dataset.index);
      if (kind === "mid") {
        // Dragging the "+" on an edge adds a new corner there.
        const room = plan.rooms.find((r) => r.id === id);
        if (!room) return;
        const a = room.points[idx]!;
        const b = room.points[(idx + 1) % room.points.length]!;
        const pts = [...room.points];
        pts.splice(idx + 1, 0, rp([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]));
        onLive({ ...plan, rooms: plan.rooms.map((r) => (r.id === id ? { ...r, points: pts } : r)) });
        drag.current = { kind: "vertex", id, index: idx + 1, before: plan, moved: true };
      } else {
        drag.current = { kind: "vertex", id, index: idx, before: plan, moved: false };
      }
      return;
    }
    if (kind === "wend") {
      onSelect({ kind: "wall", id });
      drag.current = { kind: "wend", id, index: target!.dataset.index === "1" ? 1 : 0, before: plan, moved: false };
      return;
    }
    if (kind === "edge") {
      const a = target!.dataset.a!.split(",").map(Number) as P2;
      const b = target!.dataset.b!.split(",").map(Number) as P2;
      onSelect({ kind: "edge", id: `${a}|${b}`, a, b });
      drag.current = edgeDrag(plan, a, b, p);
      return;
    }
    if (kind === "item" || kind === "door" || kind === "room" || kind === "wall") {
      onSelect({ kind, id });
      drag.current = { kind: "move", what: kind, id, start: p, before: plan, moved: false };
      return;
    }
    onSelect(null);
    drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, cx: v.cx, cz: v.cz };
  };

  const onMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tool === "shape") setHover(snapPt(toWorld(e.clientX, e.clientY)));
    if (tool === "wall") setHover(snapWallPoint(toWorld(e.clientX, e.clientY), chain, e.shiftKey));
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
      const s = snapPt(p);
      d.now = { x: s[0], z: s[1] };
      setDraft({ a: d.start, b: d.now });
      return;
    }
    if (d.kind === "vertex") {
      const cur = planRef.current;
      const s = rp(snapPt(p));
      d.moved = true;
      onLive({ ...cur, rooms: cur.rooms.map((r) => (r.id === d.id ? { ...r, points: r.points.map((q, i) => (i === d.index ? s : q)) } : r)) });
      return;
    }
    if (d.kind === "wend") {
      const cur = planRef.current;
      const other = cur.walls.find((w) => w.id === d.id);
      const anchor = other ? (d.index === 0 ? other.b : other.a) : null;
      const s = rp(snapWallPoint(p, anchor, e.shiftKey, { id: d.id, index: d.index }));
      d.moved = true;
      onLive({ ...cur, walls: cur.walls.map((w) => (w.id === d.id ? { ...w, [d.index === 0 ? "a" : "b"]: s } : w)) });
      return;
    }
    if (d.kind === "edge") {
      const off = (p.x - d.start.x) * d.normal[0] + (p.z - d.start.z) * d.normal[1];
      if (!d.moved && Math.abs(off) * v.s < 4) return;
      d.moved = true;
      const o = round(off, snapRoom);
      d.offset = o;
      const mv = (q: P2): P2 => rp([q[0] + d.normal[0] * o, q[1] + d.normal[1] * o]);
      const b = d.before;
      onLive({
        ...b,
        rooms: b.rooms.map((r) => (d.rooms.has(r.id) ? { ...r, points: r.points.map((q, i) => (d.rooms.get(r.id)!.has(i) ? mv(q) : q)) } : r)),
        walls: b.walls.map((w) => (d.walls.has(w.id) ? { ...w, a: d.walls.get(w.id)!.includes(0) ? mv(w.a) : w.a, b: d.walls.get(w.id)!.includes(1) ? mv(w.b) : w.b } : w)),
        doors: b.doors.map((x) => (d.doors.has(x.id) ? { ...x, x: r3(x.x + d.normal[0] * o), z: r3(x.z + d.normal[1] * o) } : x)),
      });
      return;
    }
    // move
    const before = d.before;
    const dx = p.x - d.start.x;
    const dz = p.z - d.start.z;
    if (!d.moved && Math.hypot(dx, dz) * v.s < 4) return; // a click, not a drag
    d.moved = true;
    if (d.what === "room") {
      const r = before.rooms.find((o) => o.id === d.id);
      if (!r) return;
      const [x0, z0] = r.points[0]!;
      const ndx = round(x0 + dx, snapRoom) - x0;
      const ndz = round(z0 + dz, snapRoom) - z0;
      const inside = (q: Pt) => pointInPolygon([q.x, q.z], r.points) || edgesOf(r.points).some(([a, b]) => projectOnSegment([q.x, q.z], a, b).dist < 0.2);
      // Furniture and doors in the room move with it.
      onLive({
        ...before,
        rooms: before.rooms.map((o) => (o.id === d.id ? { ...o, points: o.points.map(([x, z]) => rp([x + ndx, z + ndz])) } : o)),
        items: before.items.map((o) => (o.level === r.level && inside(o) ? { ...o, x: r3(o.x + ndx), z: r3(o.z + ndz) } : o)),
        doors: before.doors.map((o) => (o.level === r.level && inside(o) ? { ...o, x: r3(o.x + ndx), z: r3(o.z + ndz) } : o)),
      });
    } else if (d.what === "wall") {
      const w = before.walls.find((o) => o.id === d.id);
      if (!w) return;
      const ndx = round(w.a[0] + dx, snapRoom) - w.a[0];
      const ndz = round(w.a[1] + dz, snapRoom) - w.a[1];
      onLive({ ...before, walls: before.walls.map((o) => (o.id === d.id ? { ...o, a: rp([o.a[0] + ndx, o.a[1] + ndz]), b: rp([o.b[0] + ndx, o.b[1] + ndz]) } : o)) });
    } else if (d.what === "item") {
      onLive({ ...before, items: before.items.map((o) => (o.id === d.id ? { ...o, x: r3(round(o.x + dx, snapItem)), z: r3(round(o.z + dz, snapItem)) } : o)) });
    } else {
      // Doors slide along walls and hop to the nearest wall.
      const edge = nearestEdge(before, level, p, 1.2);
      if (!edge) return;
      onLive({ ...before, doors: before.doors.map((o) => (o.id === d.id ? { ...o, x: r3(edge.point[0]), z: r3(edge.point[1]), angle: r3(edge.angle) } : o)) });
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
      const room: PlanRoom = { id: newId(), level, name: `Room ${plan.rooms.length + 1}`, points: [rp([x, z]), rp([x + w, z]), rp([x + w, z + dd]), rp([x, z + dd])], floor: "oak" };
      onCommit({ ...plan, rooms: [...plan.rooms, room] });
      onSelect({ kind: "room", id: room.id });
      onTool("select");
    } else if ((d.kind === "move" || d.kind === "vertex" || d.kind === "wend" || d.kind === "edge") && d.moved) {
      onCommit(planRef.current, d.before);
      if (d.kind === "edge") {
        // Keep the moved wall selected.
        const mv = (q: P2): P2 => rp([q[0] + d.normal[0] * d.offset, q[1] + d.normal[1] * d.offset]);
        const a = mv(d.a);
        const b = mv(d.b);
        onSelect({ kind: "edge", id: `${a}|${b}`, a, b });
      }
    }
  };

  // Double-click a corner to remove it (a room keeps at least 3).
  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool === "shape" && shape) return finishShape(shape);
    if (tool === "wall") return setChain(null);
    const target = (e.target as Element).closest("[data-kind='vertex']") as HTMLElement | null;
    if (!target) return;
    const id = target.dataset.id!;
    const idx = Number(target.dataset.index);
    const room = plan.rooms.find((r) => r.id === id);
    if (!room) return;
    if (room.points.length <= 3) return toast("A room needs at least 3 corners");
    onCommit({ ...plan, rooms: plan.rooms.map((r) => (r.id === id ? { ...r, points: r.points.filter((_, i) => i !== idx) } : r)) });
  };

  // Grid spacing: 1 ft / 5 ft, or 0.5 m / 1 m.
  const minor = units === "ft" ? FT : 0.5;
  const major = units === "ft" ? 5 * FT : 1;
  const showMinor = minor * v.s >= 8;
  const left = v.cx - size.w / 2 / v.s;
  const top = v.cz - size.h / 2 / v.s;
  const px = (n: number) => n / v.s; // screen pixels → meters (for line widths and text)
  const { walls, low } = useMemo(() => wallSegments(plan, level), [plan, level]);
  const freeWalls = plan.walls.filter((w) => w.level === level);
  const selWall = sel?.kind === "wall" ? freeWalls.find((w) => w.id === sel.id) : undefined;
  const selEdge = sel?.kind === "edge" ? sel : undefined;
  const levelIndex = plan.levels.findIndex((l) => l.id === level);
  const below = levelIndex > 0 ? plan.levels[levelIndex - 1]!.id : null;
  const rooms = plan.rooms.filter((r) => r.level === level);
  const ghosts = below ? plan.rooms.filter((r) => r.level === below) : [];
  const selRoom = sel?.kind === "room" ? rooms.find((r) => r.id === sel.id) : undefined;
  const handle = px(14);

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
      <svg
        ref={svg}
        className="plan-svg"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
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

          {/* The floor below, faintly, to line things up. */}
          {ghosts.map((r) => (
            <polygon key={r.id} points={r.points.map((q) => q.join(",")).join(" ")} className="plan-ghost" strokeWidth={px(1.5)} strokeDasharray={`${px(5)} ${px(4)}`} />
          ))}

          {rooms.map((r) => {
            const [lx, lz] = labelPoint(r.points);
            const b = bbox(r.points);
            return (
              <g key={r.id} data-kind="room" data-id={r.id} className="plan-room">
                <polygon points={r.points.map((q) => q.join(",")).join(" ")} fill={`url(#floor-${r.floor})`} />
                <text x={lx} y={lz} fontSize={px(14)} className="plan-room-name" textAnchor="middle">
                  {r.name}
                </text>
                <text x={lx} y={lz + px(17)} fontSize={px(11.5)} className="plan-room-area" textAnchor="middle">
                  {isAxisRect(r.points) ? `${lengthLabel(b.x1 - b.x0, units)} × ${lengthLabel(b.z1 - b.z0, units)}` : areaLabel(Math.abs(polygonArea(r.points)), units)}
                </text>
              </g>
            );
          })}

          {walls.map((w, i) => (
            <line key={i} x1={w.a[0]} y1={w.a[1]} x2={w.b[0]} y2={w.b[1]} className="plan-wall" strokeWidth={WALL_THICKNESS} strokeLinecap="round" />
          ))}
          {low.map((w, i) => (
            <line key={`low${i}`} x1={w.a[0]} y1={w.a[1]} x2={w.b[0]} y2={w.b[1]} className="plan-wall low" strokeWidth={WALL_THICKNESS} strokeLinecap="round" />
          ))}
          {/* Invisible, wider lines to pick wall pieces: room walls first, free-standing walls on top. */}
          {tool === "select" &&
            walls.map((w, i) => (
              <line key={`hit${i}`} data-kind="edge" data-a={w.a.join(",")} data-b={w.b.join(",")} x1={w.a[0]} y1={w.a[1]} x2={w.b[0]} y2={w.b[1]} className="wall-hit" strokeWidth={Math.max(WALL_THICKNESS, px(10))} />
            ))}
          {tool === "select" &&
            freeWalls.map((w) => (
              <line key={w.id} data-kind="wall" data-id={w.id} x1={w.a[0]} y1={w.a[1]} x2={w.b[0]} y2={w.b[1]} className="wall-hit free" strokeWidth={Math.max(WALL_THICKNESS, px(12))} />
            ))}
          {selEdge && <line x1={selEdge.a[0]} y1={selEdge.a[1]} x2={selEdge.b[0]} y2={selEdge.b[1]} className="wall-selected" strokeWidth={WALL_THICKNESS} strokeLinecap="round" />}
          {selWall && (
            <g>
              <line x1={selWall.a[0]} y1={selWall.a[1]} x2={selWall.b[0]} y2={selWall.b[1]} className="wall-selected" strokeWidth={WALL_THICKNESS} strokeLinecap="round" />
              <text x={(selWall.a[0] + selWall.b[0]) / 2} y={(selWall.a[1] + selWall.b[1]) / 2 - px(12)} fontSize={px(11)} textAnchor="middle" className="edge-length">
                {lengthLabel(Math.hypot(selWall.b[0] - selWall.a[0], selWall.b[1] - selWall.a[1]), units)}
              </text>
              {[selWall.a, selWall.b].map(([x, z], i) => (
                <circle key={i} data-kind="wend" data-id={selWall.id} data-index={i} cx={x} cy={z} r={px(8)} className="wall-end" strokeWidth={px(2)} />
              ))}
            </g>
          )}
          {tool === "wall" && chain && hover && (
            <g className="room-draft">
              <line x1={chain[0]} y1={chain[1]} x2={hover[0]} y2={hover[1]} className="wall-draft" strokeWidth={WALL_THICKNESS} strokeLinecap="round" />
              <text x={(chain[0] + hover[0]) / 2} y={(chain[1] + hover[1]) / 2 - px(12)} fontSize={px(12)} textAnchor="middle">
                {lengthLabel(Math.hypot(hover[0] - chain[0], hover[1] - chain[1]), units)}
              </text>
            </g>
          )}
          {tool === "wall" && hover && <circle cx={hover[0]} cy={hover[1]} r={px(4)} className="shape-cursor" />}

          {plan.items
            .filter((it) => it.level === level)
            .map((it) => {
              const cat = CATALOG_BY_TYPE[it.type];
              const isSel = sel?.kind === "item" && sel.id === it.id;
              const iconSize = Math.min(it.w, it.d, 0.9) * 0.62;
              if (it.type === "roof_gable") {
                // Roofs cover whole rooms: draw just a dashed outline and the ridge, and pick them by the outline.
                return (
                  <g key={it.id} data-kind="item" data-id={it.id} transform={`translate(${it.x} ${it.z}) rotate(${it.rot})`} className={`plan-roof ${isSel ? "selected" : ""}`}>
                    <title>Pitched roof (the ridge runs along the long line)</title>
                    <rect x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} className="roof-hit" strokeWidth={px(14)} />
                    <rect x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} className="roof-outline" strokeWidth={px(isSel ? 2.5 : 1.5)} strokeDasharray={`${px(8)} ${px(5)}`} />
                    <line x1={-it.w / 2} x2={it.w / 2} y1={0} y2={0} className="roof-outline" strokeWidth={px(isSel ? 2.5 : 1.5)} />
                  </g>
                );
              }
              return (
                <g key={it.id} data-kind="item" data-id={it.id} transform={`translate(${it.x} ${it.z}) rotate(${it.rot})`} className={`plan-item ${isSel ? "selected" : ""}`}>
                  <title>{cat?.label ?? it.type}</title>
                  {cat?.light ? (
                    <ellipse rx={it.w / 2} ry={it.d / 2} fill={GROUP_COLOR[cat.group]} strokeWidth={px(isSel ? 2 : 1)} />
                  ) : (
                    <rect x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} rx={Math.min(it.w, it.d) * 0.12} fill={cat ? GROUP_COLOR[cat.group] : "#999"} fillOpacity={it.type === "rug" ? 0.45 : 0.92} strokeWidth={px(isSel ? 2 : 1)} />
                  )}
                  {it.type === "stairs" &&
                    Array.from({ length: 14 }, (_, i) => (
                      <line key={i} x1={-it.w / 2} x2={it.w / 2} y1={-it.d / 2 + ((i + 1) * it.d) / 15} y2={-it.d / 2 + ((i + 1) * it.d) / 15} className="front-edge" strokeWidth={px(1)} />
                    ))}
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
          {plan.doors
            .filter((d) => d.level === level)
            .map((d) => {
              const isSel = sel?.kind === "door" && sel.id === d.id;
              const hw = d.w / 2;
              return (
                <g key={d.id} data-kind="door" data-id={d.id} transform={`translate(${d.x} ${d.z}) rotate(${d.angle})`} className={`plan-door ${d.kind} ${isSel ? "selected" : ""}`}>
                  {d.kind === "door" && <path d={`M ${-hw} 0 L ${-hw} ${d.w} A ${d.w} ${d.w} 0 0 0 ${hw} 0`} strokeWidth={px(1.5)} />}
                  {d.kind === "doorway" && <path d={`M ${-hw} -0.1 V 0.1 M ${hw} -0.1 V 0.1`} strokeWidth={px(2)} />}
                  {d.kind === "opening" && <path d={`M ${-hw} 0 H ${hw}`} strokeWidth={px(1.5)} strokeDasharray={`${px(4)} ${px(4)}`} />}
                  {d.kind === "window" && <rect x={-hw} y={-WALL_THICKNESS / 2} width={d.w} height={WALL_THICKNESS} className="window-glass" strokeWidth={px(1.5)} />}
                  {d.kind === "window" && <path d={`M ${-hw} 0 H ${hw}`} strokeWidth={px(1)} />}
                  {d.kind === "door" && <path d={`M ${-hw} 0 L ${-hw} ${d.w} A ${d.w} ${d.w} 0 0 0 ${hw} 0 Z`} className="door-hit" />}
                  <rect x={-hw - px(3)} y={-Math.max(0.15, px(9))} width={d.w + px(6)} height={Math.max(0.3, px(18))} className="door-hit" />
                </g>
              );
            })}


          {selRoom && (
            <g className="room-select">
              <polygon points={selRoom.points.map((q) => q.join(",")).join(" ")} strokeWidth={px(2)} strokeDasharray={`${px(6)} ${px(4)}`} />
              {edgesOf(selRoom.points).map(([a, b], i) => {
                const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (len * v.s < 40) return null;
                const mx = (a[0] + b[0]) / 2;
                const mz = (a[1] + b[1]) / 2;
                return (
                  <g key={`m${i}`}>
                    <text x={a[0] + (b[0] - a[0]) * 0.28} y={a[1] + (b[1] - a[1]) * 0.28 + px(4)} fontSize={px(11)} textAnchor="middle" className="edge-length">
                      {lengthLabel(len, units)}
                    </text>
                    <g data-kind="mid" data-id={selRoom.id} data-index={i} className="mid-handle">
                      <circle cx={mx} cy={mz} r={px(8)} strokeWidth={px(1.5)} />
                      <path d={`M ${mx - px(4)} ${mz} H ${mx + px(4)} M ${mx} ${mz - px(4)} V ${mz + px(4)}`} strokeWidth={px(1.5)} />
                    </g>
                  </g>
                );
              })}
              {selRoom.points.map(([x, z], i) => (
                <rect key={i} data-kind="vertex" data-id={selRoom.id} data-index={i} x={x - handle / 2} y={z - handle / 2} width={handle} height={handle} rx={px(3)} className="handle" strokeWidth={px(2)} />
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

          {tool === "shape" && shape && (
            <g className="room-draft">
              <polyline points={[...shape, ...(hover ? [hover] : [])].map((q) => q.join(",")).join(" ")} strokeWidth={px(2)} />
              {hover && shape.length > 0 && (
                <text x={hover[0] + px(10)} y={hover[1] - px(10)} fontSize={px(12)}>
                  {lengthLabel(Math.hypot(hover[0] - shape[shape.length - 1]![0], hover[1] - shape[shape.length - 1]![1]), units)}
                </text>
              )}
              {shape.map(([x, z], i) => (
                <circle key={i} cx={x} cy={z} r={px(i === 0 && shape.length >= 3 ? 8 : 4)} className={i === 0 && shape.length >= 3 ? "shape-start" : "shape-corner"} strokeWidth={px(2)} />
              ))}
            </g>
          )}
          {tool === "shape" && hover && <circle cx={hover[0]} cy={hover[1]} r={px(3.5)} className="shape-cursor" />}
        </g>
      </svg>

      {rooms.length === 0 && !draft && !shape && (
        <div className="plan-empty">
          <Icon name="home" size={36} />
          <strong>{plan.levels.length > 1 ? `Draw the rooms on “${plan.levels[levelIndex]?.name}”` : "Start with your first room"}</strong>
          <span>
            Pick <b>Rectangle room</b> and drag on the grid, or <b>Any shape</b> and click each corner. Each square is {units === "ft" ? "1 foot (bold lines every 5 feet)" : "50 cm (bold lines every metre)"}.
            {ghosts.length > 0 && " The dashed lines are the floor below."}
          </span>
          <button className="btn primary small" onClick={() => onTool("room")}>
            Draw a room
          </button>
        </div>
      )}
      <div className="plan-zoom">
        <button
          className="d-btn"
          onClick={() => {
            const r = svg.current!.getBoundingClientRect();
            zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25);
          }}
          aria-label="Zoom in"
        >
          <Icon name="plus" size={18} />
        </button>
        <button
          className="d-btn"
          onClick={() => {
            const r = svg.current!.getBoundingClientRect();
            zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8);
          }}
          aria-label="Zoom out"
        >
          −
        </button>
        <button className="d-btn" onClick={() => setView(fitView(plan, size))} aria-label="Fit house" title="Fit the whole house">
          <Icon name="cube" size={16} />
        </button>
      </div>
      <div className="plan-hint">
        {tool === "room"
          ? "Drag to draw a rectangle room"
          : tool === "wall"
            ? chain
              ? "Click where this wall ends: it snaps straight (90°) or diagonal (45°) when close; hold Shift to lock · same spot, double-click or Esc to stop"
              : "Click where the wall starts. Walls snap to corners and the ends of other walls"
          : tool === "shape"
            ? shape && shape.length >= 3
              ? "Click the first corner (or press Enter / double-click) to finish · Backspace undoes a corner · Esc cancels"
              : "Click each corner of the room in order"
            : tool === "door"
              ? `Click on a wall to add a ${DOOR_KINDS.find((k) => k.kind === doorKind)!.label.toLowerCase()}`
              : selWall
                ? "Drag the wall to move it, or drag a round end to change its length and angle"
              : selEdge
                ? "Drag this wall to move it; the rooms on both sides follow. Delete takes it out"
              : selRoom
                ? "Drag corners to reshape · drag a + to add a corner · double-click a corner to remove it"
                : "Drag to move · R rotates · Delete removes · scroll to zoom · drag empty space to pan"}
      </div>
    </div>
  );
}

/** Everything that moves when a piece of room wall is dragged: matching room edges (in every room), free walls and doors on that line. */
function edgeDrag(plan: HousePlan, a: P2, b: P2, start: Pt): Drag {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const normal: P2 = [-u[1], u[0]];
  const off = (q: P2) => (q[0] - a[0]) * normal[0] + (q[1] - a[1]) * normal[1];
  const along = (q: P2) => (q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1];
  const onLine = (q: P2) => Math.abs(off(q)) < 0.03;
  const overlaps = (p: P2, q: P2) => Math.min(Math.max(along(p), along(q)), len) - Math.max(Math.min(along(p), along(q)), 0) > 0.01;
  const level = plan.rooms.find((r) => r.points.some((q) => onLine(q)))?.level;
  const rooms = new Map<string, Set<number>>();
  for (const r of plan.rooms) {
    if (r.level !== level) continue;
    r.points.forEach((p, i) => {
      const q = r.points[(i + 1) % r.points.length]!;
      if (onLine(p) && onLine(q) && overlaps(p, q)) {
        const set = rooms.get(r.id) ?? new Set<number>();
        set.add(i).add((i + 1) % r.points.length);
        rooms.set(r.id, set);
      }
    });
  }
  const walls = new Map<string, (0 | 1)[]>();
  for (const w of plan.walls) if (w.level === level && onLine(w.a) && onLine(w.b) && overlaps(w.a, w.b)) walls.set(w.id, [0, 1]);
  const doors = new Set(plan.doors.filter((d) => d.level === level && Math.abs(off([d.x, d.z])) < 0.3 && along([d.x, d.z]) > -0.05 && along([d.x, d.z]) < len + 0.05).map((d) => d.id));
  return { kind: "edge", a, b, offset: 0, start, normal, before: plan, moved: false, rooms, walls, doors };
}

function fitView(plan: HousePlan, size: { w: number; h: number }) {
  const xs: number[] = [];
  const zs: number[] = [];
  for (const r of plan.rooms) for (const [x, z] of r.points) xs.push(x), zs.push(z);
  for (const it of plan.items) xs.push(it.x), zs.push(it.z);
  for (const w of plan.walls) xs.push(w.a[0], w.b[0]), zs.push(w.a[1], w.b[1]);
  if (!xs.length) return { cx: 5, cz: 4, s: clamp(Math.min(size.w / 14, size.h / 11), 20, 90) };
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const s = clamp(Math.min(size.w / (x1 - x0 + 2), size.h / (z1 - z0 + 2)), 10, 200);
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, s };
}

/* ---------- 3D preview inside the designer ---------- */

const PREVIEW_CONFIG: HouseConfig = { markers: [], camera: null, cutaway: null, rotationY: 0 };

function Preview3D({ plan, level }: { plan: HousePlan; level: string }) {
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  // The slider reaches the top of the whole model (roofs and chimney included), not just the walls.
  const top = Math.max(plan.levels.length * (plan.wallHeight + SLAB), bounds ? bounds.height + 0.1 : 0);
  // Start at the storey being edited, with walls cut low enough to see the furniture.
  const [cut, setCut] = useState(() => levelElevation(plan, level) + Math.min(1.6, plan.wallHeight));
  const controls = useRef<any>(null);
  if (!plan.rooms.length)
    return (
      <div className="plan-empty static">
        <strong>Draw a room first</strong>
        <span>The 3D view appears once there's something to show.</span>
      </div>
    );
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
        <input type="range" min={0.3} max={top} step={0.05} value={cut} onChange={(e) => setCut(Number(e.target.value))} />
      </label>
    </div>
  );
}

/* ---------- right-hand panel ---------- */

function Inspector({
  plan,
  level,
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
  onImport,
  onOpenDesign,
  onClear,
}: {
  plan: HousePlan;
  level: string;
  sel: Sel;
  selected: PlanRoom | PlanItem | PlanDoor | PlanWall | null;
  units: Units;
  entities: Record<string, Entity>;
  areaNames: string[];
  onUpdate: (p: Patch) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onRotate: (deg: number) => void;
  onUnits: (u: Units) => void;
  onPlan: (p: HousePlan) => void;
  onImport: (file: File) => Promise<void>;
  onOpenDesign: (file: File) => Promise<void>;
  onClear: () => void;
}) {
  if (sel?.kind === "edge") {
    const len = Math.hypot(sel.b[0] - sel.a[0], sel.b[1] - sel.a[1]);
    return (
      <div className="inspector">
        <h3>Wall piece</h3>
        <p className="muted small">{lengthLabel(len, units)} long · part of the rooms' outline.</p>
        <p className="muted small">Drag it on the plan to move it: the rooms on both sides change shape to follow, and doors and windows in it move along.</p>
        <div className="inspector-actions">
          <button className="btn small danger-btn" onClick={onRemove}>
            Remove this wall
          </button>
        </div>
        <p className="muted small">Removing it leaves the rooms joined, open-plan. To put it back, click the dashed gap and delete it.</p>
      </div>
    );
  }

  if (sel?.kind === "wall" && selected) {
    const w = selected as PlanWall;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const full = isFullWall(plan, w);
    const setLength = (m: number) => {
      const k = m / (len || 1);
      onUpdate({ b: rp([w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k]) });
    };
    return (
      <div className="inspector">
        <h3>Wall</h3>
        <LengthField label="Length" value={len} units={units} min={0.05} max={100} onChange={setLength} />
        <div className="field">
          <span>Height</span>
          <div className="segmented">
            <button className={full ? "active" : ""} onClick={() => onUpdate({ height: undefined })}>
              To the ceiling
            </button>
            <button className={!full ? "active" : ""} onClick={() => onUpdate({ height: HALF_WALL })}>
              Half wall
            </button>
          </div>
        </div>
        {!full && <LengthField label="Wall height" value={w.height ?? HALF_WALL} units={units} min={0.1} max={plan.wallHeight} onChange={(v) => onUpdate({ height: v })} />}
        <p className="muted small">Full-height walls join up with room walls, and you can put doors and windows in them.</p>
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

  if (!sel || !selected) {
    const linked = plan.items.filter((i) => i.entity_id).length;
    return (
      <div className="inspector">
        <h3>House</h3>
        <p className="muted small">
          {plan.levels.length} floor{plan.levels.length === 1 ? "" : "s"} · {plan.rooms.length} room{plan.rooms.length === 1 ? "" : "s"} · {plan.walls.length} wall piece{plan.walls.length === 1 ? "" : "s"} · {plan.items.length} item{plan.items.length === 1 ? "" : "s"} · {linked} linked to devices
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
        <Levels plan={plan} current={level} onPlan={onPlan} />
        <OutsideColours plan={plan} onPlan={onPlan} />
        <div className="tips">
          <h4>How it works</h4>
          <ol>
            <li>
              <b>Rectangle room</b>: drag out a room. <b>Any shape</b>: click each corner, for L-shapes and angled walls. Rooms that touch share a wall. <b>Wall</b>: click where a straight wall starts and ends. Click any wall to move it or take it out.
            </li>
            <li>
              Pick a <b>Door</b>, <b>Doorway</b> (no door), <b>Wide opening</b> (open-plan) or <b>Window</b> and click a wall.
            </li>
            <li>Click furniture on the left (or drag it onto the plan).</li>
            <li>Click a lamp or ceiling light and link it to its Home Assistant device, so it glows and can be tapped in the 3D view.</li>
            <li>
              Use <b>+</b> at the top to add an upstairs or basement, and <b>Stairs</b> from the Other group.
            </li>
            <li>
              <b>Save</b> when you're done.
            </li>
          </ol>
        </div>
        <DesignFile plan={plan} onOpen={onOpenDesign} />
        <ImportScan onImport={onImport} />
        {(plan.rooms.length > 0 || plan.items.length > 0 || plan.walls.length > 0) && (
          <button className="btn small danger-btn" onClick={onClear}>
            Clear everything
          </button>
        )}
      </div>
    );
  }

  if (sel.kind === "room") {
    const r = selected as PlanRoom;
    const b = bbox(r.points);
    const rect = isAxisRect(r.points);
    const setSize = (w: number, d: number) => onUpdate({ points: [rp([b.x0, b.z0]), rp([b.x0 + w, b.z0]), rp([b.x0 + w, b.z0 + d]), rp([b.x0, b.z0 + d])] });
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
        {rect ? (
          <div className="field-row">
            <LengthField label="Width" value={b.x1 - b.x0} units={units} min={0.3} max={100} onChange={(v) => setSize(v, b.z1 - b.z0)} />
            <LengthField label="Depth" value={b.z1 - b.z0} units={units} min={0.3} max={100} onChange={(v) => setSize(b.x1 - b.x0, v)} />
          </div>
        ) : (
          <p className="muted small">
            {r.points.length} corners · {lengthLabel(b.x1 - b.x0, units)} × {lengthLabel(b.z1 - b.z0, units)} overall. Drag the corners on the plan to reshape it.
          </p>
        )}
        <p className="muted small">{areaLabel(Math.abs(polygonArea(r.points)), units)}</p>
        <FloorPicker value={r.floor} onPick={(floor) => onUpdate({ floor })} />
        <label className="field">
          <span>Ceiling</span>
          <div className="segmented">
            <button className={!r.openAbove ? "active" : ""} onClick={() => onUpdate({ openAbove: undefined })}>
              Normal
            </button>
            <button className={r.openAbove ? "active" : ""} onClick={() => onUpdate({ openAbove: true })}>
              Open to above
            </button>
          </div>
          <small className="muted">Open to above: no ceiling or roof over this room, for a two-storey foyer or great room.</small>
        </label>
        <label className="field">
          <span>Inside or outside</span>
          <div className="segmented">
            <button className={!r.outdoor ? "active" : ""} onClick={() => onUpdate({ outdoor: undefined })}>
              Inside
            </button>
            <button className={r.outdoor ? "active" : ""} onClick={() => onUpdate({ outdoor: true })}>
              Outside
            </button>
          </div>
          <small className="muted">Outside: a porch or deck. No walls, floor or ceiling are drawn, but you can still put devices in it.</small>
        </label>
        <div className="inspector-actions">
          <button className="btn small" onClick={onDuplicate}>
            Duplicate
          </button>
          <button className="btn small danger-btn" onClick={onRemove}>
            Delete room
          </button>
        </div>
        <p className="muted small">Moving a room moves the furniture and doors in it too.</p>
      </div>
    );
  }

  if (sel.kind === "door") {
    const d = selected as PlanDoor;
    const kind = DOOR_KINDS.find((k) => k.kind === d.kind);
    return (
      <div className="inspector">
        <h3>{kind?.label ?? "Door"}</h3>
        <div className="field">
          <span>Type</span>
          <div className="segmented wrap">
            {DOOR_KINDS.map((k) => (
              <button
                key={k.kind}
                className={d.kind === k.kind ? "active" : ""}
                onClick={() =>
                  onUpdate(
                    k.kind === "window"
                      ? { kind: k.kind, sill: d.sill ?? 0.9, height: d.height ?? 1.2, style: undefined, color: undefined }
                      : k.kind === "door"
                        ? { kind: k.kind, sill: undefined, height: undefined, shutters: undefined }
                        : { kind: k.kind, sill: undefined, height: undefined, style: undefined, color: undefined, shutters: undefined },
                  )
                }
                title={k.hint}
              >
                {k.label}
              </button>
            ))}
          </div>
        </div>
        <LengthField label="Width" value={d.w} units={units} min={0.3} max={12} onChange={(v) => onUpdate({ w: v })} />
        {d.kind === "window" && (
          <div className="field-row">
            <LengthField label="Off the floor" value={d.sill ?? 0.9} units={units} min={0} max={4} onChange={(v) => onUpdate({ sill: v })} />
            <LengthField label="Height" value={d.height ?? 1.2} units={units} min={0.2} max={4} onChange={(v) => onUpdate({ height: v })} />
          </div>
        )}
        {d.kind === "window" && (
          <div className="field">
            <span>Shutters</span>
            <div className="segmented">
              <button className={!d.shutters ? "active" : ""} onClick={() => onUpdate({ shutters: undefined })}>
                None
              </button>
              <button className={d.shutters ? "active" : ""} onClick={() => onUpdate({ shutters: true })}>
                Shutters
              </button>
            </div>
            <small className="muted">Shown on the outside, in the Shutter colour chosen under Outside (with nothing selected).</small>
          </div>
        )}
        {d.kind === "door" && (
          <>
            <div className="field">
              <span>Style</span>
              <div className="segmented">
                <button className={!d.style ? "active" : ""} onClick={() => onUpdate({ style: undefined })}>
                  Hinged
                </button>
                <button className={d.style === "slider" ? "active" : ""} onClick={() => onUpdate({ style: "slider" })}>
                  Sliding glass
                </button>
                <button className={d.style === "garage" ? "active" : ""} onClick={() => onUpdate({ style: "garage" })}>
                  Garage
                </button>
              </div>
            </div>
            <div className="field">
              <span>{d.style === "slider" ? "Frame colour" : "Colour"}</span>
              <div className="swatches">
                {DOOR_COLOURS.map(([name, colour]) => (
                  <button
                    key={colour}
                    title={name}
                    aria-label={`Door colour: ${name}`}
                    className={`swatch ${(d.color ?? "#f4f2ec") === colour ? "active" : ""}`}
                    style={{ background: colour }}
                    onClick={() => onUpdate({ color: colour === "#f4f2ec" ? undefined : colour })}
                  />
                ))}
              </div>
            </div>
          </>
        )}
        <p className="muted small">{kind?.hint}. Drag it along a wall to move it.</p>
        <div className="inspector-actions">
          <button className="btn small danger-btn" onClick={onRemove}>
            Delete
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
        <LengthField label={it.type === "stairs" ? "Length" : "Depth"} value={it.d} units={units} min={0.05} max={20} onChange={(v) => onUpdate({ d: v })} />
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
      {it.type === "stairs" ? (
        <p className="muted small">The stairs climb away from the thick front edge, up to the floor above. Leave that spot upstairs open (no room drawn over it) so there's a stairwell.</p>
      ) : (
        <DeviceLink item={it} plan={plan} light={Boolean(cat?.light)} entities={entities} onChange={(entity_id) => onUpdate({ entity_id })} />
      )}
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

const DOOR_COLOURS = [
  ["White", "#f4f2ec"],
  ["Oak", "#a57a4c"],
  ["Walnut", "#5e4030"],
  ["Green", "#2f5e3e"],
  ["Red", "#8e2f2a"],
  ["Navy", "#2c3e5c"],
  ["Grey", "#6d7378"],
  ["Black", "#25272b"],
] as const;

const SIDING = [
  ["White", "#f2f1ec"],
  ["Cream", "#e9e0c9"],
  ["Beige", "#d9c9a8"],
  ["Tan", "#c4ad86"],
  ["Light grey", "#c9cccd"],
  ["Grey", "#8f969b"],
  ["Blue-grey", "#7f93a6"],
  ["Sage", "#a3b29a"],
  ["Navy", "#3e4f66"],
  ["Brick", "#9a5341"],
] as const;
const TRIM = [
  ["White", "#fbfbf8"],
  ["Cream", "#efe8d6"],
  ["Dark grey", "#4a4e54"],
  ["Black", "#25272b"],
] as const;
const ROOF = [
  ["Light tan", "#a99d88"],
  ["Weathered", "#8c8272"],
  ["Brown", "#6b5443"],
  ["Slate grey", "#6a7078"],
  ["Charcoal", "#44474c"],
  ["Black", "#2a2b2e"],
  ["Terracotta", "#a5583c"],
] as const;
const SHUTTERS = [
  ["Dark green", "#2f4a35"],
  ["Black", "#25272b"],
  ["Navy", "#2c3e5c"],
  ["Burgundy", "#6b2a2a"],
  ["Grey", "#6d7378"],
  ["White", "#fbfbf8"],
] as const;
const DEFAULT_EXTERIOR = { siding: "#e9e0c9", trim: "#fbfbf8", roof: "#a99d88" };

/** Siding, trim and roof colours for the outside of the house (or plain white walls and a grey roof). */
function OutsideColours({ plan, onPlan }: { plan: HousePlan; onPlan: (p: HousePlan) => void }) {
  const ext = plan.exterior;
  const set = (key: "siding" | "trim" | "roof" | "shutters", colour: string) => onPlan({ ...plan, exterior: { ...(ext ?? DEFAULT_EXTERIOR), [key]: colour } });
  const row = (label: string, key: "siding" | "trim" | "roof" | "shutters", options: readonly (readonly [string, string])[]) => (
    <div className="outside-row">
      <small className="muted">{label}</small>
      <div className="swatches">
        {options.map(([name, colour]) => (
          <button key={colour} title={name} aria-label={`${label}: ${name}`} className={`swatch ${ext?.[key] === colour ? "active" : ""}`} style={{ background: colour }} onClick={() => set(key, colour)} />
        ))}
      </div>
    </div>
  );
  return (
    <div className="field">
      <span>Outside</span>
      <div className="segmented">
        <button className={!ext ? "active" : ""} onClick={() => onPlan({ ...plan, exterior: undefined })}>
          Plain
        </button>
        <button className={ext ? "active" : ""} onClick={() => !ext && onPlan({ ...plan, exterior: DEFAULT_EXTERIOR })}>
          Siding and shingles
        </button>
      </div>
      {ext && (
        <>
          {row("Siding", "siding", SIDING)}
          {row("Trim", "trim", TRIM)}
          {row("Roof", "roof", ROOF)}
          {row("Shutters", "shutters", SHUTTERS)}
        </>
      )}
      <small className="muted">Add a <b>Pitched roof</b> and <b>Chimney</b> from the Other group. Drag the Walls slider up in 3D to see the outside.</small>
    </div>
  );
}

/** Reads a design saved with "Save to file". The server checks it fully when it's saved to the app. */
function readDesignFile(text: string): HousePlan {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a house design (it should be a .json file saved from here).");
  }
  const d = data as Partial<HousePlan> | null;
  if (!d || typeof d !== "object" || !Array.isArray(d.rooms) || !Array.isArray(d.levels) || d.levels.length === 0) {
    throw new Error("That file isn't a house design (it should be a .json file saved from here).");
  }
  return {
    version: 2,
    wallHeight: typeof d.wallHeight === "number" ? d.wallHeight : 2.5,
    levels: d.levels,
    rooms: d.rooms,
    walls: Array.isArray(d.walls) ? d.walls : [],
    doors: Array.isArray(d.doors) ? d.doors : [],
    items: Array.isArray(d.items) ? d.items : [],
    ...(d.exterior && typeof d.exterior === "object" ? { exterior: d.exterior } : {}),
  } as HousePlan;
}

function DesignFile({ plan, onOpen }: { plan: HousePlan; onOpen: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const download = () => {
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    a.href = url;
    a.download = `house-design-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Design saved to your Downloads folder");
  };
  return (
    <div className="field import-scan">
      <span>Design file</span>
      <div className="row-btns">
        <button className="btn small" onClick={download}>
          <Icon name="download" size={16} /> Save to file
        </button>
        <button className="btn small" onClick={() => input.current?.click()}>
          <Icon name="upload" size={16} /> Open from file
        </button>
      </div>
      <small className="muted">Keep a copy of your design on this computer, or work on it without changing the house everyone sees. Only the Save button at the top updates the app.</small>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) await onOpen(f);
        }}
      />
    </div>
  );
}

function ImportScan({ onImport }: { onImport: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="field import-scan">
      <span>Start from a room scan</span>
      <button className="btn small" disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="upload" size={16} /> {busy ? "Reading scan…" : "Import a scan (.glb)"}
      </button>
      <small className="muted">Turns a LiDAR room scan (for example from Polycam, exported as GLTF / .glb) into rooms, doors, windows and furniture you can edit.</small>
      <input
        ref={input}
        type="file"
        accept=".glb,model/gltf-binary"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          try {
            await onImport(f);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function Levels({ plan, current, onPlan }: { plan: HousePlan; current: string; onPlan: (p: HousePlan) => void }) {
  const removeLevel = (id: string) => {
    const name = plan.levels.find((l) => l.id === id)?.name ?? "this floor";
    const count = plan.rooms.filter((r) => r.level === id).length + plan.items.filter((i) => i.level === id).length;
    if (count && !window.confirm(`Delete “${name}” and everything drawn on it?`)) return;
    onPlan({
      ...plan,
      levels: plan.levels.filter((l) => l.id !== id),
      rooms: plan.rooms.filter((r) => r.level !== id),
      walls: plan.walls.filter((w) => w.level !== id),
      doors: plan.doors.filter((d) => d.level !== id),
      items: plan.items.filter((i) => i.level !== id),
    });
  };
  return (
    <div className="field">
      <span>Floors (top to bottom)</span>
      <div className="level-list">
        {[...plan.levels].reverse().map((l) => (
          <div key={l.id} className={`level-row ${l.id === current ? "current" : ""}`}>
            <input value={l.name} maxLength={30} onChange={(e) => onPlan({ ...plan, levels: plan.levels.map((o) => (o.id === l.id ? { ...o, name: e.target.value } : o)) })} aria-label="Floor name" />
            {plan.levels.length > 1 && (
              <button className="d-btn" onClick={() => removeLevel(l.id)} aria-label={`Delete ${l.name}`} title="Delete this floor">
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
      <small className="muted">Add a floor with the + next to the floor buttons at the top.</small>
    </div>
  );
}

function FloorPicker({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const groups = ["Wood", "Tile & stone", "Carpet", "Other"] as const;
  const current = FLOORS.find((f) => f.id === value);
  return (
    <div className="field">
      <span>Floor: {current?.label ?? value}</span>
      {groups.map((g) => (
        <div key={g} className="swatch-group">
          <small>{g}</small>
          <div className="swatches">
            {FLOORS.filter((f) => f.group === g).map((f) => (
              <button key={f.id} className={`swatch ${value === f.id ? "active" : ""}`} title={f.label} aria-label={f.label} onClick={() => onPick(f.id)}>
                <svg viewBox="0 0 1.2 1.2" preserveAspectRatio="xMidYMid slice">
                  <rect width="1.2" height="1.2" fill={`url(#floor-${f.id})`} />
                </svg>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function DeviceLink({ item, plan, light, entities, onChange }: { item: PlanItem; plan: HousePlan; light: boolean; entities: Record<string, Entity>; onChange: (id: string | null) => void }) {
  const devices = Object.values(entities)
    .filter((e) => isDevice(e) && e.domain !== "scene" && e.domain !== "script")
    .sort((a, b) => a.name.localeCompare(b.name));
  const usedBy = new Set(plan.items.filter((i) => i.entity_id && i.id !== item.id).map((i) => i.entity_id!));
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

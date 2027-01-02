import { Canvas } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "../../App";
import { api, type HouseConfig, type HouseInfo, type Vec3 } from "../../api";
import { ConfirmSheet } from "../../components/EntityControls";
import { Icon, iconForEntity } from "../../components/Icon";
import { PinScreen } from "../../components/PinScreen";
import { isDevice } from "../../devices";
import { Sheet } from "../../components/Sheet";
import { toast, useStore } from "../../store";
import { DeviceMarker } from "./DeviceMarker";
import { Designer } from "./Designer";
import { DollhouseControls, HouseModel, Lighting, PlanHouseModel, type ModelBounds } from "./HouseScene";
import { itemMarkerPosition, levelElevation } from "./planScene";

const MAX_POINT_LIGHTS = 6; // keep iPhones cool

export default function HouseView({ session, onSessionChange, onDetails }: { session: Session; onSessionChange: () => void; onDetails: (id: string) => void }) {
  const houseVersion = useStore((s) => s.houseVersion);
  const entities = useStore((s) => s.entities);
  const [info, setInfo] = useState<HouseInfo | null>(null);
  const [config, setConfig] = useState<HouseConfig | null>(null);
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  const [cutaway, setCutaway] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null); // entity being placed/moved
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [unlock, setUnlock] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [designing, setDesigning] = useState(false);
  const controls = useRef<any>(null);

  const load = useCallback(async () => {
    const h = await api.get<HouseInfo>("/api/house");
    setInfo(h);
    setConfig(h.config);
    setDirty(false);
  }, []);
  useEffect(() => {
    load().catch((e) => toast(e.message, "error"));
  }, [load, houseVersion]);

  const onBounds = useCallback((b: ModelBounds) => setBounds(b), []);
  // Default cut: walls at ~1.6 m like a dollhouse; never above the model.
  const cut = cutaway ?? config?.cutaway ?? (bounds ? Math.min(bounds.height * 0.75, 1.6) : 1.6);

  const plan = info?.plan;
  const hasPlan = Boolean(plan && (plan.rooms.length > 0 || (plan.walls?.length ?? 0) > 0));

  const markers = useMemo(() => {
    if (!config || !bounds) return [];
    // A designed house: lights and devices come from the furniture they're linked to.
    const base = hasPlan && plan ? plan.items.filter((i) => i.entity_id && i.level === viewedLevel(plan, cut)).map((i) => ({ entity_id: i.entity_id!, position: itemMarkerPosition(plan, i) })) : config.markers;
    return base
      .filter((m) => entities[m.entity_id])
      // Devices more than ~a storey above the cut are on an upper floor: hide them.
      .filter((m) => m.position[1] - bounds.min[1] <= cut + 1.5)
      // Ceiling lights would float above cut walls; drop them to just below the cut line.
      .map((m) => {
        const maxY = bounds.min[1] + cut - 0.15;
        const position: Vec3 = [m.position[0], Math.min(m.position[1], maxY), m.position[2]];
        return { ...m, position, entity: entities[m.entity_id]! };
      });
  }, [config, entities, bounds, cut, hasPlan, plan]);

  const lit = useMemo(() => new Set(markers.filter((m) => m.entity.domain === "light" && m.entity.state === "on").slice(0, MAX_POINT_LIGHTS).map((m) => m.entity_id)), [markers]);

  const unplaced = useMemo(() => {
    const placed = new Set(config?.markers.map((m) => m.entity_id));
    return Object.values(entities)
      .filter((e) => !placed.has(e.entity_id) && isDevice(e) && e.domain !== "scene" && e.domain !== "script")
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [config, entities]);

  // Admins: devices added to Home Assistant since, that aren't in the drawn house yet.
  const [newDevices, setNewDevices] = useState<NewDevice[]>([]);
  const planKey = hasPlan && plan ? plan.items.map((i) => i.entity_id ?? "").join(",") : "";
  useEffect(() => {
    if (!session.admin || !hasPlan || designing) return;
    api
      .get<{ devices: NewDevice[] }>("/api/home/new-devices")
      .then((r) => setNewDevices(r.devices))
      .catch(() => setNewDevices([]));
  }, [session.admin, hasPlan, designing, planKey, Object.keys(entities).length]);
  const dismissNew = (id: string) => {
    setNewDevices((list) => list.filter((d) => d.entity_id !== id));
    api.post("/api/home/new-devices/dismiss", { entity_id: id }).catch(() => undefined);
  };

  if (!info || !config) return <div className="house-loading">Loading…</div>;

  const designer = designing && (
    <Designer
      initial={info.plan}
      onClose={() => setDesigning(false)}
      onSaved={(p) => {
        setInfo({ ...info, plan: p });
        setBounds(null);
      }}
    />
  );

  if (!hasPlan && !info.model.present) {
    return (
      <>
        <NoModel admin={session.admin} needsUnlock={!session.admin} onUnlock={() => setUnlock(true)} onDesign={() => setDesigning(true)} onUploaded={load} unlockSheet={<UnlockSheet open={unlock} onClose={() => setUnlock(false)} onDone={onSessionChange} />} />
        {designer}
      </>
    );
  }

  const update = (c: HouseConfig) => {
    setConfig(c);
    setDirty(true);
  };

  const placeAt = (pos: Vec3) => {
    if (!placing) return;
    update({ ...config, markers: [...config.markers.filter((m) => m.entity_id !== placing), { entity_id: placing, position: pos }] });
    toast(`Placed ${entities[placing]?.name ?? placing}`);
    setPlacing(null);
    setSelected(null);
  };

  const save = async () => {
    try {
      const body: HouseConfig = { ...config, cutaway: cutaway ?? config.cutaway };
      const r = await api.put<{ config: HouseConfig }>("/api/house", body);
      setConfig(r.config);
      setDirty(false);
      toast("Saved");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const saveView = () => {
    const c = controls.current;
    if (!c) return;
    update({ ...config, camera: { position: c.object.position.toArray() as Vec3, target: c.target.toArray() as Vec3 } });
  };

  const modelUrl = `/api/house/model.glb?v=${encodeURIComponent(info.model.updatedAt ?? "")}`;

  return (
    <div className={`house ${session.admin && hasPlan && newDevices.length > 0 ? "has-note" : ""}`}>
      <div className="house-canvas">
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          camera={{ fov: 40, position: [6, 8, 8] }}
          onCreated={({ gl }) => {
            gl.localClippingEnabled = true;
          }}
        >
          <color attach="background" args={["#11141b"]} />
          <Lighting />
          <Suspense fallback={null}>
            {(() => {
              const pins = markers.map((m) => (
                <DeviceMarker
                  key={m.entity_id}
                  entity={m.entity}
                  position={m.position}
                  castLight={lit.has(m.entity_id)}
                  editing={editing}
                  selected={selected === m.entity_id}
                  onDetails={onDetails}
                  onSelect={(id) => setSelected((s) => (s === id ? null : id))}
                  onConfirm={setConfirmId}
                />
              ));
              return hasPlan && plan ? (
                <PlanHouseModel plan={plan} config={config} cutaway={cut} onBounds={onBounds}>
                  {pins}
                </PlanHouseModel>
              ) : (
                <HouseModel url={modelUrl} config={config} cutaway={cut} onBounds={onBounds} onSurfaceTap={editing && placing ? placeAt : undefined}>
                  {pins}
                </HouseModel>
              );
            })()}
          </Suspense>
          <DollhouseControls bounds={bounds} saved={config.camera} controlsRef={controls} />
        </Canvas>
        {editing && placing && <div className="place-hint">Tap where “{entities[placing]?.name}” is in the house</div>}
      </div>

      {hasPlan && plan && plan.levels.length > 1 && (
        <div className="level-chips" role="group" aria-label="Show floor">
          {plan.levels.map((l, i) => {
            const at = levelElevation(plan, l.id) + Math.min(1.6, plan.wallHeight);
            const isTop = i === plan.levels.length - 1;
            const nextAt = isTop ? Infinity : levelElevation(plan, plan.levels[i + 1]!.id);
            const active = cut >= levelElevation(plan, l.id) && cut < nextAt;
            return (
              <button key={l.id} className={`chip ${active ? "active" : ""}`} onClick={() => setCutaway(at)}>
                {l.name}
              </button>
            );
          })}
        </div>
      )}
      <div className="house-bar">
        <label className="cut-slider">
          <span>Walls</span>
          <input type="range" min={0.3} max={Math.max(bounds?.height ?? 3, 0.5)} step={0.05} value={cut} onChange={(e) => setCutaway(Number(e.target.value))} aria-label="Wall cut-away height" />
        </label>
        {session.admin && hasPlan ? (
          <button className="chip" onClick={() => setDesigning(true)}>
            <Icon name="edit" size={16} /> Design
          </button>
        ) : session.admin ? (
          <>
            <button className="chip" onClick={() => setDesigning(true)} title="Draw your house instead of using a scan">
              <Icon name="home" size={16} /> Design
            </button>
            <button className={`chip ${editing ? "active" : ""}`} onClick={() => { setEditing(!editing); setPlacing(null); setSelected(null); }}>
              <Icon name="edit" size={16} /> {editing ? "Done" : "Edit"}
            </button>
          </>
        ) : (
          <button className="chip" onClick={() => setUnlock(true)} aria-label="Unlock setup">
            <Icon name="lock" size={16} />
          </button>
        )}
      </div>

      {session.admin && hasPlan && newDevices.length > 0 && (
        <div className="new-devices">
          {newDevices.slice(0, 3).map((d) => (
            <div key={d.entity_id} className="new-device-note">
              <Icon name={iconForEntity(d.domain, "off")} size={20} />
              <p className="grow">
                A new {deviceKind(d)} was added{d.area ? ` to ${d.area}` : ""}: <b>{d.name}</b>. Please add it to the 3D view.
              </p>
              <div className="row gap">
                <button className="chip active" onClick={() => setDesigning(true)}>
                  <Icon name="edit" size={16} /> Add it
                </button>
                <button className="chip" onClick={() => dismissNew(d.entity_id)} aria-label={`Don't remind me about ${d.name}`}>
                  Dismiss
                </button>
              </div>
            </div>
          ))}
          {newDevices.length > 3 && <p className="muted small">…and {newDevices.length - 3} more new devices.</p>}
        </div>
      )}

      {editing && !hasPlan && (
        <div className="edit-panel">
          {selected ? (
            <div className="row gap wrap">
              <strong className="grow">{entities[selected]?.name}</strong>
              <button className="chip" onClick={() => setPlacing(selected)}>Move</button>
              <button className="chip danger" onClick={() => { update({ ...config, markers: config.markers.filter((m) => m.entity_id !== selected) }); setSelected(null); }}>
                Remove
              </button>
            </div>
          ) : (
            <>
              <p className="muted small">{unplaced.length ? "Pick a device, then tap its spot in the house:" : "Every device is placed. Tap a marker to move it."}</p>
              <div className="chips scroll">
                {unplaced.map((e) => (
                  <button key={e.entity_id} className={`chip ${placing === e.entity_id ? "active" : ""}`} onClick={() => setPlacing(placing === e.entity_id ? null : e.entity_id)}>
                    <Icon name={iconForEntity(e.domain, e.state)} size={16} /> {e.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="row gap wrap">
            <button className="chip" onClick={() => update({ ...config, rotationY: (config.rotationY + 90) % 360 })}>⟳ Rotate</button>
            <button className="chip" onClick={saveView}>Save this view</button>
            <UploadButton label="Replace model" onUploaded={load} />
            <button className="btn primary small grow" disabled={!dirty && cutaway === null} onClick={save}>
              Save
            </button>
          </div>
        </div>
      )}
      <UnlockSheet open={unlock} onClose={() => setUnlock(false)} onDone={onSessionChange} />
      {confirmId && entities[confirmId] && <ConfirmSheet entity={entities[confirmId]!} open onClose={() => setConfirmId(null)} />}
      {designer}
    </div>
  );
}

interface NewDevice {
  entity_id: string;
  name: string;
  domain: string;
  area: string | null;
}

/** "smart plug", "light", … for the new-device note. */
function deviceKind(d: NewDevice): string {
  const n = d.name.toLowerCase();
  switch (d.domain) {
    case "switch":
      return /plug|outlet/.test(n) || d.entity_id.includes("plug") ? "smart plug" : "switch";
    case "light":
      return "light";
    case "fan":
      return "fan";
    case "lock":
      return "lock";
    case "cover":
      return /garage/.test(n) ? "garage door" : "blind or door";
    case "climate":
      return "thermostat";
    case "media_player":
      return "TV or speaker";
    case "binary_sensor":
      return "sensor";
    case "camera":
      return "camera";
    default:
      return "device";
  }
}

/** The storey whose walls the cut slider is currently slicing through. */
function viewedLevel(plan: NonNullable<HouseInfo["plan"]>, cut: number): string {
  let id = plan.levels[0]?.id ?? "";
  for (const l of plan.levels) if (cut >= levelElevation(plan, l.id)) id = l.id;
  return id;
}

function NoModel({ admin, needsUnlock, onUnlock, onDesign, onUploaded, unlockSheet }: { admin: boolean; needsUnlock: boolean; onUnlock: () => void; onDesign: () => void; onUploaded: () => void; unlockSheet: React.ReactNode }) {
  return (
    <div className="no-model">
      <div className="no-model-art">🏡</div>
      <h2>Make your 3D house</h2>
      <ol>
        <li>
          Open the <b>home designer</b> (easiest on a computer): draw your rooms, add doors, and place beds, sofas, tables and lamps.
        </li>
        <li>Link each lamp to its Home Assistant plug or light, so it glows and can be tapped here.</li>
        <li>Have a LiDAR scan instead? Upload it as a .glb file.</li>
      </ol>
      {admin ? (
        <div className="row gap wrap" style={{ justifyContent: "center" }}>
          <button className="btn primary" onClick={onDesign}>
            <Icon name="home" size={18} /> Design your house
          </button>
          <UploadButton label="Upload scan (.glb)" big onUploaded={onUploaded} />
          <button
            className="btn"
            onClick={() =>
              api
                .post("/api/house/demo")
                .then(onUploaded)
                .catch((e) => toast(e.message, "error"))
            }
          >
            Try a demo house
          </button>
        </div>
      ) : (
        needsUnlock && <button className="btn primary" onClick={onUnlock}>Unlock setup</button>
      )}
      {unlockSheet}
    </div>
  );
}

function UploadButton({ label, primary, big, onUploaded }: { label: string; primary?: boolean; big?: boolean; onUploaded: () => void }) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const r = await api.upload<{ bytes: number; originalBytes: number; optimized: boolean }>("/api/house/model", form);
      toast(r.optimized ? `Uploaded (shrunk ${mb(r.originalBytes)} → ${mb(r.bytes)})` : `Uploaded ${mb(r.bytes)}`);
      onUploaded();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <>
      <button className={primary ? "btn primary" : big ? "btn" : "chip"} disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="upload" size={16} /> {busy ? "Optimizing…" : label}
      </button>
      <input ref={input} type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
    </>
  );
}

function UnlockSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <PinScreen
        admin
        title="Setup"
        subtitle="Enter the admin PIN to upload or arrange the house"
        onDone={() => {
          onClose();
          onDone();
        }}
      />
    </Sheet>
  );
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

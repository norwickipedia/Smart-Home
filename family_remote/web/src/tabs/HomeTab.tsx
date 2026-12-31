import { lazy, Suspense, useMemo, useState } from "react";
import type { Session } from "../App";
import type { Entity } from "../api";
import { EntityCard, EntitySheet } from "../components/EntityControls";
import { Icon } from "../components/Icon";
import { useStore } from "../store";

// three.js is large; only download it when the 3D view is opened.
const HouseView = lazy(() => import("./home3d/HouseView"));

export function HomeTab({ session, onSessionChange }: { session: Session; onSessionChange: () => void }) {
  const [view, setView] = useState<"3d" | "list">(() => (localStorage.getItem("fr:homeView") as "3d" | "list") || "list");
  const [details, setDetails] = useState<string | null>(null);
  const setViewSaved = (v: "3d" | "list") => {
    localStorage.setItem("fr:homeView", v);
    setView(v);
  };
  const connected = useStore((s) => s.haConnected);

  return (
    <div className={`home ${view === "3d" ? "home-3d" : ""}`}>
      <header className="page-head">
        <h1>Home</h1>
        <div className="segmented" role="tablist">
          <button className={view === "3d" ? "active" : ""} onClick={() => setViewSaved("3d")} aria-label="3D view">
            <Icon name="cube" size={18} /> 3D
          </button>
          <button className={view === "list" ? "active" : ""} onClick={() => setViewSaved("list")} aria-label="List view">
            <Icon name="list" size={18} /> List
          </button>
        </div>
      </header>
      {!connected && <p className="banner">Can't reach Home Assistant right now.</p>}
      {view === "list" ? (
        <RoomList onDetails={(e) => setDetails(e.entity_id)} />
      ) : (
        <Suspense fallback={<div className="house-loading">Loading 3D house…</div>}>
          <HouseView session={session} onSessionChange={onSessionChange} onDetails={(id) => setDetails(id)} />
        </Suspense>
      )}
      <EntitySheet entityId={details} onClose={() => setDetails(null)} />
    </div>
  );
}

function RoomList({ onDetails }: { onDetails: (e: Entity) => void }) {
  const entities = useStore((s) => s.entities);
  const areas = useStore((s) => s.areas);

  const groups = useMemo(() => {
    const all = Object.values(entities).sort((a, b) => a.name.localeCompare(b.name));
    const scenes = all.filter((e) => e.domain === "scene" || e.domain === "script");
    const devices = all.filter((e) => e.domain !== "scene" && e.domain !== "script");
    const byArea = areas
      .map((a) => ({ id: a.area_id, name: a.name, items: devices.filter((e) => e.area_id === a.area_id) }))
      .filter((g) => g.items.length > 0);
    const known = new Set(areas.map((a) => a.area_id));
    const other = devices.filter((e) => !e.area_id || !known.has(e.area_id));
    if (other.length) byArea.push({ id: "_other", name: "Other", items: other });
    return { scenes, byArea };
  }, [entities, areas]);

  const lightsOn = Object.values(entities).filter((e) => e.domain === "light" && e.state === "on").length;

  return (
    <div className="rooms">
      <p className="muted summary">{lightsOn === 0 ? "All lights are off" : `${lightsOn} light${lightsOn > 1 ? "s" : ""} on`}</p>
      {groups.scenes.length > 0 && (
        <section>
          <h2 className="section-title">Scenes</h2>
          <div className="scene-row">
            {groups.scenes.map((e) => (
              <EntityCard key={e.entity_id} entity={e} onDetails={onDetails} />
            ))}
          </div>
        </section>
      )}
      {groups.byArea.map((g) => (
        <section key={g.id}>
          <h2 className="section-title">{g.name}</h2>
          <div className="tiles">
            {g.items.map((e) => (
              <EntityCard key={e.entity_id} entity={e} onDetails={onDetails} />
            ))}
          </div>
        </section>
      ))}
      {groups.byArea.length === 0 && groups.scenes.length === 0 && (
        <p className="empty">No devices yet. Check the add-on's entity allowlist in Home Assistant.</p>
      )}
    </div>
  );
}

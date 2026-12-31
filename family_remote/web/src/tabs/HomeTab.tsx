import { lazy, Suspense, useMemo, useState } from "react";
import type { Session } from "../App";
import type { Entity } from "../api";
import { EntityCard, EntitySheet } from "../components/EntityControls";
import { Icon, iconForRoom } from "../components/Icon";
import { isDevice } from "../devices";
import { useStore } from "../store";
import { ClimateCard, HomeHeader, RoomTabs, SensorPills, TempGraph, type RoomTab } from "./HomeWidgets";

// three.js is large; only download it when the 3D view is opened.
const HouseView = lazy(() => import("./home3d/HouseView"));

const ALL = "_all";
const OTHER = "_other";

interface Room {
  id: string;
  name: string;
  icon: string;
  sensors: Entity[];
  climates: Entity[];
  tiles: Entity[];
}

export function HomeTab({ session, onSessionChange }: { session: Session; onSessionChange: () => void }) {
  const [view, setView] = useState<"3d" | "list">(() => (localStorage.getItem("fr:homeView") as "3d" | "list") || "list");
  const [room, setRoom] = useState<string>(() => localStorage.getItem("fr:room") || ALL);
  const [details, setDetails] = useState<string | null>(null);
  const setViewSaved = (v: "3d" | "list") => {
    localStorage.setItem("fr:homeView", v);
    setView(v);
  };
  const pickRoom = (id: string) => {
    localStorage.setItem("fr:room", id);
    setRoom(id);
    if (view !== "list") setViewSaved("list");
  };
  const connected = useStore((s) => s.haConnected);
  const entities = useStore((s) => s.entities);
  const areas = useStore((s) => s.areas);

  const { rooms, scenes, weather, lightsOn } = useMemo(() => {
    const all = Object.values(entities).sort((a, b) => a.name.localeCompare(b.name));
    const weather = all.find((e) => e.domain === "weather");
    const scenes = all.filter((e) => e.domain === "scene" || e.domain === "script");
    const known = new Set(areas.map((a) => a.area_id));
    const make = (id: string, name: string, items: Entity[]): Room => ({
      id,
      name,
      icon: id === OTHER ? "home" : iconForRoom(name),
      sensors: items.filter((e) => e.domain === "sensor"),
      climates: items.filter((e) => e.domain === "climate"),
      tiles: items.filter((e) => isDevice(e) && e.domain !== "climate" && e.domain !== "scene" && e.domain !== "script"),
    });
    const rooms = areas.map((a) => make(a.area_id, a.name, all.filter((e) => e.area_id === a.area_id)));
    rooms.push(make(OTHER, "Other", all.filter((e) => e.domain !== "weather" && (!e.area_id || !known.has(e.area_id)))));
    const lightsOn = all.filter((e) => e.domain === "light" && e.state === "on").length;
    return {
      rooms: rooms.filter((r) => r.sensors.length + r.climates.length + r.tiles.length > 0),
      scenes,
      weather,
      lightsOn,
    };
  }, [entities, areas]);

  const tabs: RoomTab[] = [{ id: ALL, name: "All", icon: "home" }, ...rooms.map((r) => ({ id: r.id, name: r.name, icon: r.icon }))];
  const current = rooms.find((r) => r.id === room);
  const showAll = !current;
  const onDetails = (e: Entity) => setDetails(e.entity_id);

  return (
    <div className={`home ${view === "3d" ? "home-3d" : ""}`}>
      <HomeHeader name={session.name} weather={weather} />
      <RoomTabs rooms={tabs} selected={current ? current.id : ALL} onSelect={pickRoom} view={view} onToggleView={() => setViewSaved(view === "3d" ? "list" : "3d")} />
      {!connected && <p className="banner">Can't reach Home Assistant right now.</p>}
      {view === "3d" ? (
        <Suspense fallback={<div className="house-loading">Loading 3D house…</div>}>
          <HouseView session={session} onSessionChange={onSessionChange} onDetails={(id) => setDetails(id)} />
        </Suspense>
      ) : showAll ? (
        <div className="rooms">
          <p className="summary">{lightsOn === 0 ? "All lights are off" : `${lightsOn} light${lightsOn > 1 ? "s" : ""} on`}</p>
          {scenes.length > 0 && (
            <div className="scene-row">
              {scenes.map((e) => (
                <EntityCard key={e.entity_id} entity={e} onDetails={onDetails} />
              ))}
            </div>
          )}
          {rooms.map((r) => (
            <section key={r.id}>
              <h2 className="room-title">
                <Icon name={r.icon} size={20} /> {r.name}
              </h2>
              <RoomBody room={r} onDetails={onDetails} />
            </section>
          ))}
          {rooms.length === 0 && scenes.length === 0 && <p className="empty">No devices yet. Check the add-on's entity allowlist in Home Assistant.</p>}
        </div>
      ) : (
        <div className="rooms">
          <RoomBody room={current} onDetails={onDetails} />
          {scenes.some((e) => e.area_id === current.id) && (
            <>
              <h2 className="room-title">
                <Icon name="scene" size={20} /> Scenes
              </h2>
              <div className="tiles">
                {scenes
                  .filter((e) => e.area_id === current.id)
                  .map((e) => (
                    <EntityCard key={e.entity_id} entity={e} onDetails={onDetails} />
                  ))}
              </div>
            </>
          )}
        </div>
      )}
      <EntitySheet entityId={details} onClose={() => setDetails(null)} />
    </div>
  );
}

/** One room: its readings, then thermostat + temperature graph, then its device tiles. */
function RoomBody({ room, onDetails }: { room: Room; onDetails: (e: Entity) => void }) {
  const graphSensor = room.sensors.find((s) => s.attributes.device_class === "temperature" && s.state !== "unavailable");
  const climate = room.climates[0];
  return (
    <>
      <SensorPills sensors={room.sensors} />
      {(climate || graphSensor) && (
        <div className={`climate-row ${climate && graphSensor ? "pair" : ""}`}>
          {climate && <ClimateCard entity={climate} onDetails={onDetails} />}
          {graphSensor && <TempGraph sensor={graphSensor} />}
        </div>
      )}
      {room.climates.slice(1).map((c) => (
        <div key={c.entity_id} className="climate-row">
          <ClimateCard entity={c} onDetails={onDetails} />
        </div>
      ))}
      {room.tiles.length > 0 && (
        <div className="tiles">
          {room.tiles.map((e) => (
            <EntityCard key={e.entity_id} entity={e} onDetails={onDetails} />
          ))}
        </div>
      )}
    </>
  );
}

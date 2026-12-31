import type { Entity, Vec3 } from "../../api";
import { useLongPress } from "../../components/EntityControls";
import { Icon, iconForEntity } from "../../components/Icon";
import { isOn, lightColor, primaryAction, stateLabel } from "../../devices";
import { MarkerAnchor } from "./HouseScene";

/**
 * One device in the dollhouse. Tap to toggle; long-press for details.
 * (Rendered inside the 3D canvas, so dialogs are raised to HouseView via onConfirm.)
 * Lights that are on glow (CSS halo) and cast a real warm light into the room.
 */
export function DeviceMarker({
  entity,
  position,
  castLight,
  editing,
  selected,
  onDetails,
  onSelect,
  onConfirm,
}: {
  entity: Entity;
  position: Vec3;
  castLight: boolean;
  editing: boolean;
  selected: boolean;
  onDetails: (id: string) => void;
  onSelect: (id: string) => void;
  onConfirm: (id: string) => void;
}) {
  const on = isOn(entity);
  const longPress = useLongPress(() => !editing && onDetails(entity.entity_id));
  const glow = entity.domain === "light" ? lightColor(entity) : "#7dd3fc";
  const brightness = entity.domain === "light" && on ? (entity.attributes.brightness ?? 255) / 255 : on ? 1 : 0;

  const tap = async () => {
    if (longPress.fired.current) return;
    if (editing) return onSelect(entity.entity_id);
    const r = await primaryAction(entity);
    if (r === "confirm") onConfirm(entity.entity_id);
    if (r === "details") onDetails(entity.entity_id);
  };

  return (
    <>
      {castLight && entity.domain === "light" && on && <pointLight position={position} color={glow} intensity={2.5 * brightness} distance={4.5} decay={1.6} />}
      <MarkerAnchor position={position}>
        <button
          className={`marker ${on ? "on" : ""} ${entity.domain} ${selected ? "selected" : ""} ${editing ? "editing" : ""}`}
          style={{ ["--glow" as string]: glow, ["--level" as string]: String(0.35 + brightness * 0.65) }}
          onClick={tap}
          aria-label={`${entity.name}: ${stateLabel(entity)}`}
          {...longPress.handlers}
        >
          <Icon name={iconForEntity(entity.domain, entity.state, entity.attributes.device_class)} size={20} />
          <span className="marker-label">{entity.name}</span>
        </button>
      </MarkerAnchor>
    </>
  );
}

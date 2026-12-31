import { callService, type Entity } from "./api";
import { patchEntity, toast } from "./store";

export function isOn(e: Entity): boolean {
  switch (e.domain) {
    case "lock":
      return e.state === "unlocked";
    case "cover":
      return e.state === "open" || e.state === "opening";
    case "climate":
      return e.state !== "off";
    case "media_player":
      return !["off", "standby", "unavailable"].includes(e.state);
    default:
      return e.state === "on";
  }
}

export function isToggleable(e: Entity) {
  return ["light", "switch", "input_boolean", "fan", "media_player"].includes(e.domain);
}

export function stateLabel(e: Entity): string {
  if (e.state === "unavailable") return "Offline";
  switch (e.domain) {
    case "light":
      if (e.state !== "on") return "Off";
      return typeof e.attributes.brightness === "number" ? `${Math.round((e.attributes.brightness / 255) * 100)}%` : "On";
    case "fan":
      return e.state === "on" ? (e.attributes.percentage ? `${e.attributes.percentage}%` : "On") : "Off";
    case "climate": {
      const u = e.attributes.unit_of_measurement ?? "°";
      const cur = e.attributes.current_temperature;
      return `${cur != null ? `${cur}${u} · ` : ""}${e.state === "off" ? "Off" : `${cap(e.state)} to ${e.attributes.temperature}${u}`}`;
    }
    case "lock":
      return cap(e.state);
    case "cover":
      return cap(e.state);
    case "scene":
    case "script":
      return "Tap to run";
    default:
      return cap(e.state);
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");

/**
 * The "tap" action for a device, shared by the list cards and the 3D markers.
 * Locks and garage doors return "confirm" so the UI can ask first.
 */
export async function primaryAction(e: Entity, opts: { confirmed?: boolean } = {}): Promise<"done" | "confirm" | "details"> {
  if (e.state === "unavailable") {
    toast(`${e.name} is offline`, "error");
    return "done";
  }
  try {
    switch (e.domain) {
      case "light":
      case "switch":
      case "input_boolean":
      case "fan":
      case "media_player": {
        const on = isOn(e);
        patchEntity(e.entity_id, { state: on ? "off" : "on" });
        await callService(e.entity_id, on ? "turn_off" : "turn_on");
        return "done";
      }
      case "scene":
      case "script":
        await callService(e.entity_id, "turn_on");
        toast(`${e.name} ✓`);
        return "done";
      case "lock":
      case "cover": {
        if (!opts.confirmed) return "confirm";
        const svc = e.domain === "lock" ? (e.state === "locked" ? "unlock" : "lock") : isOn(e) ? "close_cover" : "open_cover";
        await callService(e.entity_id, svc);
        return "done";
      }
      case "climate":
        return "details";
    }
  } catch (err) {
    toast((err as Error).message, "error");
  }
  return "done";
}

export function confirmText(e: Entity): string {
  if (e.domain === "lock") return e.state === "locked" ? `Unlock ${e.name}?` : `Lock ${e.name}?`;
  return isOn(e) ? `Close ${e.name}?` : `Open ${e.name}?`;
}

/** Warm/cool glow color for a light in the 3D view. */
export function lightColor(e: Entity): string {
  const rgb = e.attributes.rgb_color as number[] | undefined;
  if (Array.isArray(rgb) && rgb.length === 3) return `rgb(${rgb.join(",")})`;
  const k = e.attributes.color_temp_kelvin as number | undefined;
  if (k && k > 4500) return "#e8f0ff";
  return "#ffcf7a";
}

/** Weather and room sensors are only shown, never controlled. */
export function isDevice(e: Entity): boolean {
  return e.domain !== "sensor" && e.domain !== "weather";
}

/** How "full" a device is, 0–100, for the fill bar on its tile. */
export function fillLevel(e: Entity): number {
  if (!isOn(e)) return 0;
  if (e.domain === "light" && typeof e.attributes.brightness === "number") return Math.max(8, Math.round((e.attributes.brightness / 255) * 100));
  if (e.domain === "fan" && typeof e.attributes.percentage === "number") return Math.max(8, e.attributes.percentage);
  if (e.domain === "cover" && typeof e.attributes.current_position === "number") return Math.max(8, e.attributes.current_position);
  return 100;
}

/** "71.25" → "71.3", "45" → "45". */
export function formatReading(state: string): string {
  const n = Number(state);
  if (!Number.isFinite(n)) return state;
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}

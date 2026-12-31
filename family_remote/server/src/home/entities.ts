/** Shared types + safety rules for what the family app may see and do in Home Assistant. */

export interface Entity {
  entity_id: string;
  domain: string;
  name: string;
  state: string;
  area_id: string | null;
  attributes: Record<string, unknown>;
}

export interface Area {
  area_id: string;
  name: string;
}

export const SUPPORTED_DOMAINS = [
  "light",
  "switch",
  "fan",
  "input_boolean",
  "scene",
  "script",
  "climate",
  "lock",
  "cover",
  "media_player",
] as const;

/** Shown in the app but never controlled: there are no services for them in ALLOWED_SERVICES. */
export const READ_ONLY_DOMAINS = ["sensor", "weather"] as const;

/** Sensor kinds the app shows as room readings. Other sensors (battery, signal, power…) stay hidden. */
export const SENSOR_CLASSES = ["temperature", "humidity", "pm25", "pm10", "co2", "aqi", "illuminance"] as const;

const VISIBLE_DOMAINS: readonly string[] = [...SUPPORTED_DOMAINS, ...READ_ONLY_DOMAINS];

/** Only these services (and data keys) can be called from the app. */
const ALLOWED_SERVICES: Record<string, Record<string, string[]>> = {
  light: { turn_on: ["brightness_pct", "color_temp_kelvin", "rgb_color"], turn_off: [], toggle: [] },
  switch: { turn_on: [], turn_off: [], toggle: [] },
  input_boolean: { turn_on: [], turn_off: [], toggle: [] },
  fan: { turn_on: [], turn_off: [], toggle: [], set_percentage: ["percentage"] },
  scene: { turn_on: [] },
  script: { turn_on: [] },
  climate: { set_temperature: ["temperature"], set_hvac_mode: ["hvac_mode"] },
  lock: { lock: [], unlock: [] },
  cover: { open_cover: [], close_cover: [], stop_cover: [], set_cover_position: ["position"] },
  media_player: { turn_on: [], turn_off: [], toggle: [], media_play_pause: [], volume_mute: ["is_volume_muted"] },
};

/** Attributes the phone needs; everything else stays on the Pi. */
const KEEP_ATTRS = [
  "friendly_name",
  "brightness",
  "color_mode",
  "supported_color_modes",
  "color_temp_kelvin",
  "min_color_temp_kelvin",
  "max_color_temp_kelvin",
  "rgb_color",
  "percentage",
  "current_temperature",
  "temperature",
  "target_temp_step",
  "min_temp",
  "max_temp",
  "hvac_modes",
  "hvac_action",
  "current_position",
  "unit_of_measurement",
  "icon",
  "device_class",
  "media_title",
  "source",
  "temperature_unit",
  "humidity",
  "forecast_high",
  "forecast_low",
];

export function domainOf(entityId: string): string {
  return entityId.split(".")[0] ?? "";
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

/** Allowlist entries may be entity ids or globs like `light.*` / `*kitchen*`. Empty = all supported. */
export function makeEntityFilter(allowlist: string[]): (entityId: string) => boolean {
  const patterns = allowlist.map(globToRegExp);
  return (entityId) => {
    if (!VISIBLE_DOMAINS.includes(domainOf(entityId))) return false;
    if (patterns.length === 0) return true;
    return patterns.some((p) => p.test(entityId));
  };
}

/** Sensors are only shown when they are a room reading the app knows how to display. */
export function isUsefulEntity(entityId: string, attrs: Record<string, unknown>): boolean {
  if (domainOf(entityId) !== "sensor") return true;
  return (SENSOR_CLASSES as readonly string[]).includes(String(attrs.device_class ?? ""));
}

export function slimAttributes(attrs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEEP_ATTRS) if (k in attrs) out[k] = attrs[k];
  return out;
}

export class ServiceNotAllowedError extends Error {}

/** Validates an app request and returns sanitized service data, or throws. */
export function checkServiceCall(
  entityId: string,
  service: string,
  data: Record<string, unknown> = {},
): { domain: string; service: string; data: Record<string, unknown> } {
  const domain = domainOf(entityId);
  const allowedKeys = ALLOWED_SERVICES[domain]?.[service];
  if (!allowedKeys) throw new ServiceNotAllowedError(`${domain}.${service} is not allowed`);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!allowedKeys.includes(k)) throw new ServiceNotAllowedError(`data key "${k}" not allowed for ${domain}.${service}`);
    if (!(typeof v === "number" || typeof v === "string" || typeof v === "boolean" || Array.isArray(v))) {
      throw new ServiceNotAllowedError(`bad value for "${k}"`);
    }
    clean[k] = v;
  }
  return { domain, service, data: clean };
}

export interface HomeBackend {
  start(): Promise<void>;
  getEntities(): Entity[];
  getAreas(): Area[];
  callService(domain: string, service: string, entityId: string, data: Record<string, unknown>): Promise<void>;
  onChange(cb: (entity: Entity) => void): void;
  /** Numeric history of a visible sensor, oldest first (t = ms since epoch). */
  getHistory(entityId: string, hours: number): Promise<{ t: number; v: number }[]>;
  readonly connected: boolean;
}

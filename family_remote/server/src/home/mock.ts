import { type Area, type Entity, type HomeBackend, isUsefulEntity, makeEntityFilter } from "./entities.js";

/** In-memory stand-in for Home Assistant, used for development and tests (MOCK_HA=1). */
export class MockHome implements HomeBackend {
  connected = true;
  calls: { domain: string; service: string; entityId: string; data: Record<string, unknown> }[] = [];
  private listeners: ((e: Entity) => void)[] = [];
  private entities = new Map<string, Entity>();
  private areas: Area[] = [
    { area_id: "living_room", name: "Living Room" },
    { area_id: "kitchen", name: "Kitchen" },
    { area_id: "bedroom", name: "Bedroom" },
  ];

  constructor(allowlist: string[] = []) {
    const allowed = makeEntityFilter(allowlist);
    const seed: Entity[] = [
      light("light.living_room_lamp", "Living Room Lamp", "living_room", true, 180),
      light("light.ceiling", "Ceiling Light", "living_room", false, 0),
      light("light.kitchen", "Kitchen Lights", "kitchen", true, 255),
      light("light.bedroom", "Bedroom Light", "bedroom", false, 0),
      { entity_id: "switch.coffee_maker", domain: "switch", name: "Coffee Maker", state: "off", area_id: "kitchen", attributes: {} },
      { entity_id: "fan.bedroom_fan", domain: "fan", name: "Bedroom Fan", state: "on", area_id: "bedroom", attributes: { percentage: 50 } },
      { entity_id: "scene.movie_night", domain: "scene", name: "Movie Night", state: "scening", area_id: "living_room", attributes: {} },
      {
        entity_id: "climate.thermostat", domain: "climate", name: "Thermostat", state: "heat", area_id: "living_room",
        attributes: { current_temperature: 69, temperature: 70, min_temp: 50, max_temp: 90, target_temp_step: 1, hvac_modes: ["off", "heat", "cool", "auto"], unit_of_measurement: "°F" },
      },
      { entity_id: "lock.front_door", domain: "lock", name: "Front Door", state: "locked", area_id: null, attributes: {} },
      { entity_id: "cover.garage", domain: "cover", name: "Garage Door", state: "closed", area_id: null, attributes: { device_class: "garage" } },
      {
        entity_id: "weather.home", domain: "weather", name: "Home", state: "partlycloudy", area_id: null,
        attributes: { temperature: 48, temperature_unit: "°F", humidity: 70, forecast_high: 52, forecast_low: 39 },
      },
      sensor("sensor.living_room_temperature", "Living Room Temperature", "living_room", "71", "temperature", "°F"),
      sensor("sensor.living_room_humidity", "Living Room Humidity", "living_room", "45", "humidity", "%"),
      sensor("sensor.living_room_pm25", "Living Room PM2.5", "living_room", "8", "pm25", "µg/m³"),
      sensor("sensor.bedroom_temperature", "Bedroom Temperature", "bedroom", "68", "temperature", "°F"),
    ];
    for (const e of seed) if (allowed(e.entity_id) && isUsefulEntity(e.entity_id, e.attributes)) this.entities.set(e.entity_id, e);
  }

  async start() {}

  /** A smooth made-up day: cooler overnight, warmer in the afternoon, ending at the current reading. */
  async getHistory(entityId: string, hours: number) {
    const e = this.entities.get(entityId);
    if (!e) throw new Error(`Unknown entity ${entityId}`);
    const now = Date.now();
    const current = Number(e.state);
    const points: { t: number; v: number }[] = [];
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const t = now - (hours * 3_600_000 * (steps - i)) / steps;
      const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60;
      const wave = Math.sin(((hour - 9) / 24) * 2 * Math.PI) * 2.5;
      const nowWave = Math.sin(((new Date(now).getHours() - 9) / 24) * 2 * Math.PI) * 2.5;
      points.push({ t, v: Math.round((current + wave - nowWave + Math.sin(i * 0.9) * 0.12) * 10) / 10 });
    }
    points[points.length - 1].v = current;
    return points;
  }
  getEntities() {
    return [...this.entities.values()];
  }
  getAreas() {
    return this.areas;
  }
  onChange(cb: (e: Entity) => void) {
    this.listeners.push(cb);
  }

  async callService(domain: string, service: string, entityId: string, data: Record<string, unknown>) {
    const e = this.entities.get(entityId);
    if (!e) throw new Error(`Unknown entity ${entityId}`);
    this.calls.push({ domain, service, entityId, data });
    const next: Entity = { ...e, attributes: { ...e.attributes } };
    const on = service === "turn_on" || (service === "toggle" && e.state === "off");
    switch (service) {
      case "turn_on":
      case "turn_off":
      case "toggle":
        if (domain === "scene" || domain === "script") break;
        next.state = on ? "on" : "off";
        if (domain === "light") {
          const pct = typeof data.brightness_pct === "number" ? data.brightness_pct : undefined;
          next.attributes.brightness = on ? (pct !== undefined ? Math.round((pct / 100) * 255) : (e.attributes.brightness as number) || 255) : null;
        }
        break;
      case "set_percentage":
        next.attributes.percentage = data.percentage;
        next.state = Number(data.percentage) > 0 ? "on" : "off";
        break;
      case "set_temperature":
        next.attributes.temperature = data.temperature;
        break;
      case "set_hvac_mode":
        next.state = String(data.hvac_mode);
        break;
      case "lock":
        next.state = "locked";
        break;
      case "unlock":
        next.state = "unlocked";
        break;
      case "open_cover":
        next.state = "open";
        break;
      case "close_cover":
        next.state = "closed";
        break;
    }
    this.entities.set(entityId, next);
    for (const l of this.listeners) l(next);
  }
}

function light(id: string, name: string, area: string, on: boolean, brightness: number): Entity {
  return {
    entity_id: id, domain: "light", name, state: on ? "on" : "off", area_id: area,
    attributes: { brightness: on ? brightness : null, supported_color_modes: ["brightness"] },
  };
}

function sensor(id: string, name: string, area: string, state: string, deviceClass: string, unit: string): Entity {
  return {
    entity_id: id, domain: "sensor", name, state, area_id: area,
    attributes: { device_class: deviceClass, unit_of_measurement: unit },
  };
}

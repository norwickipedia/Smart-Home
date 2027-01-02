/** Small stroke icon set (24×24). */
const PATHS: Record<string, string> = {
  home: "M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10",
  remote: "M8 2h8a2 2 0 012 2v16a2 2 0 01-2 2H8a2 2 0 01-2-2V4a2 2 0 012-2zM12 6.5v.01M10 11a2 2 0 104 0 2 2 0 00-4 0M10 16h4M10 19h4",
  film: "M4 4h16v16H4zM4 9h16M4 15h16M9 4v16M15 4v16",
  heart: "M12 20s-7-4.5-9-9a4.8 4.8 0 019-3 4.8 4.8 0 019 3c-2 4.5-9 9-9 9z",
  power: "M12 3v8M6.3 6.3a8 8 0 1011.4 0",
  volUp: "M4 9v6h4l5 4V5L8 9H4zM16 9a4 4 0 010 6M19 6a8 8 0 010 12",
  volDown: "M4 9v6h4l5 4V5L8 9H4zM16 9a4 4 0 010 6",
  mute: "M4 9v6h4l5 4V5L8 9H4zM17 9l5 6M22 9l-5 6",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  left: "M15 6l-6 6 6 6",
  right: "M9 6l6 6-6 6",
  back: "M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3",
  playPause: "M5 5v14l8-7zM16 5v14M20 5v14",
  rewind: "M11 6l-7 6 7 6zM20 6l-7 6 7 6z",
  forward: "M13 6l7 6-7 6zM4 6l7 6-7 6z",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10",
  mouse: "M12 3a6 6 0 016 6v6a6 6 0 01-12 0V9a6 6 0 016-6zM12 7v4",
  menu: "M4 7h16M4 12h16M4 17h16",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z",
  plug: "M9 2v5M15 2v5M6 7h12v4a6 6 0 01-12 0zM12 17v5",
  fan: "M12 12m-1.5 0a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0M12 10.5C11 6 13 3 15.5 3.5S17 8 13.5 11M13.5 12.5c4.4.9 7.3 3 6.6 5.5S15 19 12.5 15M10.5 13c-3 3.4-6.5 4-7.5 1.7S5 9 10.5 11.5",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 018 0v4",
  unlock: "M6 11h12v10H6zM8 11V7a4 4 0 017.5-2",
  thermo: "M10 14V5a2 2 0 014 0v9a4 4 0 11-4 0z",
  garage: "M3 21V9l9-6 9 6v12M7 21v-9h10v9M7 15h10M7 18h10",
  scene: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z",
  script: "M8 4l-5 8 5 8M16 4l5 8-5 8",
  tv: "M3 5h18v12H3zM8 21h8",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5",
  plus: "M12 5v14M5 12h14",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  cube: "M12 2l9 5v10l-9 5-9-5V7zM12 22V12M21 7l-9 5-9-5",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  play: "M7 4v16l13-8z",
  info: "M12 8h.01M11 12h1v5h1M12 3a9 9 0 100 18 9 9 0 000-18z",
  sofa: "M5 11V8a2 2 0 012-2h10a2 2 0 012 2v3M3 12a2 2 0 012 2v1h14v-1a2 2 0 114 0v4H1v-4a2 2 0 012-2zM4 18v2M20 18v2",
  fork: "M7 3v7M5 3v5a2 2 0 004 0V3M7 10v11M17 21V3c-2 1.5-3 4-3 7v3h3",
  bed: "M3 6v14M3 16h18M21 20v-7a3 3 0 00-3-3h-7v6M7 13a2 2 0 100-4 2 2 0 000 4",
  desk: "M2 13h20M4 13v8M20 13v8M8 4h8v6H8zM12 10v3",
  bath: "M3 12h18v2a6 6 0 01-6 6H9a6 6 0 01-6-6zM6 12V6a2 2 0 014 0M7 20l-1 2M17 20l1 2",
  sun: "M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8 8 0 119.5 4a6.5 6.5 0 0010.5 10.5z",
  cloud: "M7 19a4.5 4.5 0 01-.6-9A6 6 0 0118 9.5a4.75 4.75 0 01-.5 9.5z",
  partly: "M8 2.5V4M3.6 4.6l1 1M2 9h1.5M12.4 4.6l-1 1M5 11.5A3.5 3.5 0 0111.2 8M8.5 21a4 4 0 01-.5-8 5.5 5.5 0 0110.6-.8A4.4 4.4 0 0118 21z",
  rain: "M7 15a4.5 4.5 0 01-.6-9A6 6 0 0118 5.5a4.75 4.75 0 01-.5 9.5zM8 18l-1 3M12 18l-1 3M16 18l-1 3",
  snow: "M7 15a4.5 4.5 0 01-.6-9A6 6 0 0118 5.5a4.75 4.75 0 01-.5 9.5zM8 19h.01M12 18h.01M16 19h.01M10 22h.01M14 22h.01",
  storm: "M7 15a4.5 4.5 0 01-.6-9A6 6 0 0118 5.5a4.75 4.75 0 01-.5 9.5zM13 14l-3 4h4l-3 4",
  fog: "M4 8h16M2 12h20M4 16h16M7 20h10",
  drop: "M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z",
  air: "M3 8h11a3 3 0 10-3-3M3 12h16a3 3 0 11-3 3M3 16h8",
  snowflake: "M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3.5l3 2 3-2M9 20.5l3-2 3 2",
  flame: "M12 22a7 7 0 007-7c0-4-3-6.5-4-10-2 2-3 4-3 6-1-1-2-2.5-2-4.5-3 2-5 5.5-5 8.5a7 7 0 007 7z",
  clock: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2",
  trophy: "M8 4h8v5a4 4 0 01-8 0zM8 6H4v1a4 4 0 004 4M16 6h4v1a4 4 0 01-4 4M12 13v4M8 21h8M9 17h6v4H9z",
};

/** The raw SVG path of an icon, for drawing it inside another SVG (the floor plan). */
export function iconPath(name: string): string {
  return PATHS[name] ?? PATHS.info!;
}

export function Icon({ name, size = 24, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name] ?? PATHS.info} />
    </svg>
  );
}

export function iconForEntity(domain: string, state: string, deviceClass?: string): string {
  switch (domain) {
    case "light":
      return "bulb";
    case "switch":
    case "input_boolean":
      return "plug";
    case "fan":
      return "fan";
    case "lock":
      return state === "locked" ? "lock" : "unlock";
    case "climate":
      return state === "cool" ? "snowflake" : state === "heat" ? "flame" : "thermo";
    case "sensor":
      return iconForSensor(deviceClass);
    case "weather":
      return iconForWeather(state);
    case "cover":
      return deviceClass === "garage" ? "garage" : "menu";
    case "scene":
      return "scene";
    case "script":
      return "script";
    case "media_player":
      return "tv";
    default:
      return "info";
  }
}

export function iconForSensor(deviceClass?: string): string {
  switch (deviceClass) {
    case "temperature":
      return "thermo";
    case "humidity":
      return "drop";
    case "illuminance":
      return "sun";
    default:
      return "air"; // pm2.5, pm10, CO₂, air quality
  }
}

/** Home Assistant weather conditions → icon. */
export function iconForWeather(condition: string): string {
  switch (condition) {
    case "sunny":
    case "clear-day":
      return "sun";
    case "clear-night":
      return "moon";
    case "partlycloudy":
      return "partly";
    case "cloudy":
      return "cloud";
    case "rainy":
    case "pouring":
      return "rain";
    case "snowy":
    case "snowy-rainy":
    case "hail":
      return "snow";
    case "lightning":
    case "lightning-rainy":
      return "storm";
    case "fog":
      return "fog";
    case "windy":
    case "windy-variant":
      return "air";
    default:
      return "cloud";
  }
}

/** A guess from the room's name, so "Kid's Bedroom" gets a bed and "Office" a desk. */
export function iconForRoom(name: string): string {
  const n = name.toLowerCase();
  if (/living|family|lounge|den|great room/.test(n)) return "sofa";
  if (/kitchen|dining|pantry/.test(n)) return "fork";
  if (/bed|nursery|kid|guest|primary|master/.test(n)) return "bed";
  if (/office|study|desk/.test(n)) return "desk";
  if (/bath|shower|powder/.test(n)) return "bath";
  if (/garage/.test(n)) return "garage";
  if (/patio|yard|garden|porch|deck|outdoor|outside|backyard|front/.test(n)) return "sun";
  if (/tv|media|theater|theatre|game/.test(n)) return "tv";
  return "home";
}

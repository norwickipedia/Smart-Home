import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export interface Config {
  dataDir: string;
  port: number;
  familyPin: string;
  adminPin: string;
  tvHost: string;
  tvMac: string;
  tvName: string;
  tmdbApiKey: string;
  watchmodeApiKey: string;
  region: string;
  services: string[];
  entityAllowlist: string[];
  huluLiveTv: boolean;
  sportsLeagues: string[];
  /** tv_app_ids option: service -> Tizen app id, for TVs that report unusual IDs. */
  tvAppIds: string[];
  webDist: string;
  mockHa: boolean;
  mockTv: boolean;
  haUrl: string;
  haToken: string;
}

/**
 * Options come from the Home Assistant add-on UI (/data/options.json).
 * Environment variables override them for local development.
 */
export function loadConfig(): Config {
  // resolve() turns a relative path like ./tmp-data into a full one (the web server needs full paths).
  const dataDir = resolve(process.env.DATA_DIR ?? "/data");
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

  let opts: Record<string, unknown> = {};
  const optionsPath = process.env.OPTIONS_PATH ?? join(dataDir, "options.json");
  if (existsSync(optionsPath)) {
    try {
      opts = JSON.parse(readFileSync(optionsPath, "utf8"));
    } catch (err) {
      console.error(`[config] could not parse ${optionsPath}:`, err);
    }
  }
  const str = (envKey: string, optKey: string, def = ""): string =>
    process.env[envKey] ?? (typeof opts[optKey] === "string" ? (opts[optKey] as string) : def);
  const list = (envKey: string, optKey: string, def: string[]): string[] => {
    const env = process.env[envKey];
    if (env !== undefined) return env.split(",").map((s) => s.trim()).filter(Boolean);
    const v = opts[optKey];
    return Array.isArray(v) ? v.map(String).filter(Boolean) : def;
  };

  const supervisorToken = process.env.SUPERVISOR_TOKEN ?? "";
  const haUrl = process.env.HA_URL ?? (supervisorToken ? "http://supervisor/core" : "");
  const haToken = process.env.HA_TOKEN ?? supervisorToken;

  return {
    dataDir,
    port: Number(process.env.PORT ?? opts.port ?? 8099),
    familyPin: str("FAMILY_PIN", "family_pin"),
    adminPin: str("ADMIN_PIN", "admin_pin"),
    tvHost: str("TV_HOST", "tv_host"),
    tvMac: str("TV_MAC", "tv_mac"),
    tvName: str("TV_REMOTE_NAME", "tv_remote_name", "Family Remote"),
    tmdbApiKey: str("TMDB_API_KEY", "tmdb_api_key"),
    watchmodeApiKey: str("WATCHMODE_API_KEY", "watchmode_api_key"),
    region: str("REGION", "region", "US").toUpperCase(),
    services: list("SERVICES", "services", ["netflix", "hulu", "disney", "prime"]),
    entityAllowlist: list("ENTITY_ALLOWLIST", "entity_allowlist", []),
    huluLiveTv: process.env.HULU_LIVE_TV !== undefined ? process.env.HULU_LIVE_TV === "1" : opts.hulu_live_tv === true,
    sportsLeagues: list("SPORTS_LEAGUES", "sports_leagues", ["nfl", "cfb", "nba", "cbb", "mlb", "nhl", "mls", "epl"]),
    tvAppIds: list("TV_APP_IDS", "tv_app_ids", []),
    webDist: resolve(process.env.WEB_DIST ?? join(process.cwd(), "..", "web", "dist")),
    mockHa: process.env.MOCK_HA === "1" || (!haUrl && !haToken),
    mockTv: process.env.MOCK_TV === "1" || !str("TV_HOST", "tv_host"),
    haUrl,
    haToken,
  };
}

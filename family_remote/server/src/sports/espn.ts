import { TtlCache } from "../catalog/cache.js";

/**
 * Game schedules from ESPN's public scoreboard feed (free, no key).
 * It's unofficial: if ESPN changes it, only the Sports tab is affected.
 */
export interface League {
  id: string;
  name: string;
  path: string;
  /** Extra query, e.g. all of Division I instead of only ranked teams. */
  query?: string;
}

export const LEAGUES: League[] = [
  { id: "nfl", name: "NFL", path: "football/nfl" },
  { id: "cfb", name: "College Football", path: "football/college-football", query: "groups=80&limit=300" },
  { id: "nba", name: "NBA", path: "basketball/nba" },
  { id: "cbb", name: "College Basketball", path: "basketball/mens-college-basketball", query: "groups=50&limit=300" },
  { id: "wcbb", name: "Women's College Basketball", path: "basketball/womens-college-basketball", query: "groups=50&limit=300" },
  { id: "wnba", name: "WNBA", path: "basketball/wnba" },
  { id: "mlb", name: "MLB", path: "baseball/mlb" },
  { id: "nhl", name: "NHL", path: "hockey/nhl" },
  { id: "mls", name: "MLS", path: "soccer/usa.1" },
  { id: "epl", name: "Premier League", path: "soccer/eng.1" },
];

export interface Team {
  name: string;
  short: string;
  abbr: string;
  logo: string | null;
  score: string | null;
  record: string | null;
}

export interface WatchOption {
  service: string; // family service id (prime, hulu, disney, ...)
  channel: string; // what ESPN calls it ("Prime Video", "ESPN", "ESPN+")
  /** What to type into the app's search on the TV to find it. */
  search: string;
}

export interface Game {
  id: string;
  league: string;
  leagueName: string;
  start: string; // ISO time
  state: "pre" | "in" | "post";
  detail: string; // "Final", "Q3 4:12", "8:15 PM EST"
  home: Team;
  away: Team;
  broadcasts: string[]; // national broadcasts (TV + streaming)
  watch: WatchOption[]; // the ones the family can watch
}

/** Channels included in Hulu + Live TV's base plan (national feeds). */
const HULU_LIVE_CHANNELS = new Set(
  [
    "ABC", "CBS", "FOX", "NBC", "CW", "ESPN", "ESPN2", "ESPNU", "ESPNEWS", "SEC NETWORK", "SECN", "ACC NETWORK", "ACCN",
    "FS1", "FS2", "BTN", "BIG TEN NETWORK", "TNT", "TBS", "TRUTV", "CBSSN", "CBS SPORTS NETWORK", "NFL NETWORK", "NFL NET",
    "USA NET", "USA", "GOLF", "NBCSN",
  ].map((s) => s.toUpperCase()),
);

/** Where a broadcast can be watched with the family's services. */
export function watchOptionsFor(channel: string, enabled: string[], huluLiveTv: boolean): { service: string; via: string }[] {
  const n = channel.trim().toUpperCase();
  const out: { service: string; via: string }[] = [];
  const add = (service: string, via = channel) => enabled.includes(service) && out.push({ service, via });
  if (n.startsWith("PRIME VIDEO") || n === "AMAZON PRIME VIDEO") add("prime");
  else if (n === "NETFLIX") add("netflix");
  else if (n === "PEACOCK") add("peacock");
  else if (n === "PARAMOUNT+" || n === "PARAMOUNT PLUS") add("paramount");
  else if (n === "APPLE TV" || n === "APPLE TV+" || n === "MLS SEASON PASS") add("appletv");
  else if (n === "MAX" || n === "HBO MAX") add("max");
  else if (n === "YOUTUBE") add("youtube");
  else if (n === "ESPN+") {
    add("disney"); // ESPN+ streams inside the Disney+ app
  } else if (HULU_LIVE_CHANNELS.has(n) || n === "FOX") {
    if (huluLiveTv) add("hulu");
    if (["TNT", "TBS", "TRUTV"].includes(n)) add("max"); // TNT Sports also streams on Max
  }
  return out;
}

function team(c: any): Team {
  return {
    name: String(c?.team?.displayName ?? c?.team?.name ?? "TBD"),
    short: String(c?.team?.shortDisplayName ?? c?.team?.name ?? "TBD"),
    abbr: String(c?.team?.abbreviation ?? ""),
    logo: c?.team?.logo ?? null,
    score: c?.score != null && c.score !== "" ? String(c.score) : null,
    record: c?.records?.[0]?.summary ?? null,
  };
}

/** Turn one ESPN event into a Game (exported for tests). */
export function toGame(e: any, league: League, enabled: string[], huluLiveTv: boolean): Game | null {
  const c = e?.competitions?.[0];
  if (!c) return null;
  const home = team(c.competitors?.find((x: any) => x.homeAway === "home") ?? c.competitors?.[0]);
  const away = team(c.competitors?.find((x: any) => x.homeAway === "away") ?? c.competitors?.[1]);

  // National broadcasts only: local/regional feeds depend on where you live.
  const names = new Set<string>();
  for (const b of c.broadcasts ?? []) if (b.market === "national") for (const n of b.names ?? []) names.add(String(n));
  for (const g of c.geoBroadcasts ?? []) {
    if (g?.market?.type === "National" && g?.type?.shortName !== "Radio" && g?.media?.shortName) names.add(String(g.media.shortName));
  }
  const broadcasts = [...names];

  // One team name: the apps' search finds a game by either team, but often not by both names together,
  // and it's half as many letters to press on the TV.
  const matchup = home.short;
  const watch: WatchOption[] = [];
  for (const ch of broadcasts) {
    for (const w of watchOptionsFor(ch, enabled, huluLiveTv)) {
      if (watch.some((x) => x.service === w.service)) continue;
      // On Hulu Live you find the channel; in streaming apps you search for the teams.
      watch.push({ service: w.service, channel: ch, search: w.service === "hulu" && ch !== "ESPN+" ? ch : matchup });
    }
  }

  const st = e.status?.type ?? c.status?.type ?? {};
  const state: Game["state"] = st.state === "in" ? "in" : st.state === "post" ? "post" : "pre";
  return {
    id: `${league.id}-${e.id}`,
    league: league.id,
    leagueName: league.name,
    start: String(e.date ?? c.date ?? ""),
    state,
    detail: String(st.shortDetail ?? st.detail ?? ""),
    home,
    away,
    broadcasts,
    watch,
  };
}

export class Sports {
  private today = new TtlCache<Game[]>(60_000); // live scores
  private other = new TtlCache<Game[]>(15 * 60_000);

  constructor(
    private enabledServices: string[],
    private huluLiveTv: boolean,
    private leagueIds: string[],
    private fetchImpl: typeof fetch = fetch,
  ) {}

  leagues(): League[] {
    return LEAGUES.filter((l) => this.leagueIds.includes(l.id));
  }

  /** All games on one day (YYYY-MM-DD), live first, then by start time. */
  async day(date: string, isToday: boolean): Promise<{ games: Game[]; errors: string[] }> {
    const ymd = date.replace(/-/g, "");
    const errors: string[] = [];
    const lists = await Promise.all(
      this.leagues().map((l) =>
        (isToday ? this.today : this.other)
          .wrap(`${l.id}:${ymd}`, () => this.fetchLeague(l, ymd))
          .catch((err) => {
            errors.push(`${l.name}: ${(err as Error).message}`);
            return [] as Game[];
          }),
      ),
    );
    const order = { in: 0, pre: 1, post: 2 };
    const games = lists.flat().sort((a, b) => order[a.state] - order[b.state] || a.start.localeCompare(b.start));
    return { games, errors };
  }

  private async fetchLeague(l: League, ymd: string): Promise<Game[]> {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${l.path}/scoreboard?dates=${ymd}${l.query ? `&${l.query}` : ""}`;
    const res = await this.fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`ESPN ${res.status}`);
    const body: any = await res.json();
    return ((body.events ?? []) as any[]).map((e) => toGame(e, l, this.enabledServices, this.huluLiveTv)).filter(Boolean) as Game[];
  }
}

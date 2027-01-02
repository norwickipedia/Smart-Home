import { getService } from "../tv/apps.js";
import { contentIdFromUrl } from "../tv/deeplink.js";
import { TtlCache } from "./cache.js";

/**
 * Optional: Watchmode (free API key at api.watchmode.com) maps a TMDB title to each service's own
 * content URL, which lets us deep-link straight to the show where the TV app supports it.
 */
export class Watchmode {
  private cache = new TtlCache<Record<string, string>>(24 * 3600_000);
  constructor(
    private apiKey: string,
    private region: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled() {
    return Boolean(this.apiKey);
  }

  /** Returns { serviceId: contentId } for one TMDB title. */
  async contentIds(mediaType: "tv" | "movie", tmdbId: number): Promise<Record<string, string>> {
    if (!this.apiKey) return {};
    const key = `${mediaType}:${tmdbId}`;
    return this.cache.wrap(key, async () => {
      const field = mediaType === "tv" ? "tmdb_tv_id" : "tmdb_movie_id";
      const search: any = await this.get(`/v1/search/?search_field=${field}&search_value=${tmdbId}`);
      const wmId = search?.title_results?.[0]?.id;
      if (!wmId) return {};
      const sources: any[] = await this.get(`/v1/title/${wmId}/sources/?regions=${this.region}`);
      const out: Record<string, string> = {};
      for (const src of sources ?? []) {
        const service = matchService(String(src.name ?? ""));
        if (!service || out[service]) continue;
        const id = contentIdFromUrl(service, String(src.web_url ?? ""));
        if (id) out[service] = id;
      }
      return out;
    });
  }

  private async get(path: string): Promise<any> {
    const sep = path.includes("?") ? "&" : "?";
    // Short limit: Play waits on this before opening the app, and falls back to opening it without a link.
    const res = await this.fetchImpl(`https://api.watchmode.com${path}${sep}apiKey=${encodeURIComponent(this.apiKey)}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`Watchmode ${res.status}`);
    return res.json();
  }
}

function matchService(name: string): string | null {
  const ids = ["netflix", "hulu", "disney", "prime", "max", "appletv", "peacock", "paramount", "youtube"];
  for (const id of ids) {
    const s = getService(id)!;
    if (s.watchmodeNames.some((n) => n.toLowerCase() === name.toLowerCase())) return id;
  }
  return null;
}

import { SERVICES, getService, servicesForProviderIds } from "../tv/apps.js";
import { TtlCache } from "./cache.js";

export type MediaType = "tv" | "movie";

export interface Title {
  id: number;
  mediaType: MediaType;
  title: string;
  year: string | null;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  rating: number | null;
  /** Family services that stream it (only filled in where it was looked up). */
  services?: string[];
}

export interface TitleDetails extends Title {
  genres: string[];
  runtime: string | null;
  services: string[]; // family services that stream it (flatrate)
  certification: string | null;
}

export interface Page {
  page: number;
  totalPages: number;
  results: Title[];
}

export interface Catalog {
  byService(serviceId: string, type: MediaType, page: number): Promise<Page>;
  search(query: string, page: number): Promise<Page>;
  details(type: MediaType, id: number): Promise<TitleDetails>;
  /** Which of the family's services stream this title (subscription, not rent/buy). */
  servicesFor(type: MediaType, id: number): Promise<string[]>;
}

const IMG = "https://image.tmdb.org/t/p";

/** Build the TMDB /discover query for one service (exported for tests). */
export function discoverPath(providerIds: number[], type: MediaType, region: string, page: number): string {
  const p = new URLSearchParams({
    with_watch_providers: providerIds.join("|"),
    watch_region: region,
    with_watch_monetization_types: "flatrate",
    sort_by: "popularity.desc",
    include_adult: "false",
    page: String(page),
  });
  if (type === "movie") p.set("vote_count.gte", "50");
  return `/discover/${type}?${p.toString()}`;
}

export function toTitle(r: any, fallbackType?: MediaType): Title | null {
  const mediaType: MediaType | undefined = r.media_type === "tv" || r.media_type === "movie" ? r.media_type : fallbackType;
  if (!mediaType) return null;
  const date: string | undefined = r.first_air_date || r.release_date;
  return {
    id: Number(r.id),
    mediaType,
    title: String(r.name ?? r.title ?? "Untitled"),
    year: date ? date.slice(0, 4) : null,
    poster: r.poster_path ? `${IMG}/w342${r.poster_path}` : null,
    backdrop: r.backdrop_path ? `${IMG}/w780${r.backdrop_path}` : null,
    overview: String(r.overview ?? ""),
    rating: typeof r.vote_average === "number" && r.vote_count > 0 ? Math.round(r.vote_average * 10) / 10 : null,
  };
}

/** TMDB catalog (free key: themoviedb.org → Settings → API). Accepts a v3 key or a v4 read token. */
export class Tmdb implements Catalog {
  private cache = new TtlCache<any>(6 * 3600_000);

  constructor(
    private apiKey: string,
    private region: string,
    private enabledServices: string[],
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private get(path: string): Promise<any> {
    return this.cache.wrap(path, async () => {
      const isBearer = this.apiKey.startsWith("eyJ");
      const sep = path.includes("?") ? "&" : "?";
      const url = `https://api.themoviedb.org/3${path}${isBearer ? "" : `${sep}api_key=${encodeURIComponent(this.apiKey)}`}`;
      const res = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(10_000),
        headers: isBearer ? { Authorization: `Bearer ${this.apiKey}`, accept: "application/json" } : { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`TMDB ${res.status} for ${path.split("?")[0]}`);
      return res.json();
    });
  }

  async byService(serviceId: string, type: MediaType, page: number): Promise<Page> {
    const service = getService(serviceId);
    if (!service || service.tmdbProviderIds.length === 0) return { page: 1, totalPages: 0, results: [] };
    const body = await this.get(discoverPath(service.tmdbProviderIds, type, this.region, page));
    return {
      page: body.page,
      totalPages: Math.min(body.total_pages ?? 1, 50),
      results: (body.results ?? []).map((r: any) => toTitle(r, type)).filter(Boolean) as Title[],
    };
  }

  async search(query: string, page: number): Promise<Page> {
    const body = await this.get(`/search/multi?${new URLSearchParams({ query, page: String(page), include_adult: "false" })}`);
    return {
      page: body.page,
      totalPages: body.total_pages ?? 1,
      results: (body.results ?? []).map((r: any) => toTitle(r)).filter(Boolean) as Title[],
    };
  }

  async servicesFor(type: MediaType, id: number): Promise<string[]> {
    const body = await this.get(`/${type}/${id}/watch/providers`);
    const flatrate: any[] = body?.results?.[this.region]?.flatrate ?? [];
    return servicesForProviderIds(flatrate.map((p) => Number(p.provider_id)), this.enabledServices).map((s) => s.id);
  }

  async details(type: MediaType, id: number): Promise<TitleDetails> {
    const extra = type === "tv" ? "watch/providers,content_ratings" : "watch/providers,release_dates";
    const body = await this.get(`/${type}/${id}?append_to_response=${extra}`);
    const base = toTitle(body, type)!;
    const flatrate: any[] = body["watch/providers"]?.results?.[this.region]?.flatrate ?? [];
    const services = servicesForProviderIds(flatrate.map((p) => Number(p.provider_id)), this.enabledServices).map((s) => s.id);
    let runtime: string | null = null;
    if (type === "movie" && body.runtime) runtime = `${Math.floor(body.runtime / 60)}h ${body.runtime % 60}m`;
    if (type === "tv" && body.number_of_seasons) runtime = `${body.number_of_seasons} season${body.number_of_seasons > 1 ? "s" : ""}`;
    let certification: string | null = null;
    if (type === "tv") certification = body.content_ratings?.results?.find((r: any) => r.iso_3166_1 === this.region)?.rating || null;
    else
      certification =
        body.release_dates?.results?.find((r: any) => r.iso_3166_1 === this.region)?.release_dates?.find((d: any) => d.certification)?.certification || null;
    return { ...base, genres: (body.genres ?? []).map((g: any) => g.name), runtime, services, certification };
  }
}

/** Offline sample catalog so the app works before a TMDB key is added (and in tests). */
export class SampleCatalog implements Catalog {
  constructor(private enabledServices: string[]) {}

  private items(serviceId: string, type: MediaType): Title[] {
    const svc = getService(serviceId);
    return Array.from({ length: 12 }, (_, i) => ({
      id: (SERVICES.indexOf(svc!) + 1) * 1000 + i + (type === "movie" ? 500 : 0),
      mediaType: type,
      title: `${svc?.name ?? serviceId} ${type === "tv" ? "Show" : "Movie"} ${i + 1}`,
      year: String(2026 - (i % 5)),
      poster: null,
      backdrop: null,
      overview: "Sample title. Add a free TMDB API key in the add-on settings to see real shows.",
      rating: 7 + (i % 3) / 2,
    }));
  }

  async byService(serviceId: string, type: MediaType): Promise<Page> {
    return { page: 1, totalPages: 1, results: this.items(serviceId, type) };
  }
  async search(query: string): Promise<Page> {
    const q = query.toLowerCase();
    const all = this.enabledServices.flatMap((s) => [...this.items(s, "tv"), ...this.items(s, "movie")]);
    return { page: 1, totalPages: 1, results: all.filter((t) => t.title.toLowerCase().includes(q)).slice(0, 30) };
  }
  async servicesFor(type: MediaType, id: number): Promise<string[]> {
    return (await this.details(type, id)).services;
  }
  async details(type: MediaType, id: number): Promise<TitleDetails> {
    const svc = SERVICES[Math.floor(id / 1000) - 1];
    const t = this.items(svc?.id ?? "netflix", type).find((x) => x.id === id) ?? this.items(svc?.id ?? "netflix", type)[0]!;
    return { ...t, genres: ["Sample"], runtime: null, certification: null, services: svc && this.enabledServices.includes(svc.id) ? [svc.id] : [] };
  }
}

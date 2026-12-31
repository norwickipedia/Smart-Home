import { useEffect, useRef, useState } from "react";
import { api, type Page, type Title } from "../api";
import { Icon } from "../components/Icon";
import { Poster, ShowSheet } from "../components/ShowSheet";
import { useStore } from "../store";

export function ShowsTab() {
  const services = useStore((s) => s.services);
  const sample = useStore((s) => s.catalogIsSample);
  const [type, setType] = useState<"tv" | "movie">("tv");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Title | null>(null);
  const [debounced, setDebounced] = useState("");
  const [mineOnly, setMineOnly] = useState(() => localStorage.getItem("fr:searchMine") !== "0");
  useEffect(() => localStorage.setItem("fr:searchMine", mineOnly ? "1" : "0"), [mineOnly]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  return (
    <div className="shows">
      <header className="page-head">
        <h1>Shows</h1>
        <div className="segmented">
          <button className={type === "tv" ? "active" : ""} onClick={() => setType("tv")}>
            TV
          </button>
          <button className={type === "movie" ? "active" : ""} onClick={() => setType("movie")}>
            Movies
          </button>
        </div>
      </header>
      <div className="search">
        <Icon name="search" size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all your services" enterKeyHint="search" />
        {query && (
          <button className="link" onClick={() => setQuery("")} aria-label="Clear search">
            <Icon name="x" size={18} />
          </button>
        )}
      </div>
      {query && (
        <div className="search-filter">
          <button className={`chip ${mineOnly ? "active" : ""}`} onClick={() => setMineOnly(!mineOnly)} aria-pressed={mineOnly}>
            {mineOnly && <Icon name="check" size={16} />} Only my services
          </button>
        </div>
      )}
      {sample && <p className="banner info">Showing sample titles. Add a free TMDB API key in the add-on settings for real shows.</p>}

      {debounced ? (
        <SearchResults query={debounced} mineOnly={mineOnly} onOpen={setOpen} />
      ) : (
        services
          .filter((s) => s.id !== "youtube")
          .map((s) => <ServiceRow key={`${s.id}-${type}`} service={s} type={type} onOpen={setOpen} />)
      )}
      <ShowSheet title={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/** Horizontal, lazily-paged row of posters for one streaming service. */
function ServiceRow({ service, type, onOpen }: { service: { id: string; name: string; color: string }; type: "tv" | "movie"; onOpen: (t: Title) => void }) {
  const [items, setItems] = useState<Title[]>([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);

  const loadMore = async () => {
    if (loading || page >= total) return;
    setLoading(true);
    try {
      const p = await api.get<Page>(`/api/shows/service/${service.id}?type=${type}&page=${page + 1}`);
      setItems((prev) => [...prev, ...p.results.filter((r) => !prev.some((x) => x.id === r.id))]);
      setPage(p.page);
      setTotal(p.totalPages);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="service-row">
      <h2 className="section-title">
        <span className="brand-dot" style={{ background: service.color }} /> {service.name}
      </h2>
      {error ? (
        <p className="error small">{error}</p>
      ) : (
        <div
          className="poster-row"
          ref={row}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollLeft + el.clientWidth > el.scrollWidth - 300) loadMore();
          }}
        >
          {items.map((t) => (
            <Poster key={t.id} t={t} onClick={() => onOpen(t)} />
          ))}
          {loading && items.length === 0 && Array.from({ length: 4 }, (_, i) => <div key={i} className="poster skeleton" />)}
        </div>
      )}
    </section>
  );
}

function SearchResults({ query, mineOnly, onOpen }: { query: string; mineOnly: boolean; onOpen: (t: Title) => void }) {
  const [results, setResults] = useState<Title[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setResults(null);
    api
      .get<Page>(`/api/shows/search?q=${encodeURIComponent(query)}${mineOnly ? "&mine=1" : ""}`)
      .then((p) => !cancelled && setResults(p.results))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [query, mineOnly]);
  if (error) return <p className="error">{error}</p>;
  if (!results) return <p className="muted">Searching…</p>;
  if (results.length === 0) return <p className="empty">{mineOnly ? `Nothing on your services for “${query}”.` : `Nothing found for “${query}”.`}</p>;
  return (
    <div className="poster-grid">
      {results.map((t) => (
        <Poster key={`${t.mediaType}-${t.id}`} t={t} onClick={() => onOpen(t)} badges />
      ))}
    </div>
  );
}

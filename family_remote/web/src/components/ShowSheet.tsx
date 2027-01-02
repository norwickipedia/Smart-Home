import { useEffect, useState } from "react";
import { api, type Favorite, type Title, type TitleDetails } from "../api";
import { getState, toast, useStore } from "../store";
import { Icon } from "./Icon";
import { LaunchPanel, type LaunchState, LAUNCH_TIMEOUT_MS } from "./LaunchPanel";
import { Sheet } from "./Sheet";

/** Show details + "Play on TV". */
export function ShowSheet({ title, onClose }: { title: Title | Favorite | null; onClose: () => void }) {
  const services = useStore((s) => s.services);
  const favVersion = useStore((s) => s.favoritesVersion);
  const [details, setDetails] = useState<TitleDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inList, setInList] = useState(false);
  const [launch, setLaunch] = useState<{ service: string; serviceId: string; text: string; state: LaunchState } | null>(null);

  useEffect(() => {
    setDetails(null);
    setError(null);
    setLaunch(null);
    if (!title) return;
    api
      .get<TitleDetails>(`/api/shows/${title.mediaType}/${title.id}`)
      .then(setDetails)
      .catch((e) => setError(e.message));
  }, [title]);

  useEffect(() => {
    if (!title) return;
    api.get<Favorite[]>("/api/favorites").then((list) => setInList(list.some((f) => f.id === title.id && f.mediaType === title.mediaType)));
  }, [title, favVersion]);

  if (!title) return null;
  const t = details ?? title;
  const available = services.filter((s) => details?.services.includes(s.id));

  const play = async (serviceId: string) => {
    const svc = services.find((s) => s.id === serviceId);
    const base = { service: svc?.name ?? serviceId, serviceId, text: t.title };
    // "Launching Hulu…" until the TV says the app is open, then the steps to search.
    setLaunch({ ...base, state: { status: "launching" } });
    try {
      const r = await api.post<{ mode: "deeplink" | "app"; canSearch: boolean }>("/api/tv/play", { service: serviceId, mediaType: title.mediaType, tmdbId: title.id, title: t.title }, LAUNCH_TIMEOUT_MS);
      if (r.mode === "app") setLaunch({ ...base, state: { status: "ready", canSearch: r.canSearch } });
      else {
        toast(`Playing on ${svc?.name}`);
        onClose();
      }
    } catch (e) {
      setLaunch({ ...base, state: { status: "error", message: (e as Error).message } });
    }
  };

  const toggleList = async () => {
    try {
      if (inList) await api.del(`/api/favorites/${title.mediaType}/${title.id}`);
      else await api.post("/api/favorites", { id: title.id, mediaType: title.mediaType, title: t.title, poster: t.poster, year: t.year });
      setInList(!inList);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const backdrop = (details?.backdrop ?? (title as Title).backdrop) || t.poster;

  return (
    <Sheet open onClose={onClose} className="show-sheet">
      {backdrop && <div className="show-hero" style={{ backgroundImage: `url(${backdrop})` }} />}
      <div className="show-body">
        <h2>{t.title}</h2>
        <p className="muted small">
          {[t.year, details?.certification, details?.runtime, details?.genres.slice(0, 2).join(", "), details?.rating ? `★ ${details.rating}` : null].filter(Boolean).join(" · ")}
        </p>
        {details?.overview && <p className="overview">{details.overview}</p>}
        {error && <p className="error">{error}</p>}

        {launch ? (
          <>
            <LaunchPanel state={launch.state} serviceId={launch.serviceId} serviceName={launch.service} text={launch.text} onRetry={() => play(launch.serviceId)} />
            {launch.state.status === "ready" && !getState().deepLinks && <p className="muted small">Tip: add a free Watchmode key in the add-on settings to jump straight to shows on Netflix.</p>}
          </>
        ) : details ? (
          available.length > 0 ? (
            <div className="play-buttons">
              {available.map((s) => (
                <button key={s.id} className="btn play" style={{ ["--brand" as string]: s.color }} onClick={() => play(s.id)}>
                  <Icon name="play" size={18} /> Play on {s.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">Not included with your streaming services right now.</p>
          )
        ) : (
          !error && <div className="skeleton-btn" />
        )}

        <button className="btn wide" onClick={toggleList}>
          <Icon name={inList ? "check" : "plus"} size={18} /> {inList ? "In My List" : "Add to My List"}
        </button>
      </div>
    </Sheet>
  );
}

export function Poster({ t, onClick, badges }: { t: Title | Favorite; onClick: () => void; badges?: boolean }) {
  const services = useStore((s) => s.services);
  const on = badges && "services" in t ? services.filter((s) => t.services?.includes(s.id)) : [];
  return (
    <button className="poster" onClick={onClick} aria-label={t.title}>
      {t.poster ? <img src={t.poster} alt="" loading="lazy" /> : <span className="poster-fallback">{t.title}</span>}
      {on.length > 0 && (
        <span className="poster-badges">
          {on.map((s) => (
            <span key={s.id} className="poster-badge" style={{ background: s.color }}>
              {s.name}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

import { useEffect, useMemo, useState } from "react";
import { api, searchOnTv, typeOnTv, type Game } from "../api";
import { Icon } from "../components/Icon";
import { MiniRemote } from "../components/MiniRemote";
import { Sheet } from "../components/Sheet";
import { toast, useStore } from "../store";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function days() {
  const out: { date: string; label: string }[] = [];
  for (let i = -1; i <= 6; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const label = i === -1 ? "Yest." : i === 0 ? "Today" : i === 1 ? "Tmrw" : d.toLocaleDateString(undefined, { weekday: "short" });
    out.push({ date: ymd(d), label });
  }
  return out;
}

export function SportsTab() {
  const services = useStore((s) => s.services);
  const leagues = useStore((s) => s.leagues);
  const dayList = useMemo(days, []);
  const today = dayList[1]!.date;
  const [date, setDate] = useState(today);
  const [league, setLeague] = useState<string>("all");
  const [mineOnly, setMineOnly] = useState(() => localStorage.getItem("fr:sportsMine") !== "0");
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [watching, setWatching] = useState<{ game: Game; option: Game["watch"][number]; canSearch: boolean } | null>(null);

  useEffect(() => localStorage.setItem("fr:sportsMine", mineOnly ? "1" : "0"), [mineOnly]);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .get<{ games: Game[]; errors: string[] }>(`/api/sports?date=${date}${date === today ? "&today=1" : ""}`)
        .then((r) => {
          if (cancelled) return;
          setGames(r.games);
          setError(r.games.length === 0 && r.errors.length ? "Couldn't load the schedule. Try again in a bit." : null);
        })
        .catch((e) => !cancelled && setError(e.message));
    setGames(null);
    load();
    // Keep live scores fresh while looking at today.
    const timer = date === today ? window.setInterval(load, 60_000) : undefined;
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [date, today]);

  const shown = (games ?? []).filter((g) => (league === "all" || g.league === league) && (!mineOnly || g.watch.length > 0));
  const hiddenCount = (games ?? []).filter((g) => (league === "all" || g.league === league) && g.watch.length === 0).length;

  const watch = async (game: Game, option: Game["watch"][number]) => {
    const svc = services.find((s) => s.id === option.service);
    try {
      toast(`Opening ${svc?.name ?? option.service}…`);
      const r = await api.post<{ canSearch: boolean }>("/api/tv/launch", { service: option.service, fresh: true });
      setWatching({ game, option, canSearch: r.canSearch });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="sports">
      <header className="page-head">
        <h1>Sports</h1>
        <button className={`chip ${mineOnly ? "active" : ""}`} onClick={() => setMineOnly(!mineOnly)} aria-pressed={mineOnly}>
          {mineOnly && <Icon name="check" size={16} />} My services
        </button>
      </header>

      <div className="chips scroll day-chips">
        {dayList.map((d) => (
          <button key={d.date} className={`chip ${date === d.date ? "active" : ""}`} onClick={() => setDate(d.date)}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="chips scroll">
        <button className={`chip ${league === "all" ? "active" : ""}`} onClick={() => setLeague("all")}>
          All
        </button>
        {leagues.map((l) => (
          <button key={l.id} className={`chip ${league === l.id ? "active" : ""}`} onClick={() => setLeague(l.id)}>
            {l.name}
          </button>
        ))}
      </div>

      {error && <p className="banner">{error}</p>}
      {games === null && !error && <p className="muted">Loading games…</p>}
      {games && shown.length === 0 && !error && (
        <p className="empty">
          {mineOnly && hiddenCount > 0 ? `No games on your services. ${hiddenCount} other game${hiddenCount > 1 ? "s" : ""} — turn off “My services” to see them.` : "No games this day."}
        </p>
      )}

      <div className="games">
        {shown.map((g) => (
          <GameCard key={g.id} game={g} onWatch={watch} />
        ))}
      </div>
      {mineOnly && hiddenCount > 0 && shown.length > 0 && <p className="muted small center">{hiddenCount} more not on your services</p>}

      <WatchSheet watching={watching} onClose={() => setWatching(null)} />
    </div>
  );
}

function GameCard({ game: g, onWatch }: { game: Game; onWatch: (g: Game, o: Game["watch"][number]) => void }) {
  const services = useStore((s) => s.services);
  const time = g.state === "pre" ? new Date(g.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : g.detail;
  const others = g.broadcasts.filter((b) => !g.watch.some((w) => w.channel === b));
  return (
    <div className={`game ${g.state}`}>
      <div className="game-top">
        <span className="league-tag">{g.leagueName}</span>
        <span className={`game-time ${g.state === "in" ? "live" : ""}`}>
          {g.state === "in" && <span className="live-dot" />}
          {time}
        </span>
      </div>
      {[g.away, g.home].map((t, i) => (
        <div key={i} className="game-team">
          <TeamLogo team={t} />
          <span className="team-name">
            {t.name}
            {t.record && <small> {t.record}</small>}
          </span>
          {g.state !== "pre" && t.score !== null && <span className="team-score">{t.score}</span>}
        </div>
      ))}
      {g.state !== "post" && g.watch.length > 0 && (
        <div className="watch-row">
          {g.watch.map((w) => {
            const svc = services.find((s) => s.id === w.service);
            return (
              <button key={w.service} className="btn play small" style={{ ["--brand" as string]: svc?.color }} onClick={() => onWatch(g, w)}>
                <Icon name="play" size={14} /> {svc?.name ?? w.service}
                {w.channel !== svc?.name && <span className="via"> · {w.channel}</span>}
              </button>
            );
          })}
        </div>
      )}
      {others.length > 0 && <p className="muted small broadcasts">Also on {others.join(", ")}</p>}
      {g.watch.length === 0 && g.broadcasts.length === 0 && <p className="muted small broadcasts">No national TV listing</p>}
    </div>
  );
}

function TeamLogo({ team }: { team: Game["home"] }) {
  const [failed, setFailed] = useState(false);
  if (!team.logo || failed) return <span className="logo-fallback">{team.abbr}</span>;
  return <img src={team.logo} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function WatchSheet({ watching, onClose }: { watching: { game: Game; option: Game["watch"][number]; canSearch: boolean } | null; onClose: () => void }) {
  const services = useStore((s) => s.services);
  if (!watching) return null;
  const { game, option, canSearch } = watching;
  const svc = services.find((s) => s.id === option.service);
  const findChannel = option.search === option.channel;
  const type = async () => {
    try {
      toast(canSearch ? await searchOnTv(option.service, option.search) : await typeOnTv(option.search, option.service));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <Sheet open onClose={onClose}>
      <h2 className="sheet-title">
        {game.away.short} at {game.home.short}
      </h2>
      <p className="muted">
        {svc?.name} is opening on the TV.{" "}
        {findChannel
          ? `Go to Live TV / Guide and pick ${option.channel}, or open Search and:`
          : option.service === "prime"
            ? "Live games are usually right on the home screen. If not, open Search and:"
            : "Open the app's Search, then:"}
      </p>
      {canSearch && <p className="muted small">If it asks, pick your profile with the arrows below. Once its Home screen shows, tap Search.</p>}
      <MiniRemote />
      <button className="btn primary wide" onClick={type}>
        <Icon name={canSearch ? "search" : "keyboard"} size={18} /> {canSearch ? "Search for" : "Type"} “{option.search}”{canSearch ? "" : " on TV"}
      </button>
    </Sheet>
  );
}

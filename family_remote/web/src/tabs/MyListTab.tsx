import { useEffect, useState } from "react";
import { api, type Favorite } from "../api";
import { Poster, ShowSheet } from "../components/ShowSheet";
import { useStore } from "../store";

export function MyListTab() {
  const version = useStore((s) => s.favoritesVersion);
  const [list, setList] = useState<Favorite[] | null>(null);
  const [open, setOpen] = useState<Favorite | null>(null);

  useEffect(() => {
    api.get<Favorite[]>("/api/favorites").then(setList).catch(() => setList([]));
  }, [version]);

  return (
    <div className="mylist">
      <header className="page-head">
        <h1>My List</h1>
      </header>
      {list === null ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="empty">Nothing saved yet. Open a show and tap “Add to My List”. Everyone in the family shares this list.</p>
      ) : (
        <div className="poster-grid">
          {list.map((f) => (
            <div key={`${f.mediaType}-${f.id}`} className="poster-wrap">
              <Poster t={f} onClick={() => setOpen(f)} />
              {f.addedBy && <span className="added-by">{f.addedBy}</span>}
            </div>
          ))}
        </div>
      )}
      <ShowSheet title={open} onClose={() => setOpen(null)} />
    </div>
  );
}

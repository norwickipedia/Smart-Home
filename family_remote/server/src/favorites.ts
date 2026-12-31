import { JsonStore } from "./store.js";

export interface Favorite {
  id: number;
  mediaType: "tv" | "movie";
  title: string;
  poster: string | null;
  year: string | null;
  addedBy: string | null;
  addedAt: string;
}

/** The family's shared "My List", kept in /data/favorites.json. */
export class Favorites {
  private store: JsonStore<Favorite[]>;
  constructor(dataDir: string) {
    this.store = new JsonStore<Favorite[]>(dataDir, "favorites.json", []);
  }
  list(): Favorite[] {
    return this.store.get();
  }
  add(f: Omit<Favorite, "addedAt">): Favorite[] {
    const rest = this.list().filter((x) => !(x.id === f.id && x.mediaType === f.mediaType));
    const next = [{ ...f, addedAt: new Date().toISOString() }, ...rest].slice(0, 500);
    this.store.set(next);
    return next;
  }
  remove(mediaType: string, id: number): Favorite[] {
    const next = this.list().filter((x) => !(x.id === id && x.mediaType === mediaType));
    this.store.set(next);
    return next;
  }
}

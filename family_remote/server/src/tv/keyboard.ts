/**
 * Typing into apps that draw their OWN on-screen keyboard (Hulu, Disney+, Prime Video...).
 * Samsung only accepts typed text while the TV's system keyboard is up, so for these apps we
 * "press" the letters instead: arrow keys to each letter, then OK.
 *
 * A layout is the keyboard as it appears on screen, one string per row. "_" is the space key
 * (repeat it, e.g. "___", if the space bar is wider than one key). `start` is the key the
 * highlight sits on when the keyboard opens.
 */
export interface KeyboardLayout {
  rows: string[];
  start: string;
  /** Pause between key presses; apps need time to move the highlight. */
  delayMs: number;
}

export const MAX_TYPED = 30;

export function validateLayout(input: any): KeyboardLayout {
  const rows = Array.isArray(input?.rows) ? input.rows.map((r: unknown) => String(r).toLowerCase().replace(/\s+/g, "")).filter(Boolean) : [];
  if (rows.length === 0 || rows.length > 12 || rows.some((r: string) => r.length > 20)) throw new Error("Enter 1–12 keyboard rows of up to 20 keys each");
  const start = String(input?.start ?? "").toLowerCase().trim() || rows[0][0];
  if (start.length !== 1 || !rows.some((r: string) => r.includes(start))) throw new Error("The start key must be one of the keys in the rows");
  const delayMs = Math.min(1500, Math.max(120, Number(input?.delayMs) || 350));
  return { rows, start, delayMs };
}

/** What we can type with this layout: lowercase, unknown characters dropped, spaces only if there's a space key. */
export function normalizeForLayout(layout: KeyboardLayout, text: string): string {
  const keys = new Set(layout.rows.join(""));
  let out = "";
  for (const ch of text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")) {
    if (ch === "<") continue; // marks keys we never press
    if (ch === " " ? keys.has("_") : keys.has(ch)) out += ch === " " ? "_" : ch;
  }
  return out.replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, MAX_TYPED);
}

/** One key on screen; a run of the same character (e.g. "___") is a single wide key. */
interface Key {
  ch: string;
  start: number;
  end: number;
}
function rowKeys(row: string): Key[] {
  const keys: Key[] = [];
  for (let i = 0; i < row.length; i++) {
    const last = keys[keys.length - 1];
    if (last && last.ch === row[i] && last.end === i - 1) last.end = i;
    else keys.push({ ch: row[i]!, start: i, end: i });
  }
  return keys;
}
/** Leaving a wide key up/down, the highlight goes to the key under its middle (TV keyboards do this). */
const anchor = (k: Key) => Math.floor((k.start + k.end) / 2);
/** The key in a row at a screen column; past the end of a shorter row, its last key. */
const keyAt = (keys: Key[], col: number) => {
  const i = keys.findIndex((k) => col >= k.start && col <= k.end);
  return i === -1 ? keys.length - 1 : i;
};

/**
 * The remote keys that spell `text`, taking the shortest route to each letter.
 * Wide keys (runs like "___" for the space bar) count as one key when moving sideways.
 */
export function planKeystrokes(layout: KeyboardLayout, text: string): string[] {
  const grid = layout.rows.map(rowKeys);
  const findKey = (ch: string): [number, number] | null => {
    for (let r = 0; r < grid.length; r++) {
      const k = grid[r]!.findIndex((key) => key.ch === ch);
      if (k >= 0) return [r, k];
    }
    return null;
  };
  // Where each arrow press goes from a key: sideways = next key in the row (no wrap);
  // up/down = the key under this one's middle in the next row.
  const move = (r: number, k: number, dir: string): [number, number] | null => {
    if (dir === "KEY_LEFT") return k > 0 ? [r, k - 1] : null;
    if (dir === "KEY_RIGHT") return k < grid[r]!.length - 1 ? [r, k + 1] : null;
    const nr = dir === "KEY_UP" ? r - 1 : r + 1;
    if (nr < 0 || nr >= grid.length) return null;
    return [nr, keyAt(grid[nr]!, anchor(grid[r]![k]!))];
  };
  // Shortest press sequence between two keys (a tiny breadth-first search).
  const path = (from: [number, number], to: [number, number]): string[] => {
    const id = ([r, k]: [number, number]) => `${r},${k}`;
    const prev = new Map<string, { at: [number, number]; dir: string } | null>([[id(from), null]]);
    const queue: [number, number][] = [from];
    while (queue.length) {
      const at = queue.shift()!;
      if (at[0] === to[0] && at[1] === to[1]) break;
      // Down/sideways before Up: among equally short routes, prefer ones that stay in the letter grid.
      for (const dir of ["KEY_DOWN", "KEY_LEFT", "KEY_RIGHT", "KEY_UP"]) {
        const next = move(at[0], at[1], dir);
        if (next && !prev.has(id(next))) {
          prev.set(id(next), { at, dir });
          queue.push(next);
        }
      }
    }
    const presses: string[] = [];
    for (let step = prev.get(id(to)); step; step = prev.get(id(step.at))) presses.unshift(step.dir);
    return presses;
  };

  const out: string[] = [];
  let at: [number, number] = findKey(layout.start) ?? [0, 0];
  for (const ch of normalizeForLayout(layout, text)) {
    const target = findKey(ch);
    if (!target) continue;
    out.push(...path(at, target), "KEY_ENTER");
    at = target;
  }
  return out;
}

/**
 * Keyboards we know, so nobody has to set them up. "<" marks keys we never press (Back/Delete).
 * Disney+: Back over a–c and Space over d–f sit above the letters; the highlight starts on Space.
 */
export const BUILT_IN_KEYBOARDS: Record<string, KeyboardLayout> = {
  disney: { rows: ["<<<___", "abcdef", "ghijkl", "mnopqr", "stuvwx", "yz1234", "567890"], start: "_", delayMs: 400 },
};

/** Ready-made starting points for the setup screen (check them against what your TV shows). */
export const TEMPLATES: Record<string, string[]> = {
  "a–z, 6 per row": ["abcdef", "ghijkl", "mnopqr", "stuvwx", "yz1234", "567890"],
  "a–z, 7 per row": ["abcdefg", "hijklmn", "opqrstu", "vwxyz12", "3456789", "0"],
  "a–z, 9 per row": ["abcdefghi", "jklmnopqr", "stuvwxyz_"],
  QWERTY: ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "_____"],
};

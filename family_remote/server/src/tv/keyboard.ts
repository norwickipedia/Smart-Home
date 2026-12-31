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
    if (ch === " " ? keys.has("_") : keys.has(ch)) out += ch === " " ? "_" : ch;
  }
  return out.replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, MAX_TYPED);
}

function find(layout: KeyboardLayout, ch: string): [number, number] | null {
  for (let r = 0; r < layout.rows.length; r++) {
    const c = layout.rows[r]!.indexOf(ch);
    if (c >= 0) return [r, c];
  }
  return null;
}

/**
 * The remote keys that spell `text`. We move up/down first, then left/right. When a row is shorter,
 * the highlight is assumed to land on its last key (how most TV keyboards behave).
 */
export function planKeystrokes(layout: KeyboardLayout, text: string): string[] {
  const keys: string[] = [];
  let [r, c] = find(layout, layout.start) ?? [0, 0];
  for (const ch of normalizeForLayout(layout, text)) {
    // A wide space bar is several "_" cells: aim for the one nearest the current column.
    let target = find(layout, ch);
    if (!target) continue;
    if (ch === "_") {
      const row = layout.rows[target[0]]!;
      let best = target[1];
      for (let i = 0; i < row.length; i++) if (row[i] === "_" && Math.abs(i - c) < Math.abs(best - c)) best = i;
      target = [target[0], best];
    }
    const [tr, tc] = target;
    while (r !== tr) {
      keys.push(tr > r ? "KEY_DOWN" : "KEY_UP");
      r += tr > r ? 1 : -1;
      c = Math.min(c, layout.rows[r]!.length - 1);
    }
    while (c !== tc) {
      keys.push(tc > c ? "KEY_RIGHT" : "KEY_LEFT");
      c += tc > c ? 1 : -1;
    }
    keys.push("KEY_ENTER");
  }
  return keys;
}

/** Ready-made starting points for the setup screen (check them against what your TV shows). */
export const TEMPLATES: Record<string, string[]> = {
  "a–z, 6 per row": ["abcdef", "ghijkl", "mnopqr", "stuvwx", "yz1234", "567890"],
  "a–z, 7 per row": ["abcdefg", "hijklmn", "opqrstu", "vwxyz12", "3456789", "0"],
  "a–z, 9 per row": ["abcdefghi", "jklmnopqr", "stuvwxyz_"],
  QWERTY: ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "_____"],
};

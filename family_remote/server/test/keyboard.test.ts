import { describe, expect, it } from "vitest";
import { normalizeForLayout, planKeystrokes, validateLayout } from "../src/tv/keyboard.js";

const grid = validateLayout({ rows: ["abcdef", "ghijkl", "mnopqr", "stuvwx", "yz_"], start: "a", delayMs: 300 });

describe("on-screen keyboard typing", () => {
  it("walks to each letter and presses OK", () => {
    // a (start) → OK; b: right → OK; h: down → OK
    expect(planKeystrokes(grid, "abh")).toEqual(["KEY_ENTER", "KEY_RIGHT", "KEY_ENTER", "KEY_DOWN", "KEY_ENTER"]);
  });

  it("lands on the last key of a shorter row", () => {
    // from f (row 0, col 5) down 4 rows to row "yz_" (clamped to col 2 = "_"), then left to z
    const keys = planKeystrokes(grid, "fz");
    expect(keys).toEqual(["KEY_RIGHT", "KEY_RIGHT", "KEY_RIGHT", "KEY_RIGHT", "KEY_RIGHT", "KEY_ENTER", "KEY_DOWN", "KEY_DOWN", "KEY_DOWN", "KEY_DOWN", "KEY_LEFT", "KEY_ENTER"]);
  });

  it("drops characters the keyboard doesn't have, keeps spaces only with a space key", () => {
    expect(normalizeForLayout(grid, "Bob's Burgers!")).toBe("bobs_burgers");
    const noSpace = validateLayout({ rows: ["abc"], start: "a" });
    expect(normalizeForLayout(noSpace, "a b c")).toBe("abc");
    expect(normalizeForLayout(grid, "Pokémon")).toBe("pokemon");
  });

  it("validates layouts", () => {
    expect(() => validateLayout({ rows: [] })).toThrow();
    expect(() => validateLayout({ rows: ["abc"], start: "z" })).toThrow(/start key/);
    expect(validateLayout({ rows: ["A B C"], delayMs: 5 })).toEqual({ rows: ["abc"], start: "a", delayMs: 120 });
  });
});

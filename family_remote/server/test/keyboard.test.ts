import { describe, expect, it } from "vitest";
import { BUILT_IN_KEYBOARDS, normalizeForLayout, planKeystrokes, validateLayout } from "../src/tv/keyboard.js";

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

  describe("Disney+ keyboard (as described from the real TV)", () => {
    const disney = BUILT_IN_KEYBOARDS.disney!;
    const U = "KEY_UP", D = "KEY_DOWN", L = "KEY_LEFT", R = "KEY_RIGHT", OK = "KEY_ENTER";

    it("starts on the space bar; Down goes to E", () => {
      expect(planKeystrokes(disney, "e")).toEqual([D, OK]);
    });
    it("reaches B through the Back key (Left, then Down lands on B)", () => {
      expect(planKeystrokes(disney, "b")).toEqual([L, D, OK]);
    });
    it("Up from D, E or F goes to the space bar", () => {
      expect(planKeystrokes(disney, "d e")).toEqual([D, L, OK, U, OK, D, OK]);
      expect(planKeystrokes(disney, "f e")).toEqual([D, R, OK, U, OK, D, OK]);
    });
    it("Up from A goes to Back, so a space after A is Up, Right", () => {
      expect(planKeystrokes(disney, "a e")).toEqual([L, D, L, OK, U, R, OK, D, OK]);
    });
    it("never presses Back, and types digits on the bottom rows", () => {
      expect(normalizeForLayout(disney, "<Bluey>")).toBe("bluey");
      const keys = planKeystrokes(disney, "0");
      expect(keys.at(-1)).toBe(OK);
      expect(keys.filter((k) => k === D)).toHaveLength(6); // space bar → e → … → bottom row
    });
  });
});

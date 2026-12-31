import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LEAGUES, Sports, toGame, watchOptionsFor } from "../src/sports/espn.js";

const sample = JSON.parse(readFileSync(new URL("./fixtures/espn-sample.json", import.meta.url), "utf8"));
const nfl = LEAGUES.find((l) => l.id === "nfl")!;
const mine = ["prime", "hulu", "disney"];

describe("where to watch", () => {
  it("maps broadcasts to the family's services", () => {
    expect(watchOptionsFor("Prime Video", mine, true)).toEqual([{ service: "prime", via: "Prime Video" }]);
    expect(watchOptionsFor("ESPN", mine, true)).toEqual([{ service: "hulu", via: "ESPN" }]);
    expect(watchOptionsFor("Fox", mine, true)).toEqual([{ service: "hulu", via: "Fox" }]);
    expect(watchOptionsFor("ESPN+", mine, true).map((w) => w.service)).toEqual(["disney"]);
    expect(watchOptionsFor("ESPN", mine, false)).toEqual([]); // regular Hulu has no live channels
    expect(watchOptionsFor("Netflix", mine, true)).toEqual([]); // not subscribed
    expect(watchOptionsFor("NBA League Pass", mine, true)).toEqual([]);
  });
});

describe("ESPN parsing", () => {
  it("parses a real Thursday Night Football entry", () => {
    const g = toGame(sample.events[0], nfl, mine, true)!;
    expect(g.broadcasts).toContain("Prime Video");
    expect(g.watch[0]).toMatchObject({ service: "prime", channel: "Prime Video" });
    expect(g.home.logo).toMatch(/^https:\/\/a\.espncdn\.com\//);
    expect(g.state).toBe("pre");
    expect(g.watch[0]!.search).toBe(`${g.away.short} ${g.home.short}`);
  });
  it("finds the channel on Hulu + Live TV", () => {
    const g = toGame(sample.events[1], LEAGUES.find((l) => l.id === "cfb")!, mine, true)!;
    const hulu = g.watch.find((w) => w.service === "hulu")!;
    expect(hulu.search).toBe(hulu.channel); // type the channel name in Hulu
  });
  it("fetches one day across leagues, keeps going if one fails, and sorts", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (url.includes("hockey")) return new Response("nope", { status: 500 });
      return new Response(JSON.stringify(url.includes("football/nfl") ? sample : { events: [] }));
    }) as unknown as typeof fetch;
    const s = new Sports(mine, true, ["nfl", "cfb", "nhl"], fake);
    const r = await s.day("2026-12-31", true);
    expect(urls.some((u) => u.includes("football/nfl/scoreboard?dates=20261231"))).toBe(true);
    expect(urls.some((u) => u.includes("college-football/scoreboard?dates=20261231&groups=80"))).toBe(true);
    expect(r.games.length).toBe(2);
    expect(r.errors).toEqual(["NHL: ESPN 500"]);
    await s.day("2026-12-31", true);
    expect(urls.length).toBe(4); // nfl+cfb cached, nhl failure retried
  });
});

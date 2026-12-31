import { describe, expect, it } from "vitest";
import { checkServiceCall, isUsefulEntity, makeEntityFilter, ServiceNotAllowedError } from "../src/home/entities.js";
import { haWebSocketUrl } from "../src/home/ha.js";
import { discoverPath, toTitle, Tmdb } from "../src/catalog/tmdb.js";
import { contentIdFromUrl, planLaunch } from "../src/tv/deeplink.js";
import { getService, resolveAppId } from "../src/tv/apps.js";
import { magicPacket } from "../src/tv/wol.js";

describe("entity filter", () => {
  it("allows all supported domains when the allowlist is empty", () => {
    const f = makeEntityFilter([]);
    expect(f("light.kitchen")).toBe(true);
    expect(f("sensor.temperature")).toBe(true); // read-only
    expect(f("weather.home")).toBe(true); // read-only
    expect(f("automation.morning")).toBe(false);
  });
  it("only shows sensors that are room readings", () => {
    expect(isUsefulEntity("sensor.office_temp", { device_class: "temperature" })).toBe(true);
    expect(isUsefulEntity("sensor.office_humidity", { device_class: "humidity" })).toBe(true);
    expect(isUsefulEntity("sensor.phone_battery", { device_class: "battery" })).toBe(false);
    expect(isUsefulEntity("sensor.power", {})).toBe(false);
    expect(isUsefulEntity("light.kitchen", {})).toBe(true);
  });
  it("supports globs", () => {
    const f = makeEntityFilter(["light.*", "switch.coffee_maker"]);
    expect(f("light.bedroom")).toBe(true);
    expect(f("switch.coffee_maker")).toBe(true);
    expect(f("switch.server_rack")).toBe(false);
  });
});

describe("service call safety", () => {
  it("passes allowed calls through", () => {
    expect(checkServiceCall("light.kitchen", "turn_on", { brightness_pct: 40 })).toEqual({
      domain: "light", service: "turn_on", data: { brightness_pct: 40 },
    });
  });
  it("blocks other services and data keys", () => {
    expect(() => checkServiceCall("light.kitchen", "reload")).toThrow(ServiceNotAllowedError);
    expect(() => checkServiceCall("lock.front", "turn_on")).toThrow(ServiceNotAllowedError);
    expect(() => checkServiceCall("light.kitchen", "turn_on", { entity_id: "lock.front" })).toThrow(ServiceNotAllowedError);
    expect(() => checkServiceCall("light.kitchen", "turn_on", { brightness_pct: { x: 1 } as any })).toThrow(ServiceNotAllowedError);
  });
  it("never controls sensors or weather", () => {
    expect(() => checkServiceCall("sensor.office_temp", "turn_on")).toThrow(ServiceNotAllowedError);
    expect(() => checkServiceCall("weather.home", "get_forecasts")).toThrow(ServiceNotAllowedError);
  });
});

describe("HA websocket url", () => {
  it("handles supervisor and direct URLs", () => {
    expect(haWebSocketUrl("http://supervisor/core")).toBe("ws://supervisor/core/websocket");
    expect(haWebSocketUrl("https://ha.example.com:8123/")).toBe("wss://ha.example.com:8123/api/websocket");
  });
});

describe("TMDB", () => {
  it("builds discover queries per service", () => {
    const path = discoverPath([9, 119], "tv", "US", 2);
    expect(path).toContain("/discover/tv?");
    expect(path).toContain("with_watch_providers=9%7C119");
    expect(path).toContain("watch_region=US");
    expect(path).toContain("with_watch_monetization_types=flatrate");
    expect(path).toContain("page=2");
  });
  it("maps results", () => {
    const t = toTitle({ id: 1, name: "Show", first_air_date: "2024-05-01", poster_path: "/p.jpg", vote_average: 8.24, vote_count: 9 }, "tv");
    expect(t).toMatchObject({ id: 1, mediaType: "tv", title: "Show", year: "2024", poster: "https://image.tmdb.org/t/p/w342/p.jpg", rating: 8.2 });
    expect(toTitle({ id: 2, media_type: "person" })).toBeNull();
  });
  it("finds which family services stream a title", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({
        id: 5, name: "X", first_air_date: "2020-01-01", number_of_seasons: 2, genres: [{ name: "Drama" }],
        "watch/providers": { results: { US: { flatrate: [{ provider_id: 15 }, { provider_id: 8 }, { provider_id: 350 }] } } },
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-14" }] },
      }));
    }) as unknown as typeof fetch;
    const tmdb = new Tmdb("v3key", "US", ["hulu", "disney", "netflix"], fakeFetch);
    const d = await tmdb.details("tv", 5);
    expect(d.services.sort()).toEqual(["hulu", "netflix"]);
    expect(d.certification).toBe("TV-14");
    expect(d.runtime).toBe("2 seasons");
    expect(calls[0]).toContain("api_key=v3key");
    await tmdb.details("tv", 5);
    expect(calls).toHaveLength(1); // cached
  });
});

describe("deep links", () => {
  it("extracts ids from service URLs", () => {
    expect(contentIdFromUrl("netflix", "https://www.netflix.com/title/80057281")).toBe("80057281");
    expect(contentIdFromUrl("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(contentIdFromUrl("hulu", "https://www.hulu.com/series/the-bear-05e7c4ff-3e61-4a0d-8a62-eaf1e7f4d7ac")).toBe("05e7c4ff-3e61-4a0d-8a62-eaf1e7f4d7ac");
    expect(contentIdFromUrl("netflix", "https://example.com")).toBeNull();
  });
  it("deep-links Netflix and falls back to opening the app elsewhere", () => {
    const n = planLaunch("netflix", "3201907018807", "80057281");
    expect(n.mode).toBe("deeplink");
    expect(n.launch.metaTag).toMatch(/^m=80057281/);
    expect(planLaunch("hulu", "3201601007625", "abc")).toEqual({ mode: "app", launch: { appId: "3201601007625", actionType: "DEEP_LINK" } });
  });
});

describe("TV app resolution", () => {
  const hulu = getService("hulu")!;
  it("prefers known ids, then name matches", () => {
    expect(resolveAppId(hulu, [{ appId: "3201601007625", name: "Hulu" }])).toBe("3201601007625");
    expect(resolveAppId(hulu, [{ appId: "999", name: "Hulu" }])).toBe("999");
    expect(resolveAppId(hulu, [{ appId: "1", name: "Netflix" }])).toBeNull();
    expect(resolveAppId(hulu, null)).toBe("3201601007625");
  });
});

describe("wake-on-lan", () => {
  it("builds a magic packet", () => {
    const p = magicPacket("AA:BB:CC:DD:EE:FF");
    expect(p.length).toBe(102);
    expect(p.subarray(0, 6).every((b) => b === 0xff)).toBe(true);
    expect(p.subarray(6, 12).toString("hex")).toBe("aabbccddeeff");
    expect(() => magicPacket("nope")).toThrow();
  });
});

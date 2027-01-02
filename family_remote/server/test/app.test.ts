import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { SampleCatalog } from "../src/catalog/tmdb.js";
import { MockHome } from "../src/home/mock.js";
import { MockTv } from "../src/tv/mock.js";
import { makeSampleGlb } from "../src/demo/sampleGlb.js";
import { Sports } from "../src/sports/espn.js";

async function setup(pins = { familyPin: "1234", adminPin: "9999" }) {
  const home = new MockHome();
  const tv = new MockTv();
  const app = await buildApp({
    dataDir: mkdtempSync(join(tmpdir(), "fr-")),
    webDist: null,
    ...pins,
    services: ["hulu", "netflix", "disney"],
    home,
    tv,
    catalog: new SampleCatalog(["hulu", "netflix", "disney"]),
    catalogIsSample: true,
    watchmode: null,
    sports: new Sports(["hulu", "netflix", "disney"], true, ["nfl"], (async () => new Response(JSON.stringify({ events: [] }))) as any),
  });
  const login = async (pin: string) => {
    const r = await app.inject({ method: "POST", url: "/api/login", payload: { pin, name: "Kid" } });
    return { status: r.statusCode, cookie: r.cookies.find((c) => c.name === "fr_session")?.value };
  };
  return { app, home, tv, login };
}

describe("API", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup();
  });

  it("requires the family PIN", async () => {
    expect((await ctx.app.inject({ url: "/api/home" })).statusCode).toBe(401);
    expect((await ctx.login("0000")).status).toBe(401);
    const { cookie } = await ctx.login("1234");
    const r = await ctx.app.inject({ url: "/api/home", cookies: { fr_session: cookie! } });
    expect(r.statusCode).toBe(200);
    expect(r.json().entities.length).toBeGreaterThan(3);
  });

  it("serves sensor history for visible sensors only", async () => {
    const { cookie } = await ctx.login("1234");
    const get = (url: string) => ctx.app.inject({ url, cookies: { fr_session: cookie! } });
    const r = await get("/api/home/history/sensor.living_room_temperature?hours=24");
    expect(r.statusCode).toBe(200);
    expect(r.json().points.length).toBeGreaterThan(10);
    expect((await get("/api/home/history/light.ceiling")).statusCode).toBe(404);
    expect((await get("/api/home/history/sensor.not_there")).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: "/api/home/history/sensor.living_room_temperature" })).statusCode).toBe(401);
  });

  it("locks out repeated wrong PINs", async () => {
    for (let i = 0; i < 5; i++) await ctx.login("0000");
    expect((await ctx.login("1234")).status).toBe(429);
  });

  it("toggles devices but refuses unsafe calls", async () => {
    const { cookie } = await ctx.login("1234");
    const call = (payload: object) => ctx.app.inject({ method: "POST", url: "/api/home/call", cookies: { fr_session: cookie! }, payload });
    expect((await call({ entity_id: "light.ceiling", service: "toggle" })).statusCode).toBe(200);
    expect(ctx.home.getEntities().find((e) => e.entity_id === "light.ceiling")!.state).toBe("on");
    expect((await call({ entity_id: "light.ceiling", service: "turn_on", data: { brightness_pct: 30 } })).statusCode).toBe(200);
    expect((await call({ entity_id: "light.ceiling", service: "delete" })).statusCode).toBe(403);
    expect((await call({ entity_id: "light.not_real", service: "toggle" })).statusCode).toBe(502);
  });

  it("drives the TV", async () => {
    const { cookie } = await ctx.login("1234");
    const post = (url: string, payload: object) => ctx.app.inject({ method: "POST", url, cookies: { fr_session: cookie! }, payload });
    expect((await post("/api/tv/key", { key: "KEY_VOLUP" })).statusCode).toBe(200);
    expect((await post("/api/tv/key", { key: "rm -rf" })).statusCode).toBe(400);
    expect((await post("/api/tv/text", { text: "Bluey" })).statusCode).toBe(200);
    const play = await post("/api/tv/play", { service: "hulu", mediaType: "tv", tmdbId: 1, title: "Hulu Show 1" });
    expect(play.json()).toMatchObject({ ok: true, mode: "app", service: "hulu" });
    expect(ctx.tv.log).toContainEqual({ type: "key", key: "KEY_VOLUP" });
    expect(ctx.tv.log).toContainEqual({ type: "text", text: "Bluey" });
    expect(ctx.tv.log).toContainEqual({ type: "launch", appId: "3201601007625", actionType: "DEEP_LINK" });
    expect(ctx.tv.status().currentService).toBe("hulu");
  });

  it("browses shows and keeps My List", async () => {
    const { cookie } = await ctx.login("1234");
    const get = (url: string) => ctx.app.inject({ url, cookies: { fr_session: cookie! } });
    const page = (await get("/api/shows/service/hulu?type=tv")).json();
    expect(page.results.length).toBeGreaterThan(0);
    expect((await get("/api/shows/service/peacock")).statusCode).toBe(404);
    const first = page.results[0];
    const details = (await get(`/api/shows/tv/${first.id}`)).json();
    expect(details.services).toEqual(["hulu"]);
    await ctx.app.inject({ method: "POST", url: "/api/favorites", cookies: { fr_session: cookie! }, payload: first });
    const all = (await get("/api/shows/search?q=show")).json().results;
    const onlyMine = (await get("/api/shows/search?q=show&mine=1")).json().results;
    expect(all.length).toBeGreaterThan(0);
    expect(onlyMine.every((t: any) => t.services.length > 0)).toBe(true);
    expect(all.find((t: any) => t.title.startsWith("Hulu")).services).toEqual(["hulu"]);
    const sports = (await get("/api/sports?date=2026-12-31&today=1")).json();
    expect(sports).toMatchObject({ date: "2026-12-31", games: [], errors: [] });
    expect((await get("/api/sports?date=tomorrow")).statusCode).toBe(400);
    const list = (await get("/api/favorites")).json();
    expect(list[0]).toMatchObject({ id: first.id, title: first.title, addedBy: "Kid" });
  });

  it("saves the home design for admins only", async () => {
    const family = (await ctx.login("1234")).cookie!;
    const admin = (await ctx.login("9999")).cookie!;
    const plan = { version: 1, wallHeight: 2.5, rooms: [{ id: "r1", name: "Den", x: 0, z: 0, w: 4, d: 3, floor: "oak" }], doors: [], items: [] };
    const put = (cookie: string, payload: object) => ctx.app.inject({ method: "PUT", url: "/api/house/plan", cookies: { fr_session: cookie }, payload });
    expect((await put(family, plan)).statusCode).toBe(403);
    expect((await put(admin, { ...plan, rooms: [{ ...plan.rooms[0], w: -1 }] })).statusCode).toBe(400);
    expect((await put(admin, plan)).statusCode).toBe(200);
    const got = await ctx.app.inject({ url: "/api/house", cookies: { fr_session: family } });
    expect(got.json().plan.rooms[0].name).toBe("Den");
    expect((await ctx.app.inject({ method: "DELETE", url: "/api/house/plan", cookies: { fr_session: admin } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ url: "/api/house", cookies: { fr_session: family } })).json().plan.rooms).toEqual([]);
  });

  it("tells admins about new devices that aren't in the drawn house yet", async () => {
    const family = (await ctx.login("1234")).cookie!;
    const admin = (await ctx.login("9999")).cookie!;
    const list = async () => (await ctx.app.inject({ url: "/api/home/new-devices", cookies: { fr_session: admin } })).json().devices;
    expect((await ctx.app.inject({ url: "/api/home/new-devices", cookies: { fr_session: family } })).statusCode).toBe(403);
    expect(await list()).toEqual([]); // first look: everything already there counts as known
    const plan = { version: 1, wallHeight: 2.5, rooms: [{ id: "r1", name: "Kitchen", x: 0, z: 0, w: 4, d: 3, floor: "oak" }], doors: [], items: [] as object[] };
    await ctx.app.inject({ method: "PUT", url: "/api/house/plan", cookies: { fr_session: admin }, payload: plan });
    const plug = { entity_id: "switch.kitchen_plug", domain: "switch", name: "Kitchen Plug", state: "off", area_id: "kitchen", attributes: {} };
    (ctx.home as any).entities.set(plug.entity_id, plug);
    expect(await list()).toMatchObject([{ entity_id: "switch.kitchen_plug", name: "Kitchen Plug", area: "Kitchen" }]);
    // Placing it in the design makes the note go away.
    plan.items = [{ id: "i1", level: "ground", type: "lamp", x: 1, z: 1, w: 0.4, d: 0.4, rot: 0, entity_id: "switch.kitchen_plug" }];
    expect((await ctx.app.inject({ method: "PUT", url: "/api/house/plan", cookies: { fr_session: admin }, payload: plan })).statusCode).toBe(200);
    expect(await list()).toEqual([]);
    // Or dismissing it.
    plan.items = [];
    await ctx.app.inject({ method: "PUT", url: "/api/house/plan", cookies: { fr_session: admin }, payload: plan });
    expect(await list()).toHaveLength(1);
    await ctx.app.inject({ method: "POST", url: "/api/home/new-devices/dismiss", cookies: { fr_session: admin }, payload: { entity_id: "switch.kitchen_plug" } });
    expect(await list()).toEqual([]);
  });

  it("lets admins make automations and anyone run them", async () => {
    const family = (await ctx.login("1234")).cookie!;
    const admin = (await ctx.login("9999")).cookie!;
    const body = { name: "Evening plugs", entity_ids: ["switch.coffee_maker"], times: [{ at: "17:00", action: "on" }, { at: "22:00", action: "off" }] };
    const post = (cookie: string, payload: object) => ctx.app.inject({ method: "POST", url: "/api/automations", cookies: { fr_session: cookie }, payload });
    expect((await post(family, body)).statusCode).toBe(403);
    expect((await post(admin, { ...body, name: "" })).json().error).toBe("Give the automation a name");
    const made = (await post(admin, body)).json().automation;
    const list = (await ctx.app.inject({ url: "/api/automations", cookies: { fr_session: family } })).json().automations;
    expect(list).toMatchObject([{ id: made.id, name: "Evening plugs", on: false }]);
    const run = await ctx.app.inject({ method: "POST", url: `/api/automations/${made.id}/run`, cookies: { fr_session: family } });
    expect(run.json()).toEqual({ ok: true, turned: "on" });
    expect(ctx.home.getEntities().find((e) => e.entity_id === "switch.coffee_maker")!.state).toBe("on");
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/automations/${made.id}`, cookies: { fr_session: family } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/automations/${made.id}`, cookies: { fr_session: admin } })).statusCode).toBe(200);
  });

  it("guards house setup with the admin PIN", async () => {
    const family = (await ctx.login("1234")).cookie!;
    const admin = (await ctx.login("9999")).cookie!;
    const cfg = { markers: [{ entity_id: "light.kitchen", position: [1, 1, 1] }] };
    expect((await ctx.app.inject({ method: "PUT", url: "/api/house", cookies: { fr_session: family }, payload: cfg })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "PUT", url: "/api/house", cookies: { fr_session: admin }, payload: cfg })).statusCode).toBe(200);
    const house = (await ctx.app.inject({ url: "/api/house", cookies: { fr_session: family } })).json();
    expect(house.config.markers).toHaveLength(1);
    expect(house.model.present).toBe(false);

    const glb = await makeSampleGlb();
    const boundary = "----fr";
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="house.glb"\r\nContent-Type: model/gltf-binary\r\n\r\n`),
      glb,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await ctx.app.inject({
      method: "POST", url: "/api/house/model", cookies: { fr_session: admin },
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body,
    });
    expect(up.statusCode).toBe(200);
    const model = await ctx.app.inject({ url: "/api/house/model.glb", cookies: { fr_session: family } });
    expect(model.statusCode).toBe(200);
    expect(model.rawPayload.subarray(0, 4).toString()).toBe("glTF");
  });

  it("is open when no PIN is configured", async () => {
    const open = await setup({ familyPin: "", adminPin: "" });
    const r = await open.app.inject({ url: "/api/session" });
    expect(r.json()).toMatchObject({ authed: true, pinRequired: false, admin: true });
  });

  it("reports a real error when the TV ignores an app launch, and lists TV apps for admins", async () => {
    const ctx = await setup();
    const family = (await ctx.login("1234")).cookie!;
    const ok = await ctx.app.inject({ method: "POST", url: "/api/tv/launch", cookies: { fr_session: family }, payload: { service: "hulu" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().method).toBe("ws:DEEP_LINK");
    ctx.tv.refuseLaunch = true;
    const bad = await ctx.app.inject({ method: "POST", url: "/api/tv/launch", cookies: { fr_session: family }, payload: { service: "hulu" } });
    expect(bad.statusCode).toBe(502);
    expect(bad.json().error).toMatch(/didn't open Hulu/);
    expect((await ctx.app.inject({ method: "GET", url: "/api/tv/apps", cookies: { fr_session: family } })).statusCode).toBe(403);
    const admin = (await ctx.login("9999")).cookie!;
    const apps = await ctx.app.inject({ method: "GET", url: "/api/tv/apps", cookies: { fr_session: admin } });
    expect(apps.statusCode).toBe(200);
    expect(apps.json().services.find((s: any) => s.service === "hulu")).toMatchObject({ appId: expect.any(String), source: "installed" });
  });

  it("doesn't make a tap wait when the TV never sends its app list", async () => {
    const ctx = await setup();
    ctx.tv.installedApps = () => new Promise(() => {}); // TV never answers
    const family = (await ctx.login("1234")).cookie!;
    const t0 = Date.now();
    const r = await ctx.app.inject({ method: "POST", url: "/api/tv/launch", cookies: { fr_session: family }, payload: { service: "hulu" } });
    expect(r.statusCode).toBe(200);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("types for real when the TV keyboard is up, presses letters with a saved layout, explains otherwise", async () => {
    const ctx = await setup();
    const family = (await ctx.login("1234")).cookie!;
    const post = (url: string, payload: object, cookie = family) => ctx.app.inject({ method: "POST", url, cookies: { fr_session: cookie }, payload });
    expect((await post("/api/tv/text", { text: "Bluey", service: "hulu" })).json().mode).toBe("typed");

    ctx.tv.imeOpen = false; // an app with its own keyboard and no layout yet
    const no = await post("/api/tv/text", { text: "Bluey", service: "netflix" });
    expect(no.statusCode).toBe(409);
    expect(no.json().error).toMatch(/Netflix uses its own keyboard/);

    const admin = (await ctx.login("9999")).cookie!;
    const put = await ctx.app.inject({ method: "PUT", url: "/api/tv/keyboards/hulu", cookies: { fr_session: admin }, payload: { rows: ["abcdef", "ghijkl"], start: "a", delayMs: 120 } });
    expect(put.statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "PUT", url: "/api/tv/keyboards/hulu", cookies: { fr_session: family }, payload: { rows: ["abc"] } })).statusCode).toBe(403);

    const yes = await post("/api/tv/text", { text: "bag", service: "hulu" });
    expect(yes.json()).toMatchObject({ mode: "keys", typed: "bag" });
    await new Promise((r) => setTimeout(r, 1500));
    const keys = ctx.tv.log.filter((e) => e.type === "key").map((e) => e.key);
    // b: right, OK; a: left, OK; g: down, OK
    expect(keys.slice(-6)).toEqual(["KEY_RIGHT", "KEY_ENTER", "KEY_LEFT", "KEY_ENTER", "KEY_DOWN", "KEY_ENTER"]);
  });

  it("Play reopens the app fresh; 'Type' then only spells the title from the keyboard's first key", async () => {
    const ctx = await setup();
    const family = (await ctx.login("1234")).cookie!;
    const post = (url: string, payload: object) => ctx.app.inject({ method: "POST", url, cookies: { fr_session: family }, payload });
    const keys = () => ctx.tv.log.filter((e) => e.type === "key").map((e) => e.key);

    // The Remote's Disney+ button just opens it.
    const plain = await post("/api/tv/launch", { service: "disney" });
    expect(plain.json().canSearch).toBe(false);
    expect(ctx.tv.log.some((e) => e.type === "close")).toBe(false);

    // Play on Disney+: close, reopen fresh, no presses (the person picks a profile and opens Search).
    ctx.tv.log.length = 0;
    const play = await post("/api/tv/play", { service: "disney", mediaType: "tv", tmdbId: 1, title: "Bluey" });
    expect(play.json()).toMatchObject({ mode: "app", canSearch: true });
    expect(ctx.tv.log[0]).toMatchObject({ type: "close" });
    expect(keys()).toEqual([]);

    // Type "e": no Home → Search presses, just the letter from the space bar (Disney+'s first key).
    ctx.tv.imeOpen = false;
    const search = await post("/api/tv/search", { service: "disney", text: "e" });
    expect(search.json()).toMatchObject({ mode: "keys", typed: "e" });
    await new Promise((r) => setTimeout(r, 1200));
    expect(keys()).toEqual(["KEY_DOWN", "KEY_ENTER"]);

    // Sports Watch reopens fresh too.
    expect((await post("/api/tv/launch", { service: "disney", fresh: true })).json().canSearch).toBe(true);
  }, 10_000);

  it("Stop, or any remote button, cancels typing part-way", async () => {
    const ctx = await setup();
    const family = (await ctx.login("1234")).cookie!;
    const post = (url: string, payload: object = {}) => ctx.app.inject({ method: "POST", url, cookies: { fr_session: family }, payload });
    const get = (url: string) => ctx.app.inject({ url, cookies: { fr_session: family } });
    const keys = () => ctx.tv.log.filter((e) => e.type === "key").map((e) => e.key);
    ctx.tv.imeOpen = false;

    await post("/api/tv/search", { service: "disney", text: "the simpsons" });
    expect((await get("/api/tv/typing")).json()).toMatchObject({ active: true, text: "the simpsons" });
    // A second search while typing is refused.
    expect((await post("/api/tv/search", { service: "disney", text: "bluey" })).statusCode).toBe(409);
    await new Promise((r) => setTimeout(r, 900));
    const stop = await post("/api/tv/typing/stop");
    expect(stop.json().stopped).toBe(true);
    const pressed = keys().length;
    await new Promise((r) => setTimeout(r, 900));
    expect(keys().length).toBe(pressed); // nothing more after Stop
    expect((await get("/api/tv/typing")).json().active).toBe(false);
    expect((await post("/api/tv/typing/stop")).json().stopped).toBe(false);

    // Pressing a remote button in the app also stops it.
    await post("/api/tv/search", { service: "disney", text: "the simpsons" });
    await new Promise((r) => setTimeout(r, 500));
    await post("/api/tv/key", { key: "KEY_RETURN" });
    expect((await get("/api/tv/typing")).json().active).toBe(false);
  }, 10_000);
});

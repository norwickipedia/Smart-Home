import { existsSync, createReadStream } from "node:fs";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import type { WebSocket } from "ws";
import { Auth, COOKIE, LoginError } from "./auth.js";
import type { Catalog, MediaType } from "./catalog/tmdb.js";
import type { Watchmode } from "./catalog/watchmode.js";
import { Favorites } from "./favorites.js";
import { checkServiceCall, ServiceNotAllowedError, type HomeBackend } from "./home/entities.js";
import { House, HouseConfigError, MAX_MODEL_BYTES } from "./home/house.js";
import { PlanError } from "./home/plan.js";
import { DEMO_MARKERS, makeSampleGlb } from "./demo/sampleGlb.js";
import { SERVICES, actionTypeFor, getService, resolveApp, type InstalledApp, type ResolvedApp } from "./tv/apps.js";
import { planLaunch } from "./tv/deeplink.js";
import { BUILT_IN_KEYBOARDS, TEMPLATES, normalizeForLayout, planKeystrokes, validateLayout, type KeyboardLayout } from "./tv/keyboard.js";
import { JsonStore } from "./store.js";
import { DEFAULT_ROUTINES } from "./tv/routines.js";
import type { Sports } from "./sports/espn.js";
import { KEY_PATTERN, type TvBackend } from "./tv/types.js";

export interface AppDeps {
  dataDir: string;
  webDist: string | null;
  familyPin: string;
  adminPin: string;
  services: string[];
  home: HomeBackend;
  tv: TvBackend;
  catalog: Catalog;
  catalogIsSample: boolean;
  watchmode: Watchmode | null;
  sports: Sports;
  /** From the tv_app_ids option. */
  appOverrides?: Record<string, string>;
  /** Pause after the 'go to Search' presses before typing (tests shorten it). */
  searchSettleMs?: number;
}

export async function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" }, trustProxy: true, bodyLimit: 1024 * 1024 });
  const auth = new Auth(deps.dataDir, deps.familyPin, deps.adminPin);
  const favorites = new Favorites(deps.dataDir);
  const house = new House(deps.dataDir);
  const enabled = SERVICES.filter((s) => deps.services.includes(s.id));

  await app.register(cookie);
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: MAX_MODEL_BYTES, files: 1 } });

  // ---------- installed apps on the TV (resolved lazily, refreshed hourly) ----------
  let installed: InstalledApp[] | null = null;
  let installedAt = 0;
  // The TV's app list is only used to pick app IDs, so never make a tap wait on it:
  // refresh it in the background, at most every 10 minutes when the TV doesn't answer.
  let refreshing: Promise<void> | null = null;
  const refreshInstalled = () =>
    (refreshing ??= deps.tv
      .installedApps()
      .catch(() => null)
      .then((list) => {
        installed = list ?? installed;
        installedAt = Date.now();
      })
      .finally(() => (refreshing = null)));
  const appFor = async (serviceId: string): Promise<ResolvedApp | null> => {
    const svc = getService(serviceId);
    if (!svc) return null;
    const stale = Date.now() - installedAt > (installed ? 3600_000 : 600_000);
    if (stale) void refreshInstalled();
    return resolveApp(svc, installed, deps.appOverrides ?? {});
  };
  // Keyboards of apps that draw their own (set up by an admin), and the one typing job allowed at a time.
  const keyboards = new JsonStore<Record<string, KeyboardLayout>>(deps.dataDir, "keyboards.json", {});
  let typingUntil = 0;
  const keyboardFor = (id: string) => keyboards.get()[id] ?? BUILT_IN_KEYBOARDS[id];
  const pressLetters = (layout: KeyboardLayout, text: string) => {
    const typed = normalizeForLayout(layout, text);
    const keys = planKeystrokes(layout, text);
    if (keys.length === 0) throw new BadRequest("None of those letters are on this keyboard");
    if (Date.now() < typingUntil) throw new Conflict("Still typing the last search on the TV");
    const ms = keys.length * layout.delayMs;
    typingUntil = Date.now() + ms + 500;
    // Runs in the background: long searches take a while, and the phone shouldn't wait.
    void (async () => {
      await routineDone; // let "pick profile → Search" finish first
      for (const k of keys) {
        await deps.tv.sendKey(k).catch(() => {});
        await new Promise((r) => setTimeout(r, layout.delayMs));
      }
      typingUntil = 0;
    })();
    return { mode: "keys", typed: typed.replace(/_/g, " "), keys: keys.length, seconds: Math.ceil(ms / 1000) };
  };

  // ----- "Get to Search" routines: button presses recorded once per app (profile pick, then Search) -----
  type Step = { key: string; waitMs: number };
  // A saved recording (if any) wins; otherwise the built-in steps from tv/routines.ts.
  const routineFor = (id: string) => {
    const saved = routines.get()[id];
    if (saved) return saved;
    const steps = DEFAULT_ROUTINES[id] ?? [];
    return steps.length ? { steps, recordedAt: "built-in" } : undefined;
  };
  const routines = new JsonStore<Record<string, { steps: Step[]; recordedAt: string }>>(deps.dataDir, "app-routines.json", {});
  let recording: { service: string; steps: Step[]; last: number } | null = null;
  let routineDone: Promise<void> = Promise.resolve();
  const SEARCH_SETTLE_MS = deps.searchSettleMs ?? 1500;
  const routineSeconds = (steps: Step[]) => Math.ceil(steps.reduce((t, s) => t + s.waitMs, 0) / 1000);
  const runRoutine = (steps: Step[], name = "app") => {
    routineDone = (async () => {
      const t0 = Date.now();
      for (const st of steps) {
        await new Promise((r) => setTimeout(r, st.waitMs));
        await deps.tv.sendKey(st.key).catch((e) => console.warn(`[tv] ${name} step ${st.key} failed: ${(e as Error).message}`));
      }
      console.log(`[tv] ${name}: went to Search (${steps.map((s) => s.key.replace("KEY_", "")).join(" → ")}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      await new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS)); // let the search screen and keyboard appear
    })();
    return routineSeconds(steps);
  };

  /** Open a service's app, confirming it came up; a clear error if the TV ignores it. */
  const openService = async (serviceId: string, contentId: string | null = null, opts: { fresh?: boolean; forceFresh?: boolean } = {}) => {
    const svc = getService(serviceId)!;
    let app = await appFor(svc.id);
    if (!app) {
      await refreshInstalled(); // only blocks when we have no ID at all for this service
      app = await appFor(svc.id);
    }
    if (!app) throw new Error(`${svc.name} doesn't seem to be installed on the TV`);
    const plan = planLaunch(svc.id, app.appId, contentId, actionTypeFor(app.appType));
    // For a specific show or game, close the app first so it opens fresh (profile screen or Home),
    // which is where the "Search for …" steps start. Only for apps that have search steps.
    const closeFirst = opts.forceFresh || (opts.fresh && plan.mode === "app" && Boolean(routineFor(svc.id)));
    if (closeFirst) await deps.tv.closeApp(plan.launch.appId).catch((e) => console.warn(`[tv] couldn't close ${svc.name}: ${(e as Error).message}`));
    try {
      const res = await deps.tv.openApp(plan.launch.appId, plan.launch.actionType, plan.launch.metaTag);
      return { plan, method: res.method, coldStart: res.coldStart, fresh: closeFirst };
    } catch (err) {
      if (err instanceof Conflict) throw err;
      installedAt = 0; // re-read the TV's app list next time
      throw new Error(`The TV didn't open ${svc.name}. An admin can tap ? on the Remote tab to check.`);
    }
  };

  // ---------- auth ----------
  const token = (req: FastifyRequest) => req.cookies[COOKIE];
  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!auth.session(token(req))) return reply.code(401).send({ error: "Please enter the family PIN" });
  };
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!auth.isAdmin(token(req))) return reply.code(403).send({ error: "Enter the admin PIN to change setup" });
  };

  app.get("/api/session", async (req) => {
    const s = auth.session(token(req));
    return { authed: Boolean(s), pinRequired: auth.pinRequired, admin: auth.isAdmin(token(req)), adminPinSet: Boolean(deps.adminPin), name: s?.name ?? null };
  });

  app.post<{ Body: { pin?: string; name?: string } }>("/api/login", async (req, reply) => {
    try {
      const s = auth.login(req.ip, String(req.body?.pin ?? ""), req.body?.name ? String(req.body.name).slice(0, 40) : null, token(req));
      reply.setCookie(COOKIE, s.token, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 365 * 24 * 3600 });
      return { ok: true, admin: auth.isAdmin(s.token) };
    } catch (err) {
      if (err instanceof LoginError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  app.post("/api/logout", async (req, reply) => {
    auth.logout(token(req));
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  // Everything below needs a signed-in phone.
  await app.register(async (api) => {
    api.addHook("preHandler", requireAuth);

    api.get("/api/config", async () => ({
      services: enabled.map((s) => ({ id: s.id, name: s.name, color: s.color })),
      catalogIsSample: deps.catalogIsSample,
      deepLinks: Boolean(deps.watchmode?.enabled),
      leagues: deps.sports.leagues().map((l) => ({ id: l.id, name: l.name })),
    }));

    // ----- Sports -----
    api.get<{ Querystring: { date?: string; today?: string } }>("/api/sports", async (req, reply) => {
      const date = String(req.query.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return reply.code(400).send({ error: "date must be YYYY-MM-DD" });
      return { date, ...(await deps.sports.day(date, req.query.today === "1")) };
    });

    // ----- Home Assistant -----
    api.get("/api/home", async () => ({ connected: deps.home.connected, areas: deps.home.getAreas(), entities: deps.home.getEntities() }));

    // Graph data for a room sensor. Only sensors the app can already see, and at most a week back.
    api.get<{ Params: { id: string }; Querystring: { hours?: string } }>("/api/home/history/:id", async (req, reply) => {
      const id = req.params.id;
      const visible = deps.home.getEntities().some((e) => e.entity_id === id && e.domain === "sensor");
      if (!visible) return reply.code(404).send({ error: "No such sensor" });
      const hours = Math.min(Math.max(Number(req.query.hours) || 24, 1), 168);
      try {
        return { entity_id: id, hours, points: await deps.home.getHistory(id, hours) };
      } catch (err) {
        return reply.code(502).send({ error: (err as Error).message });
      }
    });

    api.post<{ Body: { entity_id: string; service: string; data?: Record<string, unknown> } }>("/api/home/call", async (req, reply) => {
      const { entity_id, service, data } = req.body ?? ({} as any);
      if (typeof entity_id !== "string" || typeof service !== "string") return reply.code(400).send({ error: "entity_id and service required" });
      try {
        const c = checkServiceCall(entity_id, service, data ?? {});
        await deps.home.callService(c.domain, c.service, entity_id, c.data);
        return { ok: true };
      } catch (err) {
        if (err instanceof ServiceNotAllowedError) return reply.code(403).send({ error: err.message });
        return reply.code(502).send({ error: (err as Error).message });
      }
    });

    // ----- 3D house -----
    api.get("/api/house", async () => ({ model: house.modelInfo(), config: house.config(), plan: house.plan() }));

    // The home designer's drawing (rooms, doors, furniture, linked lights). Admin only.
    api.put("/api/house/plan", { preHandler: requireAdmin }, async (req, reply) => {
      try {
        const plan = house.setPlan(req.body);
        broadcast({ type: "house" });
        return { plan };
      } catch (err) {
        if (err instanceof PlanError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    api.delete("/api/house/plan", { preHandler: requireAdmin }, async () => {
      house.clearPlan();
      broadcast({ type: "house" });
      return { ok: true };
    });

    api.get("/api/house/model.glb", async (req, reply) => {
      const info = house.modelInfo();
      if (!info.present) return reply.code(404).send({ error: "No house model uploaded yet" });
      const etag = `"${info.bytes}-${Date.parse(info.updatedAt!)}"`;
      if (req.headers["if-none-match"] === etag) return reply.code(304).send();
      reply.header("content-type", "model/gltf-binary").header("etag", etag).header("cache-control", "private, max-age=0, must-revalidate");
      return reply.send(createReadStream(house.modelPath));
    });

    api.put("/api/house", { preHandler: requireAdmin }, async (req, reply) => {
      try {
        return { config: house.setConfig(req.body) };
      } catch (err) {
        if (err instanceof HouseConfigError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    api.post("/api/house/model", { preHandler: requireAdmin }, async (req, reply) => {
      const file = await req.file();
      if (!file) return reply.code(400).send({ error: "Attach a .glb file" });
      const buf = await file.toBuffer().catch(() => null);
      if (!buf || file.file.truncated) return reply.code(413).send({ error: `File too large (max ${MAX_MODEL_BYTES / 1024 / 1024} MB)` });
      try {
        const result = await house.saveModel(buf);
        broadcast({ type: "house" });
        return { ok: true, ...result };
      } catch (err) {
        if (err instanceof HouseConfigError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    // A small two-room demo house so the 3D view can be tried before scanning.
    api.post("/api/house/demo", { preHandler: requireAdmin }, async () => {
      await house.saveModel(await makeSampleGlb());
      const ids = new Set(deps.home.getEntities().map((e) => e.entity_id));
      const lights = deps.home.getEntities().filter((e) => e.domain === "light").map((e) => e.entity_id);
      // Use the real lights if there are any; demo spots otherwise.
      const markers = DEMO_MARKERS.map((m, i) => ({ entity_id: ids.has(m.entity_id) ? m.entity_id : lights[i] ?? m.entity_id, position: m.position })).filter((m) => ids.has(m.entity_id));
      house.setConfig({ markers, camera: null, cutaway: null, rotationY: 0 });
      broadcast({ type: "house" });
      return { ok: true };
    });

    api.delete("/api/house/model", { preHandler: requireAdmin }, async () => {
      house.deleteModel();
      broadcast({ type: "house" });
      return { ok: true };
    });

    // ----- TV -----
    api.get("/api/tv", async () => deps.tv.status());

    api.post("/api/tv/pair", async (req, reply) => {
      try {
        const tv = deps.tv as TvBackend & { repair?: () => Promise<void> };
        if ((req.query as any)?.reset === "1" && tv.repair) await tv.repair();
        else await deps.tv.connect();
        return deps.tv.status();
      } catch (err) {
        return reply.code(502).send({ error: (err as Error).message, status: deps.tv.status() });
      }
    });

    const tvAction = (fn: (body: any) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const out = await fn(req.body ?? {});
        return out ?? { ok: true };
      } catch (err) {
        if (err instanceof BadRequest) return reply.code(400).send({ error: err.message });
        if (err instanceof Conflict) return reply.code(409).send({ error: err.message });
        return reply.code(502).send({ error: (err as Error).message });
      }
    };

    api.post(
      "/api/tv/key",
      tvAction(async (b) => {
        const key = String(b.key ?? "");
        if (!KEY_PATTERN.test(key)) throw new BadRequest("Unknown key");
        const cmd = b.cmd === "Press" || b.cmd === "Release" ? b.cmd : "Click";
        await deps.tv.sendKey(key, cmd);
        if (recording && cmd === "Click") {
          const now = Date.now();
          // Keep the pauses (screens need time to load), but within sensible bounds.
          recording.steps.push({ key, waitMs: Math.min(8000, Math.max(600, now - recording.last)) });
          recording.last = now;
        }
      }),
    );
    api.post(
      "/api/tv/text",
      tvAction(async (b) => {
        const text = String(b.text ?? "");
        if (!text || text.length > 200) throw new BadRequest("Text must be 1–200 characters");
        // The TV's own keyboard is up: real typing works.
        if (deps.tv.keyboardOpen()) {
          await deps.tv.sendText(text);
          return { mode: "typed" };
        }
        // Otherwise the app draws its own keyboard: press the letters if we know its layout.
        const serviceId = getService(String(b.service ?? ""))?.id ?? deps.tv.status().currentService ?? null;
        const svc = serviceId ? getService(serviceId) : undefined;
        const layout = serviceId ? keyboardFor(serviceId) : undefined;
        if (!svc || !layout) {
          const who = svc?.name ?? "This app";
          throw new Conflict(`${who} uses its own keyboard, so typed text can't reach it. Use the arrows to pick letters, or an admin can set up its keyboard under ? on the Remote tab.`);
        }
        return pressLetters(layout, text);
      }),
    );

    // "Search for <title>": the app is open on its Home screen (the person already picked a profile),
    // so press that app's steps to Search, then type the title.
    api.post(
      "/api/tv/search",
      tvAction(async (b) => {
        const svc = getService(String(b.service ?? ""));
        if (!svc) throw new BadRequest("Unknown service");
        const text = String(b.text ?? "").trim();
        if (!text || text.length > 200) throw new BadRequest("Text must be 1–200 characters");
        if (Date.now() < typingUntil) throw new Conflict("Still typing the last search on the TV");
        const routine = routineFor(svc.id);
        const stepsSeconds = routine ? runRoutine(routine.steps, svc.name) : 0;
        await routineDone;
        if (deps.tv.keyboardOpen()) {
          await deps.tv.sendText(text);
          return { mode: "typed", seconds: stepsSeconds };
        }
        const layout = keyboardFor(svc.id);
        if (!layout) throw new Conflict(`${svc.name} uses its own keyboard, so typed text can't reach it. Use the arrows to pick letters, or an admin can set up its keyboard under ? on the Remote tab.`);
        const typing = pressLetters(layout, text);
        return { ...typing, seconds: stepsSeconds + typing.seconds };
      }),
    );

    // ----- Recording "pick profile → Search" (admin) -----
    api.get("/api/tv/routines", { preHandler: requireAdmin }, async () => ({
      routines: Object.fromEntries(Object.entries(routines.get()).map(([k, v]) => [k, { steps: v.steps.length, seconds: routineSeconds(v.steps), recordedAt: v.recordedAt }])),
      recording: recording ? { service: recording.service, steps: recording.steps.length } : null,
    }));
    api.post(
      "/api/tv/record/start",
      { preHandler: requireAdmin },
      tvAction(async (b) => {
        const svc = getService(String(b.service ?? ""));
        if (!svc) throw new BadRequest("Unknown service");
        recording = null;
        await ensureOn();
        const opened = await openService(svc.id, null, { forceFresh: true });
        if (opened.coldStart === false) throw new Conflict(`${svc.name} was already open and the TV wouldn't close it. Exit it on the TV (hold Back), then try again.`);
        // Timing starts once the app is up; the first pause covers the profile screen loading.
        recording = { service: svc.id, steps: [], last: Date.now() };
        return { ok: true, service: svc.id };
      }),
    );
    api.get("/api/tv/record", async () => (recording ? { service: recording.service, steps: recording.steps.length } : { service: null }));
    api.post("/api/tv/record/stop", { preHandler: requireAdmin }, async (req, reply) => {
      const save = (req.body as any)?.save === true;
      const rec = recording;
      recording = null;
      if (!rec) return reply.code(400).send({ error: "Not recording" });
      if (!save) return { ok: true, saved: false };
      if (rec.steps.length === 0) return reply.code(400).send({ error: "No button presses were recorded" });
      routines.set({ ...routines.get(), [rec.service]: { steps: rec.steps.slice(0, 40), recordedAt: new Date().toISOString() } });
      return { ok: true, saved: true, steps: rec.steps.length };
    });
    api.delete<{ Params: { service: string } }>("/api/tv/routines/:service", { preHandler: requireAdmin }, async (req) => {
      const { [req.params.service]: _gone, ...rest } = routines.get();
      routines.set(rest);
      return { ok: true };
    });

    // ----- Keyboards for apps that draw their own (admin setup) -----
    api.get("/api/tv/keyboards", { preHandler: requireAdmin }, async () => ({ layouts: { ...BUILT_IN_KEYBOARDS, ...keyboards.get() }, builtIn: Object.keys(BUILT_IN_KEYBOARDS), templates: TEMPLATES }));
    api.put<{ Params: { service: string } }>("/api/tv/keyboards/:service", { preHandler: requireAdmin }, async (req, reply) => {
      const svc = getService(req.params.service);
      if (!svc) return reply.code(404).send({ error: "Unknown service" });
      try {
        const layout = validateLayout(req.body);
        keyboards.set({ ...keyboards.get(), [svc.id]: layout });
        return layout;
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }
    });
    api.delete<{ Params: { service: string } }>("/api/tv/keyboards/:service", { preHandler: requireAdmin }, async (req) => {
      const { [req.params.service]: _gone, ...rest } = keyboards.get();
      keyboards.set(rest);
      return { ok: true };
    });
    api.post<{ Params: { service: string } }>(
      "/api/tv/keyboards/:service/test",
      { preHandler: requireAdmin },
      tvAction(async (b) => {
        // Test what's in the editor (even unsaved) so the admin can try a layout before saving it.
        let layout: KeyboardLayout | undefined;
        try {
          layout = b.layout ? validateLayout(b.layout) : keyboardFor(String(b.service ?? ""));
        } catch (err) {
          throw new BadRequest((err as Error).message);
        }
        if (!layout) throw new BadRequest("Set up this keyboard first");
        return pressLetters(layout, String(b.text ?? "abc").slice(0, 30));
      }),
    );
    api.post(
      "/api/tv/mouse",
      tvAction(async (b) => {
        if (b.click) return void (await deps.tv.click());
        const dx = clamp(Number(b.dx), -500, 500);
        const dy = clamp(Number(b.dy), -500, 500);
        await deps.tv.moveCursor(dx, dy);
      }),
    );
    api.post(
      "/api/tv/power",
      tvAction(async (b) => {
        if (b.on === true) await deps.tv.powerOn();
        else if (b.on === false) await deps.tv.powerOff();
        else await deps.tv.sendKey("KEY_POWER");
        return deps.tv.status();
      }),
    );
    api.post(
      "/api/tv/launch",
      tvAction(async (b) => {
        const svc = getService(String(b.service ?? ""));
        if (!svc) throw new BadRequest("Unknown service");
        await ensureOn();
        // fresh: true from Sports "Watch" (not from the Remote's app buttons): reopen the app so
        // "Search for …" can start from its Home screen.
        const { method, fresh } = await openService(svc.id, null, { fresh: b.fresh === true });
        return { ok: true, service: svc.id, method, canSearch: fresh };
      }),
    );
    api.post(
      "/api/tv/play",
      tvAction(async (b) => {
        const svc = getService(String(b.service ?? ""));
        if (!svc) throw new BadRequest("Unknown service");
        const mediaType: MediaType = b.mediaType === "movie" ? "movie" : "tv";
        const tmdbId = Number(b.tmdbId);
        await ensureOn();
        let contentId: string | null = null;
        if (deps.watchmode?.enabled && Number.isFinite(tmdbId)) {
          contentId = (await deps.watchmode.contentIds(mediaType, tmdbId).catch(() => ({}) as Record<string, string>))[svc.id] ?? null;
        }
        const { plan, fresh } = await openService(svc.id, contentId, { fresh: true });
        return { ok: true, canSearch: fresh, mode: plan.mode, service: svc.id, title: String(b.title ?? "") };
      }),
    );

    // Admin diagnostics: what the TV reports as installed, and which app each service maps to.
    api.get("/api/tv/apps", { preHandler: requireAdmin }, async () => {
      await refreshInstalled();
      const services = deps.services
        .map((id) => getService(id))
        .filter((s) => s !== undefined)
        .map((s) => {
          const r = resolveApp(s!, installed, deps.appOverrides ?? {});
          return { service: s!.id, name: s!.name, appId: r?.appId ?? null, source: r?.source ?? null, appType: r?.appType ?? null };
        });
      return { installed: installed ?? [], listed: installed !== null, services };
    });

    async function ensureOn() {
      if (deps.tv.status().power !== "on") await deps.tv.powerOn();
    }

    // ----- Shows -----
    api.get<{ Params: { service: string }; Querystring: { type?: string; page?: string } }>("/api/shows/service/:service", async (req, reply) => {
      if (!deps.services.includes(req.params.service)) return reply.code(404).send({ error: "Service not enabled" });
      const type: MediaType = req.query.type === "movie" ? "movie" : "tv";
      return deps.catalog.byService(req.params.service, type, clamp(Number(req.query.page ?? 1), 1, 50));
    });
    api.get<{ Querystring: { q?: string; page?: string; mine?: string } }>("/api/shows/search", async (req, reply) => {
      const q = String(req.query.q ?? "").trim();
      if (!q) return reply.code(400).send({ error: "q required" });
      const page = await deps.catalog.search(q.slice(0, 100), clamp(Number(req.query.page ?? 1), 1, 20));
      // Look up where each result streams, so the app can show service badges or hide the rest.
      const results = await Promise.all(
        page.results.map(async (t) => ({ ...t, services: await deps.catalog.servicesFor(t.mediaType, t.id).catch(() => [] as string[]) })),
      );
      return { ...page, results: req.query.mine === "1" ? results.filter((t) => t.services.length > 0) : results };
    });
    api.get<{ Params: { type: string; id: string } }>("/api/shows/:type/:id", async (req, reply) => {
      const type = req.params.type;
      const id = Number(req.params.id);
      if ((type !== "tv" && type !== "movie") || !Number.isInteger(id)) return reply.code(400).send({ error: "bad title" });
      return deps.catalog.details(type, id);
    });

    // ----- My List -----
    api.get("/api/favorites", async () => favorites.list());
    api.post<{ Body: any }>("/api/favorites", async (req, reply) => {
      const b: any = req.body ?? {};
      const id = Number(b.id);
      if (!Number.isInteger(id) || (b.mediaType !== "tv" && b.mediaType !== "movie")) return reply.code(400).send({ error: "bad title" });
      const poster = typeof b.poster === "string" && b.poster.startsWith("https://image.tmdb.org/") ? b.poster : null;
      const out = favorites.add({
        id,
        mediaType: b.mediaType,
        title: String(b.title ?? "").slice(0, 200),
        poster,
        year: b.year ? String(b.year).slice(0, 4) : null,
        addedBy: auth.session(token(req))?.name ?? null,
      });
      broadcast({ type: "favorites" });
      return out;
    });
    api.delete<{ Params: { type: string; id: string } }>("/api/favorites/:type/:id", async (req) => {
      const out = favorites.remove(req.params.type, Number(req.params.id));
      broadcast({ type: "favorites" });
      return out;
    });

    // ----- Live updates -----
    api.get("/api/ws", { websocket: true }, (socket: WebSocket) => {
      clients.add(socket);
      socket.send(JSON.stringify({ type: "tv", status: deps.tv.status() }));
      socket.on("close", () => clients.delete(socket));
    });
  });

  const clients = new Set<WebSocket>();
  function broadcast(m: object) {
    const s = JSON.stringify(m);
    for (const c of clients) if (c.readyState === 1) c.send(s);
  }
  deps.home.onChange((entity) => broadcast({ type: "entity", entity }));
  deps.tv.onStatus((status) => broadcast({ type: "tv", status }));

  // ---------- the phone app itself ----------
  if (deps.webDist && existsSync(deps.webDist)) {
    await app.register(fastifyStatic, {
      root: deps.webDist,
      setHeaders: (res, path) => {
        if (path.endsWith("index.html") || path.endsWith("sw.js") || path.endsWith(".webmanifest")) res.setHeader("cache-control", "no-cache");
        else if (path.includes("/assets/")) res.setHeader("cache-control", "public, max-age=31536000, immutable");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}

class BadRequest extends Error {}
class Conflict extends Error {}

function clamp(n: number, lo: number, hi: number) {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

import { buildApp } from "./app.js";
import { SampleCatalog, Tmdb } from "./catalog/tmdb.js";
import { Watchmode } from "./catalog/watchmode.js";
import { loadConfig } from "./config.js";
import { HomeAssistant } from "./home/ha.js";
import { MockHome } from "./home/mock.js";
import { SERVICES, resolveAppId } from "./tv/apps.js";
import { MockTv } from "./tv/mock.js";
import { SamsungTv } from "./tv/samsung.js";
import { Sports } from "./sports/espn.js";

const cfg = loadConfig();

const home = cfg.mockHa ? new MockHome(cfg.entityAllowlist) : new HomeAssistant(cfg.haUrl, cfg.haToken, cfg.entityAllowlist);

let tv;
if (cfg.mockTv) {
  tv = new MockTv();
} else {
  const samsung = new SamsungTv({ host: cfg.tvHost, mac: cfg.tvMac, name: cfg.tvName, dataDir: cfg.dataDir });
  // Map services -> app ids for "what's open on the TV" (refined once we can read the installed list).
  for (const s of SERVICES) if (cfg.services.includes(s.id)) samsung.serviceAppIds.set(s.id, s.tizenAppIds[0]!);
  samsung.startPolling();
  samsung
    .installedApps()
    .then((apps) => {
      if (!apps) return;
      for (const s of SERVICES) {
        const id = cfg.services.includes(s.id) ? resolveAppId(s, apps) : null;
        if (id) samsung.serviceAppIds.set(s.id, id);
      }
    })
    .catch(() => {});
  tv = samsung;
}

const catalog = cfg.tmdbApiKey ? new Tmdb(cfg.tmdbApiKey, cfg.region, cfg.services) : new SampleCatalog(cfg.services);
const watchmode = cfg.watchmodeApiKey ? new Watchmode(cfg.watchmodeApiKey, cfg.region) : null;

await home.start();
const app = await buildApp({
  dataDir: cfg.dataDir,
  webDist: cfg.webDist,
  familyPin: cfg.familyPin,
  adminPin: cfg.adminPin,
  services: cfg.services,
  home,
  tv,
  catalog,
  catalogIsSample: !cfg.tmdbApiKey,
  watchmode,
  sports: new Sports(cfg.services, cfg.huluLiveTv, cfg.sportsLeagues),
});

await app.listen({ host: "0.0.0.0", port: cfg.port });
console.log(
  `Family Remote on :${cfg.port} — HA: ${cfg.mockHa ? "MOCK" : "connected via " + cfg.haUrl}, TV: ${cfg.mockTv ? "MOCK" : cfg.tvHost}, catalog: ${cfg.tmdbApiKey ? "TMDB" : "sample"}`,
);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close();
    process.exit(0);
  });
}

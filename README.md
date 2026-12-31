# Family Remote

A home-screen phone app for the family, served by a Home Assistant add-on on a Raspberry Pi:

- **Home**: control Home Assistant devices from a room list **or a 3D dollhouse** built from a LiDAR scan of your house. Tap a light in 3D to toggle it.
- **Remote**: full Samsung (Tizen) TV remote: D-pad/swipe pad, volume, app launch, typing into the TV, Wake-on-LAN power-on.
- **Shows**: browse titles on *your* streaming services (TMDB), tap **Play on TV**. Search can be limited to your services.
- **Sports**: the day's games across major leagues (ESPN's public schedule), showing which of your services carries each one, with live scores.
- **My List**: shared family watchlist.

**Setup guide for the house: [family_remote/DOCS.md](family_remote/DOCS.md)** (it also appears on the add-on's page in Home Assistant).

## How it fits together

```
iPhone (Safari → Add to Home Screen)
   │  HTTP + WebSocket on :8099 (home Wi-Fi now, Tailscale later)
   ▼
Family Remote add-on (Node + Fastify) on the Pi
   ├─ Home Assistant via the Supervisor API (no tokens on phones)
   ├─ Samsung TV: wss://TV:8002 remote channel + http://TV:8001 REST, Wake-on-LAN
   ├─ TMDB catalog (+ optional Watchmode for Netflix deep links)
   ├─ ESPN public scoreboard (Sports tab)
   └─ /data: PIN sessions, My List, house.glb + device placements, TV pairing token
```

## Repo layout

```
repository.yaml              ← makes this repo an HA add-on repository
family_remote/
  config.yaml, Dockerfile    ← the add-on
  DOCS.md                    ← user guide shown in HA
  server/                    ← TypeScript server
    src/home/                ← HA client, safety allowlist, 3D house storage/optimizer, mock HA
    src/tv/                  ← Samsung client, app IDs, deep links, Wake-on-LAN, mock TV
    src/catalog/             ← TMDB + Watchmode
    src/sports/              ← ESPN schedule + "where can we watch it" mapping
    test/                    ← vitest (fake TV + fake HA servers)
  web/                       ← React + Vite phone app (three.js for the 3D view, lazy-loaded)
scripts/
  e2e-screenshots.mjs        ← Playwright run-through at iPhone size against a mock server
  make-icons.mjs             ← renders the app icon PNGs
```

## Develop

```bash
cd family_remote/server && npm install && npm test
```

```bash
cd family_remote/web && npm install && npm run build
```

Run everything locally with a fake Home Assistant and fake TV:

```bash
cd family_remote/server && MOCK_HA=1 MOCK_TV=1 FAMILY_PIN=1234 ADMIN_PIN=9999 DATA_DIR=./.data WEB_DIST=../web/dist npx tsx src/index.ts
```

Open http://localhost:8099 (PIN 1234; admin PIN 9999 unlocks the 3D setup). For live UI reloading run `npm run dev` in `web/` too and open its URL (it proxies `/api` to :8099).

Against your real Home Assistant from a laptop: set `HA_URL=http://homeassistant.local:8123` and `HA_TOKEN=<long-lived access token>` instead of `MOCK_HA=1`, and `TV_HOST=<tv ip>` instead of `MOCK_TV=1`.

End-to-end check (with the mock server running):

```bash
node scripts/e2e-screenshots.mjs http://localhost:8099 screenshots
```

## Safety notes

- Phones can only call an allowlisted set of HA services and data keys (`server/src/home/entities.ts`), and only on entities that pass `entity_allowlist`. Locks and garage doors always ask before changing.
- The family PIN guards the app; the admin PIN guards house setup. Five wrong PINs lock out for a minute.
- The TV connection is LAN-only. The TV's self-signed certificate is accepted only for that connection.

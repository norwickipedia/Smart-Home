# Family Remote

A Home Assistant OS add-on (`family_remote/`) that serves an iPhone home-screen web app for the family. It has Home (3D or list view of HA devices), Remote (Samsung Tizen TV), Shows, Sports and My List tabs. It runs on a Raspberry Pi 5 at http://192.168.1.182:8099.

- Server: Fastify 5 + TypeScript, in `family_remote/server`. Tests use vitest.
- Web app: React 19 + Vite + TypeScript, in `family_remote/web`.
- Users' services: Prime Video, Hulu (+ Live TV), Disney+. HA auto-updates the add-on from GitHub.

## Rules

- **Push only when the user says "push".** Otherwise commit locally and ask.
- **Bump the version for every release:** set `version` in `family_remote/config.yaml` **and** `io.hass.version` in `family_remote/Dockerfile`, or HA won't offer the update.
- Never put secrets (PINs, API keys, the TV token) in the repo. They live in the add-on's `/data` on the Pi.
- Explain things in plain words. The user isn't a programmer.

## Checking changes

```bash
cd family_remote/server && npm ci && npx tsc -p . && npx vitest run
```

```bash
cd family_remote/web && npm ci && npx tsc -p . && npx vite build
```

Run the app locally against a fake TV and a fake HA (after building both):

```bash
cd family_remote/server && MOCK_HA=1 MOCK_TV=1 FAMILY_PIN=1234 ADMIN_PIN=9999 SERVICES=prime,hulu,disney HULU_LIVE_TV=1 DATA_DIR=./tmp-data WEB_DIST=../web/dist PORT=8099 node dist/index.js
```

Full run-through with iPhone-sized screenshots (needs Playwright): `node scripts/e2e-screenshots.mjs http://localhost:8099 ./shots`

## TV app automation (confirmed working on the real TV)

- Shows and games use two steps. **Play** closes and reopens the app fresh. The person picks their profile and opens the app's Search screen themselves, using the mini remote in the panel. The panel shows "Launching …" until `/api/tv/play` (or `/api/tv/launch` for Sports) returns, then the steps (`LaunchPanel.tsx`). Then **Start typing "…"** spells the title on the app's keyboard, starting from the key it highlights first.
- There are deliberately **no automatic Home → Search presses**. They were unreliable and were removed (Jan 2027).
- While letters are being pressed, the panel shows **Stop typing**. It calls `POST /api/tv/typing/stop`; `GET /api/tv/typing` reports progress. Any remote button pressed from the app (`/api/tv/key`) also stops the typing, so its presses can't land on the wrong screen.
- The Remote tab's app buttons only open the app. They don't navigate or type.
- The keyboards are `BUILT_IN_KEYBOARDS` in `server/src/tv/keyboard.ts`:
  - Each layout is a list of rows. A run of the same character is one wide key, and `_` is the space bar.
  - `<` and `>` mark keys that are never pressed (Back, Backspace, Clear, Symbols).
  - Up/Down from a wide key goes to the key under its middle. With `remember: true` (Hulu), Up goes back to the column you came down from instead.
- Typing with Samsung's own input only works while the TV's system keyboard is open. The streaming apps draw their own keyboards, which is why they need the arrow-key spelling.

## Open issue

The TV still asks to "Allow" Family Remote and Home Assistant after it's turned on. See the Troubleshooting section of `family_remote/DOCS.md`. The add-on waits about 20 s after power-on before connecting and logs whether the TV accepted its saved token (look for `[tv]` lines in the add-on Log).

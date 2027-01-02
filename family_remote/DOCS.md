# Family Remote

One home-screen app for the whole family:

- **Home**: tap lights, plugs, fans, scenes, the thermostat, locks and the garage. Switch between a room **list** and a **3D dollhouse** of your house.
- **Remote**: a Samsung TV remote with D-pad or swipe pad, volume, app buttons, and typing into the TV.
- **Shows**: browse what's on *your* streaming services, tap **Play on TV**, and the TV opens it.
- **Sports**: today's games (and the next week) across the NFL, college football, NBA, college basketball, MLB, NHL, MLS and the Premier League, showing which of your services carries each game.
- **My List**: a shared family watchlist.

---

## 1. Install the add-on

1. Push this repository to GitHub (private is fine if your HA can reach it; public is simplest).
2. In Home Assistant go to **Settings → Add-ons → Add-on Store → ⋮ → Repositories** and add the repo URL.
3. Find **Family Remote** in the store, click **Install** (the Pi builds it; first build takes a few minutes), then **Start**.
   Turn on **Start on boot** and **Watchdog**.

> No GitHub? Copy the `family_remote` folder into the `/addons` share with the Samba or SSH add-on, then **Add-on Store → ⋮ → Check for updates**. It appears under *Local add-ons*.

## 2. Configure (Add-on → Configuration)

| Option | What to put |
|---|---|
| `family_pin` | A PIN everyone types once per phone. Leave empty for no PIN (anyone on your Wi-Fi can use it). |
| `admin_pin` | A second PIN, for you, that unlocks setup: designing or uploading the 3D house and placing devices. |
| `tv_host` | Your TV's IP address. Reserve it in your router so it never changes. Empty = demo TV. |
| `tv_mac` | The TV's MAC address (TV: Settings → General → Network → Network Status → IP Settings). Used to turn the TV **on**. |
| `tmdb_api_key` | Free key from [themoviedb.org](https://www.themoviedb.org/settings/api). Without it you see sample titles. |
| `watchmode_api_key` | Optional, free at [api.watchmode.com](https://api.watchmode.com/). Lets Netflix titles open directly on the show. |
| `region` | Your country code for streaming availability, e.g. `US`. |
| `services` | The streaming services you pay for. |
| `hulu_live_tv` | Turn on if you have **Hulu + Live TV**. Games on ESPN, ABC, FOX, CBS, NBC, TNT and similar channels then show a **Hulu** button. |
| `sports_leagues` | Which leagues the Sports tab shows. Also available: `wcbb` (women's college basketball), `wnba`. |
| `tv_app_ids` | Leave empty. Only if an app button doesn't open its app: add `service=appId` lines using the IDs from **Remote → TV apps** (e.g. `hulu=3201601007625`). |
| `entity_allowlist` | Which HA devices the family sees. Empty = all lights/switches/fans/scenes/scripts/climate/locks/covers, plus weather and room sensors (temperature, humidity, air quality, light level), which are shown but can never be changed. Supports wildcards: `light.*`, `switch.coffee_maker`, `*kitchen*`. |

Restart the add-on after changing options.

## 3. Get the TV ready (Samsung, 2016 or newer)

On the TV:

1. **Settings → General → External Device Manager → Device Connection Manager**: set *Access Notification* to **First Time Only**.
2. **Settings → General → Network → Expert Settings → Power On with Mobile**: **On** (this lets the app wake the TV).
3. With the add-on running and the TV on, open the app's **Remote** tab. The TV asks **"Allow Family Remote?"**. Choose **Allow**. It only asks once.

If you accidentally chose *Deny*: on the TV open **Device Connection Manager → Device List**, set Family Remote to *Allow*, then tap **try again** in the app.

## 4. Put it on everyone's iPhone

1. On the phone (on home Wi-Fi), open **Safari** and go to `http://<your-pi-ip>:8099`
   (for example `http://192.168.1.20:8099`; `http://homeassistant.local:8099` also works on most networks).
2. Enter the family PIN.
3. Tap the **Share** button → **Add to Home Screen** → **Add**.

It now has its own icon and opens full-screen like a regular app. Updates arrive automatically whenever you update the add-on. Nothing needs reinstalling.

## 5. Make the 3D house

### Option A: draw it in the home designer (no special phone needed)

Easiest on a computer: open the app's address (for example `http://192.168.1.182:8099`) in a desktop browser.

1. **Home → 3D → 🔒** → enter the **admin PIN** → **Design your house** (or **Design** once you have one).
2. **Rectangle room**: drag out a room on the grid (each square is 1 foot). **Any shape**: click each corner for L-shaped rooms or angled walls, then click the first corner again. Rooms that touch share a wall. Select a room to drag its corners, drag a **+** to add a corner, or double-click a corner to remove it. Name each room and pick its floor (wood, herringbone, tile, checkered, marble, carpet, deck, patio and more).
   **Wall**: click where a straight wall starts and where it ends; it keeps going from there until you click the same spot again (or press Esc). Walls snap straight (90°) or diagonal (45°) when you are close, and hold Shift to lock the angle. Their ends snap to room corners, to the ends of other walls, and onto any wall they touch. Click any wall to edit it: drag a wall piece to move it, drag its round ends to change its length or angle, or make it a **half wall**. Walls around rooms can be dragged too (the rooms on both sides follow) or taken out with **Remove this wall** / Delete for an open-plan space.
3. Pick **Door**, **Doorway** (no door), **Wide opening** (open-plan, no wall above) or **Window**, then click a wall. Drag it to slide it along the wall. Windows let you set how high off the floor they start and how tall they are.
4. Click furniture on the left (beds, sofas, tables, chairs, kitchen, bathroom, lamps…) or drag it onto the plan. Drag to move, **R** to turn, **Delete** to remove, **Ctrl+Z** to undo.
5. Click a lamp, ceiling light or plug and choose its **Home Assistant device**. In the 3D view it glows when on, and tapping it switches it.
6. For a basement or upstairs, press **+** next to the floor buttons at the top. Each floor is drawn on its own (the floor below shows as dashed lines), and **Stairs** are in the Other group.
7. Check the **3D** tab, then **Save**.

In the 3D view, houses with more than one floor get a button per floor that cuts the walls at that level.

**The outside:** with nothing selected, pick **Siding and shingles** under **Outside** and choose siding, trim and roof colours. Add a **Pitched roof** (its ridge runs along the long dashed line; turn it with R) and a **Chimney** from the Other group, and **Railing** / **Stair railing** pieces for stairs and landings. Rooms with nothing above get a flat roof; click a two-storey room such as a foyer and set **Ceiling** to **Open to above** to leave it open. Drag the **Walls** slider all the way up in 3D to see the outside.

**Working on a design without changing the app:** with nothing selected, press **Save to file** to download the design to your computer (as a `house-design-<date>.json` file), and **Open from file** to load it back into the designer. Nothing the family sees changes until you press **Save** at the top.

**Have a LiDAR scan?** In the designer, with nothing selected, press **Import a scan (.glb)** and pick the file (from Polycam or a similar room-scanning app, exported as **GLTF / .glb**). It turns the scan's rooms, doors, windows and furniture into an editable design: walls the scan didn't have become open-plan gaps, and each object becomes the nearest item from the furniture list. Check it over (small leftover "Room" slivers between walls can be deleted), link your lamps, then **Save**. Undo brings back what was there before.

The design is stored on the Pi with the add-on's other settings. When a design exists, the 3D view shows it instead of an uploaded scan.

### Option B: scan it with a LiDAR iPhone

1. Use an iPhone or iPad **with LiDAR** (iPhone 12 Pro or newer *Pro* models, iPad Pro).
2. Scan your home with a 3D room-scanning app (search the App Store for "room scanner" / "3D scanner"). Do one floor at a time or the whole house in one scan.
3. Export as **GLB**. If the app only exports **USDZ**, convert it to GLB first (for example with Blender: *File → Import → USD*, then *File → Export → glTF 2.0 (.glb)*).
4. In the app: **Home → 3D → 🔒** → enter the **admin PIN** → **Upload house (.glb)**.
   The add-on shrinks big scans automatically so they stay smooth on phones (up to 50 MB upload).
5. Tap **Edit**. Pick a device from the list, then tap where it is in the house. Repeat for each light.
   Use **⟳ Rotate** to line the house up and **Save this view** to keep the camera angle, then **Save**.

The **Walls** slider cuts the walls lower or higher for the dollhouse look. On a multi-storey scan, sliding it down hides upper floors.

Want to try it first? Tap **Try a demo house**.

**Using it:** tap a light to switch it on/off (it glows when on). Press and hold for brightness and other controls. Locks and garage doors always ask before changing.

## 6. "Play on TV": what to expect

In search, **Only my services** (on by default) hides titles that aren't on a service you pay for. Each result shows which of your services has it.


Tapping **Play on Hulu** (etc.) turns the TV on if needed and opens that app.

- **Netflix** (with a Watchmode key): opens directly on the show.
- **Other apps** (Hulu, Disney+, Prime, Max…): Samsung's apps don't accept links to a specific show from outside, so the app opens and your phone shows **Type "<title>" on TV**. Go to the app's search box on the TV and tap that button; the title is typed for you.

### Typing searches into apps

Samsung TVs only accept typed text while the **TV's own** keyboard is on screen. Hulu, Disney+ and Prime Video draw **their own** keyboards, so normal typing can't reach them. Family Remote can instead pick the letters for you with the arrow and OK keys, once you've told it what that app's keyboard looks like:

1. On the Remote tab, tap **?** next to the app buttons and enter the admin PIN.
2. Under **Typing into apps**, tap **Set up keyboard** for the app.
3. On the TV, open that app's search screen and copy its keyboard into the box, one line per row (start from a template if one looks close). Use `_` for the space key.
4. Choose the key the highlight starts on, then tap **Test**. The TV should type "abc". If letters come out wrong, fix the rows; if it skips letters, choose **Slow**.

After that, **Type "…" on TV** works for that app. Open the app's search first, with the highlight on the keyboard's first key.

**Playing a show on Hulu, Disney+ or Prime Video:** tap **Play**. The phone says **Launching Hulu…** while the app reopens on the TV. Once it's open, the panel lists the steps: pick your profile with the arrows in the panel if it asks, then go to the app's **Search** screen yourself and leave the highlight where it starts (A on Hulu and Prime Video, the space bar on Disney+). Then tap **Start typing "…"**. The title is spelled out a letter at a time. As soon as the show pops up in the suggestions, tap **Stop typing**. Pressing any button on the phone's remote stops the typing too.

## 7. Sports

The Sports tab lists games from ESPN's public schedule (no account needed), with live scores that refresh every minute.

- **My services** (on by default) hides games you can't watch. Turn it off to see everything.
- Tap a service button on a game and the TV opens that app. Then:
  - **Prime Video**: live games are usually right on its home screen.
  - **Hulu + Live TV**: go to the Live/Guide section and pick the channel, or tap **Type "ESPN" on TV** in its search.
  - **Disney+ (ESPN+ games)** and **Prime Video**: the same steps as a show; it types the home team's name (for example "Chiefs").
- Only national broadcasts are shown. Local channels and regional sports networks depend on where you live.

## 8. Using it away from home (later)

Install Tailscale (the **Tailscale** add-on on HA and the Tailscale app on each phone). Then open `http://<pi-tailscale-name>:8099` instead.
For HTTPS (which also enables the app's offline shell), enable *HTTPS certificates* in Tailscale and use `tailscale serve` (or the Tailscale add-on's proxy setting) to serve port 8099 inside your tailnet. Don't use *Funnel*: that would put the app on the public internet.
No app changes are needed: phones only ever talk to the Pi.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Can't reach Home Assistant" | Restart the add-on. Check its **Log** tab. |
| A device is missing | It's filtered by `entity_allowlist` or hidden in HA. Sensors only appear if they are a temperature, humidity, air-quality or light-level reading; others (battery, signal, power) stay hidden. |
| TV shows "Off" while it's on | Check `tv_host`. The TV and Pi must be on the same network. |
| TV won't turn on from the app | Check `tv_mac` and *Power On with Mobile*. Some TVs only wake over Ethernet, not Wi-Fi. |
| A service says "not installed on the TV" | Install that app on the TV, then restart the add-on. |
| An app button says "The TV didn't open …" | On the Remote tab, tap the **?** next to the app buttons and enter the admin PIN. It lists the apps the TV reports. Put the right ID in `tv_app_ids` (e.g. `hulu=3201601007625`), or copy the `[tv]` lines from the add-on **Log** tab and ask for help. |
| The TV asks to **Allow** every time it's turned on | Family Remote waits about 20 s after the TV turns on before connecting, because Samsung TVs that are still starting up can forget earlier approvals. Also set **Access Notification → First Time Only** (TV: Settings → General → External Device Manager → Device Connection Manager). The add-on **Log** shows "the TV accepted the saved token" when it works. |
| Home Assistant also asks to **Allow** | That prompt is from a Home Assistant TV integration (the built-in **Samsung Smart TV**, or the community **SamsungTV Smart** from HACS), not Family Remote, which always shows as "Family Remote". It keeps its own approval and reconnects on its own schedule. If Family Remote covers what you used it for, disable it: Settings → Devices & services → (the integration) → ⋮ → **Disable**. Otherwise press Allow for it once so it shows up in the TV's Device List. |
| Shows are all "Sample" titles | Add `tmdb_api_key`. |
| "Type on TV" says the app uses its own keyboard | Set that app's keyboard up once (see *Typing searches into apps*). |
| Typing picks the wrong letters | Open the app's search with the highlight on the start key before tapping Type. If it's still off, fix the rows or choose **Slow** in the keyboard setup. |
| Sports says it couldn't load the schedule | ESPN's feed is briefly down or changed. Try again later; the rest of the app is unaffected. |
| 3D house is slow | Re-export the scan with fewer details, or scan one floor at a time. |

## New devices and the 3D view

When a device is added in Home Assistant after the add-on first started (say a smart plug in the kitchen) and you have a drawn house, admins see a note under the 3D view: "A new smart plug was added to Kitchen… Please add it to the 3D view." Tap **Add it** to open the designer, place it, and save. The note goes away once the device is in the design, or tap **Dismiss**. Rooms and devices changed in Home Assistant show up in the app within a couple of seconds; no restart needed.

Rooms in the designer can be set to **Outside** (a porch or deck): no walls, floor or ceiling are drawn for them, but devices can still be placed there.

## Automations

The **Automations** tab switches devices on and off at set times, every day: for example four plugs on at 5:00 PM and off at 10:00 PM.

- Tap the green **Create automation** button (admin PIN needed), give it a name, pick the devices, and add times. Each time has a slider, AM/PM, and whether it turns the devices **on** or **off**.
- Tap an automation's name to run it now: if any of its devices are on it turns them all off, otherwise it turns them all on. Anyone can do this.
- **Edit** changes or deletes it, or pauses its times.
- The add-on runs them itself (look for `[auto]` lines in the Log), using the Pi's clock, so the phone doesn't need to be open.

Sports is now a page at the top of the **Shows** tab.

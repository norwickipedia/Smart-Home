/**
 * Built-in "pick profile → Search" button presses for each app, run when someone starts a specific
 * show, movie or game (not from the Remote's app buttons). The app is closed and reopened first,
 * so these always start on the app's profile screen.
 *
 * waitMs is the pause BEFORE that press, so screens have time to load.
 * Empty list = no automatic steps for that app yet.
 */
export interface Step {
  key: string;
  waitMs: number;
}

export const DEFAULT_ROUTINES: Record<string, Step[]> = {
  hulu: [],
  prime: [],
  // Disney+ sometimes opens on its profile screen, sometimes straight on Home. This works from both:
  //   profile screen: Left (leftmost profile) → OK (pick it) → Home, then Left → Up → OK = Search
  //   Home:           Left (menu, on "Home") → OK (stays on Home), then Left → Up → OK = Search
  // Waits are generous on purpose: the TV reports the app "on screen" as soon as its loading
  // screen appears, and a press sent before Home is ready is lost (shifting every press after it).
  disney: [
    { key: "KEY_LEFT", waitMs: 9000 },
    { key: "KEY_ENTER", waitMs: 1500 },
    { key: "KEY_LEFT", waitMs: 5000 }, // Home may need a few seconds to load after picking a profile
    { key: "KEY_UP", waitMs: 1500 },
    { key: "KEY_ENTER", waitMs: 1500 },
  ],
};

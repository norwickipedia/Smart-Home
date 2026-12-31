/**
 * Built-in button presses that take each app from its Home screen to Search. They run when someone
 * taps "Search for …" on a show or game, after Play/Watch reopened the app fresh and the person
 * picked their profile on the TV.
 *
 * waitMs is the pause BEFORE that press, so screens have time to load.
 * Empty list = no automatic steps for that app yet.
 */
export interface Step {
  key: string;
  waitMs: number;
}

export const DEFAULT_ROUTINES: Record<string, Step[]> = {
  // Hulu, after the person picks a profile: Left opens the menu, Up to Search, OK. The keyboard
  // then starts on A. Spaced out like Disney+ so no press is dropped.
  hulu: [
    { key: "KEY_LEFT", waitMs: 300 },
    { key: "KEY_UP", waitMs: 1200 },
    { key: "KEY_ENTER", waitMs: 1000 },
  ],
  // Prime Video, after the person picks a profile: Left opens the menu, Up to Search, OK. The
  // keyboard then starts on A.
  prime: [
    { key: "KEY_LEFT", waitMs: 300 },
    { key: "KEY_UP", waitMs: 1200 },
    { key: "KEY_ENTER", waitMs: 1000 },
  ],
  // Run by "Search for …" after the person has picked their profile, so Disney+ is on Home.
  // Five Lefts reach the side menu even if Home's featured row has scrolled to a later show
  // (extra Lefts once the menu is open do nothing); then Up to Search and OK. The keyboard
  // then starts on the space bar.
  // Spaced about 0.8 s apart: Disney+ drops presses that arrive while its menu is still animating.
  disney: [
    { key: "KEY_LEFT", waitMs: 300 },
    { key: "KEY_LEFT", waitMs: 800 },
    { key: "KEY_LEFT", waitMs: 800 },
    { key: "KEY_LEFT", waitMs: 800 },
    { key: "KEY_LEFT", waitMs: 800 },
    { key: "KEY_UP", waitMs: 1200 },
    { key: "KEY_ENTER", waitMs: 1000 },
  ],
};

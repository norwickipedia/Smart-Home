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
  hulu: [],
  prime: [],
  // Run by "Search for …" after the person has picked their profile, so Disney+ is already on Home:
  // Left opens the menu, Up moves to Search, OK opens it (the keyboard starts on the space bar).
  disney: [
    { key: "KEY_LEFT", waitMs: 300 },
    { key: "KEY_UP", waitMs: 900 },
    { key: "KEY_ENTER", waitMs: 900 },
  ],
};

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
  disney: [],
};

import { MiniRemote } from "./MiniRemote";
import { TypeTitleButton } from "./TypeTitleButton";

/** Opening an app can take a while (TV waking up, app loading), but never leave "Launching…" up forever. */
export const LAUNCH_TIMEOUT_MS = 90_000;

/** The key each app's search keyboard starts on (must match the server's built-in keyboards). */
const START_KEY: Record<string, string> = { hulu: "A", prime: "A", disney: "the space bar" };

export type LaunchState = { status: "launching" } | { status: "ready"; canSearch: boolean } | { status: "error"; message: string };

/**
 * After Play/Watch: "Launching Hulu…" until the TV has opened the app, then the steps:
 * choose a profile, go to Search (leave the highlight on its first key), then Start typing.
 */
export function LaunchPanel({ state, serviceId, serviceName, text, onRetry, intro }: { state: LaunchState; serviceId: string; serviceName: string; text: string; onRetry: () => void; intro?: string }) {
  // intro: an extra tip shown under the steps (e.g. "You can also pick ABC in the Guide").
  if (state.status === "launching") {
    return (
      <div className="type-hint launching">
        <span className="spinner" aria-hidden />
        <p>
          Launching <b>{serviceName}</b> on the TV…
        </p>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="type-hint">
        <p className="error">{state.message}</p>
        <button className="btn primary wide" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  const start = START_KEY[serviceId];
  return (
    <div className="type-hint">
      {state.canSearch && start ? (
        <ol className="launch-steps">
          <li>
            <b>{serviceName}</b> is open. If it asks, choose your profile with the arrows below.
          </li>
          <li>
            Go to its <b>Search</b> screen. Leave the highlight on <b>{start}</b>.
          </li>
          <li>
            Tap <b>Start typing</b>. Tap <b>Stop</b> as soon as it shows up.
          </li>
        </ol>
      ) : (
        <p>
          <b>{serviceName}</b> is open. Use the arrows below to go to its search screen, then:
        </p>
      )}
      <MiniRemote />
      <TypeTitleButton service={serviceId} text={text} canSearch={state.canSearch} />
      <p className="muted small">Using the remote also stops the typing.</p>
      {intro && <p className="muted small">{intro}</p>}
    </div>
  );
}

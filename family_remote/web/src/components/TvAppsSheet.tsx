import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { KeyboardSetup } from "./KeyboardSetup";
import { PinScreen } from "./PinScreen";
import { Sheet } from "./Sheet";

interface TvApps {
  installed: { appId: string; name: string; appType?: number }[];
  listed: boolean;
  services: { service: string; name: string; appId: string | null; source: string | null; appType: number | null }[];
}

const SOURCE: Record<string, string> = { installed: "found", name: "found by name", override: "set in tv_app_ids", default: "guessed (TV didn't list apps)" };

/** Admin diagnostics: which TV app each service opens, and everything the TV reports as installed. */
export function TvAppsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<TvApps | null>(null);
  const [needPin, setNeedPin] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api
      .get<TvApps>("/api/tv/apps")
      .then((d) => {
        setNeedPin(false);
        setData(d);
      })
      .catch((e) => (e instanceof ApiError && e.status === 403 ? setNeedPin(true) : setError((e as Error).message)));
  };
  useEffect(() => {
    if (open) load();
  }, [open]);

  return (
    <Sheet open={open} onClose={onClose}>
      {needPin ? (
        <PinScreen admin title="TV apps" subtitle="Enter the admin PIN to see the TV's app list" onDone={load} />
      ) : (
        <div className="tv-apps">
          <h2>TV apps</h2>
          {error && <p className="muted">{error}</p>}
          {!data && !error && <p className="muted">Asking the TV…</p>}
          {data && (
            <>
              <p className="muted">What each app button opens. If one doesn't work, put the right ID from the list below into the add-on's <code>tv_app_ids</code> option, like <code>hulu=3201601007625</code>.</p>
              <ul className="tv-apps-list">
                {data.services.map((s) => (
                  <li key={s.service}>
                    <b>{s.name}</b>
                    <span className={s.appId ? "" : "bad"}>{s.appId ? `${s.appId} · ${SOURCE[s.source ?? ""] ?? s.source}` : "not found on the TV"}</span>
                  </li>
                ))}
              </ul>
              <KeyboardSetup services={data.services} />
              <h3>Installed on the TV</h3>
              {!data.listed || data.installed.length === 0 ? (
                <p className="muted">The TV didn't send its app list. Make sure it's on, then reopen this.</p>
              ) : (
                <ul className="tv-apps-list small">
                  {[...data.installed].sort((a, b) => a.name.localeCompare(b.name)).map((a) => (
                    <li key={a.appId}>
                      <b>{a.name}</b>
                      <span>
                        {a.appId}
                        {a.appType != null ? ` · type ${a.appType}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

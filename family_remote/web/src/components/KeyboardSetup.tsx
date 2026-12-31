import { useEffect, useState } from "react";
import { api } from "../api";
import { toast } from "../store";

interface Layout {
  rows: string[];
  start: string;
  delayMs: number;
}
const SPEEDS = [
  { label: "Fast", ms: 250 },
  { label: "Normal", ms: 350 },
  { label: "Slow", ms: 600 },
];

/**
 * Admin setup for apps that draw their own keyboard: copy the keyboard as it looks on the TV,
 * one row per line, and the server will "press" letters with the arrows to search.
 */
export function KeyboardSetup({ services }: { services: { service: string; name: string }[] }) {
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const [templates, setTemplates] = useState<Record<string, string[]>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [rows, setRows] = useState("");
  const [start, setStart] = useState("");
  const [delayMs, setDelayMs] = useState(350);

  const load = () =>
    api
      .get<{ layouts: Record<string, Layout>; templates: Record<string, string[]> }>("/api/tv/keyboards")
      .then((d) => {
        setLayouts(d.layouts);
        setTemplates(d.templates);
      })
      .catch((e) => toast((e as Error).message, "error"));
  useEffect(() => {
    load();
  }, []);

  const edit = (id: string) => {
    const l = layouts[id];
    setEditing(id);
    setRows(l ? l.rows.join("\n") : "");
    setStart(l?.start ?? "");
    setDelayMs(l?.delayMs ?? 350);
  };
  const current = () => ({ rows: rows.split("\n").map((r) => r.trim()).filter(Boolean), start, delayMs });

  const save = async () => {
    try {
      await api.put(`/api/tv/keyboards/${editing}`, current());
      toast("Keyboard saved");
      setEditing(null);
      load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const test = async () => {
    try {
      const r = await api.post<{ seconds: number }>(`/api/tv/keyboards/${editing}/test`, { layout: current(), text: "abc" });
      toast(`Typing “abc” on the TV… (about ${r.seconds} s)`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const remove = async () => {
    await api.del(`/api/tv/keyboards/${editing}`).catch(() => {});
    setEditing(null);
    load();
  };

  if (editing) {
    const name = services.find((s) => s.service === editing)?.name ?? editing;
    return (
      <div className="kb-setup">
        <h3>{name} keyboard</h3>
        <ol className="muted small kb-steps">
          <li>On the TV, open {name}'s search screen.</li>
          <li>Type its keyboard below exactly as it looks: one line per row, letters left to right. Use <code>_</code> for the space key (<code>___</code> if it's wider). Leave out keys like Delete or Clear.</li>
          <li>Pick the key the highlight starts on, then tap <b>Test</b>. The TV should type "abc".</li>
        </ol>
        <div className="chips">
          {Object.entries(templates).map(([label, r]) => (
            <button key={label} className="chip" onClick={() => setRows(r.join("\n"))}>
              {label}
            </button>
          ))}
        </div>
        <textarea className="kb-rows" value={rows} onChange={(e) => setRows(e.target.value)} rows={6} placeholder={"abcdef\nghijkl\nmnopqr\nstuvwx\nyz1234\n567890"} spellCheck={false} autoCapitalize="none" autoCorrect="off" />
        <div className="kb-fields">
          <label>
            Starts on
            <input value={start} maxLength={1} onChange={(e) => setStart(e.target.value.toLowerCase())} placeholder={rows.trim()[0] ?? "a"} autoCapitalize="none" />
          </label>
          <div className="segmented">
            {SPEEDS.map((sp) => (
              <button key={sp.ms} className={delayMs === sp.ms ? "active" : ""} onClick={() => setDelayMs(sp.ms)}>
                {sp.label}
              </button>
            ))}
          </div>
        </div>
        <div className="row gap kb-actions">
          <button className="btn" onClick={test}>
            Test
          </button>
          <button className="btn primary grow" onClick={save}>
            Save
          </button>
        </div>
        <div className="row between kb-actions">
          <button className="link" onClick={() => setEditing(null)}>
            Back
          </button>
          {layouts[editing] && (
            <button className="link danger" onClick={remove}>
              Remove
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <h3>Typing into apps</h3>
      <p className="muted small">Hulu, Disney+ and Prime Video use their own keyboards, so the TV can't take typed text. Set one up here and the app will pick the letters for you.</p>
      <ul className="tv-apps-list">
        {services.map((s) => (
          <li key={s.service}>
            <b>{s.name}</b>
            <button className="link" onClick={() => edit(s.service)}>
              {layouts[s.service] ? "Edit keyboard" : "Set up keyboard"}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

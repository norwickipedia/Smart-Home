import { useState } from "react";
import { api } from "../api";

/** Family PIN pad. The phone stays signed in afterwards. */
export function PinScreen({ onDone, title = "Family Remote", subtitle = "Enter the family PIN", admin = false }: { onDone: () => void; title?: string; subtitle?: string; admin?: boolean }) {
  const [pin, setPin] = useState("");
  const [name, setName] = useState(() => localStorage.getItem("fr:name") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (p: string) => {
    setBusy(true);
    setError(null);
    try {
      if (name) localStorage.setItem("fr:name", name);
      await api.post("/api/login", { pin: p, name: name || undefined });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  const press = (d: string) => {
    if (busy) return;
    if (d === "del") return setPin((p) => p.slice(0, -1));
    if (d === "ok") return pin && submit(pin);
    const next = (pin + d).slice(0, 8);
    setPin(next);
  };

  return (
    <div className={admin ? "pin pin-inline" : "pin"}>
      {!admin && <div className="pin-logo">🏠</div>}
      <h1>{title}</h1>
      <p className="muted">{subtitle}</p>
      {!admin && <input className="pin-name" placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />}
      <div className="pin-dots" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span key={i} className={i < pin.length ? "on" : ""} />
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="pin-pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "ok"].map((d) => (
          <button key={d} onClick={() => press(d)} className={d === "ok" ? "primary" : ""} disabled={busy}>
            {d === "del" ? "⌫" : d === "ok" ? "Go" : d}
          </button>
        ))}
      </div>
    </div>
  );
}

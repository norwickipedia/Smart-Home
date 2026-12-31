import { useRef, useState } from "react";
import { api, tvKey, type TvStatus } from "../api";
import { Icon } from "../components/Icon";
import { TvAppsSheet } from "../components/TvAppsSheet";
import { toast, useStore } from "../store";

const send = (key: string) => tvKey(key).catch((e) => toast(e.message, "error"));

export function RemoteTab() {
  const tv = useStore((s) => s.tv);
  const services = useStore((s) => s.services);
  const [pad, setPad] = useState<"dpad" | "swipe">(() => (localStorage.getItem("fr:pad") as "dpad" | "swipe") || "dpad");
  const [text, setText] = useState("");
  const [appsOpen, setAppsOpen] = useState(false);

  const setPadSaved = (p: "dpad" | "swipe") => {
    localStorage.setItem("fr:pad", p);
    setPad(p);
  };

  const power = async () => {
    try {
      if (tv && tv.power !== "on") {
        toast("Turning the TV on…");
        await api.post("/api/tv/power", { on: true });
      } else await api.post("/api/tv/power", { on: false });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const launch = async (id: string, name: string) => {
    try {
      toast(`Opening ${name}…`);
      await api.post("/api/tv/launch", { service: id });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const sendText = async () => {
    if (!text.trim()) return;
    try {
      await api.post("/api/tv/text", { text });
      toast("Sent to TV");
      setText("");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const current = services.find((s) => s.id === tv?.currentService);

  return (
    <div className="remote">
      <header className="page-head">
        <div>
          <h1>{tv?.name ?? "TV"}</h1>
          <p className="muted small">
            {tvStateText(tv)}
            {current && tv?.power === "on" ? ` · ${current.name}` : ""}
          </p>
        </div>
        <button className={`power ${tv?.power === "on" ? "on" : ""}`} onClick={power} aria-label="Power">
          <Icon name="power" size={26} />
        </button>
      </header>

      <PairingBanner tv={tv} />

      <div className="app-row">
        {services.map((s) => (
          <button key={s.id} className={`app-chip ${tv?.currentService === s.id ? "active" : ""}`} style={{ ["--brand" as string]: s.color }} onClick={() => launch(s.id, s.name)}>
            {s.name}
          </button>
        ))}
        <button className="app-chip help" onClick={() => setAppsOpen(true)} aria-label="App won't open? See TV apps">
          ?
        </button>
      </div>
      <TvAppsSheet open={appsOpen} onClose={() => setAppsOpen(false)} />

      <div className="segmented center">
        <button className={pad === "dpad" ? "active" : ""} onClick={() => setPadSaved("dpad")}>
          Buttons
        </button>
        <button className={pad === "swipe" ? "active" : ""} onClick={() => setPadSaved("swipe")}>
          Swipe pad
        </button>
      </div>

      {pad === "dpad" ? <DPad /> : <SwipePad />}

      <div className="row around nav-row">
        <RoundKey icon="back" label="Back" k="KEY_RETURN" />
        <RoundKey icon="home" label="Home" k="KEY_HOME" />
        <RoundKey icon="menu" label="Menu" k="KEY_MENU" />
      </div>

      <div className="rockers">
        <div className="rocker">
          <RepeatKey k="KEY_VOLUP" icon="volUp" label="Volume up" />
          <span className="rocker-label">VOL</span>
          <RepeatKey k="KEY_VOLDOWN" icon="volDown" label="Volume down" />
        </div>
        <div className="media-keys">
          <RoundKey icon="mute" label="Mute" k="KEY_MUTE" />
          <div className="row gap">
            <RoundKey icon="rewind" label="Rewind" k="KEY_REWIND" small />
            <RoundKey icon="play" label="Play" k="KEY_PLAY" small />
            <RoundKey icon="playPause" label="Pause" k="KEY_PAUSE" small />
            <RoundKey icon="forward" label="Fast forward" k="KEY_FF" small />
          </div>
        </div>
        <div className="rocker">
          <RepeatKey k="KEY_CHUP" icon="up" label="Channel up" />
          <span className="rocker-label">CH</span>
          <RepeatKey k="KEY_CHDOWN" icon="down" label="Channel down" />
        </div>
      </div>

      <div className="keyboard-row">
        <Icon name="keyboard" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendText()}
          placeholder="Type into the TV's search box"
          enterKeyHint="send"
          maxLength={200}
        />
        <button className="btn primary small" onClick={sendText} disabled={!text.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}

function tvStateText(tv: TvStatus | null) {
  if (!tv) return "Connecting…";
  if (!tv.configured) return "Demo mode — add your TV's IP in the add-on settings";
  if (tv.power === "off") return "Off";
  if (tv.power === "standby") return "Standby";
  if (tv.pairing === "paired") return "Connected";
  return "On";
}

function PairingBanner({ tv }: { tv: TvStatus | null }) {
  if (!tv?.configured) return null;
  const retry = (reset: boolean) => api.post(`/api/tv/pair${reset ? "?reset=1" : ""}`).catch((e) => toast(e.message, "error"));
  if (tv.starting) return <p className="banner info">📺 The TV is starting up. Buttons will work in a few seconds.</p>;
  if (tv.pairing === "waiting_for_approval")
    return <p className="banner info">📺 Look at the TV and choose <b>Allow</b> for “Family Remote”.</p>;
  if (tv.pairing === "denied")
    return (
      <p className="banner">
        The TV blocked this remote. On the TV open Settings → General → External Device Manager → Device Connection Manager → Device List, allow “Family Remote”, then{" "}
        <button className="link" onClick={() => retry(true)}>
          try again
        </button>
        .
      </p>
    );
  return null;
}

function DPad() {
  return (
    <div className="dpad">
      <button className="dpad-up" onClick={() => send("KEY_UP")} aria-label="Up">
        <Icon name="up" size={30} />
      </button>
      <button className="dpad-left" onClick={() => send("KEY_LEFT")} aria-label="Left">
        <Icon name="left" size={30} />
      </button>
      <button className="dpad-ok" onClick={() => send("KEY_ENTER")} aria-label="OK">
        OK
      </button>
      <button className="dpad-right" onClick={() => send("KEY_RIGHT")} aria-label="Right">
        <Icon name="right" size={30} />
      </button>
      <button className="dpad-down" onClick={() => send("KEY_DOWN")} aria-label="Down">
        <Icon name="down" size={30} />
      </button>
    </div>
  );
}

/** Apple-TV-style pad: swipe to move, tap to select. */
function SwipePad() {
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const show = (k: string) => {
    setFlash(k);
    setTimeout(() => setFlash(null), 180);
  };
  return (
    <div
      className={`swipepad ${flash ? `flash-${flash}` : ""}`}
      onPointerDown={(e) => (start.current = { x: e.clientX, y: e.clientY, t: Date.now() })}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        if (!s) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (Math.hypot(dx, dy) < 18) {
          show("ok");
          return send("KEY_ENTER");
        }
        const k = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
        show(k);
        send(`KEY_${k.toUpperCase()}`);
      }}
    >
      <span className="muted">Swipe to move · tap to select</span>
    </div>
  );
}

function RoundKey({ icon, label, k, small }: { icon: string; label: string; k: string; small?: boolean }) {
  return (
    <button className={`round ${small ? "small" : ""}`} onClick={() => send(k)} aria-label={label}>
      <Icon name={icon} size={small ? 20 : 24} />
    </button>
  );
}

/** Hold to repeat (volume, channel). */
function RepeatKey({ k, icon, label }: { k: string; icon: string; label: string }) {
  const timer = useRef<number | undefined>(undefined);
  const stop = () => clearInterval(timer.current);
  return (
    <button
      className="rocker-btn"
      aria-label={label}
      onPointerDown={() => {
        send(k);
        stop();
        timer.current = window.setInterval(() => send(k), 220);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Icon name={icon} />
    </button>
  );
}

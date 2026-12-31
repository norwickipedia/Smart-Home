import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { connectLive, loadAll, useStore } from "./store";
import { PinScreen } from "./components/PinScreen";
import { Toast } from "./components/Toast";
import { Icon } from "./components/Icon";
import { HomeTab } from "./tabs/HomeTab";
import { RemoteTab } from "./tabs/RemoteTab";
import { ShowsTab } from "./tabs/ShowsTab";
import { MyListTab } from "./tabs/MyListTab";
import { SportsTab } from "./tabs/SportsTab";

type Tab = "home" | "remote" | "shows" | "sports" | "list";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "remote", label: "Remote", icon: "remote" },
  { id: "shows", label: "Shows", icon: "film" },
  { id: "sports", label: "Sports", icon: "trophy" },
  { id: "list", label: "My List", icon: "heart" },
];

export interface Session {
  authed: boolean;
  pinRequired: boolean;
  admin: boolean;
  adminPinSet: boolean;
  name: string | null;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem("fr:tab") as Tab) || "home");
  const live = useStore((s) => s.live);

  const refreshSession = useCallback(async () => {
    try {
      const s = await api.get<Session>("/api/session");
      setSession(s);
      if (s.authed) {
        await loadAll();
        connectLive();
      }
    } catch {
      setSession({ authed: false, pinRequired: true, admin: false, adminPinSet: false, name: null });
    }
  }, []);

  useEffect(() => {
    refreshSession();
    const onOut = () => setSession((s) => (s ? { ...s, authed: false } : s));
    window.addEventListener("fr:logged-out", onOut);
    return () => window.removeEventListener("fr:logged-out", onOut);
  }, [refreshSession]);

  useEffect(() => localStorage.setItem("fr:tab", tab), [tab]);

  if (!session) return <div className="splash" />;
  if (!session.authed) return <PinScreen onDone={refreshSession} />;

  return (
    <div className="app">
      {!live && <div className="offline-bar">Reconnecting to the house…</div>}
      <main className="content">
        {tab === "home" && <HomeTab session={session} onSessionChange={refreshSession} />}
        {tab === "remote" && <RemoteTab />}
        {tab === "shows" && <ShowsTab />}
        {tab === "sports" && <SportsTab />}
        {tab === "list" && <MyListTab />}
      </main>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)} aria-label={t.label}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <Toast />
    </div>
  );
}

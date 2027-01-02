import { useEffect, useRef, useState } from "react";
import { api, searchOnTv, typeOnTv } from "../api";
import { toast } from "../store";
import { Icon } from "./Icon";

type Typing = { active: true; text: string; done: number; total: number } | { active: false };

/**
 * "Type “…”" for a title, once the person has the app's Search screen open on the TV. While the letters
 * are being pressed it turns into a Stop button (handy once the show already pops up in the suggestions).
 */
export function TypeTitleButton({ service, text, canSearch }: { service: string; text: string; canSearch: boolean }) {
  const [typing, setTyping] = useState<Typing>({ active: false });
  const timer = useRef<number | null>(null);

  const watch = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      const t = await api.get<Typing>("/api/tv/typing").catch(() => ({ active: false }) as Typing);
      setTyping(t);
      if (!t.active && timer.current) {
        window.clearInterval(timer.current);
        timer.current = null;
      }
    }, 400);
  };
  useEffect(() => () => void (timer.current && window.clearInterval(timer.current)), []);

  const type = async () => {
    try {
      const msg = canSearch ? await searchOnTv(service, text) : await typeOnTv(text, service);
      toast(msg);
      setTyping({ active: true, text, done: 0, total: 1 });
      watch();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const stop = async () => {
    try {
      await api.post("/api/tv/typing/stop", {});
      setTyping({ active: false });
      toast("Stopped typing");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  if (typing.active) {
    const pct = typing.total > 1 ? Math.round((typing.done / typing.total) * 100) : 0;
    return (
      <button className="btn danger-btn wide typing-stop" onClick={stop}>
        <span className="typing-progress" style={{ width: `${pct}%` }} />
        <Icon name="x" size={18} /> Stop typing “{typing.text}”
      </button>
    );
  }
  return (
    <button className="btn primary wide" onClick={type}>
      <Icon name="keyboard" size={18} /> Type “{text}”{canSearch ? "" : " on TV"}
    </button>
  );
}

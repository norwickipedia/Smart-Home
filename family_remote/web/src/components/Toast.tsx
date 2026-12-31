import { useStore } from "../store";

export function Toast() {
  const t = useStore((s) => s.toast);
  if (!t) return null;
  return (
    <div key={t.id} className={`toast ${t.kind}`} role="status">
      {t.text}
    </div>
  );
}

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

/**
 * iOS-style bottom sheet. Close it by swiping down (when scrolled to the top),
 * tapping outside, or the ✕ button.
 */
export function Sheet({ open, onClose, children, className = "" }: { open: boolean; onClose: () => void; children: ReactNode; className?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Swipe-down-to-dismiss. Uses native touch listeners so we can stop the page from scrolling while dragging.
  useEffect(() => {
    const el = sheet.current;
    if (!open || !el) return;
    let startY = 0;
    let startT = 0;
    let dy = 0;
    let dragging = false;
    let canDrag = false;

    const onStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement).closest("input[type=range]")) return; // sliders scroll sideways
      startY = e.touches[0]!.clientY;
      startT = Date.now();
      dy = 0;
      dragging = false;
      canDrag = el.scrollTop <= 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!canDrag) return;
      dy = e.touches[0]!.clientY - startY;
      if (!dragging && dy > 8) dragging = true;
      if (!dragging) return;
      if (dy < 0) dy = 0;
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
      if (backdrop.current) backdrop.current.style.opacity = String(Math.max(0.2, 1 - dy / 500));
    };
    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      const fast = dy / Math.max(1, Date.now() - startT) > 0.6;
      if (dy > 120 || (fast && dy > 40)) {
        el.style.transition = "transform 0.18s ease-in";
        el.style.transform = "translateY(100%)";
        setTimeout(() => closeRef.current(), 160);
      } else {
        el.style.transition = "transform 0.2s ease-out";
        el.style.transform = "";
        if (backdrop.current) backdrop.current.style.opacity = "";
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="sheet-backdrop" ref={backdrop} onClick={onClose}>
      <div ref={sheet} className={`sheet ${className}`} onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="sheet-grabber" />
        <button className="sheet-close" onClick={onClose} aria-label="Close">
          <Icon name="x" size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A pill button that grows into its own menu panel: the panel opens from the button's
 * corner, with the button kept at its top, and shrinks back into it on close.
 */
export function MorphMenu({ label, align, className = "", active = false, children }: { label: string; align: "left" | "right"; className?: string; active?: boolean; children: (close: () => void) => ReactNode }) {
  const [state, setState] = useState<"closed" | "open" | "closing">("closed");
  const box = useRef<HTMLDivElement>(null);
  const close = () => setState((s) => (s === "open" ? "closing" : s));
  useEffect(() => {
    if (state !== "closing") return;
    const t = setTimeout(() => setState("closed"), 220);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    if (state !== "open") return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [state]);
  const icon = (open: boolean) => (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="mm-icon">
      {open ? <path d="M3 7h8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /> : <path d="M2 4h10M2 7h10M2 10h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}
    </svg>
  );
  return (
    <div ref={box} className={`mm mm-${align} ${className}`}>
      <button className={`mm-pill ${active ? "on" : ""}`} aria-expanded={state === "open"} aria-haspopup="menu" onClick={() => setState(state === "open" ? "closing" : "open")}>
        {icon(false)}{label}
      </button>
      {state !== "closed" && (
        <div className={`mm-panel ${state}`} role="menu" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) close(); }}>
          <button className="mm-pill mm-in" onClick={close} aria-label={`Close ${label}`}>{icon(true)}{label}</button>
          <div className="mm-items">{children(close)}</div>
        </div>
      )}
    </div>
  );
}

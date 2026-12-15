"use client";
import { AnimatePresence, LazyMotion, domAnimation, m as motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";

const spring = { type: "spring", stiffness: 420, damping: 32, mass: 0.8 } as const;

/** Three bars that become a minus: the outer bars fade and collapse, the middle bar spins 360° on a spring. */
function BurgerIcon({ open }: { open: boolean }) {
  const bar = { position: "absolute" as const, left: 0, width: 14, height: 1.8, borderRadius: 2, background: "currentColor" };
  return (
    <span aria-hidden style={{ position: "relative", width: 14, height: 12, display: "inline-block", flex: "none" }}>
      <motion.span style={{ ...bar, top: 0 }} animate={open ? { opacity: 0, y: 5, scaleX: 0.2 } : { opacity: 1, y: 0, scaleX: 1 }} transition={spring} />
      <motion.span style={{ ...bar, top: 5 }} animate={{ rotate: open ? 360 : 0 }} transition={{ type: "spring", stiffness: 260, damping: 18 }} />
      <motion.span style={{ ...bar, top: 10 }} animate={open ? { opacity: 0, y: -5, scaleX: 0.2 } : { opacity: 1, y: 0, scaleX: 1 }} transition={spring} />
    </span>
  );
}

/**
 * A pill that springs open downward into its own menu card (Framer Motion `layout`),
 * keeping the pill's place in the bar so nothing around it moves.
 */
export function MorphMenu({ label, align, className = "", active = false, children }: { label: string; align: "left" | "right"; className?: string; active?: boolean; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const t = reduce ? { duration: 0 } : spring;
  const closedW = align === "left" ? 98 : 104;
  return (
    <LazyMotion features={domAnimation} strict>
    <div ref={box} className={`mm mm-${align} ${className}`}>
      <motion.div className={`mm-shell ${open ? "open" : ""} ${active && !open ? "on" : ""}`} initial={false} animate={{ width: open ? 232 : closedW, height: open ? "auto" : 38 }} transition={t}>
        <button className="mm-pill" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
          <BurgerIcon open={open} />
          {label}
        </button>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="items" className="mm-items" role="menu" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: reduce ? 0 : 0.08 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }} onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setOpen(false); }}>
              {children()}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
    </LazyMotion>
  );
}

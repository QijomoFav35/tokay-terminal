"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** A section that fades up once when it first scrolls into view; shown at once when motion is reduced. */
export function Reveal({ className = "", children, ...rest }: { className?: string; children: ReactNode; id?: string; "aria-label"?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <section ref={ref} className={`${className} rv ${seen ? "rv-in" : ""}`} {...rest}>{children}</section>;
}

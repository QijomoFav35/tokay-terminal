"use client";
import { useEffect, useState } from "react";

/**
 * Live countdown to a unix time; shows "settling now" once it passes.
 * The server and the first browser render show the same placeholder, and the
 * clock starts only after mount, so the two renders can never disagree
 * (a server/browser clock difference used to change the text and its structure).
 */
export function Countdown({ to }: { to: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return <span aria-hidden>--:--:--</span>;
  const left = to - now;
  if (left <= 0) return <span>settling now</span>;
  const d = Math.floor(left / 86_400);
  const h = Math.floor((left % 86_400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return <span>{`${d > 0 ? `${d}d ` : ""}${pad(h)}:${pad(m)}:${pad(s)}`}</span>;
}

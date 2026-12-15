"use client";
import { useEffect, useRef, useState } from "react";

/** A number that tints green for a moment when it rises and red when it falls. */
export function Tick({ value, text, className = "" }: { value: number | null; text: string; className?: string }) {
  const prev = useRef(value);
  const [dir, setDir] = useState<"" | "up" | "down">("");
  useEffect(() => {
    const p = prev.current;
    prev.current = value;
    if (p === null || value === null || p === value) return;
    setDir(value > p ? "up" : "down");
    const t = setTimeout(() => setDir(""), 300);
    return () => clearTimeout(t);
  }, [value]);
  return <span className={`${className} op-tick ${dir ? `op-tick-${dir}` : ""}`}>{text}</span>;
}

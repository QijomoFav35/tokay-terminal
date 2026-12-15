import type React from "react";

export function CategoryHead({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  return (
    <header className="mk-head" style={{ "--c": color } as React.CSSProperties}>
      <h1>{title}</h1>
      <div className="mk-lede">{children}</div>
    </header>
  );
}

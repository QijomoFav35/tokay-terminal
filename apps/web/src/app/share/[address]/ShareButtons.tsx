"use client";
import { useState } from "react";

export function ShareButtons({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window === "undefined" ? "" : window.location.href;
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <a className="in-go" style={{ flex: "1 1 200px" }} href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">Post on X</a>
      <a className="in-go" style={{ flex: "1 1 200px" }} href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Share on Telegram</a>
      <button className="in-go" style={{ flex: "1 1 200px", border: 0, cursor: "pointer", background: "#fff", color: "var(--ink)", outline: "1px solid var(--line)" }} onClick={() => navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? "Link copied" : "Copy link"}</button>
    </div>
  );
}

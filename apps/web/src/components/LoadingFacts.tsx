"use client";
import { useEffect, useState } from "react";

/** True, short facts shown while a page loads, one every 2.6 seconds. */
export const FACTS = [
  "The most you can lose on a Tokay contract is what you pay for it.",
  "Every contract's full payout is locked in the pool the moment it is sold.",
  "Tokay settles on the real share's price, never on the token's.",
  "xStocks trade on Solana around the clock, even while Wall Street is closed.",
  "A call pays when the price rises; a put pays when it falls.",
  "Before launch, 554,540 contracts were replayed hour by hour to test the prices.",
  "If nobody settles a contract within a day of expiry, the buyer gets the premium back.",
  "Every agent on Tokay checks a trade against 60 days of the stock's own history first.",
  "A quote is signed for your wallet only and expires after 30 seconds.",
  "Anyone can settle an expired contract; the site does it within minutes.",
];

export function LoadingFacts({ label, children }: { label: string; children?: React.ReactNode }) {
  const [i, setI] = useState(() => Math.floor(Math.random() * FACTS.length));
  useEffect(() => { const t = setInterval(() => setI((n) => (n + 1) % FACTS.length), 2600); return () => clearInterval(t); }, []);
  return (
    <div className="lf" role="status" aria-live="polite">
      <div className="lf-head"><span className="lf-dot" aria-hidden /> {label}</div>
      <p key={i} className="lf-fact"><span>Did you know?</span> {FACTS[i]}</p>
      {children}
    </div>
  );
}

/** Grey placeholder cards in the shape of the real ones. */
export function SkeletonCards({ n = 6 }: { n?: number }) {
  return (
    <div className="in-grid">
      {Array.from({ length: n }, (_, k) => (
        <div key={k} className="in-card lf-sk">
          <div className="lf-row"><i className="lf-c" /><i style={{ width: "40%" }} /></div>
          <div className="lf-row"><i style={{ width: "45%" }} /><i style={{ width: "35%" }} /></div>
          <div className="lf-row"><i style={{ width: "40%" }} /><i style={{ width: "30%" }} /></div>
          <i style={{ width: "95%" }} /><i style={{ width: "70%" }} />
          <i style={{ width: "100%", height: 42, borderRadius: 11 }} />
        </div>
      ))}
    </div>
  );
}

"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { quoteKey, tradeCheck, type CheckResult, type MintCheck, type RouteQuote } from "@tokay/research/trade-check";
import type { DeskView } from "@/lib/desk";
import { PriceChart, type Studies, type Timeframe } from "./PriceChart";
import { TokenIcon } from "@/components/TokenIcon";
import { SizeCurve } from "./SizeCurve";
import { ExecutePanel, type Fill } from "./ExecutePanel";
import { BracketPanel } from "./BracketPanel";
import { PerpPanel } from "./PerpPanel";

export interface WatchRow {
  symbol: string;
  name: string;
  kind: "stock" | "crypto";
  /** CoinGecko icon URL, or null for the monogram */
  logo: string | null;
  price: number | null;
  change24hPct: number | null;
  state: "ready" | "wait" | "skip" | "unavailable";
  direction: "long" | "short" | "none";
  asOf: number | null;
}

type ViewData = DeskView & { mint: MintCheck | { error: string } };

const STATE_TEXT: Record<CheckResult["state"], string> = {
  fits_budget: "Fits budget",
  wait: "Wait",
  skip: "Skip",
  unavailable: "Unavailable",
  invalid: "Check your input",
};
const SHARED_TAG: Record<string, string> = { ready: "green", wait: "amber", skip: "red", unavailable: "" };
const SHARED_TEXT: Record<string, string> = { ready: "Ready", wait: "Wait", skip: "Skip", unavailable: "Unavailable" };

const usd = (v: number, dp = 2) => `$${v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
const px = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const ago = (secs: number) => (secs < 90 ? `${secs}s ago` : secs < 5400 ? `${Math.round(secs / 60)} min ago` : `${Math.round(secs / 3600)} h ago`);
const et = (unix: number) => new Date(unix * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";

const compact = (v: number) =>
  v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v >= 1 ? v.toFixed(2) : v.toFixed(4);
const price = (v: number) => { const d = v >= 1000 ? 0 : v >= 1 ? 2 : 4; return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); };
const pct = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
const pctClass = (v: number | null) => (v == null ? "" : v >= 0 ? "pos" : "neg");

export function DeskClient({ rows, initialSymbol, initialSize, initialBudget }: { rows: WatchRow[]; initialSymbol: string; initialSize: number; initialBudget: number }) {
  const [symbol, setSymbol] = useState(initialSymbol);
  const [sizeText, setSizeText] = useState(String(initialSize));
  const [budgetText, setBudgetText] = useState(String(initialBudget));
  const [viewState, setView] = useState<ViewData | null>(null);
  const [viewErr, setViewErr] = useState<string | null>(null);
  const [quote, setQuote] = useState<RouteQuote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [requoteTick, setRequoteTick] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [filter, setFilter] = useState<"all" | "stock" | "crypto">("all");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState(0);
  const [tf, setTf] = useState<Timeframe>("h1");
  const [lineMode, setLineMode] = useState(false);
  // Simple view for people new to trading; Pro shows every number. Remembered in this browser.
  const [mode, setMode] = useState<"simple" | "pro">("simple");
  useEffect(() => { try { const v = localStorage.getItem("tokay.deskMode"); if (v === "pro" || v === "simple") setMode(v); } catch { /* storage unavailable */ } }, []);
  const chooseMode = (v: "simple" | "pro") => { setMode(v); try { localStorage.setItem("tokay.deskMode", v); } catch { /* storage unavailable */ } };
  const [fill, setFill] = useState<Fill | null>(null);
  const [studies, setStudies] = useState<Studies>({ ma: true, bb: false, rsi: true });
  const toggleStudy = (k: keyof Studies) => setStudies((x) => ({ ...x, [k]: !x[k] }));
  const [expanded, setExpanded] = useState(false);

  const size = Number(sizeText);
  const budget = Number(budgetText);
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  // Never render another market's data under this symbol, even for one frame after a switch.
  const view = viewState && viewState.market.symbol === symbol ? viewState : null;

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  // Keep the URL shareable without adding history entries.
  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("symbol", symbol);
    if (size > 0) u.searchParams.set("size", String(size));
    if (budget > 0) u.searchParams.set("budget", String(budget));
    window.history.replaceState(null, "", u.toString());
  }, [symbol, size, budget]);

  // Market data. A response for a market the user has already left is dropped.
  useEffect(() => {
    const ctrl = new AbortController();
    setView(null);
    setViewErr(null);
    setQuote(null);
    setQuoteErr(null);
    fetch(`/api/v1/desk/${symbol}`, { signal: ctrl.signal, cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        return d as ViewData;
      })
      .then((d) => {
        if (d.market.symbol === symbolRef.current) setView(d);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setViewErr(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [symbol]);

  const direction = view?.research?.direction ?? "none";
  const wantKey = size > 0 ? quoteKey(symbol, Math.round(size * 100) / 100, "long") : null;

  // Route quote for this exact symbol and size. Earlier requests are aborted, and
  // any response whose key differs from the current request is ignored.
  useEffect(() => {
    setQuote(null);
    setQuoting(false);
    if (!view || direction !== "long" || !wantKey || !(size > 0) || "error" in view.mint) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setQuoting(true);
      setQuoteErr(null);
      fetch(`/api/v1/desk/${symbol}/quote?size=${Math.round(size * 100) / 100}&refresh=${requoteTick ? 1 : 0}`, { signal: ctrl.signal, cache: "no-store" })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
          return d as RouteQuote;
        })
        .then((q) => {
          if (!ctrl.signal.aborted && q.key === wantKey) setQuote(q);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setQuoteErr(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setQuoting(false);
        });
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [view, direction, wantKey, symbol, size, requoteTick]);

  const mint = view && !("error" in view.mint) ? view.mint : null;
  const check: CheckResult | null = useMemo(() => {
    if (!view) return null;
    return tradeCheck({
      view: { symbol, direction, shared: view.shared, setup: view.research?.setup ?? null, reference: view.reference, researchAsOf: view.research?.as_of_unix ?? null },
      fairValue: view.fairValue ?? null,
      sizeUsd: size,
      budgetUsd: budget,
      quote,
      quoteError: quoteErr ?? (view && "error" in view.mint ? view.mint.error : null),
      mint,
      now,
    });
  }, [view, symbol, direction, size, budget, quote, quoteErr, mint, now]);

  const pick = useCallback((s: string) => {
    setSymbol(s);
    setTab(0);
  }, []);

  const shown = rows.filter((r) => (filter === "all" || r.kind === filter) && (r.symbol + r.name).toLowerCase().includes(search.toLowerCase()));
  const row = rows.find((r) => r.symbol === symbol);
  const setup = view?.research?.setup ?? null;
  const sealed = view?.sealed[0] ?? null;
  const n = check?.numbers ?? null;

  return (
    <div className={`tk-desk ${mode}`}>
      <div className="modebar">
        <div className="seg" role="group" aria-label="Desk view">
          <button className={mode === "simple" ? "on" : ""} aria-pressed={mode === "simple"} onClick={() => chooseMode("simple")}>Simple</button>
          <button className={mode === "pro" ? "on" : ""} aria-pressed={mode === "pro"} onClick={() => chooseMode("pro")}>Pro</button>
        </div>
        <div className="flow" aria-label="How the desk works">
          <span><b>1</b>CoinGecko evidence</span>
          <span><b>2</b>Your size and loss budget</span>
          <span><b>3</b>Verdict and the reason</span>
          <span><b>4</b>Verify the original Solana record</span>
        </div>
        {mode === "simple" && <p className="hint">Pick a market, enter what you want to spend and the most you can afford to lose. The verdict says whether the trade fits.</p>}
      </div>

      <div className="grid">
        {/* ---------------- watchlist ---------------- */}
        <aside className="panel watch" aria-label="Markets">
          <div className="pad">
            <h2>Markets</h2>
            <div className="search">
              <input aria-label="Search markets" placeholder="Search markets" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>

          </div>
          <div className="list">
            {shown.map((r) => (
              <button key={r.symbol} className={`row ${r.symbol === symbol ? "chosen" : ""}`} aria-current={r.symbol === symbol} onClick={() => pick(r.symbol)}>
                <TokenIcon symbol={r.symbol} src={r.logo} size={30} />
                <span>
                  <strong>{r.symbol}</strong>
                  <small className="sub">{r.name}</small>
                </span>
                <span className="num">
                  <strong title={r.symbol === symbol && view?.reference ? "Live CoinGecko price, same as the chart" : "Research reference price"}>
                    {r.symbol === symbol && view?.reference ? px(view.reference.usd) : r.price !== null ? px(r.price) : "—"}
                  </strong>
                  {(() => {
                    // The selected row follows the live check the header shows; others show their research snapshot.
                    const st = r.symbol === symbol && view ? view.shared.state : r.state;
                    const spot = r.direction === "long";
                    return (
                      <small className={`sub ${st === "ready" && spot ? "pos" : ""}`} title={r.direction === "short" ? "Short setups cannot be bought on spot; see the research" : undefined}>
                        {r.direction === "short" ? "short · perp only" : `${r.direction !== "none" ? `${r.direction} · ` : ""}${SHARED_TEXT[st]}`}
                      </small>
                    );
                  })()}
                </span>
              </button>
            ))}
          </div>
        </aside>

        <div className="stack">
          {/* ---------------- chart ---------------- */}
          <section className={`panel chartpanel ${expanded ? "expand" : ""}`} aria-label="Price chart">
            <div className="asset between">
              <div>
                <div className="flex">
                  <TokenIcon symbol={symbol} src={row?.logo} size={28} />
                  <h2>{symbol}</h2>
                  <span className="mut">{row?.name}{row?.kind === "stock" ? " · tokenized stock" : ""}</span>
                </div>
                <div className="price">
                  {view?.reference ? usd(view.reference.usd, view.reference.usd >= 1 ? 2 : 4) : "—"}{" "}
                  {view?.change24hPct != null && (
                    <span className={view.change24hPct >= 0 ? "pos" : "neg"}>{view.change24hPct >= 0 ? "+" : ""}{view.change24hPct.toFixed(2)}% 24h</span>
                  )}
                </div>
                {view?.reference && <small>CoinGecko price, updated {ago(Math.max(0, now - view.reference.time))}</small>}
              </div>
              <div style={{ textAlign: "right" }}>
                {view?.research ? (
                  <>
                    <span className={`tag ${direction === "long" ? "green" : direction === "short" ? "red" : ""}`}>Research: {direction === "none" ? "no setup" : direction.toUpperCase()}</span>{" "}
                    <span className={`tag ${SHARED_TAG[view.shared.state]}`}>{SHARED_TEXT[view.shared.state]}</span>
                  </>
                ) : (
                  <span className="tag">{viewErr ? "Unavailable" : "Loading…"}</span>
                )}
              </div>
            </div>
            {view?.stats && (
              <dl className="stats" aria-label={`CoinGecko market stats for ${symbol}`}>
                <div><dt>24h range</dt><dd>{view.stats.low24h != null && view.stats.high24h != null ? `${price(view.stats.low24h)} – ${price(view.stats.high24h)}` : "—"}</dd></div>
                <div><dt>24h volume</dt><dd>{view.stats.volume24h != null ? `$${compact(view.stats.volume24h)}` : "—"}</dd></div>
                <div><dt>{row?.kind === "stock" ? "Token market cap" : "Market cap"}</dt><dd>{view.stats.marketCap ? `$${compact(view.stats.marketCap)}` : "—"}</dd></div>
                <div><dt>7d</dt><dd className={pctClass(view.stats.change7dPct)}>{pct(view.stats.change7dPct)}</dd></div>
                <div><dt>30d</dt><dd className={pctClass(view.stats.change30dPct)}>{pct(view.stats.change30dPct)}</dd></div>
                <div><dt>From high</dt><dd className={pctClass(view.stats.athChangePct)}>{pct(view.stats.athChangePct)}</dd></div>
              </dl>
            )}
            <div className="toolbar">
              <div className="flex" role="group" aria-label="Timeframe">
                {(["h1", "h4", "d1", "w1"] as const).map((t) => (
                  <button key={t} className={tf === t ? "on" : ""} aria-pressed={tf === t} onClick={() => setTf(t)}>{{ h1: "1H", h4: "4H", d1: "1D", w1: "1W" }[t]}</button>
                ))}
              </div>
              <div className="flex pro-only" role="group" aria-label="Indicators">
                <button className={studies.ma ? "on" : ""} aria-pressed={studies.ma} onClick={() => toggleStudy("ma")} title="Moving averages, 20 and 50 periods">MA</button>
                <button className={studies.bb ? "on" : ""} aria-pressed={studies.bb} onClick={() => toggleStudy("bb")} title="Bollinger Bands, 20 periods, 2 standard deviations">BB</button>
                <button className={studies.rsi ? "on" : ""} aria-pressed={studies.rsi} onClick={() => toggleStudy("rsi")} title="Relative Strength Index, 14 periods">RSI</button>
              </div>
              <div className="flex pro-only">
                <button className={lineMode ? "" : "on"} aria-pressed={!lineMode} onClick={() => setLineMode(false)}>Candles</button>
                <button className={lineMode ? "on" : ""} aria-pressed={lineMode} onClick={() => setLineMode(true)}>Line</button>
                <button onClick={() => setExpanded((x) => !x)} aria-pressed={expanded}>{expanded ? "Close" : "Expand"}</button>
              </div>
            </div>
            <div className="chart">
              {view ? (
                <PriceChart candles={view.candles[tf]} tf={tf} line={lineMode} setup={setup} direction={direction} reference={view.reference?.usd ?? null} studies={mode === "simple" ? { ma: false, bb: false, rsi: false } : studies} />
              ) : (
                <div className="pad mut">{viewErr ? `Could not load ${symbol}: ${viewErr}` : "Loading CoinGecko history…"}</div>
              )}
            </div>
            <div className="quote mut">
              <span>OHLC by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a> ({tf === "h4" ? "hourly, grouped into 4 h" : tf === "w1" ? "daily, grouped into weeks" : tf === "h1" ? "hourly" : "daily"})</span>
              <span>5m and 15m candles need CoinGecko&apos;s Enterprise plan, so they are not shown</span>
              <span>Times in your timezone</span>
            </div>
          </section>

          {/* ---------------- evidence ---------------- */}
          <section className="panel evidence" aria-label="Evidence">
            <div className="tabs" role="tablist">
              {["Setup", "Costs", "Checks", "Sources and proof"].map((t, i) => (
                <button key={t} role="tab" aria-selected={tab === i} className={tab === i ? "active" : ""} onClick={() => setTab(i)}>{t}</button>
              ))}
            </div>
            <div className="pad">{view ? <Evidence tab={tab} view={view} check={check} quote={quote} now={now} /> : <p>Loading…</p>}</div>
          </section>
        </div>

        {/* ---------------- trade check ---------------- */}
        <aside className="panel pad ticket" aria-label="Trade check">
          <div className="between">
            <h2>Trade check</h2>
            <span className={`tag ${direction === "long" ? "green" : direction === "short" ? "red" : ""}`}>{direction === "long" ? "Long · Spot" : direction === "short" ? "Short · Hyperliquid" : "No setup"}</span>
          </div>
          <label htmlFor="size">Order size</label>
          <div className={`field ${size > 0 ? "" : "bad"}`}>
            $<input id="size" inputMode="decimal" type="number" min="1" step="any" value={sizeText} onChange={(e) => setSizeText(e.target.value)} aria-invalid={!(size > 0)} />
            <small>USDC</small>
          </div>
          <div className="presets" role="group" aria-label="Size presets">
            {[100, 500, 2500, 10000].map((v) => (
              <button key={v} className={size === v ? "sel" : ""} aria-pressed={size === v} onClick={() => setSizeText(String(v))}>{usd(v, 0)}</button>
            ))}
          </div>
          <label htmlFor="budget">Loss budget</label>
          <div className={`field ${budget > 0 ? "" : "bad"}`}>
            $<input id="budget" inputMode="decimal" type="number" min="1" step="any" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} aria-invalid={!(budget > 0)} />
            <small>USD</small>
          </div>
          <hr />
          <div className="detail"><span>Reference (CoinGecko)</span><b>{view?.reference ? usd(view.reference.usd, view.reference.usd >= 1 ? 2 : 4) : "—"}</b></div>
          {view?.fairValue && view.reference && (() => {
            const prem = (view.reference.usd / view.fairValue.usd - 1) * 100;
            return (
              <div className="detail" title={`Median price of the perps that track the share: ${view.fairValue.venues.join(", ")} (CoinGecko /derivatives)`}>
                <span>Fair value (perps)</span>
                <b>{usd(view.fairValue.usd, 2)} <small className={Math.abs(prem) > 0.5 ? (prem > 0 ? "neg" : "pos") : "mut"}>{prem >= 0 ? "+" : ""}{prem.toFixed(2)}%</small></b>
              </div>
            );
          })()}
          <div className="detail"><span>Entry band (research)</span><b>{setup ? `${px(setup.entry_low)}–${px(setup.entry_high)}` : "—"}</b></div>
          <div className="detail"><span>Stop (research)</span><b className="neg">{setup ? px(setup.stop_loss) : "—"}</b></div>
          <div className="detail"><span>{setup?.targets[0]?.label ?? "Target"} (research)</span><b className="pos">{setup?.targets[0] ? px(setup.targets[0].price) : "—"}</b></div>
          <div className="detail pro-only"><span>Buy price, all costs<i>quote</i></span><b>{n ? usd(n.buyPrice, n.buyPrice >= 1 ? 4 : 6) : "—"}</b></div>
          <div className="detail pro-only"><span>Quantity<i>quote</i></span><b>{n ? n.quantity.toFixed(6) : "—"}</b></div>
          <div className="detail pro-only">
            <span>Quote age</span>
            <b className={quote && now - quote.fetchedAt > 30 ? "neg" : ""}>
              {quote ? `${Math.max(0, now - quote.fetchedAt)}s · limit 30s` : quoting ? "quoting…" : "no quote"}
            </b>
          </div>
          <hr />
          <div className="detail"><span>Loss at stop<i>modeled</i></span><b className="neg">{n ? `−${usd(n.lossAtStop)}` : "—"}</b></div>
          <div className="detail"><span>Gain at {n?.target.label ?? "target"}<i>modeled</i></span><b className={n && n.target.gain < 0 ? "neg" : "pos"}>{n ? `${n.target.gain < 0 ? "−" : "+"}${usd(Math.abs(n.target.gain))}` : "—"}</b></div>
          <div className="detail"><span>Net reward / risk</span><b>{n ? `${n.target.netRR.toFixed(2)}×` : "—"}</b></div>

          {check && <Verdict check={check} size={size} budget={budget} quoting={quoting} />}
          {view && direction === "long" && check && view.research?.setup && view.research.setup.expires_unix > now && (
            <SizeCurve key={[symbol, size, budget, requoteTick].join(":")} input={{
              view: { symbol, direction, shared: view.shared, setup: view.research?.setup ?? null, reference: view.reference, researchAsOf: view.research?.as_of_unix ?? null },
              fairValue: view.fairValue, sizeUsd: size, budgetUsd: budget, quote, mint, now
            }} check={check} onSelect={(v) => { setSizeText(String(v)); setRequoteTick((x) => x + 1); }} />
          )}
          {direction === "long" && <ExecutePanel key={[symbol, size, budget, requoteTick].join(":")} symbol={symbol} size={size} budget={budget} check={check} onFilled={setFill} />}
          {fill && fill.symbol === symbol && <BracketPanel fill={fill} />}
          {direction === "short" && <PerpPanel key={symbol} symbol={symbol} size={size} budget={budget} />}
          {check && !n && (
            <Link className="secondary example-link" href="/desk/example">No live numbers for this market right now. See the sizing math on a fixed educational example →</Link>
          )}

          {sealed ? (
            <Link className="primary" href={`/call/${sealed.agentId}/${sealed.seq}`}>Verify the original Solana record →</Link>
          ) : (
            <Link className="primary" href={`/research/${symbol}`}>Read the full research →</Link>
          )}
          <button className="secondary" onClick={() => setRequoteTick((x) => x + 1)} disabled={quoting || direction !== "long" || !(size > 0)}>
            {quoting ? "Quoting…" : "Requote now"}
          </button>
          <div className="whatif">
            <b>Your what-if, not a sealed record.</b> Size, budget, quotes and the verdict above are computed for you now. The sealed record holds only the research snapshot hash, the direction, the CoinGecko entry price and the horizon.
          </div>
          <p className="note">Tokay never holds keys or funds: any trade is built and checked here and signed by your own wallet.<br />Exits are modeled from a live sell quote. Gaps can skip the stop.</p>
          <p className="note"><Link className="underline" href="/desk/example">How sizing works, on a fixed educational example →</Link></p>
        </aside>
      </div>
    </div>
  );
}

function Evidence({ tab, view, check, quote, now }: { tab: number; view: ViewData; check: CheckResult | null; quote: RouteQuote | null; now: number }) {
  const r = view.research;
  const s = r?.setup ?? null;
  const n = check?.numbers ?? null;
  if (tab === 0)
    return r ? (
      <div>
        <div className="between">
          <h3>Setup from shared research</h3>
          <small>as of {et(r.as_of_unix)}</small>
        </div>
        <p style={{ marginTop: 8 }}>{r.summary}</p>
        {s ? (
          <>
            <div className="facts">
              <div><small>Entry band</small><b>{px(s.entry_low)}–{px(s.entry_high)}</b></div>
              <div><small>Stop</small><b className="neg">{px(s.stop_loss)}</b></div>
              <div><small>Targets</small><b className="pos">{s.targets.map((t) => `${t.label ?? ""} ${px(t.price)}`).join(" · ")}</b></div>
            </div>
            <ul className="plain">
              <li><b>Trigger:</b> {s.trigger}</li>
              <li><b>Invalidation:</b> {s.invalidation}</li>
              <li><b>Expires:</b> {et(s.expires_unix)}</li>
            </ul>
          </>
        ) : (
          <p style={{ marginTop: 8 }}>No setup qualified. {r.reasons[r.reasons.length - 1]}</p>
        )}
        <p style={{ marginTop: 10, fontSize: 12 }}>
          Shared state: <b>{SHARED_TEXT[view.shared.state]}</b>. {view.shared.blockers.map((b) => b.reason).join(" ")}
        </p>
      </div>
    ) : (
      <p>Research is not available for this market right now.</p>
    );

  if (tab === 1)
    return (
      <div>
        <h3>Where each cost number comes from</h3>
        {quote && n ? (
          <ul className="plain">
            <li><b>Entry, actual quote:</b> {usd(quote.buy.usdcIn)} USDC buys {n.quantity.toFixed(6)} {view.market.symbol} at {usd(n.buyPrice, 4)}, {n.entryCostPct >= 0 ? "+" : ""}{n.entryCostPct.toFixed(3)}% vs CoinGecko. Route fees and price impact are inside this price; nothing is added on top.</li>
            <li><b>Exit, modeled:</b> selling the same quantity now quotes {n.exitCostPct.toFixed(3)}% below CoinGecko. That rate is applied at the stop and at each target. A real exit at those prices can cost more.</li>
            <li><b>Reported fee:</b> Jupiter reports {quote.buy.feeBps ?? "no"} bp on entry and {quote.sell?.feeBps ?? "no"} bp on exit, already included above (shown here only for reference).</li>
            <li><b>Source:</b> {quote.source}, router {quote.buy.router ?? "unknown"}{quote.buy.router === "jupiterz" ? " (market-maker RFQ quote: the rate can be the same across sizes)" : ""}, fetched {ago(Math.max(0, now - quote.fetchedAt))}. Quotes older than 30 s are not used.</li>
            {view.market.kind === "stock" && check && <li><b>Price basis:</b> amounts converted with the token&apos;s on-chain Token-2022 scaled-UI multiplier ({!("error" in view.mint) ? view.mint.multiplier : "?"}), checked against CoinGecko within 1%.</li>}
          </ul>
        ) : (
          <p style={{ marginTop: 8 }}>No quote in use. {check?.blockers.filter((b) => b.code !== "research").map((b) => b.reason).join(" ")}</p>
        )}
        {n && n.allTargets.length > 1 && (
          <p style={{ marginTop: 10, fontSize: 12 }}>
            Further targets, for reference only: {n.allTargets.slice(1).map((t) => `${t.label} ${px(t.price)} → ${t.gain >= 0 ? "+" : "−"}${usd(Math.abs(t.gain))} (${t.netRR.toFixed(2)}R)`).join("; ")}. They never qualify the nearest target.
          </p>
        )}
      </div>
    );

  if (tab === 2)
    return (
      <div>
        <h3>Shared rules check (research)</h3>
        <ul className="plain">
          {(r?.findings ?? []).map((f, i) => (
            <li key={i}><span className={`tag ${f.status === "pass" ? "green" : f.status === "warn" ? "amber" : "red"}`}>{f.status}</span> <b>{f.check}:</b> {f.detail}</li>
          ))}
          {(r?.rejected_targets ?? []).map((t) => (
            <li key={t.label}><span className="tag red">rejected</span> <b>{t.label} {px(t.price)}</b> ({t.basis}): {t.reason}</li>
          ))}
        </ul>
        <h3 style={{ marginTop: 16 }}>Your checks (this size and budget)</h3>
        <ul className="plain">
          {check?.state === "fits_budget" ? <li><span className="tag green">pass</span> Every check passed.</li> : check?.blockers.map((b, i) => (
            <li key={i}><span className={`tag ${b.state === "wait" ? "amber" : b.state === "skip" ? "red" : ""}`}>{STATE_TEXT[b.state]}</span> {b.reason}</li>
          ))}
        </ul>
      </div>
    );

  return (
    <div>
      <h3>Data sources</h3>
      <ul className="plain src">
        {view.candles.sources.map((x) => <li key={x.endpoint}>CoinGecko GET {x.endpoint} · {x.points} points · fetched {ago(Math.max(0, now - x.fetchedAt))}</li>)}
        {view.stats && <li>CoinGecko GET {view.stats.endpoint} (24h range, volume, market cap, 7d, 30d, from high) · fetched {ago(Math.max(0, now - view.stats.fetchedAt))}</li>}
        {!("error" in view.mint) ? (
          <li>Solana mainnet mint {view.mint.mint} · {view.mint.program} · {view.mint.decimals} decimals · UI multiplier {view.mint.multiplier}{view.mint.ok ? "" : ` · blocked: ${view.mint.reasons.join(" ")}`}</li>
        ) : (
          <li>Mint not verified: {view.mint.error}</li>
        )}
        {quote && <li>{quote.source}</li>}
      </ul>
      <h3 style={{ marginTop: 16 }}>Sealed on Solana</h3>
      {view.sealed.length ? (
        <ul className="plain">
          {view.sealed.slice(0, 5).map((c) => (
            <li key={`${c.agentId}-${c.seq}`}>
              <Link className="underline" href={`/call/${c.agentId}/${c.seq}`}>Call #{c.seq}</Link> (<Link className="underline" href={`/replay/${c.agentId}/${c.seq}`}>replay</Link>): {c.direction.toUpperCase()} at {usd(c.entryPrice)}, sealed {et(c.committedAt)}, {c.status === 0 ? `open until ${et(c.horizonAt)}` : "settled"}. Snapshot <span className="src">{c.snapshotSha256.slice(0, 16)}…</span>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ marginTop: 8 }}>The research desk has not sealed a setup on {view.market.symbol}. It seals Ready setups only.</p>
      )}
      <p style={{ marginTop: 10, fontSize: 12 }}>A sealed call is scored at its horizon from CoinGecko&apos;s price (a directional expiry score). It does not record whether the stop or target was touched first.</p>
    </div>
  );
}


/** Primary state first: one clear reason and one next step. Every other check is one tap away. */
const RANK: Record<string, number> = { invalid: 4, skip: 3, unavailable: 2, wait: 1 };
function Verdict({ check, size, budget, quoting }: { check: CheckResult; size: number; budget: number; quoting: boolean }) {
  const n = check.numbers;
  if (check.state === "fits_budget")
    return (
      <div className="check fits_budget" role="status" aria-live="polite">
        <h3>Fits budget</h3>
        <p className="reason">At {usd(size, 0)} the modeled loss at the stop ({n ? usd(n.lossAtStop) : "—"}) is within your {usd(budget)} budget, and {n?.target.label} pays at least 1.5R after quoted costs.</p>
        <p className="next"><b>Next step:</b> verify the original Solana record below, then decide. Nothing here places an order.</p>
      </div>
    );
  const sorted = [...check.blockers].sort((a, b) => (RANK[b.state] ?? 0) - (RANK[a.state] ?? 0));
  const primary = sorted[0];
  const rest = sorted.slice(1);
  const next = primary?.fix ?? (primary?.state === "wait" ? "Check back when the reason above has changed." : primary?.state === "unavailable" ? "Pick another market, or check back later." : "Pick another market.");
  return (
    <div className={`check ${check.state}`} role="status" aria-live="polite">
      <h3>{STATE_TEXT[check.state]}{quoting ? " · quoting…" : ""}</h3>
      {primary && <p className="reason">{primary.reason}</p>}
      <p className="next"><b>Next step:</b> {next}</p>
      {rest.length > 0 && (
        <details>
          <summary>{rest.length === 1 ? "1 more check also applies" : `${rest.length} more checks also apply`}</summary>
          <ul>
            {rest.map((b, i) => (
              <li key={i}>
                <span className="st">{STATE_TEXT[b.state]}</span> {b.reason}
                {b.fix && <span className="fix">To change it: {b.fix}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

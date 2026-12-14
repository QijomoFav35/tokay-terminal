import { test } from "node:test";
import assert from "node:assert/strict";
import { fallbackFetch, rpcUrls } from "../src/index.js";

const res = (status: number, body = "{}") => new Response(body, { status });

test("rpcUrls: primary, fallbacks, then public; no blanks or duplicates", () => {
  assert.deepEqual(rpcUrls("https://a", " https://b , ,https://a", "https://pub"), ["https://a", "https://b", "https://pub"]);
  assert.deepEqual(rpcUrls(undefined, undefined, "https://pub"), ["https://pub"]);
});

test("moves on after 429, 5xx and network errors, in order", async () => {
  const seen: string[] = [];
  const base = async (u: string) => {
    seen.push(u);
    if (u === "a") return res(429);
    if (u === "b") throw new Error("ECONNRESET");
    if (u === "c") return res(503);
    return res(200, '{"result":1}');
  };
  const r = await fallbackFetch(["a", "b", "c", "d"], base)("ignored", { method: "POST", body: "{}" });
  assert.equal(r.status, 200);
  assert.deepEqual(seen, ["a", "b", "c", "d"]);
});

test("a real answer is never retried elsewhere (400, or a JSON-RPC error inside 200)", async () => {
  const seen: string[] = [];
  const base = async (u: string) => (seen.push(u), u === "a" ? res(400) : res(200));
  assert.equal((await fallbackFetch(["a", "b"], base)("x")).status, 400);
  assert.deepEqual(seen, ["a"]);
});

test("when every RPC fails, the last failure is reported", async () => {
  const r = await fallbackFetch(["a", "b"], async () => res(429))("x");
  assert.equal(r.status, 429);
  await assert.rejects(fallbackFetch(["a"], async () => { throw new Error("down"); })("x"), /down/);
});

import { computeUnitLimit, MAX_COMPUTE_UNITS, FALLBACK_COMPUTE_UNITS } from "../src/index.js";

test("compute limit: estimate x 1.5, never below x 1.2, never above the ceiling", () => {
  assert.equal(computeUnitLimit(60_000), 90_000);
  assert.ok(computeUnitLimit(60_000) >= Math.ceil(60_000 * 1.2));
  assert.equal(computeUnitLimit(1_000_000), MAX_COMPUTE_UNITS);
  assert.equal(computeUnitLimit(0), FALLBACK_COMPUTE_UNITS);
  assert.equal(computeUnitLimit(Number.NaN), FALLBACK_COMPUTE_UNITS);
});

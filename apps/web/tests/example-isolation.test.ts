import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = new URL("../src", import.meta.url).pathname;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

test("only the educational example page may use the example module", () => {
  const offenders = files(SRC)
    .filter((f) => /sizing-example|sizingExample|educational_example/.test(readFileSync(f, "utf8")))
    .map((f) => relative(SRC, f))
    .filter((f) => !f.startsWith("app/desk/example/"));
  assert.deepEqual(offenders, []);
});

test("no API route, live desk, proof, arena or ranking code mentions the example", () => {
  const live = files(SRC).filter((f) => /app\/api\/|lib\/|app\/call\/|app\/arena|app\/leaderboard|app\/agent\/|app\/desk\/(DeskClient|PriceChart|page)/.test(relative(SRC, f)));
  assert.ok(live.length > 20, "scan found too few files to be meaningful");
  for (const f of live) assert.ok(!/sizing-example|educational_example/.test(readFileSync(f, "utf8")), relative(SRC, f));
});

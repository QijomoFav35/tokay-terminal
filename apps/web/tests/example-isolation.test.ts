import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath gives a real path on Windows too ("C:\\..." rather than "/C:/...")
const SRC = fileURLToPath(new URL("../src", import.meta.url));
/** Relative path with forward slashes on every platform, so the patterns below match on Windows. */
const rel = (f: string) => relative(SRC, f).split(sep).join("/");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

test("only the educational example page may use the example module", () => {
  const offenders = files(SRC)
    .filter((f) => /sizing-example|sizingExample|educational_example/.test(readFileSync(f, "utf8")))
    .map(rel)
    .filter((f) => !f.startsWith("app/desk/example/"));
  assert.deepEqual(offenders, []);
});

test("no API route, live desk, proof, arena or ranking code mentions the example", () => {
  const live = files(SRC).filter((f) => /app\/api\/|lib\/|app\/call\/|app\/arena|app\/leaderboard|app\/agent\/|app\/replay\/|app\/markets\/|app\/desk\/(DeskClient|PriceChart|page)/.test(rel(f)));
  assert.ok(live.length > 20, "scan found too few files to be meaningful");
  for (const f of live) assert.ok(!/sizing-example|educational_example/.test(readFileSync(f, "utf8")), rel(f));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBacktestStore, putVerified, sha256Hex, type BacktestStore, type HashedBacktest } from "../src/index.js";

const snap = (body: string): HashedBacktest => ({ json: body, sha256: sha256Hex(body) }) as HashedBacktest;

async function tempDir() {
  return mkdtemp(join(tmpdir(), "tokay-store-"));
}

test("survives a process restart: a new store instance on the same disk reads the exact bytes", async () => {
  const dir = await tempDir();
  const s = snap('{"a":1,"b":"two"}');
  await putVerified(new FileBacktestStore(dir), s);
  const fresh = new FileBacktestStore(dir); // simulates a restarted server
  assert.equal(await fresh.get(s.sha256), s.json);
  await rm(dir, { recursive: true });
});

test("an empty disk (no persistent volume) returns null, never invented bytes", async () => {
  const dir = await tempDir();
  const s = snap('{"x":1}');
  await new FileBacktestStore(join(dir, "old")).put(s);
  assert.equal(await new FileBacktestStore(join(dir, "new")).get(s.sha256), null);
  await rm(dir, { recursive: true });
});

test("refuses bytes that do not match the hash", async () => {
  const dir = await tempDir();
  await assert.rejects(new FileBacktestStore(dir).put({ json: '{"a":1}', sha256: "0".repeat(64) } as HashedBacktest));
  await rm(dir, { recursive: true });
});

test("a tampered or truncated file reads as missing", async () => {
  const dir = await tempDir();
  const s = snap('{"levels":[1,2,3]}');
  const st = new FileBacktestStore(dir);
  await st.put(s);
  await writeFile(join(dir, `${s.sha256}.json`), '{"levels":[1,2', "utf8");
  assert.equal(await st.get(s.sha256), null);
  await rm(dir, { recursive: true });
});

test("writes are atomic: no temp files left behind, final file is complete", async () => {
  const dir = await tempDir();
  const st = new FileBacktestStore(dir);
  for (let i = 0; i < 20; i++) await st.put(snap(JSON.stringify({ i, pad: "x".repeat(5000) })));
  const names = await readdir(dir);
  assert.equal(names.length, 20);
  assert.ok(names.every((n) => /^[0-9a-f]{64}\.json$/.test(n)));
  for (const n of names) assert.equal(sha256Hex(await readFile(join(dir, n), "utf8")), n.slice(0, 64));
  await rm(dir, { recursive: true });
});

test("putVerified throws when the store loses the write, so nothing gets sealed", async () => {
  const lossy: BacktestStore = { put: async () => undefined, get: async () => null };
  await assert.rejects(putVerified(lossy, snap('{"a":1}')), /did not read back/);
});

test("putVerified throws when the store returns different bytes", async () => {
  const wrong: BacktestStore = { put: async () => undefined, get: async () => '{"a":2}' };
  await assert.rejects(putVerified(wrong, snap('{"a":1}')), /did not read back/);
});

import { LayeredBacktestStore } from "../src/index.js";

test("layered store: archive bytes are served when the primary disk is empty, and never written", async () => {
  const arch = await tempDir(), prim = await tempDir();
  const s = snap('{"sealed":"original"}');
  await new FileBacktestStore(arch).put(s);
  const before = await readdir(arch);
  const st = new LayeredBacktestStore(new FileBacktestStore(prim), [new FileBacktestStore(arch)]);
  assert.equal(await st.get(s.sha256), s.json);
  await st.put(s); // already archived: no write anywhere
  assert.deepEqual(await readdir(arch), before);
  assert.deepEqual(await readdir(prim), []);
  const n = snap('{"new":1}');
  await putVerified(st, n);
  assert.deepEqual(await readdir(prim), [`${n.sha256}.json`]);
  assert.deepEqual(await readdir(arch), before);
  await rm(arch, { recursive: true }); await rm(prim, { recursive: true });
});

test("layered store: a tampered archive file reads as missing, never as the original", async () => {
  const arch = await tempDir();
  const s = snap('{"sealed":"original"}');
  await new FileBacktestStore(arch).put(s);
  await writeFile(join(arch, `${s.sha256}.json`), '{"sealed":"edited"}', "utf8");
  const st = new LayeredBacktestStore(new FileBacktestStore(await tempDir()), [new FileBacktestStore(arch)]);
  assert.equal(await st.get(s.sha256), null);
});

test("never overwrites conflicting bytes stored under the same name", async () => {
  const dir = await tempDir();
  const s = snap('{"sealed":"original"}');
  await writeFile(join(dir, `${s.sha256}.json`), '{"sealed":"something else"}', "utf8");
  await assert.rejects(new FileBacktestStore(dir).put(s), /Conflicting bytes/);
  assert.equal(await readFile(join(dir, `${s.sha256}.json`), "utf8"), '{"sealed":"something else"}');
  await rm(dir, { recursive: true });
});

/**
 * Snapshot storage, addressed by SHA-256. The store only ever writes the exact
 * canonical bytes whose hash goes on-chain, and refuses mismatches.
 *
 * Durability rules for the file store:
 * - writes go to a temporary file, are flushed to disk, then renamed into place,
 *   so a crash never leaves a half-written snapshot under its final name;
 * - an existing snapshot is never overwritten (it is content-addressed: the same
 *   name can only ever hold the same bytes);
 * - every read re-hashes the bytes and returns null on any mismatch.
 *
 * Point DATA_DIR at a persistent disk (for example /var/data on Render). A
 * directory inside the app checkout is lost on every redeploy or restart.
 */
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { sha256Hex } from "./canonical.js";
import type { HashedBacktest } from "./engine.js";

export interface BacktestStore {
  put(b: HashedBacktest): Promise<void>;
  get(sha256: string): Promise<string | null>;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Writes `data` to `path` atomically: temp file, fsync, rename, fsync the directory. */
export async function atomicWrite(dir: string, name: string, data: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`);
  const fh = await open(tmp, "wx");
  try {
    await fh.writeFile(data, "utf8");
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, join(dir, name));
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  try {
    const d = await open(dir, "r");
    await d.sync().catch(() => undefined);
    await d.close();
  } catch {
    /* directory fsync is best-effort (not supported on every platform) */
  }
}

export class FileBacktestStore implements BacktestStore {
  constructor(readonly dir: string) {}

  async put(b: HashedBacktest): Promise<void> {
    if (!HEX64.test(b.sha256) || sha256Hex(b.json) !== b.sha256) throw new Error("Snapshot JSON does not match its hash");
    if ((await this.get(b.sha256)) !== null) return; // already stored, and verified identical by its hash
    // A file under this name whose bytes do not hash to it is a conflict: never overwrite it.
    try {
      await readFile(join(this.dir, `${b.sha256}.json`));
      throw new Error(`Conflicting bytes already stored under ${b.sha256.slice(0, 12)}; refusing to overwrite`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    await atomicWrite(this.dir, `${b.sha256}.json`, b.json);
  }

  async get(sha256: string): Promise<string | null> {
    if (!HEX64.test(sha256)) return null;
    try {
      const json = await readFile(join(this.dir, `${sha256}.json`), "utf8");
      return sha256Hex(json) === sha256 ? json : null;
    } catch {
      return null;
    }
  }
}

export class MemoryBacktestStore implements BacktestStore {
  private m = new Map<string, string>();
  async put(b: HashedBacktest) {
    if (sha256Hex(b.json) !== b.sha256) throw new Error("Snapshot JSON does not match its hash");
    this.m.set(b.sha256, b.json);
  }
  async get(sha256: string) {
    return this.m.get(sha256) ?? null;
  }
}

/**
 * Stores the bytes, then reads them back through a fresh read and checks the
 * hash. Callers that are about to commit a hash on-chain must use this and
 * refuse to commit when it throws: a hash whose bytes are not durably stored
 * is a receipt nobody can check.
 */
export async function putVerified(store: BacktestStore, b: HashedBacktest): Promise<void> {
  await store.put(b);
  const back = await store.get(b.sha256);
  if (back === null || back !== b.json) throw new Error(`Snapshot ${b.sha256.slice(0, 12)} did not read back intact; not sealing`);
}

/**
 * Writes go to the primary store only; reads try the primary, then each
 * read-only archive. Every layer re-hashes on read, so an archive can never
 * substitute different bytes, and nothing in an archive is ever written or
 * overwritten. Used to ship verified original snapshots with the app, so
 * they survive restarts even on a host without a persistent disk.
 */
export class LayeredBacktestStore implements BacktestStore {
  constructor(readonly primary: BacktestStore, readonly archives: BacktestStore[]) {}
  async put(b: HashedBacktest): Promise<void> {
    for (const a of this.archives) if ((await a.get(b.sha256)) !== null) return; // same hash, same bytes: already preserved
    await this.primary.put(b);
  }
  async get(sha256: string): Promise<string | null> {
    const p = await this.primary.get(sha256);
    if (p !== null) return p;
    for (const a of this.archives) {
      const v = await a.get(sha256);
      if (v !== null) return v;
    }
    return null;
  }
}

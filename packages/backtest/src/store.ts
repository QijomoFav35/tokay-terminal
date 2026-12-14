/**
 * Backtest JSON storage, addressed by SHA-256. The store only ever writes the
 * exact canonical bytes whose hash goes on-chain, and refuses mismatches.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex } from "./canonical.js";
import type { HashedBacktest } from "./engine.js";

export interface BacktestStore {
  put(b: HashedBacktest): Promise<void>;
  get(sha256: string): Promise<string | null>;
}

const HEX64 = /^[0-9a-f]{64}$/;

export class FileBacktestStore implements BacktestStore {
  constructor(private dir: string) {}
  async put(b: HashedBacktest): Promise<void> {
    if (sha256Hex(b.json) !== b.sha256) throw new Error("Backtest JSON does not match its hash");
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${b.sha256}.json`), b.json, "utf8");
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
    if (sha256Hex(b.json) !== b.sha256) throw new Error("Backtest JSON does not match its hash");
    this.m.set(b.sha256, b.json);
  }
  async get(sha256: string) {
    return this.m.get(sha256) ?? null;
  }
}

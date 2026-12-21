import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import type { AnswerStore } from "./types.ts";


/** What one file holds: the key, so a clash of hashes is no answer, and when it was kept. */
interface Kept {
  version: 1;
  key: string;
  savedAt: number;
  data: unknown;
}

/**
 * Keeps each answer as a file of its own in `dir`, named by a hash of its key, readable only
 * by its owner. A file is written beside its place and renamed into it, so a crash leaves the
 * old answer or the new one. The folder is trimmed as it is written: files older than `maxAge`
 * go, then the oldest until it holds no more than `maxBytes`.
 */
export class DiskAnswerStore implements AnswerStore {
  private dir: string;
  private maxAge: number;
  private maxBytes: number;
  private now: () => number;
  private writes = 0;
  private trimming: Promise<void> | null = null;

  constructor({
    dir,
    maxAge = 30 * 24 * 3600 * 1000,
    maxBytes = 64 * 1024 * 1024,
    now = Date.now,
  }: { dir: string; maxAge?: number; maxBytes?: number; now?: () => number }) {
    this.dir = dir;
    this.maxAge = maxAge;
    this.maxBytes = maxBytes;
    this.now = now;
  }

  private fileOf(key: string) {
    return path.join(this.dir, `${createHash("sha256").update(key).digest("hex")}.json`);
  }

  async get(key: string, maxAge: number | ((data: unknown) => number)): Promise<unknown> {
    try {
      const kept = JSON.parse(await fs.readFile(this.fileOf(key), "utf8")) as Partial<Kept>;
      if (kept?.version !== 1 || kept.key !== key || typeof kept.savedAt !== "number") return undefined;
      const age = this.now() - kept.savedAt;
      const limit = typeof maxAge === "function" ? maxAge(kept.data) : maxAge;
      return age >= 0 && age < Math.min(limit, this.maxAge) ? kept.data : undefined;
    } catch {
      return undefined;
    }
  }

  async set(key: string, data: unknown): Promise<void> {
    const file = this.fileOf(key);
    const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const body: Kept = { version: 1, key, savedAt: this.now(), data };
      await fs.writeFile(temporary, JSON.stringify(body), { mode: 0o600, flag: "wx" });
      await fs.rename(temporary, file);
    } catch {
      await fs.rm(temporary, { force: true }).catch(() => {});
      return;
    }
    // The first write of a run trims the folder, and every hundredth after it.
    if (this.writes++ % 100 === 0) await this.trim();
  }

  /** Removes answers past their age, then the oldest until the folder is within its size. */
  trim(): Promise<void> {
    this.trimming ??= this.trimNow().finally(() => (this.trimming = null));
    return this.trimming;
  }

  private async trimNow() {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return;
    }
    const files: { file: string; size: number; at: number }[] = [];
    for (const name of names) {
      // Only what this store writes is ever removed.
      if (!/^[0-9a-f]{64}\.json(?:\.[0-9a-f]{12}\.tmp)?$/.test(name)) continue;
      const file = path.join(this.dir, name);
      try {
        const stat = await fs.stat(file);
        if (stat.isFile()) files.push({ file, size: stat.size, at: stat.mtimeMs });
      } catch {
        // Gone already.
      }
    }
    files.sort((a, b) => a.at - b.at);
    let total = files.reduce((sum, item) => sum + item.size, 0);
    for (const item of files) {
      const old = this.now() - item.at >= this.maxAge;
      if (!old && total <= this.maxBytes) break;
      await fs.rm(item.file, { force: true }).catch(() => {});
      total -= item.size;
    }
  }
}

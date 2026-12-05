import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { readSavedQueue, summarise } from "../core/savedQueue.ts";
import type { SavedQueue, SavedQueueSummary } from "../core/savedQueue.ts";
import type { Session } from "../core/session.ts";
import { writeAtomically, writeAtomicallyNow } from "./settingsFile.ts";

/** The queue's saved choices, in the user data folder. */
export const QUEUE_FILE = "queue.json";
/** Where a saved queue that could not be read is kept, beside it. */
export const UNREADABLE_QUEUE = "queue-unreadable.json";

export type ReadQueue = {
  saved?: SavedQueue;
  /** Why a saved queue could not be read. Absent when there was none. */
  problem?: Error;
  /** The unusable file was moved aside as `queue-unreadable.json`. */
  kept?: boolean;
};

/**
 * Reads the saved queue. A missing file is no saved queue, quietly. One that cannot be read or
 * used is moved aside as `queue-unreadable.json`, so the next save does not destroy it, and the
 * problem is returned to be said.
 */
export async function readQueue(file: string): Promise<ReadQueue> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    return { problem: asError(error) };
  }
  try {
    return { saved: readSavedQueue(JSON.parse(text)) };
  } catch (error) {
    try {
      await fs.rename(file, path.join(path.dirname(file), UNREADABLE_QUEUE));
      return { problem: asError(error), kept: true };
    } catch {
      return { problem: asError(error) };
    }
  }
}

/**
 * Keeps the saved queue in step with the session. A queue saved by the last run is offered to
 * be restored, and is left alone until the person restores it or starts a new queue by adding
 * files: only then does saving begin, so opening the app and closing it again loses nothing.
 * From then on every change is written soon after it settles, an empty queue removes the file,
 * and whatever is still waiting is written as the app quits.
 */
export class QueueSaver {
  private file: string;
  private session: Pick<Session, "saved" | "empty">;
  private onError: (error: unknown) => void;
  private now: () => Date;
  private delay: number;
  private longest: number;
  /** The queue saved by the last run, until it is restored or replaced. */
  private offered: SavedQueue | null;
  private armed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the first change still unsaved was made. */
  private since = 0;
  /** What is on disk, without its time, so an unchanged queue is not written again. */
  private written: string | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(options: {
    file: string;
    session: Pick<Session, "saved" | "empty">;
    /** The queue the last run saved, if one could be read. */
    offered?: SavedQueue;
    onError?: (error: unknown) => void;
    now?: () => Date;
    /** How long after the last change the queue is written. Default 1 s. */
    delay?: number;
    /** How long a stream of changes, such as lookups, may hold a write back. Default 5 s. */
    longest?: number;
  }) {
    this.file = options.file;
    this.session = options.session;
    this.offered = options.offered ?? null;
    this.onError = options.onError ?? (() => {});
    this.now = options.now ?? (() => new Date());
    this.delay = options.delay ?? 1000;
    this.longest = options.longest ?? 5000;
  }

  /** What the window is told about the queue on offer, while there is one. */
  offer(): SavedQueueSummary | null {
    return this.offered && summarise(this.offered);
  }

  /** Hands over the queue on offer, once: saving takes over from here. */
  take(): SavedQueue | null {
    const offered = this.offered;
    this.arm();
    return offered;
  }

  /** Told of every change to the queue. Saving begins once the queue first holds a file. */
  changed() {
    if (!this.armed) {
      if (this.session.empty) return;
      this.arm();
    }
    const now = Date.now();
    if (this.timer === undefined) this.since = now;
    clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(this.delay, this.since + this.longest - now));
    this.timer = setTimeout(() => void this.flush(), wait);
  }

  private arm() {
    this.offered = null;
    this.armed = true;
  }

  /** The queue as it would be written, or null for an empty one. */
  private snapshot(): string | null {
    if (this.session.empty) return null;
    return JSON.stringify(this.session.saved());
  }

  private withTime(snapshot: string) {
    const saved = JSON.parse(snapshot) as object;
    return JSON.stringify({ ...saved, savedAt: this.now().toISOString() });
  }

  /** Writes what is waiting now. Writes run one at a time, in order. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.armed) return this.writing;
    this.writing = this.writing.then(async () => {
      try {
        const snapshot = this.snapshot();
        if (snapshot === this.written) return;
        if (snapshot === null) await fs.rm(this.file, { force: true });
        else await writeAtomically(this.file, this.withTime(snapshot));
        this.written = snapshot;
      } catch (error) {
        this.onError(error);
      }
    });
    return this.writing;
  }

  /** As the app quits: writes what is still waiting, at once. */
  flushNow() {
    if (this.timer === undefined || !this.armed) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      const snapshot = this.snapshot();
      if (snapshot === this.written) return;
      if (snapshot === null) fsSync.rmSync(this.file, { force: true });
      else writeAtomicallyNow(this.file, this.withTime(snapshot));
      this.written = snapshot;
    } catch (error) {
      this.onError(error);
    }
  }
}

const asError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error));

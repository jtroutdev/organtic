import * as fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import type { Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { STOPPED, STOPPED_BEFORE, UNDO_STOPPED } from "./batch.ts";
import type { BatchResult, Unmade } from "./batch.ts";
import { giveWay, YIELD_EVERY } from "./giveWay.ts";
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from "./media.ts";
import { musicParsed, trackHints } from "./music.ts";
import { parseMediaPath } from "./parse.ts";
import { readTags } from "./tags.ts";
import { digest, fromBase64, sideOf, TAG_SKIPS } from "./tagWrite.ts";
import { ReplyTooLarge, streamBytesLimited } from "./http.ts";
import { commonFolder, isInside } from "./paths.ts";
import {
  createPlan as planWith,
  entriesOf as readNames,
  exists as statOf,
  isArtworkUrl,
  codeOf,
  key,
  messageOf,
  PLAIN,
} from "./plan.ts";
import type { PlanEnv, PlanFs, PlanStat, PathOps } from "./plan.ts";
export { messageOf };

const ARTWORK_LIMIT = 20 * 1024 * 1024;
/** Where the app plans: the real filesystem, and Node's own path handling. */
const NODE_ENV: PlanEnv = { fs, path, openTags: (file) => openTags(file) };
/** The app's planner, which is the browser preview's planner with the real filesystem behind it. */
export const createPlan = (selections: Selection[], options: PlanOptions = {}) =>
  planWith(selections, options, NODE_ENV);
const exists = (p: string, io: PlanFs = fs) => statOf(p, io);
const entriesOf = (dir: string, io: PlanFs = fs) => readNames(dir, io);
export { isArtworkUrl };
export type { PlanEnv, PlanFs, PlanStat, PathOps };
import type {
  BatchChange,
  BatchStatus,
  BatchSummary,
  Fingerprint,
  JournalEvent,
  MediaFile,
  MoveOperation,
  Operation,
  Plan,
  PlanOptions,
  ScanResult,
  Selection,
  TagOperation,
} from "./types.ts";

/** Calls that tests replace: the filesystem ones to simulate volumes without hard links, `fetch` for artwork. */
export type FileOps = Pick<typeof fs, "link" | "rename"> & {
  fetch?: typeof fetch;
};


// What the system's own error codes mean to someone looking at their files.
// Device and inode numbers are not compared: they change across remounts and are
// synthesized on some network shares, which would make undo refuse untouched files.
// Some SMB servers keep only the whole second of a file's modified time once the file has been
// linked under a new name, so a time that has lost just its fraction of a second is unchanged.
const sameTime = (now: number, then: number) => now === then || now === Math.floor(then / 1000) * 1000;
const same = (stat: PlanStat | null, expected: Fingerprint) =>
  !!stat &&
  stat.isFile() &&
  !stat.isSymbolicLink() &&
  stat.size === expected.size &&
  sameTime(stat.mtimeMs, expected.mtimeMs);

const extensionOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const isAudio = (file: string) => AUDIO_EXTENSIONS.includes(extensionOf(file));

/** Up to `length` bytes from `offset`; fewer at the end of the file. */
async function readAt(handle: FileHandle, offset: number, length: number) {
  const buffer = new Uint8Array(length);
  let read = 0;
  // One call may read fewer than were asked for; none at all is the end of the file.
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, offset + read);
    if (!bytesRead) break;
    read += bytesRead;
  }
  return buffer.subarray(0, read);
}

/** The tags of one audio file, read through a handle that is closed again whatever happens. */
async function tagsOf(file: string, size: number) {
  const handle = await fs.open(file, "r");
  try {
    return await readTags({ size, read: (offset, length) => readAt(handle, offset, length) });
  } finally {
    await handle.close();
  }
}

/**
 * A file opened for the planner to read its tag space; the planner closes it. Its names are
 * counted by its path before it is opened, as applying its tags does: an SMB client holding a
 * file open can answer from what a folder listing told it, which counts one name, while the
 * server counts the one its recycle bin keeps. The larger count is taken. Tests replace `lstat`.
 */
export async function openTags(file: string, lstat: (file: string) => Promise<{ nlink: number }> = fs.lstat) {
  const { nlink: named } = await lstat(file);
  const handle = await fs.open(file, "r");
  try {
    const { size, nlink } = await handle.stat();
    return {
      links: Math.max(named, nlink),
      source: { size, read: (offset: number, length: number) => readAt(handle, offset, length) },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

const equalBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Why a track's tags were left as they are when the batch came to them; the batch goes on. */
class TagsLeftAlone extends Error {}

/** Writes all the bytes: one call may write fewer than it was given. */
async function writeAt(handle: FileHandle, bytes: Uint8Array, at: number) {
  for (let done = 0; done < bytes.length; )
    done += (await handle.write(bytes, done, bytes.length - done, at + done)).bytesWritten;
}

/** A tag operation's ranges, with their bytes. */
const rangesOf = (op: TagOperation) =>
  op.ranges.map(({ at, before, after, shift }) => {
    const [old, fresh] = [fromBase64(before), fromBase64(after)];
    return { at, before: old, after: fresh, shift, length: shift?.length ?? old.length };
  });

/** Both sides of a range in full, given the bytes it held before. */
function sidesOf(range: ReturnType<typeof rangesOf>[number], before: Uint8Array) {
  const { shift } = range;
  return { at: range.at, before, after: shift ? sideOf({ ...range, shift }, "after", before) : range.after };
}

/**
 * Where the old bytes of the tag write in hand are kept until it is on the disk, for the ranges
 * whose record says only where bytes moved: a write cut off part-way can have lost some of those.
 * One file for the batch, beside its record, holding one track's bytes at a time.
 */
const heldOf = (id: string, journalDir: string) => path.join(journalDir, `${id}.tags`);

async function keepOld(held: string, parts: Uint8Array[]) {
  const made = !(await exists(held));
  const handle = await fs.open(held, "w", 0o600);
  try {
    let at = 0;
    for (const part of parts) {
      await writeAt(handle, part, at);
      at += part.length;
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (!made) return;
  // Its name has to outlast a power cut too. Best effort: Windows does not flush a folder.
  const folder = await fs.open(path.dirname(held), "r").catch(() => null);
  await folder?.sync().catch(() => {});
  await folder?.close().catch(() => {});
}

/**
 * Writes a track's tags in place: the file must be the one previewed, with one name, and each
 * range must still hold what the preview read. Opening with "r+" neither creates nor truncates.
 * `moved` is the file's link count just after this batch moved it there: some SMB servers keep
 * the old name in a hidden recycle bin, or go on counting it, so the move alone can leave two.
 */
async function writeTags(op: TagOperation, held: string, moved?: Links) {
  const before = await fs.lstat(op.target);
  if (!same(before, op.fingerprint))
    throw new TagsLeftAlone("The file changed since the preview, so its tags were left as they are.");
  if (moved ? moved.before > 1 || before.nlink > moved.after : before.nlink > 1)
    throw new TagsLeftAlone(TAG_SKIPS.linked);
  const handle = await fs.open(op.target, "r+");
  try {
    const opened = await handle.stat();
    if (opened.ino !== before.ino || opened.dev !== before.dev)
      throw new TagsLeftAlone("The file changed since the preview, so its tags were left as they are.");
    const ranges: (ReturnType<typeof sidesOf> & { shift: boolean })[] = [];
    for (const range of rangesOf(op)) {
      const now = await readAt(handle, range.at, range.length);
      if (range.shift ? (await digest(now)) !== range.shift.sums.before : !equalBytes(now, range.before))
        throw new TagsLeftAlone("Its tags changed since the preview, so they were left as they are.");
      ranges.push({ ...sidesOf(range, now), shift: !!range.shift });
    }
    const shifted = ranges.filter((range) => range.shift);
    if (shifted.length) await keepOld(held, shifted.map((range) => range.before));
    for (const range of ranges) await writeAt(handle, range.after, range.at);
    await handle.sync();
    const { size, mtimeMs } = await handle.stat();
    return { size, mtimeMs };
  } finally {
    await handle.close();
  }
}

/** What `keepOld` wrote, or nothing when there is no such file: its checksum tells whose it is. */
async function keptOld(held: string, from: number, length: number): Promise<Uint8Array> {
  const handle = await fs.open(held, "r").catch((error) => {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  });
  if (!handle) return new Uint8Array();
  try {
    return await readAt(handle, from, length);
  } finally {
    await handle.close();
  }
}

const TAGS_KEPT = "It now shares its data with another file through a hard link, so the tags the batch wrote were left in it.";

/**
 * Puts a track's old tag bytes back, and its old modified time with them. What is there must be
 * what the batch wrote, or a mix of that and the old bytes, as a write cut off part-way leaves.
 * A file with more than `names` names has gained one since the batch: its data is another
 * file's too, so nothing is written and `kept` says why. Returns the file as it now is, which
 * the undo of its move trusts in place of the time recorded before the tags changed it.
 */
async function untag(op: TagOperation, held: string, names: number): Promise<{ now: Fingerprint; kept?: string }> {
  const stat = await fs.lstat(op.target).catch((error) => {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  });
  if (!stat) throw new Error(`The tagged file is missing; recovery stopped: ${op.target}`);
  const changed = () => new Error(`Tagged file changed; recovery stopped: ${op.target}`);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== op.fingerprint.size) throw changed();
  const handle = await fs.open(op.target, "r+");
  try {
    const opened = await handle.stat();
    if (opened.ino !== stat.ino || opened.dev !== stat.dev) throw changed();
    const edited = () => new Error(`Tags changed since the batch; recovery stopped: ${op.target}`);
    const ranges: ReturnType<typeof sidesOf>[] = [];
    const shifted: Uint8Array[] = [];
    let restore = false;
    // Where the next range's old bytes start in the file `keepOld` wrote.
    let from = 0;
    for (const range of rangesOf(op)) {
      const now = await readAt(handle, range.at, range.length);
      let old: Uint8Array = range.before;
      // Known by its checksum to be one side or the other, so no byte needs looking at.
      let whole = false;
      if (range.shift) {
        const { sums } = range.shift;
        const sum = await digest(now);
        if (sum === sums.before) old = now;
        else if (sum === sums.after) old = sideOf({ ...range, shift: range.shift }, "before", now);
        // A write cut off part-way: its old bytes were kept before it began.
        else old = await keptOld(held, from, range.length);
        if (sum !== sums.before && (await digest(old)) !== sums.before) throw edited();
        whole = sum === sums.before || sum === sums.after;
        restore ||= sum !== sums.before;
        shifted.push(old);
        from += range.length;
      }
      const sides = sidesOf(range, old);
      if (!whole) {
        if (now.length !== old.length || !now.every((byte, i) => byte === sides.before[i] || byte === sides.after[i])) throw edited();
        restore ||= !equalBytes(now, old);
      }
      ranges.push(sides);
    }
    const kept = restore && Math.max(stat.nlink, opened.nlink) > names ? TAGS_KEPT : undefined;
    if (restore && !kept) {
      if (shifted.length) await keepOld(held, shifted);
      for (const { at, before } of ranges) await writeAt(handle, before, at);
      await handle.sync();
      // The file's old time, so it is as it was. Best effort: the move's undo goes by what it now is.
      await handle.utimes(opened.atime, new Date(op.fingerprint.mtimeMs)).catch(() => {});
    }
    const { dev, ino, size, mtimeMs } = await handle.stat();
    return { now: { dev, ino, size, mtimeMs }, ...(kept ? { kept } : {}) };
  } finally {
    await handle.close();
  }
}

/**
 * A scanned file as the queue holds it. An audio file is read for its tags, and its parsed
 * name says only its kind and title; a video's name is parsed for title, year and numbers.
 */
async function mediaFile(canonical: string, root: string, size: number): Promise<MediaFile> {
  const base = { id: randomUUID(), path: canonical, root, name: path.basename(canonical), size };
  if (!isAudio(canonical)) return { ...base, parsed: parseMediaPath(canonical, root) };
  const track = trackHints(canonical, root, await tagsOf(canonical, size));
  return { ...base, track, parsed: musicParsed(track) };
}

export type ScanOptions = {
  /** Told how many files were found, each time there is another. */
  onFound?: (files: number) => void;
  /** Ends the scan with the signal's reason at the next file or folder. */
  signal?: AbortSignal;
};
/**
 * Finds the video files under the given paths. With `audio`, audio files are taken too and
 * read for their tags.
 */
export async function scanPaths(paths: string[], options: ScanOptions & { audio?: boolean } = {}): Promise<ScanResult> {
  const wanted = (file: string) =>
    VIDEO_EXTENSIONS.includes(extensionOf(file)) || (options.audio === true && isAudio(file));
  const files: MediaFile[] = [],
    unread: ScanResult["unread"] = [];
  const visited = new Set<string>();
  const found = new Set<string>();
  /** Runs one read; a failure is noted against the path and the rest of the import carries on. */
  async function reading<T>(where: string, read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read();
    } catch (error) {
      unread.push({ path: where, reason: PLAIN[codeOf(error)] ?? messageOf(error) });
      return undefined;
    }
  }
  /**
   * `canonicalParent` is the folder's own canonical path, worked out once when the walk entered
   * it and passed down, so a folder of thousands of files costs one `realpath` rather than one
   * for every file in it.
   */
  async function visit(input: string, root: string, canonicalParent?: string) {
    options.signal?.throwIfAborted();
    const absolute = path.resolve(input);
    if (visited.has(absolute)) return;
    visited.add(absolute);
    if (visited.size > 20000)
      throw new Error(
        "Import is limited to 20,000 entries. Choose a smaller folder.",
      );
    // A large import must not hold up the main process while it walks.
    if (visited.size % YIELD_EVERY === 0) await giveWay();
    const stat = await reading(absolute, () => fs.lstat(absolute));
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      unread.push({ path: absolute, reason: "A link to another place; links are not followed" });
      return;
    }
    if (stat.isDirectory()) {
      // Links are refused above, so a folder inside a canonical folder is that folder's own
      // name joined on; only the folder the walk starts at needs asking the filesystem.
      const canonical =
        canonicalParent === undefined
          ? await reading(absolute, () => fs.realpath(absolute))
          : path.join(canonicalParent, path.basename(absolute));
      if (canonical === undefined) return;
      for (const entry of (await reading(absolute, () => fs.readdir(absolute))) ?? []) {
        if (!entry.startsWith("."))
          await visit(path.join(absolute, entry), root, canonical);
      }
    } else if (stat.isFile() && wanted(absolute)) {
      // The parent is canonical so alternate folder aliases cannot create duplicate operations.
      // The walk already knows it, except for a file chosen on its own.
      const parent =
        canonicalParent ?? (await reading(absolute, () => fs.realpath(path.dirname(absolute))));
      if (parent === undefined) return;
      const canonical = path.join(parent, path.basename(absolute));
      if (found.has(canonical)) return;
      found.add(canonical);
      const file = await reading(absolute, () => mediaFile(canonical, root, stat.size));
      if (!file) return;
      files.push(file);
      options.onFound?.(files.length);
    }
  }
  for (const input of paths) {
    const absolute = path.resolve(input);
    // A chosen folder is the root its contents are organised within; a chosen file uses its own folder.
    const root = await reading(absolute, async () =>
      fs.realpath(
        (await fs.lstat(absolute)).isDirectory() ? absolute : path.dirname(absolute),
      ),
    );
    if (root !== undefined) await visit(absolute, root);
  }
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), unread };
}

/**
 * Finds saved files again for a restored queue, each under the folder it was added from. The
 * saved paths are not trusted: each one is checked as an import checks a file (not a link, a
 * video, its folder's canonical path) and must still lie inside its folder, which must exist.
 * What is not found, or fails a check, is listed in `unread` under the path as saved.
 */
export async function scanSaved(
  entries: { path: string; root: string }[],
  { onFound }: Pick<ScanOptions, "onFound"> = {},
): Promise<ScanResult> {
  if (entries.length > 20000)
    throw new Error("Import is limited to 20,000 entries. Choose a smaller folder.");
  const files: MediaFile[] = [],
    unread: ScanResult["unread"] = [];
  const roots = new Map<string, Promise<string | Error>>();
  const canonicalRoot = (root: string) => {
    let found = roots.get(root);
    if (!found) {
      found = fs.realpath(root).catch((error: unknown) => new Error(PLAIN[codeOf(error)] ?? messageOf(error)));
      roots.set(root, found);
    }
    return found;
  };
  const seen = new Set<string>();
  let count = 0;
  for (const entry of entries) {
    if (++count % YIELD_EVERY === 0) await giveWay();
    const miss = (reason: string) => void unread.push({ path: entry.path, reason });
    if (!path.isAbsolute(entry.path) || !path.isAbsolute(entry.root)) {
      miss("The saved path could not be read");
      continue;
    }
    const root = await canonicalRoot(entry.root);
    if (root instanceof Error) {
      miss(`The folder it was added from cannot be read: ${root.message}`);
      continue;
    }
    try {
      const stat = await fs.lstat(entry.path);
      if (stat.isSymbolicLink()) {
        miss("A link to another place; links are not followed");
        continue;
      }
      // An audio file can only have been saved from an import that took audio.
      if (!stat.isFile() || !(VIDEO_EXTENSIONS.includes(extensionOf(entry.path)) || isAudio(entry.path))) {
        miss("It is no longer a video or audio file");
        continue;
      }
      const canonical = path.join(await fs.realpath(path.dirname(entry.path)), path.basename(entry.path));
      if (!isInside(canonical, root)) {
        miss("It is no longer inside the folder it was added from");
        continue;
      }
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      files.push(await mediaFile(canonical, root, stat.size));
      onFound?.(files.length);
    } catch (error) {
      miss(PLAIN[codeOf(error)] ?? messageOf(error));
    }
  }
  return { files, unread };
}

/**
 * Whether a folder's own name says it is this title's folder: "Show", "Show (1999)",
 * "Show.S01.1080p", or the name the template gives it.
 */
/**
 * Whether files can be moved into a folder, which needs them on the same drive: one that has
 * since gone missing is left for the preview to report.
 */
export async function onSameDrive(folder: string, files: string[]) {
  const { dev } = await fs.stat(folder);
  for (const file of files) {
    const stat = await exists(file);
    if (stat && stat.dev !== dev) return false;
  }
  return true;
}

/** Saves one image, refusing anything that is not a reasonably sized image; returns its size. */
/**
 * What an image really is, from its first bytes. A source's `content-type` is its word for it;
 * these are the file's own, and they are what the name it is saved under has to agree with.
 */
const IMAGE_KINDS: { kind: string; magic: number[]; at8?: number[] }[] = [
  { kind: "jpeg", magic: [0xff, 0xd8, 0xff] },
  { kind: "png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  // "RIFF", four bytes of length, then "WEBP".
  { kind: "webp", magic: [0x52, 0x49, 0x46, 0x46], at8: [0x57, 0x45, 0x42, 0x50] },
];
const HEAD = 12;
function imageKind(head: Uint8Array): string | undefined {
  for (const { kind, magic, at8 } of IMAGE_KINDS) {
    if (magic.some((byte, index) => head[index] !== byte)) continue;
    if (at8?.some((byte, index) => head[8 + index] !== byte)) continue;
    return kind;
  }
  return undefined;
}
const EXTENSION_KINDS: Record<string, string> = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
};

const MAX_REDIRECTS = 5;
const ARCHIVE = /(^|\.)archive\.org$/;
/**
 * Where a redirect may be followed to, or nothing. Only the Cover Art Archive redirects: it keeps
 * its images at the Internet Archive, so a download that began at coverartarchive.org may go on
 * to archive.org and its own servers (ia800….us.archive.org), always over HTTPS. A plain-HTTP
 * address there is asked for over HTTPS instead. Every other source's redirects are refused.
 */
export function followedRedirect(start: string, from: URL, location: string | null): URL | undefined {
  if (!location || new URL(start).hostname !== "coverartarchive.org") return undefined;
  let next: URL;
  try {
    next = new URL(location, from);
  } catch {
    return undefined;
  }
  if (!ARCHIVE.test(next.hostname) || next.username || next.password || next.port) return undefined;
  if (next.protocol === "http:") next.protocol = "https:";
  return next.protocol === "https:" ? next : undefined;
}

async function download(
  op: { url: string; target: string },
  fetcher: typeof fetch,
): Promise<{ size: number; mtimeMs: number }> {
  if (!isArtworkUrl(op.url))
    throw new Error("The image address is not from a known source.");
  let response: Response;
  let address = new URL(op.url);
  const signal = AbortSignal.timeout(30000);
  for (let hops = 0; ; hops++) {
    try {
      response = await fetcher(address.href, {
        headers: { Accept: "image/*", "User-Agent": "Organtic/0.1 ( https://github.com/jtroutdev/organtic )" },
        signal,
        // Redirects are read here, never followed by fetch, so each one is checked first.
        redirect: "manual",
      });
    } catch {
      throw new Error("The image source could not be reached.");
    }
    if (response.status < 300 || response.status > 399) break;
    await response.body?.cancel();
    const next = followedRedirect(op.url, address, response.headers.get("location"));
    if (!next) throw new Error("The image source sent it elsewhere, and only the Cover Art Archive's own redirects are followed.");
    if (hops >= MAX_REDIRECTS) throw new Error("The image source redirected too many times.");
    address = next;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The image source returned HTTP ${response.status}.`);
  }
  if (
    !/^image\/(jpeg|png|webp)\b/.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel();
    throw new Error("The source did not return an image.");
  }
  const wanted = EXTENSION_KINDS[path.extname(op.target).toLowerCase()];
  // Written as it arrives, so a 20 MB image never sits in memory beside itself; only the
  // first bytes are kept, to be sure of what it is before any of it reaches the disk.
  const handle = await fs.open(op.target, "wx", 0o644);
  let size = 0;
  try {
    const head = new Uint8Array(HEAD);
    let got = 0;
    let checked = false;
    const check = () => {
      const kind = imageKind(head.subarray(0, got));
      if (!kind) throw new Error("The source did not return an image.");
      if (wanted && kind !== wanted)
        throw new Error(`The source returned a ${kind.toUpperCase()} image for a ${path.extname(op.target)} file.`);
      checked = true;
    };
    for await (const chunk of streamBytesLimited(response, address.hostname, ARTWORK_LIMIT)) {
      if (got < HEAD) {
        head.set(chunk.subarray(0, HEAD - got), got);
        got += Math.min(chunk.length, HEAD - got);
        if (got >= HEAD) check();
      }
      size += chunk.length;
      await handle.write(chunk);
    }
    // Shorter than the bytes a kind needs: whatever it is, it is not one of them.
    if (!checked) check();
    if (!size) throw new Error("The source returned an empty image.");
    await handle.sync();
  } catch (error) {
    // Closed and removed whatever went wrong, including a failure to close.
    await handle.close().catch(() => {});
    await fs.rm(op.target, { force: true }).catch(() => {});
    if (error instanceof ReplyTooLarge)
      throw new Error("The image is larger than 20 MB.");
    throw error;
  }
  // The time it was written is recorded too, so undo removes this image and not a replacement.
  const { mtimeMs } = await handle.stat();
  await handle.close();
  return { size, mtimeMs };
}

/**
 * A history record held open for one batch or one undo. Records are written as they happen and
 * reach the disk at `flush`; the caller flushes whatever must be there before its next change.
 * Opening the file and flushing it for every record cost about 4.5 ms each on an SSD.
 */
class JournalWriter {
  readonly #handle: FileHandle;
  private constructor(handle: FileHandle) {
    this.#handle = handle;
  }
  static async open(file: string) {
    return new JournalWriter(await fs.open(file, "a", 0o600));
  }
  async write(event: JournalEvent) {
    await this.#handle.write(JSON.stringify(event) + "\n");
  }
  async flush() {
    await this.#handle.sync();
  }
  async close() {
    await this.#handle.close();
  }
}

/**
 * How many operations are announced in the history record with one flush. Recovery treats an
 * announced operation as possibly started, and undo already passes over one that never ran, so
 * announcing a run of them costs nothing in safety and saves a flush for every file.
 */
const ANNOUNCE_EVERY = 64;

/** How far a batch or an undo has got: operations finished, of all it has to do. */
export type Progress = (done: number, total: number) => void;

// What link() reports on volumes without hard links (exFAT, FAT, many SMB and FUSE mounts).
const LINK_UNSUPPORTED = new Set([
  "EPERM",
  "EACCES",
  "ENOTSUP",
  "EOPNOTSUPP",
  "ENOSYS",
  "EMLINK",
  "EINVAL",
  "UNKNOWN",
]);

/** A moved file's link count before its move, and at its new name once the move is done. */
interface Links {
  before: number;
  after: number;
}

async function noReplaceMove(op: Omit<MoveOperation, "type">, io: FileOps): Promise<Links> {
  const before = await fs.lstat(op.source);
  if (!same(before, op.fingerprint))
    throw new Error(`File changed since preview: ${op.source}`);
  try {
    // link() fails if the target exists, unlike rename(). No overwrite window.
    await io.link(op.source, op.target);
  } catch (error) {
    if (codeOf(error) === "EXDEV")
      throw new Error(
        `The destination is on a different drive, which is not supported: ${op.target}`,
      );
    if (!LINK_UNSUPPORTED.has(codeOf(error))) throw error;
    // No hard links here. rename() would replace an existing target, so check first; a
    // file created at the target in the instant between the check and the rename is the
    // one case this cannot rule out.
    if (await exists(op.target))
      throw new Error(`Destination already exists: ${op.target}`);
    await io.rename(op.source, op.target);
    const renamed = await fs.lstat(op.target);
    if (!same(renamed, op.fingerprint))
      throw new Error(
        "File changed during rename. Inspect the journal before recovery.",
      );
    return { before: before.nlink, after: renamed.nlink };
  }
  const sameFile = (stat: Stats) =>
    stat.dev === before.dev && stat.ino === before.ino;
  if (
    !sameFile(await fs.lstat(op.source)) ||
    !sameFile(await fs.lstat(op.target))
  )
    throw new Error(
      "File changed during rename. Inspect the journal before recovery.",
    );
  await fs.unlink(op.source);
  return { before: before.nlink, after: (await fs.lstat(op.target)).nlink };
}

/** What `checkRoom` asks the system; tests replace these to stand in for a full or read-only disk. */
export type RoomProbe = Pick<typeof fs, "statfs" | "access">;
// A poster or backdrop is usually well under this; the real size is not known until it arrives.
const ARTWORK_ROOM = 2 * 1024 * 1024;
/** The most tag data a batch may record, in base64 characters. V8 holds about 500 million in one string. */
export const TAGS_ROOM = 128 * 1024 * 1024;
const megabytes = (bytes: number) =>
  bytes < 1024 * 1024 ? "under 1 MB" : `${Math.ceil(bytes / (1024 * 1024))} MB`;

/**
 * Reasons a plan cannot be carried out where it is headed, found without changing a file:
 * a folder that cannot be written to, or a disk without room for what the batch writes.
 * Moves stay on one disk and take no room; NFO files, artwork and the history record do.
 */
export async function checkRoom(
  plan: Plan,
  journalDir: string,
  probe: RoomProbe = fs,
): Promise<string[]> {
  const problems: string[] = [];
  try {
    await fs.mkdir(journalDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    return [`The history folder cannot be created, so the batch could not be undone. ${messageOf(error)}`];
  }
  // The folder each change lands in, as far as it exists yet, with the bytes written there.
  const needs = new Map<string, number>();
  const need = async (folder: string, bytes: number) => {
    let existing = folder;
    while (!(await exists(existing)) && path.dirname(existing) !== existing)
      existing = path.dirname(existing);
    needs.set(existing, (needs.get(existing) ?? 0) + bytes);
  };
  // The plan is one line of the record, held in memory as it is written and read.
  const ranges = plan.operations.flatMap((op) => (op.type === "tag" ? op.ranges : []));
  if (ranges.reduce((sum, range) => sum + range.before.length + range.after.length, 0) > TAGS_ROOM)
    return ["This batch changes more tag data than one history record can hold. Apply fewer albums at a time, or turn off Write album tags."];
  // The plan is written to the record once, and each change adds a line or two. One track's old
  // tags are kept beside it while they are written.
  const held = ranges.reduce((most, range) => Math.max(most, range.shift?.length ?? 0), 0);
  await need(journalDir, Buffer.byteLength(JSON.stringify(plan)) + plan.operations.length * 128 + held);
  for (const op of plan.operations) {
    // A tag is written over bytes already there; it needs no room.
    if (op.type === "rmdir" || op.type === "tag") continue;
    await need(
      path.dirname(op.target),
      op.type === "write"
        ? Buffer.byteLength(op.content)
        : op.type === "download"
          ? ARTWORK_ROOM
          : 0,
    );
    // Taking a file out of its folder changes that folder too.
    if (op.type === "move" || op.type === "rename") await need(path.dirname(op.source), 0);
  }
  const disks = new Map<string, { folder: string; bytes: number; free: number }>();
  for (const [folder, bytes] of needs) {
    const what = folder === journalDir ? "The history folder" : folder;
    try {
      await probe.access(folder, fs.constants.W_OK);
    } catch (error) {
      problems.push(
        codeOf(error) === "EROFS"
          ? `${what} is on a read-only disk.`
          : `${what} cannot be changed. ${messageOf(error)}`,
      );
      continue;
    }
    try {
      const [space, stat] = await Promise.all([probe.statfs(folder), fs.stat(folder)]);
      // Some network and virtual drives report no size at all; nothing can be said about those.
      if (!space.blocks) continue;
      const disk = disks.get(String(stat.dev)) ?? { folder: what, bytes: 0, free: space.bavail * space.bsize };
      disk.bytes += bytes;
      disks.set(String(stat.dev), disk);
    } catch {
      // A drive that cannot report its free space is left for the batch itself to find out.
    }
  }
  for (const disk of disks.values())
    if (disk.bytes > disk.free)
      problems.push(
        `Not enough room on the disk holding ${disk.folder}: this batch writes about ${megabytes(disk.bytes)} and ${megabytes(disk.free)} is free.`,
      );
  return problems;
}

/**
 * A batch that stopped before its first change: no file was touched and nothing was
 * journalled as started, so whatever the batch was made from can still be trusted.
 */
export class BatchNotStarted extends Error {
  readonly started = false;
}

/**
 * The newest journal format this build reads. A batch that writes tags is recorded as version 2,
 * so a build that cannot undo tags refuses it, and one that moves a cover within a file's tags as
 * version 3, for the same reason; any other batch is still version 1.
 */
export const JOURNAL_VERSION = 3;
const versionOf = ({ operations }: Plan) =>
  operations.reduce((version, op) => {
    if (op.type !== "tag") return version;
    return op.ranges.some((range) => range.shift) ? 3 : Math.max(version, 2);
  }, 1);

/**
 * Applies a plan. When `signal` is aborted, the operation in hand finishes and the batch
 * stops before the next one, journalled as stopped like any other failure. It throws only
 * `BatchNotStarted`: once the first change has begun, a batch that ends early returns what
 * it made and why it stopped, since both are the person's to know.
 */
export async function applyPlan(
  plan: Plan,
  journalDir: string,
  io: FileOps = fs,
  signal?: AbortSignal,
  onProgress?: Progress,
): Promise<BatchResult> {
  if (signal?.aborted)
    throw new BatchNotStarted(STOPPED_BEFORE);
  try {
    await checkPlan(plan, journalDir);
  } catch (error) {
    throw new BatchNotStarted(messageOf(error), { cause: error });
  }
  // The checks can take a while on a network share, and Stop may have been pressed meanwhile.
  if (signal?.aborted) throw new BatchNotStarted(STOPPED_BEFORE);
  const journal = path.join(journalDir, `${plan.id}.jsonl`);
  let created = false;
  let writer: JournalWriter | undefined;
  try {
    await fs.writeFile(journal, "", { flag: "wx", mode: 0o600 });
    created = true;
    writer = await JournalWriter.open(journal);
    await writer.write({ type: "plan", version: versionOf(plan), plan });
    await writer.flush();
  } catch (error) {
    // The record is written before the first change, so a batch without one never began.
    // Only a record this call made is removed; one already there belongs to another batch.
    await writer?.close().catch(() => {});
    if (created) await fs.rm(journal, { force: true }).catch(() => {});
    throw new BatchNotStarted(
      `The history record could not be written, so nothing was changed. ${messageOf(error)}`,
      { cause: error },
    );
  }
  return runPlan(plan, writer, heldOf(plan.id, journalDir), io, signal, onProgress);
}

/** Rechecks the entire batch before touching the first file. */
async function checkPlan(plan: Plan, journalDir: string) {
  if (plan.errors.length || !plan.operations.length)
    throw new Error("Resolve preview conflicts first.");
  for (const check of plan.sourceChecks || []) {
    if (!same(await exists(check.source), check.fingerprint))
      throw new Error("A source changed. Generate a fresh preview.");
  }
  // Each destination folder is read once, however many files go into it.
  const listings = new Map<string, Set<string>>();
  for (const op of plan.operations) {
    // A tag is written into a file the batch moves there, which the source checks cover.
    if (op.type === "mkdir" || op.type === "rmdir" || op.type === "tag") continue;
    if (op.type === "move" && !same(await exists(op.source), op.fingerprint))
      throw new Error("A source changed. Generate a fresh preview.");
    const folder = path.dirname(op.target);
    let names = listings.get(folder);
    if (!names) listings.set(folder, (names = new Set((await entriesOf(folder)).map(key))));
    if (names.has(key(path.basename(op.target))))
      throw new Error("A destination now exists. Generate a fresh preview.");
  }
  const [blocked] = await checkRoom(plan, journalDir);
  if (blocked) throw new Error(blocked);
}

async function runPlan(
  plan: Plan,
  journal: JournalWriter,
  held: string,
  io: FileOps,
  signal?: AbortSignal,
  onProgress?: Progress,
) {
  let completed = 0;
  // The last operation begun; any announced after it never started.
  let begun = -1;
  const warnings: Unmade[] = [];
  const renamed: { from: string; to: string }[] = [];
  // Each file this batch moved, by its new name, with its link counts for the tag write after.
  const moves = new Map<string, Links>();
  const tagged = new Set(plan.operations.flatMap((op) => (op.type === "tag" ? [op.target] : [])));
  // Whether a tag write ended part-way, so undo may need the bytes kept for it.
  let cut = false;
  const total = plan.operations.length;
  // Files this batch wrote whose contents may not be on the disk yet. Each is flushed before
  // the record that says it was written, so undo never finds one cut short.
  let unsynced: FileHandle[] = [];
  const settle = async () => {
    const handles = unsynced;
    unsynced = [];
    try {
      await Promise.all(handles.map((handle) => handle.sync()));
    } finally {
      await Promise.all(handles.map((handle) => handle.close().catch(() => {})));
    }
  };
  const flush = async () => {
    await settle();
    await journal.flush();
  };
  onProgress?.(0, total);
  try {
    for (let start = 0; start < total; start += ANNOUNCE_EVERY) {
      const end = Math.min(start + ANNOUNCE_EVERY, total);
      if (signal?.aborted) throw new Error(STOPPED);
      // Every operation of the run is announced, and the announcement is on the disk, before
      // the first of them begins. The records of the run before go out with it.
      for (let index = start; index < end; index++)
        await journal.write({ type: "intent", index });
      await flush();
      for (let index = start; index < end; index++) {
        if (index > start && signal?.aborted) throw new Error(STOPPED);
        const op = plan.operations[index]!;
        begun = index;
        // Windows will not rename or remove a folder while a file inside it is open, and the
        // files this batch wrote are held open until they are flushed.
        if (op.type === "rename" || op.type === "rmdir") await settle();
        let saved: { size?: number; mtimeMs?: number; names?: number } | undefined;
        let skipped: string | undefined;
        if (op.type === "move") {
          const links = await noReplaceMove(op, io);
          moves.set(op.target, links);
          // Undo compares this with the names the file has by then; see `untag`.
          if (tagged.has(op.target)) saved = { names: links.after };
        } else if (op.type === "tag") {
          try {
            saved = await writeTags(op, held, moves.get(op.target));
          } catch (error) {
            // The file stays where the batch put it, with the tags it had.
            if (!(error instanceof TagsLeftAlone)) {
              cut = true;
              throw error;
            }
            skipped = error.message;
          }
        } else if (op.type === "download") {
          try {
            saved = await download(op, io.fetch ?? fetch);
          } catch (error) {
            // Artwork is a nicety; the renames it accompanies still go ahead.
            skipped = messageOf(error);
          }
        } else if (op.type === "mkdir") {
          try {
            await fs.mkdir(op.target);
          } catch (error) {
            // Someone created the folder since the preview; use it.
            if (
              codeOf(error) !== "EEXIST" ||
              !(await fs.lstat(op.target)).isDirectory()
            )
              throw error;
          }
        } else if (op.type === "rmdir") {
          try {
            await fs.rmdir(op.target);
          } catch (error) {
            // Something appeared in the folder since the preview, or it is already gone: leave it.
            if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(codeOf(error)))
              throw error;
          }
        } else if (op.type === "rename") {
          try {
            // rename() would replace an empty folder of the same name, so check first.
            if (await exists(op.target))
              throw new Error("A folder with the new name already exists.");
            await fs.rename(op.source, op.target);
            renamed.push({ from: op.source, to: op.target });
          } catch (error) {
            // Everything inside is already in place; the folder just keeps its old name.
            skipped = messageOf(error);
          }
        } else if (op.type === "write") {
          const handle = await fs.open(op.target, "wx", 0o644);
          try {
            await handle.writeFile(op.content);
          } catch (error) {
            await handle.close();
            throw error;
          }
          unsynced.push(handle);
        }
        if (skipped !== undefined) {
          warnings.push({
            name: path.basename(op.type === "rename" ? op.source : op.target),
            reason: skipped,
          });
          await journal.write({ type: "skipped", index, message: skipped });
        } else {
          completed++;
          await journal.write({ type: "done", index, ...saved });
          // Undo removes a downloaded image only by what is recorded here, so it is kept now.
          if (op.type === "download") await flush();
        }
        onProgress?.(index + 1, total);
      }
    }
    await settle();
    await journal.write({ type: "complete" });
    await journal.flush();
    return { id: plan.id, completed, warnings, renamed };
  } catch (error) {
    await settle().catch(() => {});
    await journal
      .write({ type: "failed", message: messageOf(error), started: begun })
      .then(() => journal.flush())
      .catch(() => {});
    return { id: plan.id, completed, warnings, renamed, stopped: messageOf(error) };
  } finally {
    await journal.close().catch(() => {});
    if (!cut) await fs.rm(held, { force: true }).catch(() => {});
  }
}

/**
 * Reads one record a line at a time. A record at the import limit is tens of megabytes, so the
 * whole file is never held as one string: only the events it parses to are kept.
 */
async function readJournal(file: string, repairTail = false) {
  const events: JournalEvent[] = [];
  // Bytes read so far, counting one line separator for each line. Only used to decide whether
  // an unreadable last line was cut off part-way, and where to cut the file back to.
  let read = 0;
  let broken: number | null = null;
  let index = 0;
  const stream = createReadStream(file);
  try {
    for await (const line of createInterface({ input: stream })) {
      // Anything after an unreadable line means the damage is inside a finished record.
      if (broken !== null)
        throw new Error("Journal is damaged; manual recovery is required.");
      const began = read;
      read += Buffer.byteLength(line, "utf8") + 1;
      // A record at the import limit runs to about 45,000 lines; reading it gives way to other
      // work now and then, after the plan, which is the longest line, and every few thousand.
      if (index === 1 || (index && index % (YIELD_EVERY * 10) === 0)) await giveWay();
      index++;
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        broken = began;
      }
    }
  } finally {
    stream.destroy();
  }
  if (broken !== null) {
    const { size } = await fs.stat(file);
    // Only a last line with no separator after it is a write cut off part-way. If the count
    // does not land on the file's own length, the separators are not what this assumed, so
    // nothing is cut.
    if (read !== size + 1)
      throw new Error("Journal is damaged; manual recovery is required.");
    if (repairTail) await fs.truncate(file, broken);
  }
  const first = events[0];
  if (first?.type !== "plan") throw new Error("Journal is missing its plan.");
  // Journals written before the format had a version are version 1.
  const version = first.version ?? 1;
  if (!Number.isInteger(version) || version < 1 || version > JOURNAL_VERSION)
    throw new Error(
      "This history record was written by a newer version of Organtic. Update the app to read or undo it.",
    );
  return { plan: first.plan, events };
}

const indexesOf = (events: JournalEvent[], type: "intent" | "undo-done") =>
  new Set(events.flatMap((e) => (e.type === type ? [e.index] : [])));

const BATCH_ID = /^[a-f0-9-]{36}$/;
const journalOf = (id: string, journalDir: string) => {
  // Without this, `test` and the file name below each convert the value separately, so an object
  // with a changing `toString` could have one name checked and another opened.
  if (typeof id !== "string" || !BATCH_ID.test(id)) throw new Error("Invalid batch.");
  return path.join(journalDir, `${id}.jsonl`);
};

/**
 * Reads one record and works out, in a single pass over its events, how the batch ended and
 * what became of each operation.
 */
async function readBatch(file: string) {
  const { plan, events } = await readJournal(file);
  const count = plan.operations.length;
  const started = new Uint8Array(count);
  // The last completion or skip recorded for each operation.
  const last = Array.from<JournalEvent & { type: "done" | "skipped" }>({ length: count });
  // What undo left as the batch made it, with why.
  const kept = new Map<number, string>();
  let finished = false;
  let undone = false;
  let failed: (JournalEvent & { type: "failed" }) | undefined;
  for (const event of events) {
    if (event.type === "intent") started[event.index] = 1;
    else if (event.type === "done" || event.type === "skipped") last[event.index] = event;
    else if (event.type === "complete") finished = true;
    else if (event.type === "undone") undone = true;
    else if (event.type === "undo-done" && event.message) kept.set(event.index, event.message);
    else if (event.type === "failed") failed ??= event;
  }
  // Without a recorded failure the app itself stopped: closed, crashed, or lost power.
  const stopped = finished
    ? undefined
    : (failed?.message ?? "The app closed before the batch finished.");
  const outcomeOf = (index: number): Pick<BatchChange, "outcome" | "message"> => {
    const recorded = last[index];
    const message = kept.get(index) ?? (recorded?.type === "skipped" ? recorded.message : undefined);
    if (recorded?.type === "done") return { outcome: "done", ...(message ? { message } : {}) };
    if (recorded?.type === "skipped") return { outcome: "skipped", message };
    if (!started[index]) return { outcome: "pending" };
    // Announced with others but never begun: the batch stopped before reaching it.
    if (failed?.started !== undefined && index > failed.started) return { outcome: "pending" };
    return { outcome: "failed", message: stopped ?? "" };
  };
  const status: BatchStatus = undone ? "undone" : finished ? "complete" : "interrupted";
  return { plan, status, stopped, outcomeOf };
}

const sourceOf = (op: Operation) =>
  op.type === "move" || op.type === "rename" ? op.source : undefined;

/** What `history` remembers of each record between calls, so an unchanged one is not read again. */
export type HistoryCache = Map<string, { stamp: string; summary: BatchSummary }>;

/** The summaries kept beside the records, so a restart does not read every record again. */
const HISTORY_INDEX = "history-index.json";
const HISTORY_INDEX_VERSION = 1;

/**
 * Reads that index. It is only a cache: a missing, unreadable, older or partly nonsensical one
 * means those records are read again, never that History is wrong. Each entry still carries the
 * record's size and modification time, so an entry that does not match its record is not used.
 */
export async function readHistoryIndex(journalDir: string): Promise<HistoryCache> {
  const cache: HistoryCache = new Map();
  let held: unknown;
  try {
    held = JSON.parse(await fs.readFile(path.join(journalDir, HISTORY_INDEX), "utf8"));
  } catch {
    return cache;
  }
  if (typeof held !== "object" || held === null) return cache;
  const { version, records } = held as { version?: unknown; records?: unknown };
  if (version !== HISTORY_INDEX_VERSION) return cache;
  if (typeof records !== "object" || records === null) return cache;
  for (const [name, entry] of Object.entries(records as Record<string, unknown>)) {
    if (!name.endsWith(".jsonl") || typeof entry !== "object" || entry === null) continue;
    const { stamp, summary } = entry as { stamp?: unknown; summary?: unknown };
    if (typeof stamp !== "string") continue;
    if (typeof summary !== "object" || summary === null) continue;
    const { id, status, createdAt, count } = summary as Record<string, unknown>;
    if (typeof id !== "string" || typeof status !== "string") continue;
    if (typeof createdAt !== "string" || typeof count !== "number") continue;
    cache.set(name, { stamp, summary: summary as BatchSummary });
  }
  return cache;
}

/**
 * Writes that index: in full to a temporary file beside it, flushed, then renamed over it, so a
 * crash part-way leaves the old index or the new one. A failure is passed over, since the worst
 * it costs is reading the records again.
 */
export async function writeHistoryIndex(
  journalDir: string,
  cache: HistoryCache,
): Promise<void> {
  const file = path.join(journalDir, HISTORY_INDEX);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    const body = JSON.stringify({
      version: HISTORY_INDEX_VERSION,
      records: Object.fromEntries(cache),
    });
    const handle = await fs.open(temporary, "w", 0o600);
    try {
      await handle.writeFile(body);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

/**
 * Every batch, newest first, without its changes: `batchChanges` loads those for one batch.
 * Pass the same `cache` each time to read only the records that changed since; given one, the
 * index beside the records is written whenever that cache changes, so the next start reads it
 * instead of every record.
 */
export async function history(
  journalDir: string,
  cache?: HistoryCache,
): Promise<BatchSummary[]> {
  const held: HistoryCache = cache ?? new Map();
  let moved = false;
  await fs.mkdir(journalDir, { recursive: true, mode: 0o700 });
  const names = (await fs.readdir(journalDir)).filter((name) => name.endsWith(".jsonl"));
  for (const name of held.keys())
    if (!names.includes(name)) {
      held.delete(name);
      moved = true;
    }
  const result: BatchSummary[] = [];
  for (const name of names) {
    const file = path.join(journalDir, name);
    const stat = await fs.stat(file).catch(() => undefined);
    if (!stat) continue;
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const cached = held.get(name);
    if (cached?.stamp === stamp) {
      result.push(cached.summary);
      continue;
    }
    let summary: BatchSummary;
    try {
      const { plan, status, stopped, outcomeOf } = await readBatch(file);
      const outcomes: BatchSummary["outcomes"] = {};
      const paths: string[] = [];
      for (const [index, op] of plan.operations.entries()) {
        const { outcome } = outcomeOf(index);
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        const source = sourceOf(op);
        if (source) paths.push(source);
        paths.push(op.target);
      }
      summary = {
        id: plan.id,
        createdAt: plan.createdAt,
        count: plan.operations.length,
        status,
        ...(stopped === undefined ? {} : { stopped }),
        outcomes,
        root: commonFolder(paths),
      };
    } catch {
      summary = {
        id: name.replace(".jsonl", ""),
        status: "damaged",
        count: 0,
        createdAt: "",
        outcomes: {},
        root: "",
      };
    }
    held.set(name, { stamp, summary });
    moved = true;
    result.push(summary);
  }
  if (cache && moved) await writeHistoryIndex(journalDir, cache);
  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** What became of each operation of one batch, in the order they were planned. */
export async function batchChanges(id: string, journalDir: string): Promise<BatchChange[]> {
  const { plan, outcomeOf } = await readBatch(journalOf(id, journalDir));
  return plan.operations.map((op, index) => {
    const source = sourceOf(op);
    return {
      type: op.type,
      ...(source === undefined ? {} : { source }),
      target: op.target,
      ...outcomeOf(index),
    };
  });
}

/**
 * Removes a finished or undone batch's record, after which it can no longer be undone. An
 * interrupted batch is kept until it has been put back, and an unreadable one is left alone
 * for whoever recovers it by hand.
 */
export async function removeBatch(id: string, journalDir: string) {
  const file = journalOf(id, journalDir);
  const { status } = await readBatch(file);
  if (status === "interrupted")
    throw new Error(
      "This batch stopped part-way. Undo it first, so the files it moved can still be put back.",
    );
  await fs.unlink(file);
  await fs.rm(heldOf(id, journalDir), { force: true }).catch(() => {});
}

/**
 * Puts a batch back. When `signal` is aborted, the operation in hand is put back and undo stops
 * before the next one; each step is already journalled, so the next undo carries on from there.
 */
export async function undoBatch(
  id: string,
  journalDir: string,
  io: FileOps = fs,
  signal?: AbortSignal,
  onProgress?: Progress,
) {
  const file = journalOf(id, journalDir);
  const { plan, events } = await readJournal(file, true);
  if (events.some((e) => e.type === "undone"))
    throw new Error("This batch has already been undone.");
  const started = indexesOf(events, "intent");
  const reversed = indexesOf(events, "undo-done");
  const renamed: { from: string; to: string }[] = [];
  const todo = [...plan.operations.entries()]
    .reverse()
    .filter(([index]) => started.has(index) && !reversed.has(index));
  // Putting an operation back is safe to repeat: one undone but not yet recorded as undone is
  // found already back in place next time. So the records go to the disk at the end, or when
  // undo stops, rather than once for every file.
  const journal = await JournalWriter.open(file);
  let finished = 0;
  onProgress?.(0, todo.length);
  // Tracks whose tags were put back, as they now are: the undo of their move goes by this.
  const untagged = new Map<string, Fingerprint>();
  // Each tagged track's move, and how the batch left each move and tag write.
  const moveTo = new Map<string, { index: number; op: MoveOperation }>();
  for (const [index, op] of plan.operations.entries())
    if (op.type === "move") moveTo.set(op.target, { index, op });
  const ended = new Map<number, JournalEvent & { type: "done" | "skipped" }>();
  for (const event of events) {
    if (event.type === "done" || event.type === "skipped") ended.set(event.index, event);
    // An undo that stopped part-way had put these back already.
    if (event.type !== "undo-done" || event.mtimeMs === undefined) continue;
    const op = plan.operations[event.index];
    if (op?.type === "tag") untagged.set(op.target, { ...op.fingerprint, mtimeMs: event.mtimeMs });
  }
  const putBack = async (index: number, how: { mtimeMs?: number; message?: string } = {}) => {
    await journal.write({ type: "undo-done", index, ...how });
    onProgress?.(++finished, todo.length);
  };
  try {
    for (const [index, op] of todo) {
      if (signal?.aborted)
        throw Object.assign(
          new Error(
            UNDO_STOPPED,
          ),
          { renamed },
        );
      if (op.type === "mkdir") {
        try {
          await fs.rmdir(op.target);
        } catch (error) {
          // A folder that has gained other contents, or is already gone, is left as it is.
          if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(codeOf(error)))
            throw error;
        }
        await putBack(index);
        continue;
      }
      if (op.type === "download") {
        // Remove the image only if it is still the one this batch saved: the same length and,
        // for a record that carries one, written at the same moment. Without the time, which
        // records from before this check have none of, the length alone decides as it used to.
        const now = await exists(op.target);
        const then = events.find(
          (e) => e.type === "done" && e.index === index && "size" in e,
        );
        if (
          now?.isFile() &&
          then?.type === "done" &&
          now.size === then.size &&
          (then.mtimeMs === undefined || now.mtimeMs === then.mtimeMs)
        )
          await fs.unlink(op.target);
        await putBack(index);
        continue;
      }
      if (op.type === "rename") {
        const source = await exists(op.source);
        const target = await exists(op.target);
        if (target && !source) {
          await fs.rename(op.target, op.source);
          renamed.push({ from: op.target, to: op.source });
        } else if (
          target &&
          events.some((e) => e.type === "done" && e.index === index)
        )
          throw new Error(
            `Both folder names are in use; recovery stopped: ${op.source}`,
          );
        await putBack(index);
        continue;
      }
      if (op.type === "tag") {
        const end = ended.get(index);
        const move = moveTo.get(op.target);
        // Left alone by the batch, or announced and never reached because its move was not made
        // either: the tags are not this batch's, and there may be no file at the target.
        const reached =
          end?.type === "done" ||
          (!end && !!(await exists(op.target)) && !(move && same(await exists(move.op.source), move.op.fingerprint)));
        if (!reached) {
          await putBack(index);
          continue;
        }
        const moved = move && ended.get(move.index);
        const { now, kept } = await untag(op, heldOf(id, journalDir), (moved?.type === "done" && moved.names) || 1);
        untagged.set(op.target, now);
        await putBack(index, { mtimeMs: now.mtimeMs, ...(kept ? { message: kept } : {}) });
        continue;
      }
      if (op.type === "rmdir") {
        // Put the removed folder back so the files can return to it.
        await fs.mkdir(op.target, { recursive: true });
        await putBack(index);
        continue;
      }
      const target = await exists(op.target);
      if (op.type === "write") {
        if (target) {
          if (
            !target.isFile() ||
            target.isSymbolicLink() ||
            (await fs.readFile(op.target, "utf8")) !== op.content
          )
            throw new Error(`Metadata changed; recovery stopped: ${op.target}`);
          await fs.unlink(op.target);
        }
      } else {
        const source = await exists(op.source);
        // Started but never done, with the file still at its old name and something else at the
        // new one: the move never happened, and what is at the target is not this batch's to touch.
        if (
          target &&
          same(source, op.fingerprint) &&
          (target.dev !== source!.dev || target.ino !== source!.ino) &&
          !events.some((e) => e.type === "done" && e.index === index)
        ) {
          await putBack(index);
          continue;
        }
        if (source && !same(source, op.fingerprint))
          throw new Error(
            `Original path is occupied; recovery stopped: ${op.source}`,
          );
        // A track whose tags were put back has its old bytes but perhaps not its old time.
        const moved = untagged.get(op.target) ?? op.fingerprint;
        if (target && !same(target, moved))
          throw new Error(`Renamed file changed; recovery stopped: ${op.target}`);
        if (!target && !source)
          throw new Error(
            `Both paths are missing; recovery stopped: ${op.source}`,
          );
        if (target && !source)
          await noReplaceMove({ source: op.target, target: op.source, fingerprint: moved }, io);
        else if (target && source) {
          // Interrupted after link, before unlink: both names must be the same file.
          if (target.dev !== source.dev || target.ino !== source.ino)
            throw new Error(
              `Both paths hold separate files; recovery stopped: ${op.source}`,
            );
          await fs.unlink(op.target);
        }
      }
      await putBack(index);
    }
    await journal.write({ type: "undone" });
    await fs.rm(heldOf(id, journalDir), { force: true }).catch(() => {});
  } finally {
    await journal.flush().catch(() => {});
    await journal.close().catch(() => {});
  }
  return { id, renamed };
}

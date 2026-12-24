/**
 * Writing an album's tags into FLAC and MP3 files, and when asked Ogg Vorbis, Opus and M4A, in place. A file is never rewritten or
 * grown: the new tags go into the space its tags and padding already take, and a file without
 * that room is left as it is. The result is a list of byte ranges to overwrite, each with the
 * bytes it held, so applying writes only those bytes and undo puts them back. A cover that only
 * moves within its range is noted as moved, not copied into the list twice.
 *
 * Only the album fields are set: title, artists, album, track and disc numbers, date and the
 * MusicBrainz IDs. Every other field, artwork included, is kept byte for byte. Anything this
 * cannot parse exactly is skipped rather than rewritten.
 */
import type { Release, ReleaseTrack } from "./music.ts";
import { MOST_FIELDS, type ByteSource } from "./tags.ts";
import type { Shift } from "./types.ts";

/** What Organtic writes into a track: the album fields MusicBrainz gave for it. */
export interface AlbumTags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  track: number;
  trackTotal: number;
  disc: number;
  discTotal: number;
  /** "1997-05-21", as precise as MusicBrainz knows it; null leaves the file's date alone. */
  date: string | null;
  releaseId: string;
  releaseTrackId: string;
  recordingId: string;
}

export function albumTagsOf(release: Release, track: ReleaseTrack): AlbumTags {
  return {
    title: track.title,
    artist: track.artist || release.artist,
    albumArtist: release.artist,
    album: release.title,
    track: track.position,
    trackTotal: release.tracks.filter((other) => other.disc === track.disc).length,
    disc: track.disc,
    discTotal: release.discCount,
    date: release.date ?? (release.year ? String(release.year) : null),
    releaseId: release.id,
    releaseTrackId: track.id,
    recordingId: track.recordingId,
  };
}

/**
 * A stretch of the file to overwrite: the bytes there now, and their replacement of the same
 * length. With `shift`, both leave out the stretches that only move; see `sideOf`.
 */
export interface TagRange {
  at: number;
  before: Uint8Array;
  after: Uint8Array;
  shift?: Shift;
}

/** Why a file's tags are left as they are. */
export type TagSkip = "format" | "setting" | "room" | "form" | "damaged" | "large" | "linked";

export const TAG_SKIPS: Record<TagSkip, string> = {
  format: "Tags are not written to this kind of file.",
  setting: "Writing tags into Ogg, Opus and M4A files is turned off in Settings.",
  room: "Its tags have no room to grow, and the file is not rewritten to make some.",
  form: "Its tags are in an older or unusual form that is not rewritten.",
  damaged: "Its tags could not be read in full, so they are left as they are.",
  large: "Its tags are larger than 16 MB, so they are left as they are.",
  linked: "It shares its data with another file through a hard link, so its tags are left as they are.",
};

export type TagEdit =
  | { kind: "edit"; ranges: TagRange[] }
  | { kind: "unchanged" }
  | { kind: "skip"; reason: TagSkip };

/** The most of a file's tag space read or rewritten. */
const MAX = 16 * 1024 * 1024;

class Skip extends Error {
  readonly reason: TagSkip;
  constructor(reason: TagSkip) {
    super(reason);
    this.reason = reason;
  }
}
const skip = (reason: TagSkip): never => {
  throw new Skip(reason);
};

const encoder = new TextEncoder();
const utf8Of = (text: string) => encoder.encode(text);
const utf8 = new TextDecoder("utf-8");
const latin1 = new TextDecoder("latin1");
const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));
const be24 = (b: Uint8Array, at: number) => (b[at]! << 16) | (b[at + 1]! << 8) | b[at + 2]!;
const be32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | be24(b, at + 1)) >>> 0;
const le32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const le32Bytes = (value: number) => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24];
const be32Bytes = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const synchsafeBytes = (value: number) => [(value >> 21) & 127, (value >> 14) & 127, (value >> 7) & 127, value & 127];

function synchsafe(b: Uint8Array, at: number): number {
  if ((b[at]! | b[at + 1]! | b[at + 2]! | b[at + 3]!) & 0x80) skip("damaged");
  return (b[at]! << 21) | (b[at + 1]! << 14) | (b[at + 2]! << 7) | b[at + 3]!;
}

function concat(parts: (Uint8Array | number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Exactly `length` bytes from `at`, or a skip if the file ends first. */
async function take(source: ByteSource, at: number, length: number): Promise<Uint8Array> {
  if (length > MAX) skip("large");
  const bytes = await source.read(at, length);
  if (bytes.length !== length) skip("damaged");
  return new Uint8Array(bytes);
}

type Run = Shift["runs"][number];
/** A field, frame or item shorter than this is recorded as it is, moved or not. */
const LONG = 4096;
/** The least worth recording as moved once a run is cut to its range or, in Ogg, to its pages. */
const SHORT = 64;

/** The long ones of `parts` that lie in `body`, unchanged, once `parts` are written from `start` on, `gap` bytes before each. */
function runsOf(parts: Uint8Array[], body: Uint8Array, start: number, gap = 0): Run[] {
  const runs: Run[] = [];
  let to = start;
  for (const part of parts) {
    to += gap;
    if (part.length >= LONG && part.buffer === body.buffer)
      runs.push({ from: part.byteOffset - body.byteOffset, to, length: part.length });
    to += part.length;
  }
  return runs;
}

export async function digest(bytes: Uint8Array): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(sum, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The bytes of a range outside its runs, which start at `side` of each. */
function outside(bytes: Uint8Array, runs: Run[], side: "from" | "to"): Uint8Array {
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const run of runs) {
    parts.push(bytes.subarray(at, run[side]));
    at = run[side] + run.length;
  }
  return concat([...parts, bytes.subarray(at)]);
}

/** One side of a range with a `shift`, worked out from all the bytes of the other. */
export function sideOf(range: TagRange & { shift: Shift }, side: "before" | "after", other: Uint8Array): Uint8Array {
  const [from, to] = side === "after" ? (["from", "to"] as const) : (["to", "from"] as const);
  const own = range[side];
  const out = new Uint8Array(range.shift.length);
  let at = 0;
  let used = 0;
  for (const run of range.shift.runs) {
    const gap = run[to] - at;
    out.set(own.subarray(used, used + gap), at);
    used += gap;
    out.set(other.subarray(run[from], run[from] + run.length), run[to]);
    at = run[to] + run.length;
  }
  out.set(own.subarray(used), at);
  return out;
}

/**
 * The part of `after` that differs from `before`, so only changed bytes are written and kept.
 * `runs` are long stretches of `before` that are also in `after`, perhaps at another place.
 */
async function changed(at: number, before: Uint8Array, after: Uint8Array, runs: Run[] = []): Promise<TagRange | null> {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  if (start === before.length) return null;
  let end = before.length;
  while (end > start && before[end - 1] === after[end - 1]) end--;
  const [old, fresh] = [before.slice(start, end), after.slice(start, end)];
  const within = runs.flatMap(({ from, to, length }) => {
    const low = Math.max(0, start - Math.min(from, to));
    const high = Math.min(length, end - Math.max(from, to));
    return high - low >= SHORT ? [{ from: from + low - start, to: to + low - start, length: high - low }] : [];
  });
  if (!within.length) return { at: at + start, before: old, after: fresh };
  return {
    at: at + start,
    before: outside(old, within, "from"),
    after: outside(fresh, within, "to"),
    shift: {
      length: end - start,
      runs: within,
      sums: { before: await digest(old), after: await digest(fresh) },
    },
  };
}

// ---- Vorbis comments in FLAC ----

const VORBIS_ALIASES: Record<string, string> = {
  "ALBUM ARTIST": "ALBUMARTIST",
  ALBUM_ARTIST: "ALBUMARTIST",
  TOTALTRACKS: "TRACKTOTAL",
  TOTALDISCS: "DISCTOTAL",
};

function vorbisFields(tags: AlbumTags): Map<string, string> {
  const fields = new Map<string, string>([
    ["TITLE", tags.title],
    ["ARTIST", tags.artist],
    ["ALBUMARTIST", tags.albumArtist],
    ["ALBUM", tags.album],
    ["TRACKNUMBER", String(tags.track)],
    ["TRACKTOTAL", String(tags.trackTotal)],
    ["DISCNUMBER", String(tags.disc)],
    ["DISCTOTAL", String(tags.discTotal)],
  ]);
  if (tags.date) fields.set("DATE", tags.date);
  fields.set("MUSICBRAINZ_ALBUMID", tags.releaseId);
  fields.set("MUSICBRAINZ_RELEASETRACKID", tags.releaseTrackId);
  fields.set("MUSICBRAINZ_TRACKID", tags.recordingId);
  return fields;
}

/** A comment block's vendor, its fields as raw bytes, and where they end. */
function readVorbis(body: Uint8Array): { vendor: Uint8Array; fields: Uint8Array[]; end: number } {
  if (body.length < 8) skip("damaged");
  const vendorLength = le32(body, 0);
  let offset = 4 + vendorLength;
  if (offset + 4 > body.length) skip("damaged");
  const vendor = body.subarray(4, offset);
  const count = le32(body, offset);
  offset += 4;
  // Each field takes four bytes at least, so a count past that is damage and not many fields.
  if (count > MOST_FIELDS) skip(count * 4 > body.length - offset ? "damaged" : "form");
  const fields: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 4 > body.length) skip("damaged");
    const length = le32(body, offset);
    offset += 4;
    if (offset + length > body.length) skip("damaged");
    fields.push(body.subarray(offset, offset + length));
    offset += length;
  }
  return { vendor, fields, end: offset };
}

/** A comment block that has to be exactly its fields; a skip if anything follows them. */
function parseVorbis(body: Uint8Array): { vendor: Uint8Array; fields: Uint8Array[] } {
  const parsed = readVorbis(body);
  if (parsed.end !== body.length) skip("form");
  return parsed;
}

/**
 * The fields with ours set: each of ours takes the place of the first field it replaces, later
 * copies go, and the rest are added at the end. A field already saying the same is kept as it is.
 */
function mergeVorbis(fields: Uint8Array[], ours: Map<string, string>): Uint8Array[] {
  const out: Uint8Array[] = [];
  const done = new Set<string>();
  for (const raw of fields) {
    const split = raw.indexOf(0x3d);
    const key = split > 0 ? ascii(raw, 0, split).toUpperCase() : "";
    const name = VORBIS_ALIASES[key] ?? key;
    const value = ours.get(name);
    if (value === undefined) {
      out.push(raw);
      continue;
    }
    if (done.has(name)) continue;
    done.add(name);
    const same = key === name && utf8.decode(raw.subarray(split + 1)) === value;
    out.push(same ? raw : utf8Of(`${name}=${value}`));
  }
  for (const [name, value] of ours) if (!done.has(name)) out.push(utf8Of(`${name}=${value}`));
  return out;
}

const vorbisBody = (vendor: Uint8Array, fields: Uint8Array[]) =>
  concat([le32Bytes(vendor.length), vendor, le32Bytes(fields.length), ...fields.flatMap((f) => [le32Bytes(f.length), f])]);
/** The long fields kept from `body`, a comment block read with this vendor, and where `vorbisBody` puts them. */
const vorbisRuns = (vendor: Uint8Array, fields: Uint8Array[], body: Uint8Array) =>
  runsOf(fields, body, 8 + vendor.length, 4);

const blockHead = (type: number, length: number, last: boolean) => [
  (last ? 0x80 : 0) | type,
  (length >> 16) & 255,
  (length >> 8) & 255,
  length & 255,
];

interface Block {
  type: number;
  /** Where its four-byte header starts. */
  at: number;
  length: number;
}

async function flacEdit(source: ByteSource, start: number, tags: AlbumTags): Promise<TagEdit> {
  const blocks: Block[] = [];
  let offset = start + 4;
  for (let last = false; !last; ) {
    if (blocks.length >= 128) skip("damaged");
    const head = await take(source, offset, 4);
    last = (head[0]! & 0x80) !== 0;
    const type = head[0]! & 0x7f;
    const length = be24(head, 1);
    if (type === 127 || offset + 4 + length > source.size) skip("damaged");
    blocks.push({ type, at: offset, length });
    offset += 4 + length;
  }
  const end = offset;
  if (blocks[0]?.type !== 0) skip("damaged");
  const comments = blocks.filter((block) => block.type === 4);
  if (comments.length > 1) skip("form");
  const old = comments[0];
  const held = old && (await take(source, old.at + 4, old.length));
  const parsed = held ? parseVorbis(held) : { vendor: utf8Of("Organtic"), fields: [] };
  const fields = mergeVorbis(parsed.fields, vorbisFields(tags));
  const body = vorbisBody(parsed.vendor, fields);
  if (held && equal(body, held)) return { kind: "unchanged" };

  // The space that may be rewritten: the comment block and padding, side by side ones joined.
  const slots: { at: number; length: number }[] = [];
  for (const block of blocks) {
    if (block.type !== 4 && block.type !== 1) continue;
    const previous = slots.at(-1);
    if (previous && previous.at + previous.length === block.at) previous.length += 4 + block.length;
    else slots.push({ at: block.at, length: 4 + block.length });
  }
  const need = 4 + body.length;
  // What is left of a slot becomes padding, which needs a header of its own.
  const fits = (slot: { length: number }) => slot.length === need || slot.length >= need + 4;
  const home = old && slots.find((slot) => slot.at <= old.at && old.at < slot.at + slot.length);
  const chosen = body.length <= 0xffffff ? (home && fits(home) ? home : slots.find(fits)) : undefined;
  if (!chosen) skip("room");

  const ranges: TagRange[] = [];
  for (const slot of slots) {
    if (slot !== chosen && slot !== home) continue;
    const last = slot.at + slot.length === end;
    const out = new Uint8Array(slot.length);
    let at = 0;
    if (slot === chosen) {
      out.set(blockHead(4, body.length, last && need === slot.length), 0);
      out.set(body, 4);
      at = need;
    }
    if (at < slot.length) {
      const padding = slot.length - at - 4;
      if (padding > 0xffffff) skip("large");
      out.set(blockHead(1, padding, last), at);
    }
    const runs =
      old && held && slot === chosen && slot === home
        ? vorbisRuns(parsed.vendor, fields, held).map((run) => ({ ...run, from: run.from + old.at + 4 - slot.at, to: run.to + 4 }))
        : [];
    const range = await changed(slot.at, await take(source, slot.at, slot.length), out, runs);
    if (range) ranges.push(range);
  }
  return ranges.length ? { kind: "edit", ranges } : { kind: "unchanged" };
}

// ---- ID3v2.3 and ID3v2.4 ----

const MB_OWNER = "http://musicbrainz.org";

interface Frame {
  id: string;
  raw: Uint8Array;
  flags: number;
  data: Uint8Array;
}

// Every UTF-16 unit of a Latin-1 string fits a byte; a surrogate never does.
function isLatin1(text: string) {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0xff) return false;
  return true;
}
const latin1Of = (text: string) => Uint8Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
const utf16Of = (text: string) => {
  const out = new Uint8Array(2 + text.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    out[2 + i * 2] = unit & 255;
    out[3 + i * 2] = unit >> 8;
  }
  return out;
};

/** A text value in an ID3 encoding, with each zero-separated value kept and trailing zeros dropped. */
function decodeText(encoding: number, bytes: Uint8Array): string {
  let text: string;
  if (encoding === 1 || encoding === 2) {
    const bom = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    const little = bom ? bytes[0] === 0xff : encoding === 1;
    const start = bom ? 2 : 0;
    text = new TextDecoder(little ? "utf-16le" : "utf-16be").decode(
      bytes.subarray(start, start + ((bytes.length - start) & ~1)),
    );
  } else text = (encoding === 3 ? utf8 : latin1).decode(bytes);
  return text.replace(/\0+$/, "");
}

/** Where a value that ends at a zero ends: one zero byte, or two on an even boundary in UTF-16. */
function zeroAt(bytes: Uint8Array, start: number, wide: boolean): number {
  if (!wide) {
    const at = bytes.indexOf(0, start);
    return at < 0 ? bytes.length : at;
  }
  for (let at = start; at + 1 < bytes.length; at += 2) if (bytes[at] === 0 && bytes[at + 1] === 0) return at;
  return bytes.length;
}

/** A frame's key, so ours can replace it: the ID, a TXXX's description or a UFID's owner. */
function frameKey(frame: Frame, major: number): string {
  if (frame.flags) return frame.id; // compressed, encrypted or grouped: compared by ID only
  if (frame.id === "TXXX") {
    const wide = frame.data[0] === 1 || frame.data[0] === 2;
    const end = zeroAt(frame.data, 1, wide);
    return `TXXX:${decodeText(frame.data[0]!, frame.data.subarray(1, end)).toLowerCase()}`;
  }
  if (frame.id === "UFID") return `UFID:${latin1.decode(frame.data.subarray(0, zeroAt(frame.data, 0, false)))}`;
  // The date has a frame of its own in each version; the other version's frames give way to it.
  if (["TDRC", "TYER", "TDAT", "TIME"].includes(frame.id)) return major === 4 && frame.id === "TDRC" ? "TDRC" : major === 3 && frame.id === "TYER" ? "TYER" : "date";
  return frame.id;
}

/** A frame's value in words, for telling whether ours already says the same. */
function frameValue(frame: Frame): string | null {
  if (frame.flags || !frame.data.length) return null;
  const encoding = frame.data[0]!;
  if (frame.id === "TXXX") {
    const wide = encoding === 1 || encoding === 2;
    const end = zeroAt(frame.data, 1, wide);
    return decodeText(encoding, frame.data.subarray(end + (wide ? 2 : 1)));
  }
  if (frame.id === "UFID") return latin1.decode(frame.data.subarray(zeroAt(frame.data, 0, false) + 1));
  if (frame.id.startsWith("T")) return decodeText(encoding, frame.data.subarray(1));
  return null;
}

function frameOf(major: number, id: string, data: Uint8Array): Frame {
  const raw = concat([utf8Of(id), major === 4 ? synchsafeBytes(data.length) : be32Bytes(data.length), [0, 0], data]);
  return { id, raw, flags: 0, data };
}

function textFrame(major: number, id: string, value: string): Frame {
  if (major === 4) return frameOf(major, id, concat([[3], utf8Of(value)]));
  return frameOf(major, id, isLatin1(value) ? concat([[0], latin1Of(value)]) : concat([[1], utf16Of(value)]));
}

function userFrame(major: number, description: string, value: string): Frame {
  if (major === 4) return frameOf(major, "TXXX", concat([[3], utf8Of(description), [0], utf8Of(value)]));
  if (isLatin1(value)) return frameOf(major, "TXXX", concat([[0], latin1Of(description), [0], latin1Of(value)]));
  return frameOf(major, "TXXX", concat([[1], utf16Of(description), [0, 0], utf16Of(value)]));
}

/** Our frames, by the key of the frame each replaces, in the order they are added. */
function id3Frames(major: number, tags: AlbumTags): Map<string, Frame> {
  const frames = new Map<string, Frame>([
    ["TIT2", textFrame(major, "TIT2", tags.title)],
    ["TPE1", textFrame(major, "TPE1", tags.artist)],
    ["TPE2", textFrame(major, "TPE2", tags.albumArtist)],
    ["TALB", textFrame(major, "TALB", tags.album)],
    ["TRCK", textFrame(major, "TRCK", `${tags.track}/${tags.trackTotal}`)],
    ["TPOS", textFrame(major, "TPOS", `${tags.disc}/${tags.discTotal}`)],
  ]);
  if (tags.date) {
    const id = major === 4 ? "TDRC" : "TYER";
    frames.set(id, textFrame(major, id, major === 4 ? tags.date : tags.date.slice(0, 4)));
  }
  frames.set("TXXX:musicbrainz album id", userFrame(major, "MusicBrainz Album Id", tags.releaseId));
  frames.set("TXXX:musicbrainz release track id", userFrame(major, "MusicBrainz Release Track Id", tags.releaseTrackId));
  frames.set(`UFID:${MB_OWNER}`, frameOf(major, "UFID", concat([latin1Of(MB_OWNER), [0], latin1Of(tags.recordingId)])));
  return frames;
}

async function id3Edit(source: ByteSource, tags: AlbumTags): Promise<TagEdit> {
  const head = await take(source, 0, 10);
  const major = head[3]!;
  // ID3v2.2, unsynchronised tags, extended headers and footers are left alone.
  if ((major !== 3 && major !== 4) || head[4] !== 0 || head[5]! & 0xd0) skip("form");
  const size = synchsafe(head, 6);
  if (10 + size > source.size) skip("damaged");
  const body = await take(source, 10, size);

  const frames: Frame[] = [];
  let offset = 0;
  while (offset < body.length && body[offset] !== 0) {
    if (offset + 10 > body.length) skip("damaged");
    if (frames.length >= MOST_FIELDS) skip("form");
    const id = ascii(body, offset, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) skip("damaged");
    const length = major === 4 ? synchsafe(body, offset + 4) : be32(body, offset + 4);
    const end = offset + 10 + length;
    if (end > body.length) skip("damaged");
    frames.push({ id, raw: body.subarray(offset, end), flags: body[offset + 9]!, data: body.subarray(offset + 10, end) });
    offset = end;
  }
  // Padding is zeros; anything else means the frames were not read as they were written.
  if (body.subarray(offset).some((byte) => byte !== 0)) skip("damaged");

  const ours = id3Frames(major, tags);
  const replaced = new Set([...ours.keys(), ...(tags.date ? ["date"] : [])]);
  const out: Uint8Array[] = [];
  const done = new Set<string>();
  for (const frame of frames) {
    const key = frameKey(frame, major);
    if (!replaced.has(key)) {
      out.push(frame.raw);
      continue;
    }
    if (key === "date" || done.has(key)) continue;
    done.add(key);
    const mine = ours.get(key)!;
    out.push(frame.id === mine.id && frameValue(frame) === frameValue(mine) ? frame.raw : mine.raw);
  }
  for (const [key, frame] of ours) if (!done.has(key)) out.push(frame.raw);

  const frameBytes = concat(out);
  if (frameBytes.length > body.length) skip("room");
  const after = new Uint8Array(body.length);
  after.set(frameBytes);
  const range = await changed(10, body, after, runsOf(out, body, 0));
  return range ? { kind: "edit", ranges: [range] } : { kind: "unchanged" };
}

// ---- Ogg Vorbis and Opus ----

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let bit = 0; bit < 8; bit++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

/** An Ogg page's checksum: over the whole page, its own four checksum bytes read as zeros. */
function oggCrc(page: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < page.length; i++) {
    const byte = i >= 22 && i < 26 ? 0 : page[i]!;
    crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 255]!) >>> 0;
  }
  return crc;
}

interface Page {
  at: number;
  bytes: Uint8Array;
}
/** Runs of a packet as runs of the file from `start` on: a page's header cuts a run in two. */
function runsInPages(runs: Run[], pieces: Piece[], start: number): Run[] {
  let offset = 0;
  const placed = pieces.map(({ page, at, length }) => {
    const piece = { offset, end: offset + length, at: page.at + at - start };
    offset += length;
    return piece;
  });
  // Runs are in order on both sides, so each side only ever goes on to later pieces.
  let [read, written] = [0, 0];
  return runs.flatMap(({ from, to, length }) => {
    const out: Run[] = [];
    for (let done = 0; done < length; ) {
      while (placed[read]!.end <= from + done) read++;
      while (placed[written]!.end <= to + done) written++;
      const [source, target] = [placed[read]!, placed[written]!];
      const part = Math.min(length - done, source.end - from - done, target.end - to - done);
      out.push({ from: source.at + from + done - source.offset, to: target.at + to + done - target.offset, length: part });
      done += part;
    }
    return out;
  });
}
/** Part of a packet: where it lies in a page. */
interface Piece {
  page: Page;
  at: number;
  length: number;
}

/**
 * A packet's length is told by its pages' segment tables, so the comment packet keeps its
 * length: the new comments go in its own space, and what is left over is zeros after them,
 * the padding taggers such as Picard leave there. Only the packet's bytes and its pages'
 * checksums change; no page grows, moves or is renumbered.
 */
async function oggEdit(source: ByteSource, tags: AlbumTags): Promise<TagEdit> {
  const packets: Piece[][] = [];
  let current: Piece[] = [];
  let serial: number | null = null;
  let read = 0;
  for (let offset = 0; packets.length < 2; ) {
    const head = await take(source, offset, 27);
    if (ascii(head, 0, 4) !== "OggS" || head[4] !== 0) skip("damaged");
    const segments = head[26]!;
    const table = await take(source, offset + 27, segments);
    const length = 27 + segments + table.reduce((sum, lacing) => sum + lacing, 0);
    read += length;
    if (read > MAX) skip("large");
    const page = { at: offset, bytes: await take(source, offset, length) };
    if (serial === null) {
      if (!(head[5]! & 2)) skip("damaged");
      serial = le32(head, 14);
    }
    // Another stream's pages among the headers: a file of several streams is left alone.
    else if (le32(head, 14) !== serial) skip("form");
    if (le32(page.bytes, 22) !== oggCrc(page.bytes)) skip("damaged");
    let at = 27 + segments;
    for (const lacing of table) {
      const previous = current.at(-1);
      if (previous?.page === page && previous.at + previous.length === at) previous.length += lacing;
      else if (lacing) current.push({ page, at, length: lacing });
      at += lacing;
      // A lacing value under 255 ends the packet.
      if (lacing < 255) {
        packets.push(current);
        current = [];
        if (packets.length === 2) break;
      }
    }
    offset += length;
  }
  const bytesOf = (pieces: Piece[]) => concat(pieces.map(({ page, at, length }) => page.bytes.subarray(at, at + length)));
  const [identification, comment] = [bytesOf(packets[0]!), bytesOf(packets[1]!)];
  const vorbis = ascii(identification, 0, 7) === "\x01vorbis";
  if (!vorbis && ascii(identification, 0, 8) !== "OpusHead") skip("format");
  const magic = vorbis ? "\x03vorbis" : "OpusTags";
  if (ascii(comment, 0, magic.length) !== magic) skip("damaged");
  const body = comment.subarray(magic.length);
  const parsed = readVorbis(body);
  let rest = body.subarray(parsed.end);
  if (vorbis) {
    // A Vorbis comment packet ends with a framing bit; zeros after it are padding.
    if (!rest.length || !(rest[0]! & 1)) skip("damaged");
    rest = rest.subarray(1);
    if (rest.some((byte) => byte !== 0)) skip("form");
  }
  // In Opus, data after the comments with its first bit set is to be kept, not written over.
  else if (rest.length && rest[0]! & 1) skip("form");

  const fields = mergeVorbis(parsed.fields, vorbisFields(tags));
  const fresh = concat([
    latin1Of(magic),
    vorbisBody(parsed.vendor, fields),
    vorbis ? [1] : [],
  ]);
  if (equal(fresh, comment.subarray(0, fresh.length))) return { kind: "unchanged" };
  if (fresh.length > comment.length) skip("room");
  const after = new Uint8Array(comment.length);
  after.set(fresh);

  const pages = new Map<Page, Uint8Array>();
  let from = 0;
  for (const { page, at, length } of packets[1]!) {
    const copy = pages.get(page) ?? Uint8Array.from(page.bytes);
    copy.set(after.subarray(from, from + length), at);
    from += length;
    pages.set(page, copy);
  }
  for (const copy of pages.values()) copy.set(le32Bytes(oggCrc(copy)), 22);
  const ranges: TagRange[] = [];
  const kept = vorbisRuns(parsed.vendor, fields, body).map((run) => ({
    ...run,
    from: run.from + magic.length,
    to: run.to + magic.length,
  }));
  // The packet's pages follow one another, so a cover that moves from page to page is one range.
  if (kept.length) {
    const start = packets[1]![0]!.page.at;
    const runs = runsInPages(kept, packets[1]!, start);
    const range = await changed(start, concat([...pages.keys()].map((page) => page.bytes)), concat([...pages.values()]), runs);
    if (range) ranges.push(range);
  } else
    for (const [page, copy] of pages) {
      const range = await changed(page.at, page.bytes, copy);
      if (range) ranges.push(range);
    }
  return ranges.length ? { kind: "edit", ranges } : { kind: "unchanged" };
}

// ---- MP4 item lists (M4A) ----

interface Atom {
  type: string;
  at: number;
  /** The header's length: 8, or 16 with a 64-bit size. */
  head: number;
  size: number;
  /** Its size is given as "to the end of the file". */
  open: boolean;
}

/** The boxes directly inside `start`..`end`, by their headers. */
async function atoms(source: ByteSource, start: number, end: number): Promise<Atom[]> {
  const out: Atom[] = [];
  for (let offset = start; offset < end; ) {
    if (out.length >= 4096 || offset + 8 > end) skip("damaged");
    const bytes = await take(source, offset, Math.min(16, end - offset));
    let size = be32(bytes, 0);
    let head = 8;
    if (size === 1) {
      if (bytes.length < 16) skip("damaged");
      size = be32(bytes, 8) * 2 ** 32 + be32(bytes, 12);
      head = 16;
    }
    const open = size === 0;
    if (open) size = end - offset;
    if (size < head || offset + size > end) skip("damaged");
    out.push({ type: ascii(bytes, 4, 4), at: offset, head, size, open });
    offset += size;
  }
  return out;
}

/** The boxes inside part of a box already read, with no 64-bit or open sizes. */
function boxesIn(bytes: Uint8Array, start: number, end: number) {
  const out: { type: string; at: number; start: number; end: number }[] = [];
  for (let at = start; at < end; ) {
    if (at + 8 > end) skip("damaged");
    if (out.length >= MOST_FIELDS) skip("form");
    const size = be32(bytes, at);
    if (size === 0 || size === 1) skip("form");
    if (size < 8 || at + size > end) skip("damaged");
    out.push({ type: ascii(bytes, at + 4, 4), at, start: at + 8, end: at + size });
    at += size;
  }
  return out;
}

const box = (type: string, ...parts: (Uint8Array | number[])[]) => {
  const body = concat(parts);
  return concat([be32Bytes(8 + body.length), latin1Of(type), body]);
};
/** A `data` box: its type code (1 for UTF-8 text, 0 for numbers in their own layout), a zero locale, the value. */
const dataBox = (type: number, value: Uint8Array | number[]) => box("data", be32Bytes(type), [0, 0, 0, 0], value);
const ITUNES = "com.apple.iTunes";
const be16Bytes = (value: number) => [(Math.min(value, 0xffff) >> 8) & 255, Math.min(value, 0xffff) & 255];

interface Item {
  raw: Uint8Array;
  /** Whether an item's `data` already says this. */
  says(type: number, value: Uint8Array): boolean;
}

/** Our items, by the key of the item each replaces, in the order they are added. Picard's names. */
function mp4Items(tags: AlbumTags): Map<string, Item> {
  const text = (type: string, value: string): Item => ({
    raw: box(type, dataBox(1, utf8Of(value))),
    says: (code, bytes) => code === 1 && utf8.decode(bytes) === value,
  });
  const pair = (type: string, number: number, total: number, tail: number[]): Item => ({
    raw: box(type, dataBox(0, [0, 0, ...be16Bytes(number), ...be16Bytes(total), ...tail])),
    says: (code, bytes) =>
      code === 0 && bytes.length >= 6 && ((bytes[2]! << 8) | bytes[3]!) === number && ((bytes[4]! << 8) | bytes[5]!) === total,
  });
  const free = (name: string, value: string): Item => ({
    raw: box("----", box("mean", [0, 0, 0, 0], latin1Of(ITUNES)), box("name", [0, 0, 0, 0], utf8Of(name)), dataBox(1, utf8Of(value))),
    says: (code, bytes) => code === 1 && utf8.decode(bytes) === value,
  });
  const items = new Map<string, Item>([
    ["\u00a9nam", text("\u00a9nam", tags.title)],
    ["\u00a9ART", text("\u00a9ART", tags.artist)],
    ["aART", text("aART", tags.albumArtist)],
    ["\u00a9alb", text("\u00a9alb", tags.album)],
    ["trkn", pair("trkn", tags.track, tags.trackTotal, [0, 0])],
    ["disk", pair("disk", tags.disc, tags.discTotal, [])],
  ]);
  if (tags.date) items.set("\u00a9day", text("\u00a9day", tags.date));
  items.set("----:musicbrainz album id", free("MusicBrainz Album Id", tags.releaseId));
  items.set("----:musicbrainz release track id", free("MusicBrainz Release Track Id", tags.releaseTrackId));
  items.set("----:musicbrainz track id", free("MusicBrainz Track Id", tags.recordingId));
  return items;
}

/** An item's key, so ours can replace it, and its `data` box. */
function itemOf(list: Uint8Array, item: { type: string; start: number; end: number }) {
  const inside = item.type === "covr" ? [] : boxesIn(list, item.start, item.end);
  const data = inside.find((child) => child.type === "data" && child.end - child.start >= 8);
  const value = data && { type: be32(list, data.start) & 0xffffff, bytes: list.subarray(data.start + 8, data.end) };
  if (item.type !== "----") return { key: item.type, value };
  const part = (type: string) => {
    const found = inside.find((child) => child.type === type && child.end - child.start >= 4);
    return found ? utf8.decode(list.subarray(found.start + 4, found.end)) : "";
  };
  return { key: part("mean") === ITUNES ? `----:${part("name").toLowerCase()}` : "----", value };
}

/**
 * The item list is rebuilt with ours set, and takes its new length from a `free` box beside it,
 * or beside the box it is the last of: iTunes and Picard leave one there. The boxes between
 * change their sizes, nothing moves past the `free` box, and the audio's offsets stay true.
 */
async function mp4Edit(source: ByteSource, tags: AlbumTags): Promise<TagEdit> {
  const top = await atoms(source, 0, source.size);
  const moovs = top.filter((atom) => atom.type === "moov");
  if (moovs.length !== 1) skip(moovs.length ? "form" : "damaged");
  const moov = moovs[0]!;
  const inside = (atom: Atom) => atoms(source, atom.at + atom.head, atom.at + atom.size);
  const inMoov = await inside(moov);
  const udta = inMoov.find((atom) => atom.type === "udta") ?? skip("room");
  const inUdta = await inside(udta);
  const meta = inUdta.find((atom) => atom.type === "meta") ?? skip("room");
  // `meta` is a full box, with four bytes of version and flags first, except in older QuickTime files.
  const peek = await take(source, meta.at + meta.head, 12);
  const full = ascii(peek, 4, 4) !== "hdlr";
  if (full && be32(peek, 0) !== 0) skip("form");
  const inMeta = await atoms(source, meta.at + meta.head + (full ? 4 : 0), meta.at + meta.size);
  const ilst = inMeta.find((atom) => atom.type === "ilst") ?? skip("room");
  if ([moov, udta, meta, ilst].some((atom) => atom.open)) skip("form");

  const list = await take(source, ilst.at, ilst.size);
  const ours = mp4Items(tags);
  const out: Uint8Array[] = [];
  const done = new Set<string>();
  for (const item of boxesIn(list, ilst.head, list.length)) {
    const raw = list.subarray(item.at, item.end);
    const { key, value } = itemOf(list, item);
    const mine = ours.get(key);
    if (!mine) {
      out.push(raw);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    out.push(value && mine.says(value.type, value.bytes) ? raw : mine.raw);
  }
  for (const [key, item] of ours) if (!done.has(key)) out.push(item.raw);
  const fresh = box("ilst", ...out);
  if (fresh.length === list.length && equal(fresh, list)) return { kind: "unchanged" };
  const delta = fresh.length - ilst.size;

  // Out from the item list: a `free` box right after it, or after the box it ends, and so on.
  const levels: [Atom, Atom[]][] = [
    [ilst, inMeta],
    [meta, inUdta],
    [udta, inMoov],
    [moov, top],
  ];
  const grown: Atom[] = [];
  let free: Atom | undefined;
  for (const [i, [atom, siblings]] of levels.entries()) {
    const next = siblings.find((sibling) => sibling.at === atom.at + atom.size);
    if (next) {
      if ((next.type === "free" || next.type === "skip") && next.head === 8 && !next.open) free = next;
      break;
    }
    const parent = levels[i + 1]?.[0];
    if (parent) grown.push(parent);
  }
  const padding = (type: string, size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set([...be32Bytes(size), ...latin1Of(type)]);
    return bytes;
  };

  const ranges: TagRange[] = [];
  let after: Uint8Array;
  if (delta === 0) after = fresh;
  // Shorter by enough for a box header: a `free` box of its own takes up the rest.
  else if (delta <= -8) after = concat([fresh, padding("free", -delta)]);
  else if (free && (free.size === delta || free.size - delta >= 8)) {
    after = concat([fresh, free.size === delta ? [] : padding(free.type, free.size - delta)]);
    for (const atom of grown) {
      const size = atom.size + delta;
      const field = atom.head === 16 ? [...be32Bytes(Math.floor(size / 2 ** 32)), ...be32Bytes(size >>> 0)] : be32Bytes(size);
      if (atom.head === 8 && size > 0xffffffff) skip("large");
      const at = atom.at + (atom.head === 16 ? 8 : 0);
      const range = await changed(at, await take(source, at, field.length), Uint8Array.from(field));
      if (range) ranges.push(range);
    }
  } else return skip("room");
  const range = await changed(ilst.at, await take(source, ilst.at, after.length), after, runsOf(out, list, 8));
  if (range) ranges.push(range);
  return ranges.length ? { kind: "edit", ranges } : { kind: "unchanged" };
}

// ----

/** Bytes as the plan and its record keep them. btoa and atob exist in Node and the browser. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * How to write an album's tags into a file in place: the byte ranges to overwrite, or that the
 * file already says this, or why it is left alone. Ogg Vorbis, Opus and M4A files are written
 * only with `others`. Reads only the tag space; never throws.
 */
export async function planTagEdit(source: ByteSource, tags: AlbumTags, others = false): Promise<TagEdit> {
  try {
    const head = await source.read(0, 12);
    const id3 = head.length >= 10 && ascii(head, 0, 3) === "ID3";
    const skipped = id3 ? 10 + synchsafe(head, 6) + (head[5]! & 0x10 ? 10 : 0) : 0;
    const marker = id3 ? await source.read(skipped, 4) : head.subarray(0, 4);
    if (marker.length === 4 && ascii(marker, 0, 4) === "fLaC") return await flacEdit(source, skipped, tags);
    const ogg = ascii(head, 0, 4) === "OggS";
    if ((ogg || ascii(head, 4, 4) === "ftyp") && !others) return { kind: "skip", reason: "setting" };
    if (ogg) return await oggEdit(source, tags);
    if (ascii(head, 4, 4) === "ftyp") return await mp4Edit(source, tags);
    if (id3) return await id3Edit(source, tags);
    // An MPEG audio frame with no ID3v2 tag in front: a tag would have to be inserted.
    if (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) return { kind: "skip", reason: "room" };
    return { kind: "skip", reason: "format" };
  } catch (error) {
    return { kind: "skip", reason: error instanceof Skip ? error.reason : "damaged" };
  }
}

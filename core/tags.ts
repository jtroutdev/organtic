/**
 * Reading the tags inside an audio file: ID3v2 and ID3v1, FLAC and Ogg (Vorbis and Opus)
 * comments, and MP4 item lists. Only the handful of fields matching needs are read, never
 * written. A file is untrusted input, so every length it states is checked against what was
 * actually read, the bytes read in all are capped, and a damaged tag gives what could be read
 * before the damage rather than an error.
 */

/** What a file's tags say. A field the file does not carry is left out. */
export interface AudioTags {
  title?: string;
  artist?: string;
  albumArtist?: string;
  album?: string;
  track?: number;
  trackTotal?: number;
  disc?: number;
  discTotal?: number;
  year?: number;
  /** The MusicBrainz release the file was tagged from, by a tagger such as Picard. */
  releaseId?: string;
  durationMs?: number;
}

/** Where the bytes come from: a file on disk, or a buffer in tests and the browser preview. */
export interface ByteSource {
  size: number;
  /** Up to `length` bytes from `offset`; fewer at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function bufferSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
}

/** The most any one file is read for its tags; embedded artwork is skipped, not read. */
const BUDGET = 4 * 1024 * 1024;
/**
 * The most separate reads for one file: a file made of tiny boxes or pages would otherwise be
 * read a few bytes at a time until the budget is spent.
 */
const MOST_READS = 8192;
/** The most comments, or ID3 frames, looked at in one file. Real files hold a few dozen. */
export const MOST_FIELDS = 4096;
/** The longest text field kept. */
const TEXT_LIMIT = 500;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A source that stops reading once the budget is spent. */
function budgeted(source: ByteSource) {
  let left = BUDGET;
  let reads = 0;
  return {
    size: source.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      if (offset < 0 || offset >= source.size || length <= 0 || left <= 0 || ++reads > MOST_READS) return new Uint8Array();
      const want = Math.min(length, left, source.size - offset);
      left -= want;
      return source.read(offset, want);
    },
  };
}
type Reader = ReturnType<typeof budgeted>;

/** Joins byte arrays; spread arguments would overflow the stack on a large field. */
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");
const ascii = (bytes: Uint8Array, start: number, length: number) =>
  latin1.decode(bytes.subarray(start, start + length));
const be32 = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const le32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const synchsafe = (b: Uint8Array, at: number) =>
  ((b[at]! & 0x7f) << 21) | ((b[at + 1]! & 0x7f) << 14) | ((b[at + 2]! & 0x7f) << 7) | (b[at + 3]! & 0x7f);

/** Text as a tag holds it: control characters dropped, trimmed, and cut to a sane length. */
function clean(text: string): string | undefined {
  const value = text
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TEXT_LIMIT);
  return value || undefined;
}

/** "3", "03/12" or "3 of 12" as a number and a total, each kept only within range. */
function numberPair(text: string | undefined, max: number): [number?, number?] {
  const match = /^\s*(\d{1,4})\s*(?:(?:\/|of)\s*(\d{1,4}))?/.exec(text ?? "");
  const within = (value?: string) => {
    const number = Number(value);
    return value !== undefined && number >= 1 && number <= max ? number : undefined;
  };
  return [within(match?.[1]), within(match?.[2])];
}

const yearOf = (text: string | undefined) => {
  const year = Number(/^\s*(\d{4})/.exec(text ?? "")?.[1]);
  return year >= 1000 && year <= 2999 ? year : undefined;
};

/** Fills what the tags do not already say, so the first source to name a field wins. */
function fill(tags: AudioTags, field: keyof AudioTags, value: string | number | undefined) {
  if (value === undefined || tags[field] !== undefined) return;
  (tags as Record<string, string | number>)[field] = value;
}

/** A named field of a Vorbis comment, an ID3 frame or an MP4 atom, put where it belongs. */
function put(tags: AudioTags, name: string, raw: string) {
  const value = clean(raw);
  if (!value) return;
  switch (name) {
    case "title":
    case "artist":
    case "album":
      return fill(tags, name, value);
    case "albumartist":
    case "album artist":
    case "album_artist":
      return fill(tags, "albumArtist", value);
    case "track":
    case "tracknumber": {
      const [number, total] = numberPair(value, 999);
      fill(tags, "track", number);
      return fill(tags, "trackTotal", total);
    }
    case "tracktotal":
    case "totaltracks":
      return fill(tags, "trackTotal", numberPair(value, 999)[0]);
    case "disc":
    case "discnumber": {
      const [number, total] = numberPair(value, 99);
      fill(tags, "disc", number);
      return fill(tags, "discTotal", total);
    }
    case "disctotal":
    case "totaldiscs":
      return fill(tags, "discTotal", numberPair(value, 99)[0]);
    case "date":
    case "year":
    case "originaldate":
      return fill(tags, "year", yearOf(value));
    case "musicbrainz album id":
    case "musicbrainz_albumid": {
      const id = value.toLowerCase();
      return fill(tags, "releaseId", MBID.test(id) ? id : undefined);
    }
  }
}

// ---- ID3v2 ----

const ID3_FRAMES: Record<string, string> = {
  TIT2: "title", TT2: "title",
  TPE1: "artist", TP1: "artist",
  TPE2: "albumartist", TP2: "albumartist",
  TALB: "album", TAL: "album",
  TRCK: "track", TRK: "track",
  TPOS: "disc", TPA: "disc",
  TDRC: "date", TYER: "year", TYE: "year", TDOR: "originaldate", TORY: "originaldate",
};

/** Removes the zero byte ID3 inserts after every 0xFF so the tag is not taken for audio. */
function unsynchronise(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[length++] = bytes[i]!;
    if (bytes[i] === 0xff && bytes[i + 1] === 0) i++;
  }
  return out.subarray(0, length);
}

/** An ID3 text value; with several (ID3v2.4 separates them with a zero), the first. */
function id3Text(bytes: Uint8Array): string {
  const encoding = bytes[0];
  const body = bytes.subarray(1);
  let text: string;
  if (encoding === 1 || encoding === 2) {
    // UTF-16 with a byte-order mark, or big-endian without one.
    const bom = (body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff);
    const little = bom ? body[0] === 0xff : encoding === 1;
    const start = bom ? 2 : 0;
    const units = body.subarray(start, start + ((body.length - start) & ~1));
    text = new TextDecoder(little ? "utf-16le" : "utf-16be").decode(units);
  } else text = (encoding === 3 ? utf8 : latin1).decode(body);
  return text.split("\0").find((part) => part.trim()) ?? "";
}

/** A TXXX frame's description and value. */
function id3UserText(bytes: Uint8Array): [string, string] {
  const encoding = bytes[0];
  const wide = encoding === 1 || encoding === 2;
  // The description ends at a zero (two in UTF-16, on an even boundary).
  let end = 1;
  if (wide) {
    while (end + 1 < bytes.length && (bytes[end] !== 0 || bytes[end + 1] !== 0)) end += 2;
  } else while (end < bytes.length && bytes[end] !== 0) end++;
  const description = id3Text(bytes.subarray(0, end));
  const value = id3Text(concat([Uint8Array.of(encoding ?? 0), bytes.subarray(end + (wide ? 2 : 1))]));
  return [description, value];
}

/** The size of an ID3v2 tag at the start of the bytes, header included; 0 if there is none. */
function id3Size(head: Uint8Array): number {
  if (head.length < 10 || ascii(head, 0, 3) !== "ID3") return 0;
  return 10 + synchsafe(head, 6) + (head[5]! & 0x10 ? 10 : 0);
}

async function readId3v2(reader: Reader, at: number, tags: AudioTags) {
  const head = await reader.read(at, 10);
  if (!id3Size(head)) return;
  const major = head[3]!;
  if (major < 2 || major > 4) return;
  const flags = head[5]!;
  let body = await reader.read(at + 10, synchsafe(head, 6));
  if (flags & 0x80 && major < 4) body = unsynchronise(body);
  let offset = 0;
  if (flags & 0x40 && major === 3) offset = 4 + be32(body, 0);
  else if (flags & 0x40 && major === 4) offset = synchsafe(body, 0);
  const idLength = major === 2 ? 3 : 4;
  const headLength = major === 2 ? 6 : 10;
  for (let frames = 0; frames < MOST_FIELDS && offset + headLength <= body.length; frames++) {
    if (body[offset] === 0) break; // padding
    const id = ascii(body, offset, idLength);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const size =
      major === 2
        ? (body[offset + 3]! << 16) | (body[offset + 4]! << 8) | body[offset + 5]!
        : major === 4
          ? synchsafe(body, offset + 4)
          : be32(body, offset + 4);
    const format = major === 2 ? 0 : body[offset + 9]!;
    const start = offset + headLength;
    offset = start + size;
    if (size <= 0 || offset > body.length) break;
    let data = body.subarray(start, offset);
    if (major === 3) {
      if (format & 0xc0) continue; // compressed or encrypted
      if (format & 0x20) data = data.subarray(1);
    } else if (major === 4) {
      if (format & 0x0c) continue;
      if (format & 0x40) data = data.subarray(1);
      if (format & 0x01) data = data.subarray(4);
      if (format & 0x02 || flags & 0x80) data = unsynchronise(data);
    }
    if (id === "TXXX" || id === "TXX") {
      const [description, value] = id3UserText(data);
      put(tags, description.toLowerCase(), value);
    } else if (ID3_FRAMES[id]) put(tags, ID3_FRAMES[id], id3Text(data));
  }
}

/** ID3v1, the last 128 bytes of older MP3 files; it only fills what ID3v2 left empty. */
async function readId3v1(reader: Reader, tags: AudioTags) {
  if (reader.size < 128) return;
  const bytes = await reader.read(reader.size - 128, 128);
  if (bytes.length < 128 || ascii(bytes, 0, 3) !== "TAG") return;
  const field = (start: number, length: number) => ascii(bytes, start, length).split("\0")[0] ?? "";
  put(tags, "title", field(3, 30));
  put(tags, "artist", field(33, 30));
  put(tags, "album", field(63, 30));
  put(tags, "year", field(93, 4));
  // ID3v1.1 keeps the track number in the comment's last byte, after a zero.
  if (bytes[125] === 0 && bytes[126]) put(tags, "track", String(bytes[126]));
}

// ---- Vorbis comments (FLAC, Ogg Vorbis, Opus) ----

/** Reads what it can of a Vorbis comment block, stopping at the first field cut short. */
function readVorbisComment(bytes: Uint8Array, tags: AudioTags) {
  if (bytes.length < 8) return;
  let offset = 4 + le32(bytes, 0);
  if (offset + 4 > bytes.length) return;
  const count = le32(bytes, offset);
  offset += 4;
  for (let i = 0; i < Math.min(count, MOST_FIELDS) && offset + 4 <= bytes.length; i++) {
    const length = le32(bytes, offset);
    offset += 4;
    if (offset + length > bytes.length) return;
    // Only short fields are decoded; a long one is artwork or lyrics.
    if (length <= 4096) {
      const field = utf8.decode(bytes.subarray(offset, offset + length));
      const split = field.indexOf("=");
      if (split > 0) put(tags, field.slice(0, split).toLowerCase(), field.slice(split + 1));
    }
    offset += length;
  }
}

async function readFlac(reader: Reader, at: number, tags: AudioTags) {
  let offset = at + 4;
  for (let blocks = 0; blocks < 128; blocks++) {
    const head = await reader.read(offset, 4);
    if (head.length < 4) return;
    const last = head[0]! & 0x80;
    const type = head[0]! & 0x7f;
    const length = (head[1]! << 16) | (head[2]! << 8) | head[3]!;
    offset += 4;
    if (type === 0 && length >= 18) {
      const info = await reader.read(offset, 18);
      if (info.length === 18) {
        const rate = (info[10]! << 12) | (info[11]! << 4) | (info[12]! >> 4);
        const samples = (info[13]! & 0x0f) * 2 ** 32 + be32(info, 14);
        if (rate && samples) fill(tags, "durationMs", Math.round((samples / rate) * 1000));
      }
    } else if (type === 4) readVorbisComment(await reader.read(offset, length), tags);
    offset += length;
    if (last) return;
  }
}

/**
 * The first two packets of an Ogg file's first stream: the codec's identification and its
 * comments. The comment packet can run over many pages when artwork is embedded in it, so it
 * is cut off at a limit and read as far as it goes.
 */
async function oggHeaders(reader: Reader): Promise<{ packets: Uint8Array[]; serial: number } | null> {
  const packets: Uint8Array[] = [];
  let current: Uint8Array[] = [];
  let currentLength = 0;
  let serial: number | null = null;
  let offset = 0;
  const limit = 1024 * 1024;
  for (let pages = 0; pages < 512 && packets.length < 2; pages++) {
    const head = await reader.read(offset, 27);
    if (head.length < 27 || ascii(head, 0, 4) !== "OggS") break;
    const segments = head[26]!;
    const table = await reader.read(offset + 27, segments);
    if (table.length < segments) break;
    const pageSerial = le32(head, 14);
    serial ??= pageSerial;
    const dataLength = table.reduce((sum, value) => sum + value, 0);
    const start = offset + 27 + segments;
    offset = start + dataLength;
    if (pageSerial !== serial) continue;
    const data = await reader.read(start, dataLength);
    let at = 0;
    for (const lacing of table) {
      if (currentLength < limit) current.push(data.subarray(at, at + lacing));
      currentLength += lacing;
      at += lacing;
      // A lacing value under 255 ends the packet.
      if (lacing < 255) {
        packets.push(concat(current).subarray(0, limit));
        current = [];
        currentLength = 0;
        if (packets.length === 2) break;
      }
    }
  }
  if (serial === null || !packets.length) return null;
  // A comment packet cut off at the limit is still read as far as it goes.
  if (packets.length === 1 && current.length) packets.push(concat(current));
  return { packets, serial };
}

/** The last granule position of a stream, from the final pages of the file. */
async function lastGranule(reader: Reader, serial: number): Promise<number | null> {
  const span = Math.min(reader.size, 65536);
  const tail = await reader.read(reader.size - span, span);
  for (let at = tail.length - 27; at >= 0; at--) {
    if (tail[at] !== 0x4f || ascii(tail, at, 4) !== "OggS" || le32(tail, at + 14) !== serial) continue;
    const granule = le32(tail, at + 6) + le32(tail, at + 10) * 2 ** 32;
    return granule > 0 && granule < 2 ** 52 ? granule : null;
  }
  return null;
}

async function readOgg(reader: Reader, tags: AudioTags) {
  const headers = await oggHeaders(reader);
  if (!headers) return;
  const [identification, comment] = headers.packets;
  if (!identification) return;
  let rate = 0;
  let preSkip = 0;
  if (ascii(identification, 0, 7) === "\x01vorbis") {
    rate = le32(identification, 12);
    if (comment && ascii(comment, 0, 7) === "\x03vorbis") readVorbisComment(comment.subarray(7), tags);
  } else if (ascii(identification, 0, 8) === "OpusHead") {
    rate = 48000;
    preSkip = identification[10]! | (identification[11]! << 8);
    if (comment && ascii(comment, 0, 8) === "OpusTags") readVorbisComment(comment.subarray(8), tags);
  } else return;
  const granule = rate ? await lastGranule(reader, headers.serial) : null;
  if (granule && granule > preSkip)
    fill(tags, "durationMs", Math.round(((granule - preSkip) / rate) * 1000));
}

// ---- MP4 ----

interface Box {
  type: string;
  /** Where the box's contents start, after its header. */
  start: number;
  end: number;
}

/** The boxes directly inside `start`..`end`, read a header at a time. */
async function* boxes(reader: Reader, start: number, end: number): AsyncGenerator<Box> {
  let offset = start;
  for (let count = 0; count < 4096 && offset + 8 <= end; count++) {
    const head = await reader.read(offset, 16);
    if (head.length < 8) return;
    let size = be32(head, 0);
    let headLength = 8;
    if (size === 1) {
      if (head.length < 16) return;
      size = be32(head, 8) * 2 ** 32 + be32(head, 12);
      headLength = 16;
    } else if (size === 0) size = end - offset;
    if (size < headLength || offset + size > end) return;
    yield { type: ascii(head, 4, 4), start: offset + headLength, end: offset + size };
    offset += size;
  }
}

async function child(reader: Reader, parent: Box, type: string): Promise<Box | undefined> {
  for await (const box of boxes(reader, parent.start, parent.end)) if (box.type === type) return box;
  return undefined;
}

const MP4_ITEMS: Record<string, string> = {
  "\u00a9nam": "title",
  "\u00a9ART": "artist",
  aART: "albumartist",
  "\u00a9alb": "album",
  "\u00a9day": "date",
};

/** The `data` box of an item: its type code and its value. */
async function mp4Data(reader: Reader, item: Box): Promise<{ type: number; value: Uint8Array } | null> {
  for await (const box of boxes(reader, item.start, item.end)) {
    if (box.type !== "data" || box.end - box.start > 65536) continue;
    const bytes = await reader.read(box.start, box.end - box.start);
    if (bytes.length < 8) return null;
    return { type: be32(bytes, 0) & 0xffffff, value: bytes.subarray(8) };
  }
  return null;
}

async function readMp4(reader: Reader, tags: AudioTags) {
  let moov: Box | undefined;
  // A file has one; those after it, thousands in a fragmented file, are not looked at.
  for await (const box of boxes(reader, 0, reader.size))
    if (box.type === "moov") {
      moov = box;
      break;
    }
  if (!moov) return;
  const header = await child(reader, moov, "mvhd");
  if (header) {
    const bytes = await reader.read(header.start, 32);
    const version = bytes[0];
    const [scale, length] =
      version === 1
        ? [be32(bytes, 20), be32(bytes, 24) * 2 ** 32 + be32(bytes, 28)]
        : [be32(bytes, 12), be32(bytes, 16)];
    if (bytes.length >= 32 && scale && length) fill(tags, "durationMs", Math.round((length / scale) * 1000));
  }
  const udta = await child(reader, moov, "udta");
  const meta = (udta && (await child(reader, udta, "meta"))) ?? (await child(reader, moov, "meta"));
  if (!meta) return;
  // `meta` is a full box: four bytes of version and flags come before its children.
  const list = await child(reader, { ...meta, start: meta.start + 4 }, "ilst");
  if (!list) return;
  for await (const item of boxes(reader, list.start, list.end)) {
    if (item.type === "covr") continue;
    if (item.type === "trkn" || item.type === "disk") {
      const data = await mp4Data(reader, item);
      if (!data || data.value.length < 6) continue;
      const number = (data.value[2]! << 8) | data.value[3]!;
      const total = (data.value[4]! << 8) | data.value[5]!;
      put(tags, item.type === "trkn" ? "track" : "disc", total ? `${number}/${total}` : String(number));
    } else if (item.type === "----") {
      // A freeform item: its name is in a `name` box, its value in `data`.
      let name = "";
      for await (const box of boxes(reader, item.start, item.end))
        if (box.type === "name" && box.end - box.start <= 1024)
          name = utf8.decode((await reader.read(box.start, box.end - box.start)).subarray(4));
      const data = await mp4Data(reader, item);
      if (data && data.type === 1) put(tags, name.toLowerCase(), utf8.decode(data.value));
    } else if (MP4_ITEMS[item.type]) {
      const data = await mp4Data(reader, item);
      if (data && data.type === 1) put(tags, MP4_ITEMS[item.type]!, utf8.decode(data.value));
    }
  }
}

/** What an audio file's tags say. Never throws for a damaged or unknown file; it says less. */
export async function readTags(source: ByteSource): Promise<AudioTags> {
  const tags: AudioTags = {};
  const reader = budgeted(source);
  try {
    const head = await reader.read(0, 12);
    const skip = id3Size(head);
    // FLAC files sometimes carry an ID3v2 tag in front, which players ignore.
    const after = skip ? await reader.read(skip, 4) : head.subarray(0, 4);
    if (ascii(after, 0, 4) === "fLaC") await readFlac(reader, skip, tags);
    else if (ascii(head, 0, 4) === "OggS") await readOgg(reader, tags);
    else if (ascii(head, 4, 4) === "ftyp") await readMp4(reader, tags);
    else {
      if (skip) await readId3v2(reader, 0, tags);
      await readId3v1(reader, tags);
    }
  } catch {
    // Whatever was read before the damage stands.
  }
  return tags;
}

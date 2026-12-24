import test from "node:test";
import assert from "node:assert/strict";
import { bufferSource, readTags } from "../core/tags.ts";
import type { ByteSource } from "../core/tags.ts";

// Tag blocks built byte by byte, as each format's specification lays them out.

const bytes = (...parts: (Uint8Array | number[] | string)[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string" ? [...Buffer.from(part, "latin1")] : [...part],
    ),
  );
const filled = (length: number, value: number) => Array.from({ length }, () => value);
const utf8 = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));
const be32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const le32 = (value: number) => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24];
const synchsafe = (value: number) => [(value >> 21) & 127, (value >> 14) & 127, (value >> 7) & 127, value & 127];

function id3v2(major: 2 | 3 | 4, frames: Uint8Array[], flags = 0) {
  const body = bytes(...frames, filled(16, 0));
  return bytes("ID3", [major, 0, flags], synchsafe(body.length), body);
}
function frame(major: 3 | 4, id: string, data: Uint8Array) {
  return bytes(id, major === 4 ? synchsafe(data.length) : be32(data.length), [0, 0], data);
}
const latin = (text: string) => bytes([0], text);
const utf16 = (text: string) => bytes([1, 0xff, 0xfe], new Uint8Array(Buffer.from(text, "utf16le")));

function vorbisComment(fields: string[]) {
  return bytes(
    le32(6),
    "vendor",
    le32(fields.length),
    ...fields.flatMap((field) => [le32(utf8(field).length), utf8(field)]),
  );
}

function flac(fields: string[], { samples = 44100 * 125, rate = 44100 } = {}) {
  const info = new Uint8Array(34);
  // Sample rate: 20 bits from byte 10; total samples: 36 bits from the low nibble of byte 13.
  info[10] = (rate >> 12) & 255;
  info[11] = (rate >> 4) & 255;
  info[12] = ((rate & 15) << 4) | (1 << 1);
  info[13] = 0x40 | Math.floor(samples / 2 ** 32);
  info.set(be32(samples >>> 0), 14);
  const comment = vorbisComment(fields);
  return bytes(
    "fLaC",
    [0, 0, 0, 34],
    info,
    // A picture block before the comments is skipped by its length.
    [6, 0, 0, 4],
    [1, 2, 3, 4],
    [0x84, (comment.length >> 16) & 255, (comment.length >> 8) & 255, comment.length & 255],
    comment,
    filled(64, 0xff),
  );
}

/** One Ogg page holding `data`, laced into segments; `continued` marks a packet carried over. */
function oggPage(serial: number, sequence: number, data: Uint8Array, { granule = 0, endsPacket = true } = {}) {
  const lacing: number[] = [];
  let left = data.length;
  while (left >= 255) {
    lacing.push(255);
    left -= 255;
  }
  if (endsPacket) lacing.push(left);
  return bytes("OggS", [0, 0], le32(granule), le32(0), le32(serial), le32(sequence), le32(0), [lacing.length], lacing, data);
}

function mp4Box(type: string, ...children: (Uint8Array | number[] | string)[]) {
  const body = bytes(...children);
  return bytes(be32(body.length + 8), type, body);
}
const mp4Text = (type: string, text: string) =>
  mp4Box(type, mp4Box("data", bytes(be32(1), be32(0)), utf8(text)));

test("ID3v2.3 text frames, a UTF-16 title and a MusicBrainz release ID", async () => {
  const id = "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc";
  const file = bytes(
    id3v2(3, [
      frame(3, "TIT2", utf16("Café Song")),
      frame(3, "TPE1", latin("Artist")),
      frame(3, "TPE2", latin("Album Artist")),
      frame(3, "TALB", latin("The Album")),
      frame(3, "TRCK", latin("03/12")),
      frame(3, "TPOS", latin("1/2")),
      frame(3, "TYER", latin("2004")),
      frame(3, "TXXX", bytes([0], "MusicBrainz Album Id", [0], id.toUpperCase())),
    ]),
    filled(256, 0xff),
  );
  assert.deepEqual(await readTags(bufferSource(file)), {
    title: "Café Song",
    artist: "Artist",
    albumArtist: "Album Artist",
    album: "The Album",
    track: 3,
    trackTotal: 12,
    disc: 1,
    discTotal: 2,
    year: 2004,
    releaseId: id,
  });
});

test("ID3v2.4 UTF-8 frames with several values, and ID3v2.2's three-letter frames", async () => {
  const v4 = id3v2(4, [
    frame(4, "TIT2", bytes([3], utf8("Ünïcode"))),
    frame(4, "TPE1", bytes([3], utf8("First\0Second"))),
    frame(4, "TDRC", bytes([3], utf8("1999-05-01"))),
  ]);
  assert.deepEqual(await readTags(bufferSource(v4)), { title: "Ünïcode", artist: "First", year: 1999 });
  const v2 = id3v2(2, [bytes("TT2", [0, 0, 6], latin("Short")), bytes("TRK", [0, 0, 3], latin("7"))]);
  assert.deepEqual(await readTags(bufferSource(v2)), { title: "Short", track: 7 });
});

test("a whole ID3v2.3 tag written unsynchronised is read back", async () => {
  // 0xFF in a tag is followed by an inserted zero, which reading must take out again.
  const raw = frame(3, "TALB", bytes([0], "A", [0xff], "B"));
  const stuffed: number[] = [];
  for (const byte of raw) stuffed.push(...(byte === 0xff ? [0xff, 0] : [byte]));
  const file = id3v2(3, [Uint8Array.from(stuffed)], 0x80);
  assert.equal((await readTags(bufferSource(file))).album, "A\u00ffB");
});

test("ID3v1 fills only what ID3v2 left out", async () => {
  const v1 = new Uint8Array(128);
  v1.set(bytes("TAG"), 0);
  v1.set(bytes("Old Title"), 3);
  v1.set(bytes("Old Artist"), 33);
  v1.set(bytes("Old Album"), 63);
  v1.set(bytes("1987"), 93);
  v1[126] = 9;
  const only = bytes(filled(200, 0xff), v1);
  assert.deepEqual(await readTags(bufferSource(only)), {
    title: "Old Title",
    artist: "Old Artist",
    album: "Old Album",
    year: 1987,
    track: 9,
  });
  const both = bytes(id3v2(3, [frame(3, "TIT2", latin("New Title"))]), filled(100, 0xff), v1);
  const tags = await readTags(bufferSource(both));
  assert.equal(tags.title, "New Title");
  assert.equal(tags.album, "Old Album");
});

test("FLAC comments and length, also behind an ID3v2 tag", async () => {
  const file = flac([
    "TITLE=Song",
    "ARTIST=Artist",
    "ALBUMARTIST=Various Artists",
    "ALBUM=Album",
    "TRACKNUMBER=4",
    "TRACKTOTAL=10",
    "DISCNUMBER=2",
    "DATE=2010-03-01",
    "MUSICBRAINZ_ALBUMID=0a9c3b6e-1c2d-4e5f-8a7b-123456789abc",
  ]);
  const expected = {
    durationMs: 125000,
    title: "Song",
    artist: "Artist",
    albumArtist: "Various Artists",
    album: "Album",
    track: 4,
    trackTotal: 10,
    disc: 2,
    year: 2010,
    releaseId: "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc",
  };
  assert.deepEqual(await readTags(bufferSource(file)), expected);
  const prefixed = bytes(id3v2(3, [frame(3, "TIT2", latin("Ignored"))]), file);
  assert.deepEqual(await readTags(bufferSource(prefixed)), expected);
});

test("Ogg Vorbis comments spanning two pages, and the length from the last page", async () => {
  const identification = new Uint8Array(30);
  identification.set(bytes("\x01vorbis"), 0);
  identification.set(le32(48000), 12);
  // A long field pushes the comment packet over a page boundary.
  const comment = bytes("\x03vorbis", vorbisComment(["COMMENT=" + "x".repeat(400), "TITLE=Ogg Song", "ALBUM=Ogg Album"]), [1]);
  const file = bytes(
    oggPage(7, 0, identification),
    oggPage(7, 1, comment.subarray(0, 255), { endsPacket: false }),
    oggPage(7, 2, comment.subarray(255)),
    oggPage(7, 3, new Uint8Array(100), { granule: 48000 * 90 }),
  );
  assert.deepEqual(await readTags(bufferSource(file)), { title: "Ogg Song", album: "Ogg Album", durationMs: 90000 });
});

test("Opus tags, with the pre-skip taken off the length", async () => {
  const head = bytes("OpusHead", [1, 2], [0x38, 0x01], le32(48000), [0, 0, 0]);
  const tags = bytes("OpusTags", vorbisComment(["ARTIST=Opus Artist", "TRACKNUMBER=2/9"]));
  const file = bytes(oggPage(3, 0, head), oggPage(3, 1, tags), oggPage(3, 2, new Uint8Array(10), { granule: 312 + 48000 * 60 }));
  assert.deepEqual(await readTags(bufferSource(file)), { artist: "Opus Artist", track: 2, trackTotal: 9, durationMs: 60000 });
});

test("MP4 items with the movie box after the audio, a freeform ID and skipped artwork", async () => {
  const mvhd = mp4Box("mvhd", new Uint8Array([0, 0, 0, 0, ...be32(0), ...be32(0), ...be32(1000), ...be32(200500), ...filled(80, 0)]));
  const trkn = mp4Box("trkn", mp4Box("data", bytes(be32(0), be32(0), [0, 0, 0, 5, 0, 11, 0, 0])));
  const disk = mp4Box("disk", mp4Box("data", bytes(be32(0), be32(0), [0, 0, 0, 1, 0, 1])));
  const freeform = mp4Box(
    "----",
    mp4Box("mean", bytes(be32(0), "com.apple.iTunes")),
    mp4Box("name", bytes(be32(0), "MusicBrainz Album Id")),
    mp4Box("data", bytes(be32(1), be32(0)), "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc"),
  );
  const ilst = mp4Box(
    "ilst",
    mp4Box("covr", mp4Box("data", bytes(be32(13), be32(0)), filled(1000, 1))),
    mp4Text("\u00a9nam", "M4A Song"),
    mp4Text("\u00a9ART", "M4A Artist"),
    mp4Text("aART", "M4A Album Artist"),
    mp4Text("\u00a9alb", "M4A Album"),
    mp4Text("\u00a9day", "2015-06-01T00:00:00Z"),
    trkn,
    disk,
    freeform,
  );
  const moov = mp4Box("moov", mvhd, mp4Box("udta", mp4Box("meta", bytes(be32(0)), mp4Box("hdlr", new Uint8Array(25)), ilst)));
  const file = bytes(mp4Box("ftyp", bytes("M4A ", be32(0))), mp4Box("mdat", new Uint8Array(500)), moov);
  assert.deepEqual(await readTags(bufferSource(file)), {
    durationMs: 200500,
    title: "M4A Song",
    artist: "M4A Artist",
    albumArtist: "M4A Album Artist",
    album: "M4A Album",
    year: 2015,
    track: 5,
    trackTotal: 11,
    disc: 1,
    discTotal: 1,
    releaseId: "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc",
  });
});

test("values out of range and IDs of the wrong shape are left out", async () => {
  const file = flac(["TRACKNUMBER=0", "DISCNUMBER=150", "DATE=0042", "MUSICBRAINZ_ALBUMID=not-an-id", "TITLE=\u0001  Spaced\tOut  "]);
  assert.deepEqual(await readTags(bufferSource(file)), { durationMs: 125000, title: "Spaced Out" });
});

test("a file of no known kind gives no tags, and huge stated lengths read no further than the budget", async () => {
  assert.deepEqual(await readTags(bufferSource(bytes("RIFF", filled(100, 0)))), {});
  let read = 0;
  const huge: ByteSource = {
    size: 2 ** 40,
    async read(offset, length) {
      read += length;
      // An ID3 header claiming the largest tag a synchsafe size can state, then zeros forever.
      return offset === 0 ? bytes("ID3", [3, 0, 0], [127, 127, 127, 127]).subarray(0, length) : new Uint8Array(length);
    },
  };
  await readTags(huge);
  assert.ok(read <= 4 * 1024 * 1024 + 256, `read ${read} bytes`);
});

test("damaged and random input never throws", async () => {
  let seed = 20261219;
  const next = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const samples = [
    id3v2(3, [frame(3, "TIT2", latin("Song")), frame(3, "TXXX", bytes([1, 0xff]))]),
    flac(["TITLE=Song"]),
    mp4Box("ftyp", bytes("M4A ")),
  ];
  for (let run = 0; run < 400; run++) {
    const sample = samples[run % samples.length]!;
    const damaged = Uint8Array.from(sample);
    for (let flips = 0; flips < 1 + Math.floor(next() * 8); flips++)
      damaged[Math.floor(next() * damaged.length)] = Math.floor(next() * 256);
    const cut = damaged.subarray(0, Math.floor(next() * damaged.length) + 1);
    const tags = await readTags(bufferSource(cut));
    assert.equal(typeof tags, "object");
  }
});

test("a file made of tiny fields or boxes is read only so far", async () => {
  // Only the first few thousand comments are looked at.
  const many = flac(["TITLE=Song", ...Array.from({ length: 5000 }, () => ""), "ARTIST=Late"]);
  const tags = await readTags(bufferSource(many));
  assert.deepEqual([tags.title, tags.artist], ["Song", undefined]);
  // 100 items of 4,000 empty boxes: without a limit, each box is a read of its own.
  const item = mp4Box("----", ...Array.from({ length: 4000 }, () => mp4Box("free")));
  const list = Buffer.concat([mp4Text("\u00a9nam", "Song"), ...Array.from({ length: 100 }, () => item)]);
  const wrap = (type: string, body: Uint8Array) => Buffer.concat([Buffer.from([...be32(8 + body.length)]), Buffer.from(type, "latin1"), body]);
  const file = Buffer.concat([
    mp4Box("ftyp", "M4A "),
    wrap("moov", wrap("udta", wrap("meta", Buffer.concat([Buffer.alloc(4), wrap("ilst", list)])))),
  ]);
  const source = bufferSource(file);
  let reads = 0;
  const read = await readTags({
    size: source.size,
    read: (offset, length) => {
      reads++;
      return source.read(offset, length);
    },
  });
  assert.equal(read.title, "Song", "what came before the limit is kept");
  assert.ok(reads <= 8192 + 1, `${reads} reads`);
});

import test from "node:test";
import assert from "node:assert/strict";
import { bufferSource, readTags } from "../core/tags.ts";
import { albumTagsOf, digest, planTagEdit, sideOf } from "../core/tagWrite.ts";
import type { TagEdit } from "../core/tagWrite.ts";
import type { Release } from "../core/music.ts";

// Files built byte by byte, as each format's specification lays them out.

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
const be24 = (value: number) => [(value >> 16) & 255, (value >> 8) & 255, value & 255];

/** Stands in for audio: bytes no tag edit may touch. */
const AUDIO = bytes([0xff, 0xfb, 0x90, 0x64], filled(400, 0xaa));

function vorbisComment(fields: string[], vendor = "reference libFLAC 1.4.3") {
  return bytes(
    le32(utf8(vendor).length),
    utf8(vendor),
    le32(fields.length),
    ...fields.flatMap((field) => [le32(utf8(field).length), utf8(field)]),
  );
}

type FlacBlock = [type: number, body: Uint8Array];
const comments = (fields: string[]): FlacBlock => [4, vorbisComment(fields)];
const padding = (length: number): FlacBlock => [1, new Uint8Array(length)];
const picture = (length: number): FlacBlock => [6, new Uint8Array(filled(length, 0x5a))];

function flac(...blocks: FlacBlock[]) {
  const info = new Uint8Array(34);
  info[10] = (44100 >> 12) & 255;
  info[11] = (44100 >> 4) & 255;
  info[12] = ((44100 & 15) << 4) | 2;
  info.set(be32(44100 * 200), 14);
  const all: FlacBlock[] = [[0, info], ...blocks];
  return bytes(
    "fLaC",
    ...all.flatMap(([type, body], i) => [bytes([(i === all.length - 1 ? 0x80 : 0) | type], be24(body.length)), body]),
    AUDIO,
  );
}

function frame(major: 3 | 4, id: string, data: Uint8Array) {
  return bytes(id, major === 4 ? synchsafe(data.length) : be32(data.length), [0, 0], data);
}
const latin = (text: string) => bytes([0], text);
const utf16 = (text: string) => bytes([1, 0xff, 0xfe], new Uint8Array(Buffer.from(text, "utf16le")));
function mp3(major: 2 | 3 | 4, frames: Uint8Array[], room: number, flags = 0) {
  const body = bytes(...frames, filled(room, 0));
  return bytes("ID3", [major, 0, flags], synchsafe(body.length), body, AUDIO);
}

const RELEASE: Release = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "OK Computer",
  artist: "Radiohead",
  year: 1997,
  date: "1997-05-21",
  country: "GB",
  format: "CD",
  trackCount: 2,
  disambiguation: "",
  sourceUrl: "",
  discCount: 1,
  tracks: [
    { id: "aaaaaaaa-0000-4000-8000-000000000001", recordingId: "bbbbbbbb-0000-4000-8000-000000000001", disc: 1, position: 1, title: "Airbag", artist: "Radiohead", lengthMs: null },
    { id: "aaaaaaaa-0000-4000-8000-000000000002", recordingId: "bbbbbbbb-0000-4000-8000-000000000002", disc: 1, position: 2, title: "Paranoid Android", artist: "Radiohead", lengthMs: null },
  ],
};
const PARANOID = albumTagsOf(RELEASE, RELEASE.tracks[1]!);

/** The file with the edit applied, checking each range still holds what the edit expects. */
function applied(file: Uint8Array, edit: TagEdit): Uint8Array {
  assert.equal(edit.kind, "edit");
  const out = Uint8Array.from(file);
  for (const range of edit.kind === "edit" ? edit.ranges : []) {
    const { shift } = range;
    if (shift) {
      const held = out.slice(range.at, range.at + shift.length);
      out.set(sideOf({ ...range, shift }, "after", held), range.at);
      continue;
    }
    assert.equal(range.before.length, range.after.length);
    assert.deepEqual(out.subarray(range.at, range.at + range.before.length), range.before);
    out.set(range.after, range.at);
  }
  return out;
}

/** The file with the edit taken back, as undo does. */
function undone(file: Uint8Array, edit: TagEdit): Uint8Array {
  const out = Uint8Array.from(file);
  for (const range of edit.kind === "edit" ? edit.ranges : []) {
    const { at, before, shift } = range;
    out.set(shift ? sideOf({ ...range, shift }, "before", out.slice(at, at + shift.length)) : before, at);
  }
  return out;
}

const endsWithAudio = (file: Uint8Array) =>
  assert.deepEqual(file.subarray(file.length - AUDIO.length), AUDIO);

/** The comment fields of a FLAC file, read back block by block. */
function flacFields(file: Uint8Array): { blocks: number[]; fields: string[] } {
  const blocks: number[] = [];
  let fields: string[] = [];
  let offset = 4;
  for (let last = false; !last; ) {
    last = (file[offset]! & 0x80) !== 0;
    const type = file[offset]! & 0x7f;
    const length = (file[offset + 1]! << 16) | (file[offset + 2]! << 8) | file[offset + 3]!;
    blocks.push(type);
    if (type === 4) {
      const body = Buffer.from(file.subarray(offset + 4, offset + 4 + length));
      let at = 4 + body.readUInt32LE(0);
      const count = body.readUInt32LE(at);
      at += 4;
      fields = [];
      for (let i = 0; i < count; i++) {
        const size = body.readUInt32LE(at);
        fields.push(body.subarray(at + 4, at + 4 + size).toString("utf8"));
        at += 4 + size;
      }
    }
    offset += 4 + length;
  }
  return { blocks, fields };
}

test("the album fields come from the release and the track", () => {
  assert.deepEqual(PARANOID, {
    title: "Paranoid Android",
    artist: "Radiohead",
    albumArtist: "Radiohead",
    album: "OK Computer",
    track: 2,
    trackTotal: 2,
    disc: 1,
    discTotal: 1,
    date: "1997-05-21",
    releaseId: RELEASE.id,
    releaseTrackId: "aaaaaaaa-0000-4000-8000-000000000002",
    recordingId: "bbbbbbbb-0000-4000-8000-000000000002",
  });
  assert.equal(albumTagsOf({ ...RELEASE, date: null, year: null }, RELEASE.tracks[0]!).date, null);
});

test("FLAC: the comments are rewritten into their padding, other fields kept, the audio untouched", async () => {
  const file = flac(
    comments(["TITLE=Paranoid android", "artist=Radiohead", "REPLAYGAIN_TRACK_GAIN=-6.2 dB", "TRACKNUMBER=2/12", "TOTALTRACKS=12"]),
    padding(4096),
  );
  const edit = await planTagEdit(bufferSource(file), PARANOID);
  const tagged = applied(file, edit);
  assert.equal(tagged.length, file.length);
  endsWithAudio(tagged);
  const { blocks, fields } = flacFields(tagged);
  assert.deepEqual(blocks, [0, 4, 1]);
  assert.deepEqual(fields, [
    "TITLE=Paranoid Android",
    "artist=Radiohead",
    "REPLAYGAIN_TRACK_GAIN=-6.2 dB",
    "TRACKNUMBER=2",
    "TRACKTOTAL=2",
    "ALBUMARTIST=Radiohead",
    "ALBUM=OK Computer",
    "DISCNUMBER=1",
    "DISCTOTAL=1",
    "DATE=1997-05-21",
    `MUSICBRAINZ_ALBUMID=${RELEASE.id}`,
    "MUSICBRAINZ_RELEASETRACKID=aaaaaaaa-0000-4000-8000-000000000002",
    "MUSICBRAINZ_TRACKID=bbbbbbbb-0000-4000-8000-000000000002",
  ]);
  const read = await readTags(bufferSource(tagged));
  assert.equal(read.title, "Paranoid Android");
  assert.equal(read.albumArtist, "Radiohead");
  assert.equal(read.releaseId, RELEASE.id);
  assert.equal(read.trackTotal, 2);
  // Only the changed bytes are kept for undo, and putting them back restores the file exactly.
  assert.ok(edit.kind === "edit" && edit.ranges.every((range) => range.before.length < 600));
  assert.deepEqual(undone(tagged, edit), file);
  // A second pass finds nothing to do.
  assert.deepEqual(await planTagEdit(bufferSource(tagged), PARANOID), { kind: "unchanged" });
});

test("FLAC: with the padding apart from the comments, the comments move into it and a picture stays put", async () => {
  const file = flac(comments(["TITLE=x"]), picture(300), padding(2048));
  const edit = await planTagEdit(bufferSource(file), PARANOID);
  const tagged = applied(file, edit);
  endsWithAudio(tagged);
  const { blocks, fields } = flacFields(tagged);
  // The old comment block is padding now; the new one sits where the padding was, followed by the rest of it.
  assert.deepEqual(blocks, [0, 1, 6, 4, 1]);
  assert.equal(fields[0], "TITLE=Paranoid Android");
  assert.ok(edit.kind === "edit" && edit.ranges.every((range) => range.at < 4 + 38 + 4 + 300 || range.at >= 4 + 38 + 4 + 304));
  assert.deepEqual(undone(tagged, edit), file);
});

test("FLAC: a file with padding and no comments gains them; one with no room is left alone", async () => {
  const bare = flac(padding(1024));
  const tagged = applied(bare, await planTagEdit(bufferSource(bare), PARANOID));
  assert.deepEqual(flacFields(tagged).blocks, [0, 4, 1]);
  assert.equal((await readTags(bufferSource(tagged))).album, "OK Computer");

  assert.deepEqual(await planTagEdit(bufferSource(flac(comments(["TITLE=x"]))), PARANOID), { kind: "skip", reason: "room" });
  // Room for the comments but not for the padding header after them is no room.
  const tight = flac(comments(["TITLE=x"]), padding(0));
  const exact = await planTagEdit(bufferSource(tight), { ...PARANOID, title: "x".repeat(1) });
  assert.equal(exact.kind, "skip");
});

test("FLAC: two comment blocks or a damaged one are not rewritten", async () => {
  assert.deepEqual(
    await planTagEdit(bufferSource(flac(comments(["A=1"]), comments(["B=2"]), padding(2048))), PARANOID),
    { kind: "skip", reason: "form" },
  );
  const broken = flac(comments(["TITLE=x"]), padding(2048));
  broken[4 + 4 + 34 + 4 + 30] = 0xff; // the field count, now far more than the block holds
  assert.deepEqual(await planTagEdit(bufferSource(broken), PARANOID), { kind: "skip", reason: "damaged" });
});

test("ID3v2.3: frames are replaced in place in the tag's padding, others kept", async () => {
  const art = frame(3, "APIC", bytes([0], "image/jpeg", [0, 3, 0], filled(200, 0x11)));
  const file = mp3(3, [frame(3, "TIT2", latin("Paranoid android")), art, frame(3, "TYER", latin("1997")), frame(3, "TDAT", latin("2105"))], 1024);
  const edit = await planTagEdit(bufferSource(file), { ...PARANOID, artist: "Radiohead feat. Björk", title: "パラノイド" });
  const tagged = applied(file, edit);
  assert.equal(tagged.length, file.length);
  endsWithAudio(tagged);
  const read = await readTags(bufferSource(tagged));
  assert.equal(read.title, "パラノイド");
  assert.equal(read.artist, "Radiohead feat. Björk");
  assert.equal(read.albumArtist, "Radiohead");
  assert.equal(read.track, 2);
  assert.equal(read.trackTotal, 2);
  assert.equal(read.year, 1997);
  assert.equal(read.releaseId, RELEASE.id);
  const text = Buffer.from(tagged).toString("latin1");
  assert.ok(text.includes("image/jpeg"), "the picture is kept");
  assert.ok(!text.includes("TDAT"), "the old date's other half goes");
  assert.ok(text.includes(`http://musicbrainz.org\0${PARANOID.recordingId}`));
  assert.deepEqual(undone(tagged, edit), file);
  assert.deepEqual(await planTagEdit(bufferSource(tagged), { ...PARANOID, artist: "Radiohead feat. Björk", title: "パラノイド" }), {
    kind: "unchanged",
  });
});

test("ID3v2.4: UTF-8 frames and the full date; a UTF-16 frame saying the same is kept", async () => {
  const file = mp3(4, [frame(4, "TALB", utf16("OK Computer")), frame(4, "TYER", latin("1997"))], 1024);
  const tagged = applied(file, await planTagEdit(bufferSource(file), PARANOID));
  const text = Buffer.from(tagged).toString("latin1");
  assert.ok(text.includes("TDRC") && text.includes("1997-05-21"));
  assert.ok(!text.includes("TYER"));
  assert.ok(tagged.subarray(0, 40).includes(0xfe), "the album frame keeps its UTF-16");
  assert.equal((await readTags(bufferSource(tagged))).title, "Paranoid Android");
});

test("MP3: no room, no tag, an older or unusual tag, and other formats are skipped", async () => {
  const cases: [Uint8Array, string][] = [
    [mp3(3, [frame(3, "TIT2", latin("x"))], 4), "room"],
    [AUDIO, "room"],
    [mp3(2, [], 512), "form"],
    [mp3(3, [], 512, 0x80), "form"],
    [mp3(4, [], 512, 0x40), "form"],
    [mp3(3, [frame(3, "TIT2", latin("x")), bytes("junk")], 512), "damaged"],
    // Ogg and M4A are written only when Settings allows it.
    [bytes("OggS", filled(100, 0)), "setting"],
    [bytes([0, 0, 0, 20], "ftypM4A ", filled(100, 0)), "setting"],
    [bytes("RIFF", filled(100, 0)), "format"],
    [new Uint8Array(), "format"],
  ];
  for (const [file, reason] of cases)
    assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID), { kind: "skip", reason }, reason);
});

// ---- Ogg Vorbis and Opus ----

/** The Ogg checksum, worked bit by bit rather than from a table. */
function oggChecksum(page: Uint8Array): number {
  let crc = 0;
  page.forEach((value, i) => {
    crc ^= (i >= 22 && i < 26 ? 0 : value) << 24;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  });
  return crc >>> 0;
}

/** An Ogg stream: each group of packets starts a page, and a page holds at most `perPage` segments. */
function ogg(groups: Uint8Array[][], perPage = 255, serial = 0x1234): Uint8Array {
  const pages: Uint8Array[] = [];
  for (const packets of groups) {
    const laces: [number, Uint8Array][] = [];
    for (const packet of packets)
      for (let at = 0; ; ) {
        const length = Math.min(255, packet.length - at);
        laces.push([length, packet.subarray(at, at + length)]);
        at += length;
        if (length < 255) break;
      }
    for (let i = 0; i < laces.length; i += perPage) {
      const chunk = laces.slice(i, i + perPage);
      const flags = (i > 0 && laces[i - 1]![0] === 255 ? 1 : 0) | (pages.length ? 0 : 2);
      const page = bytes("OggS", [0, flags], filled(8, 0), le32(serial), le32(pages.length), filled(4, 0), [chunk.length], chunk.map(([length]) => length), ...chunk.map(([, data]) => data));
      page.set(le32(oggChecksum(page)), 22);
      pages.push(page);
    }
  }
  return bytes(...pages);
}

/** Each page of an Ogg file, checked: its checksum, and that the pages run to the end. */
function oggPages(file: Uint8Array): Uint8Array[] {
  const pages: Uint8Array[] = [];
  for (let at = 0; at < file.length; ) {
    assert.equal(Buffer.from(file.subarray(at, at + 4)).toString("latin1"), "OggS");
    const segments = file[at + 26]!;
    const length = 27 + segments + file.subarray(at + 27, at + 27 + segments).reduce((sum, lacing) => sum + lacing, 0);
    const page = file.subarray(at, at + length);
    assert.equal(Buffer.from(page).readUInt32LE(22), oggChecksum(page), `page ${pages.length}'s checksum`);
    pages.push(page);
    at += length;
  }
  return pages;
}

const vorbisHead = bytes("\x01vorbis", le32(0), [2], le32(44100), filled(12, 0), [0xb8, 1]);
const vorbisTags = (fields: string[], room: number) =>
  bytes("\x03vorbis", vorbisComment(fields, "Xiph.Org libVorbis I 20200704"), [1], filled(room, 0));
const vorbisSetup = bytes("\x05vorbis", filled(300, 0x33));
const opusHead = bytes("OpusHead", [1, 2, 0x38, 0x01], le32(48000), [0, 0, 0]);
const opusTags = (fields: string[], rest: number[]) => bytes("OpusTags", vorbisComment(fields, "libopus 1.5.2"), rest);
const ART = `METADATA_BLOCK_PICTURE=${"A".repeat(700)}`;

test("Ogg Vorbis: the comments are rewritten into the packet's padding, across pages, with the checksums", async () => {
  // Two segments a page, so the comment packet runs over several pages and shares its last with the setup.
  const file = ogg([[vorbisHead], [vorbisTags(["TITLE=Paranoid android", "ENCODER=oggenc", ART], 1024), vorbisSetup], [AUDIO]], 2);
  assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID), { kind: "skip", reason: "setting" });
  const edit = await planTagEdit(bufferSource(file), PARANOID, true);
  const tagged = applied(file, edit);
  assert.equal(tagged.length, file.length);
  const before = oggPages(file);
  const after = oggPages(tagged);
  assert.equal(after.length, before.length);
  // The identification page and the audio are untouched; every other change is in the comment pages.
  assert.deepEqual(after[0], before[0]);
  assert.deepEqual(after.at(-1), before.at(-1));
  endsWithAudio(tagged);
  const read = await readTags(bufferSource(tagged));
  assert.equal(read.title, "Paranoid Android");
  assert.equal(read.albumArtist, "Radiohead");
  assert.equal(read.album, "OK Computer");
  assert.equal(read.releaseId, RELEASE.id);
  assert.equal(read.trackTotal, 2);
  // The packets, read past the page headers between them.
  const packets = Buffer.concat(after.map((page) => page.subarray(27 + page[26]!))).toString("latin1");
  assert.ok(packets.includes("ENCODER=oggenc") && packets.includes(ART), "the other fields are kept");
  assert.ok(packets.includes("\x05vorbis" + "\x33".repeat(300)), "the setup packet is kept");
  assert.deepEqual(undone(tagged, edit), file);
  assert.deepEqual(await planTagEdit(bufferSource(tagged), PARANOID, true), { kind: "unchanged" });
});

test("Opus: the comments are rewritten into the padding after them", async () => {
  const file = ogg([[opusHead], [opusTags(["title=Paranoid Android", "R128_TRACK_GAIN=-512"], filled(512, 0))], [AUDIO]]);
  const edit = await planTagEdit(bufferSource(file), PARANOID, true);
  const tagged = applied(file, edit);
  oggPages(tagged);
  const read = await readTags(bufferSource(tagged));
  assert.equal(read.title, "Paranoid Android");
  assert.equal(read.releaseId, RELEASE.id);
  assert.ok(Buffer.from(tagged).toString("latin1").includes("R128_TRACK_GAIN=-512"));
  assert.deepEqual(undone(tagged, edit), file);
});

test("Ogg: no room, data to keep, several streams, a bad checksum and another codec are skipped", async () => {
  const several = bytes(ogg([[vorbisHead]]), ogg([[opusHead]], 255, 0x9999), ogg([[vorbisTags([], 2048), vorbisSetup]]));
  const broken = ogg([[vorbisHead], [vorbisTags(["TITLE=x"], 2048), vorbisSetup]]);
  broken[broken.length - 1]! ^= 1;
  const cases: [Uint8Array, string][] = [
    [ogg([[vorbisHead], [vorbisTags(["TITLE=x"], 0), vorbisSetup]]), "room"],
    [ogg([[opusHead], [opusTags([], [1, ...filled(1024, 7)])]]), "form"],
    [several, "form"],
    [broken, "damaged"],
    [ogg([[bytes("\x7fFLAC", filled(40, 0))], [bytes([4, 0, 0, 8], filled(8, 0))]]), "format"],
  ];
  for (const [file, reason] of cases)
    assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID, true), { kind: "skip", reason }, reason);
});

// ---- M4A ----

const atom = (type: string, ...parts: (Uint8Array | number[] | string)[]) => {
  const body = bytes(...parts);
  return bytes(be32(8 + body.length), type, body);
};
const data = (type: number, value: Uint8Array | number[]) => atom("data", be32(type), [0, 0, 0, 0], value);
const text = (type: string, value: string) => atom(type, data(1, utf8(value)));
const freeform = (name: string, value: string) =>
  atom("----", atom("mean", [0, 0, 0, 0], "com.apple.iTunes"), atom("name", [0, 0, 0, 0], name), data(1, utf8(value)));
const hdlr = atom("hdlr", filled(8, 0), "mdirappl", filled(9, 0));
const COVER = atom("covr", data(13, filled(500, 0xd8)));
const MOOV_HEAD = bytes(atom("mvhd", [0, 0, 0, 0], filled(8, 0), be32(44100), be32(44100 * 200), filled(80, 0)), atom("trak", filled(200, 0x77)));
const ilst = (...items: Uint8Array[]) => atom("ilst", ...items);

/** An M4A file: ftyp, the given boxes, then the audio in `mdat`, last, so it ends the file. */
const m4a = (...boxes: Uint8Array[]) => bytes(atom("ftyp", "M4A ", be32(0), "M4A mp42isom"), ...boxes, atom("mdat", AUDIO));
const udta = (list: Uint8Array, ...after: Uint8Array[]) => atom("udta", atom("meta", [0, 0, 0, 0], hdlr, list, ...after));

/** Every box of an MP4 file, by its path, checking each box's size adds up exactly within its parent. */
function mp4Paths(file: Uint8Array, start = 0, end = file.length, path = ""): string[] {
  const out: string[] = [];
  const parents = new Set(["moov", "udta", "ilst"]);
  for (let at = start; at < end; ) {
    const size = Buffer.from(file).readUInt32BE(at);
    const type = Buffer.from(file.subarray(at + 4, at + 8)).toString("latin1");
    assert.ok(size >= 8 && at + size <= end, `${path}/${type} fits`);
    out.push(`${path}/${type}`);
    if (parents.has(type)) out.push(...mp4Paths(file, at + 8, at + size, `${path}/${type}`));
    if (type === "meta") out.push(...mp4Paths(file, at + 12, at + size, `${path}/meta`));
    at += size;
  }
  return out;
}

test("M4A: the item list grows into the free box beside it, other items kept, the audio untouched", async () => {
  const items = [text("\u00a9nam", "Paranoid android"), COVER, freeform("iTunNORM", "000 111"), freeform("MusicBrainz Album Id", "old")];
  const file = m4a(atom("moov", MOOV_HEAD, udta(ilst(...items), atom("free", filled(1024, 0)))));
  assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID), { kind: "skip", reason: "setting" });
  const edit = await planTagEdit(bufferSource(file), PARANOID, true);
  const tagged = applied(file, edit);
  assert.equal(tagged.length, file.length);
  endsWithAudio(tagged);
  const paths = mp4Paths(tagged);
  assert.deepEqual(
    paths.filter((path) => path.startsWith("/moov/udta/meta/ilst/")).map((path) => path.slice(21)),
    ["\u00a9nam", "covr", "----", "----", "\u00a9ART", "aART", "\u00a9alb", "trkn", "disk", "\u00a9day", "----", "----"],
  );
  assert.ok(paths.includes("/moov/udta/meta/free"));
  const read = await readTags(bufferSource(tagged));
  assert.equal(read.title, "Paranoid Android");
  assert.equal(read.artist, "Radiohead");
  assert.equal(read.albumArtist, "Radiohead");
  assert.equal(read.track, 2);
  assert.equal(read.trackTotal, 2);
  assert.equal(read.discTotal, 1);
  assert.equal(read.year, 1997);
  assert.equal(read.releaseId, RELEASE.id);
  const all = Buffer.from(tagged).toString("latin1");
  assert.ok(all.includes(Buffer.from(COVER).toString("latin1")), "the cover is kept byte for byte");
  assert.ok(all.includes("iTunNORM") && !all.includes("old"));
  // The boxes around the list keep their sizes; only the list and its free box changed.
  const moovSize = (bytes: Uint8Array) => Buffer.from(bytes).readUInt32BE(28);
  assert.equal(moovSize(tagged), moovSize(file));
  assert.deepEqual(undone(tagged, edit), file);
  assert.deepEqual(await planTagEdit(bufferSource(tagged), PARANOID, true), { kind: "unchanged" });
});

test("M4A: a free box after the movie box takes the growth, the boxes between growing with it", async () => {
  const file = m4a(atom("moov", MOOV_HEAD, udta(ilst(text("\u00a9too", "Lavf61")))), atom("free", filled(2048, 0)));
  const edit = await planTagEdit(bufferSource(file), PARANOID, true);
  const tagged = applied(file, edit);
  endsWithAudio(tagged);
  const paths = mp4Paths(tagged);
  assert.ok(paths.includes("/moov/udta/meta/ilst/\u00a9too") && paths.includes("/free") && paths.includes("/mdat"));
  assert.equal((await readTags(bufferSource(tagged))).title, "Paranoid Android");
  assert.deepEqual(undone(tagged, edit), file);
});

test("M4A: a shorter list leaves a free box of its own; no room, no list or no movie box is skipped", async () => {
  const long = m4a(atom("moov", MOOV_HEAD, udta(ilst(text("\u00a9nam", "x".repeat(600)), text("\u00a9cmt", "kept")))));
  const tagged = applied(long, await planTagEdit(bufferSource(long), PARANOID, true));
  const paths = mp4Paths(tagged);
  assert.ok(paths.includes("/moov/udta/meta/free") && paths.includes("/moov/udta/meta/ilst/\u00a9cmt"));
  assert.equal((await readTags(bufferSource(tagged))).title, "Paranoid Android");

  const cases: [Uint8Array, string][] = [
    // As ffmpeg writes it: the movie box last, nothing free beside the list.
    [bytes(atom("ftyp", "M4A "), atom("free"), atom("mdat", AUDIO), atom("moov", MOOV_HEAD, udta(ilst(text("\u00a9too", "Lavf61"))))), "room"],
    [m4a(atom("moov", MOOV_HEAD, udta(ilst()), atom("free", filled(4, 0)))), "room"],
    [m4a(atom("moov", MOOV_HEAD)), "room"],
    [m4a(), "damaged"],
    [m4a(atom("moov", MOOV_HEAD), atom("moov", MOOV_HEAD)), "form"],
    [m4a(atom("moov", MOOV_HEAD, udta(ilst(bytes(be32(1), "\u00a9nam"))))), "form"],
  ];
  for (const [file, reason] of cases)
    assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID, true), { kind: "skip", reason }, reason);
});

/** Bytes that differ from place to place, so a cover put back a little off is noticed. */
const varied = (length: number) => Uint8Array.from({ length }, (_, i) => (Math.imul(i, 2654435761) >>> 13) & 255);

test("a cover that only moves is noted as moved, in every kind of file, and both sides can be worked out", async () => {
  const cover = varied(300_000);
  const letters = Buffer.from(cover).toString("base64");
  const picture = `METADATA_BLOCK_PICTURE=${letters}`;
  const id3 = (major: 3 | 4) =>
    mp3(major, [frame(major, "TIT2", latin("PA")), frame(major, "APIC", bytes([0], "image/jpeg", [0, 3, 0], cover)), frame(major, "TCON", latin("Rock"))], 2048);
  const files: Record<string, Uint8Array> = {
    "ID3v2.3": id3(3),
    "ID3v2.4": id3(4),
    "a FLAC comment": flac(comments(["TITLE=PA", picture, "GENRE=Rock"]), padding(2048)),
    M4A: m4a(atom("moov", MOOV_HEAD, udta(ilst(text("\u00a9nam", "PA"), atom("covr", data(13, cover)), text("\u00a9gen", "Rock")), atom("free", filled(2048, 0))))),
    "Ogg Vorbis": ogg([[vorbisHead], [vorbisTags(["TITLE=PA", picture, "GENRE=Rock"], 2048), vorbisSetup], [AUDIO]]),
    "Opus in small pages": ogg([[opusHead], [opusTags(["TITLE=PA", picture, "GENRE=Rock"], filled(2048, 0))], [AUDIO]], 16),
  };
  for (const [name, file] of Object.entries(files)) {
    const edit = await planTagEdit(bufferSource(file), PARANOID, true);
    assert.ok(edit.kind === "edit", `${name}: ${JSON.stringify(edit)}`);
    const shifted = edit.ranges.filter((range) => range.shift);
    assert.equal(shifted.length, 1, name);
    const recorded = edit.ranges.reduce((sum, range) => sum + range.before.length + range.after.length, 0);
    // Pages are cut in other places on each side, so Ogg keeps a little of each page as well.
    assert.ok(recorded < (name.startsWith("O") ? 80_000 : 8_000), `${name}: ${recorded} bytes recorded`);
    const tagged = applied(file, edit);
    assert.equal(tagged.length, file.length, name);
    endsWithAudio(tagged);
    const { at, shift } = shifted[0]!;
    assert.equal(await digest(file.subarray(at, at + shift!.length)), shift!.sums.before, name);
    assert.equal(await digest(tagged.subarray(at, at + shift!.length)), shift!.sums.after, name);
    const read = await readTags(bufferSource(tagged));
    assert.deepEqual([read.title, read.releaseId], ["Paranoid Android", RELEASE.id], name);
    if (name.startsWith("O")) oggPages(tagged);
    else assert.ok(Buffer.from(tagged).includes(Buffer.from(name === "a FLAC comment" ? picture : cover)), `${name}: the cover is whole`);
    assert.deepEqual(undone(tagged, edit), file, name);
    assert.deepEqual(await planTagEdit(bufferSource(tagged), PARANOID, true), { kind: "unchanged" }, name);
  }
});

test("a file made of thousands of tiny fields, frames or items is left alone, without working through them", async () => {
  const empty = Array.from({ length: 5000 }, () => "");
  const files: [string, Uint8Array][] = [
    ["FLAC", flac(comments(empty), padding(2048))],
    ["ID3", mp3(3, Array.from({ length: 5000 }, () => frame(3, "TXXX", new Uint8Array(1))), 2048)],
    ["M4A", m4a(atom("moov", MOOV_HEAD, udta(ilst(...Array.from({ length: 5000 }, () => atom("----"))), atom("free", filled(2048, 0)))))],
    ["Opus", ogg([[opusHead], [opusTags(empty, filled(2048, 0))], [AUDIO]])],
  ];
  for (const [name, file] of files)
    assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID, true), { kind: "skip", reason: "form" }, name);
});

import test from "node:test";
import assert from "node:assert/strict";
import { bufferSource, readTags } from "../core/tags.ts";
import { albumTagsOf, planTagEdit } from "../core/tagWrite.ts";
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
    assert.equal(range.before.length, range.after.length);
    assert.deepEqual(out.subarray(range.at, range.at + range.before.length), range.before);
    out.set(range.after, range.at);
  }
  return out;
}

/** The file with the edit taken back, as undo does. */
function undone(file: Uint8Array, edit: TagEdit): Uint8Array {
  const out = Uint8Array.from(file);
  for (const range of edit.kind === "edit" ? edit.ranges : []) out.set(range.before, range.at);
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
    [bytes("OggS", filled(100, 0)), "format"],
    [bytes([0, 0, 0, 20], "ftypM4A ", filled(100, 0)), "format"],
    [bytes("RIFF", filled(100, 0)), "format"],
    [new Uint8Array(), "format"],
  ];
  for (const [file, reason] of cases)
    assert.deepEqual(await planTagEdit(bufferSource(file), PARANOID), { kind: "skip", reason }, reason);
});

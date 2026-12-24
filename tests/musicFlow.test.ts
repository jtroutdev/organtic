import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyPlan, batchChanges, createPlan, followedRedirect, openTags, scanPaths, scanSaved, undoBatch, type FileOps } from "../core/files.ts";
import { Providers } from "../core/providers.ts";
import { readSavedQueue } from "../core/savedQueue.ts";
import { bufferSource, readTags } from "../core/tags.ts";
import { Session } from "../core/session.ts";
import { mergeSettings } from "../core/settings.ts";
import { applyQueueUpdate } from "../core/queueUpdate.ts";
import type { AppSettings, QueueState } from "../core/types.ts";

// Audio files as FLAC writes them: the stream marker, its stream information, one Vorbis comment block, and
// with `padding`, the room after it that the flac encoder leaves for tags to grow into.
function flac(fields: Record<string, string | number>, padding = 0) {
  const comments = Object.entries(fields).map(([key, value]) => Buffer.from(`${key}=${value}`, "utf8"));
  const le32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const block = Buffer.concat([
    le32(6),
    Buffer.from("vendor"),
    le32(comments.length),
    ...comments.flatMap((comment) => [le32(comment.length), comment]),
  ]);
  const head = Buffer.from([padding ? 4 : 0x84, (block.length >> 16) & 255, (block.length >> 8) & 255, block.length & 255]);
  const room = padding ? Buffer.concat([Buffer.from([0x81, (padding >> 16) & 255, (padding >> 8) & 255, padding & 255]), Buffer.alloc(padding)]) : Buffer.alloc(0);
  // STREAMINFO comes first in every FLAC file; zeros say nothing about the length.
  const info = Buffer.concat([Buffer.from([0, 0, 0, 34]), Buffer.alloc(34)]);
  return Buffer.concat([Buffer.from("fLaC"), info, head, block, room, Buffer.alloc(32, 0xff)]);
}

// An Opus file as opusenc writes it: its head on one page, its comments with 512 bytes of padding on the
// next, then audio; each page with its checksum.
function opus(fields: Record<string, string | number>) {
  const le32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const comments = Object.entries(fields).map(([key, value]) => Buffer.from(`${key}=${value}`, "utf8"));
  const tags = Buffer.concat([
    Buffer.from("OpusTags"),
    le32(6),
    Buffer.from("vendor"),
    le32(comments.length),
    ...comments.flatMap((comment) => [le32(comment.length), comment]),
    Buffer.alloc(512),
  ]);
  const head = Buffer.concat([Buffer.from("OpusHead"), Buffer.from([1, 2, 0x38, 1]), le32(48000), Buffer.alloc(3)]);
  const page = (packet: Buffer, sequence: number) => {
    const laces = [...Array<number>(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
    const bytes = Buffer.concat([Buffer.from("OggS"), Buffer.from([0, sequence ? 0 : 2]), Buffer.alloc(8), le32(7), le32(sequence), Buffer.alloc(4), Buffer.from([laces.length, ...laces]), packet]);
    let crc = 0;
    for (const value of bytes) {
      crc ^= value << 24;
      for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    }
    bytes.writeUInt32LE(crc >>> 0, 22);
    return bytes;
  };
  return Buffer.concat([page(head, 0), page(tags, 1), page(Buffer.alloc(32, 0xff), 2)]);
}

const STANDARD = "11111111-1111-4111-8111-111111111111";
const DELUXE = "22222222-2222-4222-8222-222222222222";
const trackId = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;
const releaseJson = (id: string, titles: string[]) => ({
  id,
  title: "OK Computer",
  date: "1997-05-21",
  country: "GB",
  "artist-credit": [{ name: "Radiohead" }],
  "track-count": titles.length,
  media: [
    {
      position: 1,
      format: "CD",
      "track-count": titles.length,
      tracks: titles.map((title, index) => ({ id: trackId(index + 1), position: index + 1, title })),
    },
  ],
});
const GROUP = "44444444-4444-4444-8444-444444444444";
const RELEASES: Record<
  string,
  ReturnType<typeof releaseJson> & { "cover-art-archive"?: { front: boolean }; "release-group"?: { id: string } }
> = {
  [STANDARD]: {
    ...releaseJson(STANDARD, ["Airbag", "Paranoid Android"]),
    "cover-art-archive": { front: true },
    "release-group": { id: GROUP },
  },
  [DELUXE]: releaseJson(DELUXE, ["Airbag", "Paranoid Android", "Polyethylene"]),
};

/** MusicBrainz with one album in two editions; every request it saw is kept. */
function musicbrainz(asked: URL[]) {
  return async (url: URL) => {
    asked.push(url);
    if (url.hostname !== "musicbrainz.org") return new Response("", { status: 404 });
    const id = /^\/ws\/2\/release\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1];
    if (id) return RELEASES[id] ? Response.json(RELEASES[id]) : new Response("", { status: 404 });
    return Response.json({ releases: [RELEASES[DELUXE], RELEASES[STANDARD]] });
  };
}

const TAGS = { ARTIST: "Radiohead", ALBUMARTIST: "Radiohead", ALBUM: "OK Computer", DATE: "1997" };

async function setup(
  t: TestContext,
  files: Record<string, Buffer | string>,
  {
    settings = {},
    root = "",
    images,
    io,
  }: { settings?: Partial<AppSettings>; root?: string; images?: typeof fetch; io?: FileOps } = {},
) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-music-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, bytes] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), bytes);
  }
  const asked: URL[] = [];
  const providers = new Providers({ fetcher: musicbrainz(asked), limits: {} });
  const journals = path.join(dir, ".journals");
  const session = new Session({
    providers,
    settings: mergeSettings(settings),
    planner: {
      createPlan,
      applyPlan: (plan, signal, onProgress) =>
        applyPlan(plan, journals, io ?? (images && { link: fs.link, rename: fs.rename, fetch: images }), signal, onProgress),
    },
    defer: (flush) => flush(),
  });
  await session.addFiles(await scanPaths([path.join(dir, root)], { audio: true }));
  await session.settled();
  const album = () => session.state().groups.find((group) => group.kind === "music")!;
  return { dir, session, asked, journals, album };
}

/** Every file under a folder, relative to it, leaving out the journals. */
async function tree(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !path.join(entry.parentPath, entry.name).includes(".journals"))
    .map((entry) => slash(path.relative(dir, path.join(entry.parentPath, entry.name))))
    .sort();
}

/** A relative path written with forward slashes, as the tests write them on every system. */
const slash = (relative: string) => relative.replaceAll(path.sep, "/");

test("audio is taken only when asked for", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-music-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "01.flac"), flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }));
  await fs.writeFile(path.join(dir, "Film.mkv"), "video");
  assert.deepEqual((await scanPaths([dir])).files.map((file) => file.name), ["Film.mkv"]);
  const [track] = (await scanPaths([dir], { audio: true })).files.filter((file) => file.track);
  assert.equal(track?.parsed.kind, "music");
  assert.deepEqual([track?.track?.album, track?.track?.title, track?.track?.track], ["OK Computer", "Airbag", 1]);
});

test("an album is matched to the edition with its track count, previewed, applied and undone", async (t) => {
  const { dir, session, journals, album } = await setup(t, {
    "Downloads/Some Rip [FLAC]/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Downloads/Some Rip [FLAC]/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
    "Downloads/Some Rip [FLAC]/cover.jpg": "art",
  }, { root: "Downloads" });
  const group = album();
  assert.equal(group.status, "suggested");
  assert.equal(group.candidates[0]!.id, STANDARD);
  assert.equal(group.candidates[0]!.provider, "musicbrainz");
  assert.equal(group.candidates[0]!.overview, "Radiohead · CD · GB · 2 tracks");
  // Each edition shows its own cover, and its album's when it has none; one with no known album, only its own.
  assert.deepEqual(
    group.candidates.map(({ posterThumbUrl, posterUrl }) => [posterThumbUrl, posterUrl]),
    [
      [`https://coverartarchive.org/release/${STANDARD}/front-250`, `https://coverartarchive.org/release-group/${GROUP}/front-250`],
      [`https://coverartarchive.org/release/${DELUXE}/front-250`, `https://coverartarchive.org/release/${DELUXE}/front-250`],
    ],
  );
  assert.match(group.reason, /Exact title, 2 of 2 tracks\./);
  assert.deepEqual(
    group.files.map((file) => [file.label, file.target]),
    [
      ["01", "Radiohead/OK Computer (1997)/01 - Airbag.flac"],
      ["02", "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac"],
    ],
  );
  session.confirmSuggested();
  const preview = await session.preview();
  assert.equal(preview.blocked, false);
  assert.deepEqual([preview.counts.audio, preview.counts.videos, preview.counts.artwork], [2, 0, 1]);
  assert.deepEqual(preview.removedFolders, ["Some Rip [FLAC]"]);
  const result = await session.apply(preview.id);
  assert.deepEqual(await tree(path.join(dir, "Downloads")), [
    "Radiohead/OK Computer (1997)/01 - Airbag.flac",
    "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
    "Radiohead/OK Computer (1997)/cover.jpg",
  ]);
  assert.equal(session.state().groups.length, 0);
  await undoBatch(result.id, journals);
  assert.deepEqual(await tree(path.join(dir, "Downloads")), [
    "Some Rip [FLAC]/01.flac",
    "Some Rip [FLAC]/02.flac",
    "Some Rip [FLAC]/cover.jpg",
  ]);
});

test("an imported album folder becomes the album's folder inside its artist's", async (t) => {
  const { dir, session, album } = await setup(t, {
    "Music/Radiohead/Pablo Honey (1993)/01 - You.flac": "an album already there",
    "Music/OK Computer/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Music/OK Computer/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
    "Music/OK Computer/folder.jpg": "art",
  }, { root: "Music/OK Computer" });
  session.confirm(album().key);
  const preview = await session.preview();
  assert.deepEqual(preview.renamedFolders, [{ from: "OK Computer", to: "OK Computer (1997)" }]);
  await session.apply(preview.id);
  assert.deepEqual(await tree(path.join(dir, "Music")), [
    "Radiohead/OK Computer (1997)/01 - Airbag.flac",
    "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
    "Radiohead/OK Computer (1997)/folder.jpg",
    "Radiohead/Pablo Honey (1993)/01 - You.flac",
  ]);
});

test("an imported artist folder is not given a second artist folder inside it", async (t) => {
  const { dir, session, album } = await setup(t, {
    "Radiohead/ok computer/1.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Radiohead/ok computer/2.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
  }, { root: "Radiohead" });
  session.confirm(album().key);
  await session.apply((await session.preview()).id);
  assert.deepEqual(await tree(dir), [
    "Radiohead/OK Computer (1997)/01 - Airbag.flac",
    "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
  ]);
});

test("files tagged with a release are looked up by it, and a file that fits no track stays", async (t) => {
  const tagged = { ...TAGS, MUSICBRAINZ_ALBUMID: DELUXE };
  const { session, asked, album } = await setup(t, {
    "Album/01.flac": flac({ ...tagged, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Album/02.flac": flac({ ...tagged, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
    "Album/99.flac": flac({ ...tagged, TITLE: "Hidden Demo", TRACKNUMBER: 9 }),
  });
  assert.ok(asked.every((url) => !url.searchParams.has("query")), "no search was needed");
  const group = album();
  assert.equal(group.status, "suggested");
  assert.equal(group.candidates[0]!.id, DELUXE);
  assert.match(group.reason, /tagged with this release\. 1 file could not be placed on a track/);
  assert.match(group.files[2]!.issue!, /No track of this release fits/);
  // The release's tracks, each with the file on it; the third has none, and the stray file is on none.
  const byId = new Map(group.files.map((file) => [file.id, file.source]));
  assert.deepEqual(
    group.tracks?.map((track) => [track.label, track.title, track.fileId && byId.get(track.fileId)]),
    [
      ["01", "Airbag", path.join("Album", "01.flac")],
      ["02", "Paranoid Android", path.join("Album", "02.flac")],
      ["03", "Polyethylene", null],
    ],
  );
  session.confirm(group.key);
  const preview = await session.preview();
  assert.deepEqual(preview.groups[0]!.left.map(slash), ["Album/99.flac"]);
});

test("a search can name the artist, and music and video files never share a group", async (t) => {
  const { session, asked, album } = await setup(t, {
    "Rip/01.flac": flac({ TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Film.2016.mkv": "video",
    "Other.2015.mkv": "video",
  });
  const group = album();
  assert.equal(group.parsedTitle, "Rip");
  await session.search(group.key, { query: "Radiohead - OK Computer", kind: "music" });
  await session.settled();
  const query = asked.findLast((url) => url.searchParams.has("query"))!.searchParams.get("query");
  assert.equal(query, 'release:"OK Computer" AND artist:"Radiohead"');
  assert.equal(album().query, "OK Computer");
  const film = session.state().groups.find((item) => item.kind !== "music")!;
  assert.equal(film.tracks, undefined);
  await assert.rejects(session.moveFiles([album().files[0]!.id], film.key), /cannot share a group/);
  // Every group the files come from counts, not only the first.
  const other = session.state().groups.find((item) => item.kind !== "music" && item.key !== film.key)!;
  await assert.rejects(
    session.moveFiles([other.files[0]!.id, album().files[0]!.id], film.key),
    /cannot share a group/,
  );
  assert.equal(session.state().groups.length, 3);
  await assert.rejects(
    session.setEpisode(album().files[0]!.id, { season: 1, episode: 1, episodeEnd: null }),
    /placed by its release/,
  );
  await assert.rejects(session.setTrack(film.files[0]!.id, { disc: null, track: 1 }), /Only a track/);
});

test("a confirmed album is saved and restored with its release", async (t) => {
  const { session, album, asked } = await setup(t, {
    "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Rip/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
  });
  await session.choose(album().key, 0);
  const saved = readSavedQueue(JSON.parse(JSON.stringify({ ...session.saved(), savedAt: new Date().toISOString() })));
  assert.equal(saved.groups[0]!.artist, "Radiohead");
  assert.equal(saved.groups[0]!.match?.candidate.id, STANDARD);
  const providers = new Providers({ fetcher: musicbrainz(asked), limits: {} });
  const again = new Session({
    providers,
    settings: mergeSettings({}),
    planner: { createPlan, applyPlan: () => Promise.reject(new Error("not used")) },
    defer: (flush) => flush(),
  });
  const report = await again.restore(saved, await scanSaved(saved.groups.flatMap((group) => group.files)));
  await again.settled();
  assert.equal(report.files, 2);
  const restored = again.state().groups[0]!;
  assert.equal(restored.status, "confirmed");
  assert.equal(restored.candidates[0]!.album?.artist, "Radiohead");
  assert.equal(restored.candidates[0]!.posterUrl, `https://coverartarchive.org/release-group/${GROUP}/front-250`);
  assert.deepEqual(restored.files.map((file) => file.target), [
    "Radiohead/OK Computer (1997)/01 - Airbag.flac",
    "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
  ]);
  // A saved music match must carry a release ID of the right shape.
  const broken = structuredClone(saved);
  broken.groups[0]!.match!.candidate.id = 42;
  assert.throws(() => readSavedQueue(broken), /id could not be read/);
  // So must its release group, which goes into a cover's address.
  const strayGroup = structuredClone(saved);
  strayGroup.groups[0]!.match!.candidate.album!.releaseGroupId = "../../evil";
  assert.throws(() => readSavedQueue(strayGroup), /release group could not be read/);
});

test("a disc and track given by hand return once the window has the result", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-music-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "01.flac"), flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }));
  await fs.writeFile(path.join(dir, "01b.flac"), flac({ ...TAGS, TITLE: "Track", TRACKNUMBER: 1 }));
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const session = new Session({
    providers: new Providers({ fetcher: musicbrainz([]), limits: {} }),
    settings: mergeSettings({}),
    planner: { createPlan, applyPlan: () => Promise.reject(new Error("not used")) },
    onUpdate: (update) => applyQueueUpdate(window, update),
    // As the desktop app does: updates wait about a frame.
    defer: (flush) => setTimeout(flush, 16),
  });
  await session.addFiles(await scanPaths([dir], { audio: true }));
  await session.settled();
  await session.choose(session.state().groups[0]!.key, 0);
  for (let tries = 0; tries < 200 && JSON.stringify(window) !== JSON.stringify(session.state()); tries++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const second = () => window.groups[0]!.files.find((file) => file.source.endsWith("01b.flac"))!;
  assert.equal(second().issue, "Another file is already track 1.");
  // Nothing is awaited between the call and reading what the window holds.
  await session.setTrack(second().id, { disc: null, track: 2 });
  assert.equal(second().issue, null);
  assert.equal(second().label, "02");
  await session.setTrack(second().id, { disc: null, track: 7 });
  assert.equal(second().issue, "This release has no track 7.");
  assert.deepEqual(window, session.state());
});

test("two files on one track: a disc and track given by hand moves one, and is saved with the queue", async (t) => {
  const { session, album, asked } = await setup(t, {
    "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
    "Rip/01b.flac": flac({ ...TAGS, TITLE: "Track", TRACKNUMBER: 1 }),
  });
  await session.choose(album().key, 0);
  const second = () => album().files.find((file) => file.source.endsWith("01b.flac"))!;
  assert.equal(second().issue, "Another file is already track 1.");
  assert.deepEqual(second().track, { disc: null, track: 1 });
  await assert.rejects(session.setTrack(second().id, { disc: null, track: 0 }), /1 to 999/);
  await assert.rejects(session.setTrack(second().id, { disc: 0, track: 2 }), /1 to 99/);
  await assert.rejects(session.setTrack("nope", { disc: null, track: 2 }), /no longer/);
  await session.setTrack(second().id, { disc: null, track: 2 });
  assert.equal(second().issue, null);
  assert.equal(second().label, "02");
  assert.equal(second().target, "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac");
  // A track number this release does not have says so on the file.
  await session.setTrack(second().id, { disc: null, track: 7 });
  assert.equal(second().issue, "This release has no track 7.");
  await session.setTrack(second().id, { disc: null, track: 2 });
  // The correction is saved, and put back on the same file when the queue is restored.
  session.confirm(album().key);
  const saved = readSavedQueue(JSON.parse(JSON.stringify({ ...session.saved(), savedAt: new Date().toISOString() })));
  const file = saved.groups[0]!.files.find((item) => item.path.endsWith("01b.flac"))!;
  assert.deepEqual(file.track, { disc: null, track: 2 });
  const again = new Session({
    providers: new Providers({ fetcher: musicbrainz(asked), limits: {} }),
    settings: mergeSettings({}),
    planner: { createPlan, applyPlan: () => Promise.reject(new Error("not used")) },
    defer: (flush) => flush(),
  });
  await again.restore(saved, await scanSaved(saved.groups.flatMap((group) => group.files)));
  await again.settled();
  const restored = again.state().groups[0]!.files.find((item) => item.source.endsWith("01b.flac"))!;
  assert.equal(restored.target, "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac");
  // A damaged saved number is refused.
  const broken = structuredClone(saved);
  broken.groups[0]!.files[0]!.track = { disc: null, track: -1 };
  assert.throws(() => readSavedQueue(broken), /track number could not be read/);
});

// The first bytes of a JPEG, and enough after them to be a file.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

test("an album's cover is fetched through the Cover Art Archive's redirects to archive.org", async (t) => {
  const requested: string[] = [];
  const images = (async (url: string, init?: RequestInit) => {
    requested.push(url);
    assert.equal(init?.redirect, "manual");
    if (url === `https://coverartarchive.org/release/${STANDARD}/front-500`)
      return new Response(null, { status: 307, headers: { location: `http://archive.org/download/mbid-${STANDARD}/front-500.jpg` } });
    if (url === `https://archive.org/download/mbid-${STANDARD}/front-500.jpg`)
      return new Response(null, { status: 302, headers: { location: "https://ia800.us.archive.org/1/items/front-500.jpg" } });
    if (url === "https://ia800.us.archive.org/1/items/front-500.jpg")
      return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const { dir, session, album } = await setup(
    t,
    {
      "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
      "Rip/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
    },
    { settings: { artwork: true }, images },
  );
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.counts.artwork, 1);
  const result = await session.apply(preview.id);
  assert.deepEqual(result.warnings, []);
  // Plain HTTP at archive.org was asked for over HTTPS.
  assert.deepEqual(requested, [
    `https://coverartarchive.org/release/${STANDARD}/front-500`,
    `https://archive.org/download/mbid-${STANDARD}/front-500.jpg`,
    "https://ia800.us.archive.org/1/items/front-500.jpg",
  ]);
  assert.deepEqual(await fs.readFile(path.join(dir, "Radiohead/OK Computer (1997)/cover.jpg")), JPEG);
});

test("a cover is not fetched over one already there, nor for a release with none", async (t) => {
  const { session, album } = await setup(
    t,
    {
      "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
      "Rip/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
      "Rip/Folder.JPG": "art",
    },
    { settings: { artwork: true } },
  );
  session.confirm(album().key);
  const kept = await session.preview();
  assert.deepEqual(kept.groups[0]!.items.filter((item) => item.kind === "artwork").map((item) => slash(item.from ?? "")), ["Rip/Folder.JPG"]);

  const tagged = { ...TAGS, MUSICBRAINZ_ALBUMID: DELUXE };
  const deluxe = await setup(
    t,
    {
      "Rip/01.flac": flac({ ...tagged, TITLE: "Airbag", TRACKNUMBER: 1 }),
      "Rip/02.flac": flac({ ...tagged, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
    },
    { settings: { artwork: true } },
  );
  deluxe.session.confirm(deluxe.album().key);
  assert.equal((await deluxe.session.preview()).counts.artwork, 0);
});

test("only the Cover Art Archive's redirects are followed, only to archive.org, only over HTTPS", () => {
  const caa = `https://coverartarchive.org/release/${STANDARD}/front-500`;
  const from = new URL(caa);
  const to = (start: string, location: string | null) => followedRedirect(start, from, location)?.href;
  assert.equal(to(caa, "https://archive.org/download/x.jpg"), "https://archive.org/download/x.jpg");
  assert.equal(to(caa, "http://ia601.us.archive.org/x.jpg"), "https://ia601.us.archive.org/x.jpg");
  assert.equal(to(caa, "/release/other/front-500"), undefined, "back to coverartarchive.org itself");
  for (const elsewhere of [
    "https://evil.example/x.jpg",
    "https://archive.org.evil.example/x.jpg",
    "https://evilarchive.org/x.jpg",
    "https://user@archive.org/x.jpg",
    "https://archive.org:8443/x.jpg",
    "ftp://archive.org/x.jpg",
    null,
  ])
    assert.equal(to(caa, elsewhere), undefined, String(elsewhere));
  // Other sources still never redirect.
  assert.equal(to("https://image.tmdb.org/t/p/original/a.jpg", "https://archive.org/x.jpg"), undefined);
});

test("a cover that redirects elsewhere or too often is skipped, and the tracks still move", async (t) => {
  let hops = 0;
  const cases: [typeof fetch, string][] = [
    [
      (async () => new Response(null, { status: 307, headers: { location: "https://evil.example/x.jpg" } })) as typeof fetch,
      "The image source sent it elsewhere, and only the Cover Art Archive's own redirects are followed.",
    ],
    [
      (async () =>
        new Response(null, { status: 302, headers: { location: `https://ia800.us.archive.org/${++hops}` } })) as typeof fetch,
      "The image source redirected too many times.",
    ],
  ];
  for (const [images, warning] of cases) {
    const { dir, session, album } = await setup(
      t,
      {
        "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }),
        "Rip/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }),
      },
      { settings: { artwork: true }, images },
    );
    session.confirm(album().key);
    const result = await session.apply((await session.preview()).id);
    assert.deepEqual(result.warnings, [{ name: "cover.jpg", reason: warning }]);
    assert.deepEqual(await tree(dir), [
      "Radiohead/OK Computer (1997)/01 - Airbag.flac",
      "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
    ]);
  }
  assert.equal(hops, 6, "the first request and five redirects, then no more");
});

// ---- Writing tags ----

const ALBUM_DIR = "Radiohead/OK Computer (1997)";
const tagsAt = async (file: string) => readTags(bufferSource(new Uint8Array(await fs.readFile(file))));

test("with tags on, a track with room gets its album tags in place, and undo puts the old bytes back", async (t) => {
  const roomy = flac({ ...TAGS, TITLE: "airbag", TRACKNUMBER: 1 }, 2048);
  const tight = flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 });
  const { dir, session, journals, album } = await setup(
    t,
    { "Downloads/Rip/01.flac": roomy, "Downloads/Rip/02.flac": tight },
    { root: "Downloads", settings: { tags: true } },
  );
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.blocked, false);
  assert.deepEqual([preview.counts.audio, preview.counts.tags, preview.counts.untagged], [2, 1, 1]);
  const tagItems = preview.groups[0]!.items.filter((item) => item.kind === "tags");
  assert.deepEqual(
    tagItems.map((item) => [item.to, item.note]),
    [
      [`${ALBUM_DIR}/01 - Airbag.flac`, null],
      [`${ALBUM_DIR}/02 - Paranoid Android.flac`, "Its tags have no room to grow, and the file is not rewritten to make some."],
    ],
  );
  assert.equal(typeof tagItems[0]!.step, "number");
  assert.equal(tagItems[1]!.step, null);

  const result = await session.apply(preview.id);
  assert.deepEqual(result.warnings, []);
  const first = path.join(dir, "Downloads", ALBUM_DIR, "01 - Airbag.flac");
  const second = path.join(dir, "Downloads", ALBUM_DIR, "02 - Paranoid Android.flac");
  const written = await tagsAt(first);
  assert.deepEqual(
    [written.title, written.albumArtist, written.album, written.track, written.trackTotal, written.releaseId],
    ["Airbag", "Radiohead", "OK Computer", 1, 2, STANDARD],
  );
  assert.equal((await fs.stat(first)).size, roomy.length);
  assert.deepEqual(await fs.readFile(second), tight);
  // A batch that writes tags is recorded in the journal format that knows how to undo them.
  const record = (await fs.readFile(path.join(journals, `${result.id}.jsonl`), "utf8")).split("\n")[0]!;
  assert.equal(JSON.parse(record).version, 2);

  await undoBatch(result.id, journals);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/01.flac")), roomy);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/02.flac")), tight);
});

test("tags are off by default, and a track sharing its data through a hard link is left alone", async (t) => {
  const roomy = flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }, 2048);
  const off = await setup(t, { "Rip/01.flac": roomy });
  off.session.confirm(off.album().key);
  const plain = await off.session.preview();
  assert.deepEqual([plain.counts.tags, plain.counts.untagged], [0, 0]);
  assert.ok(plain.groups[0]!.items.every((item) => item.kind !== "tags"));

  const { dir, session, album } = await setup(t, { "Downloads/Rip/01.flac": roomy }, { root: "Downloads", settings: { tags: true } });
  // As a torrent client seeding the download keeps it under a second name.
  await fs.link(path.join(dir, "Downloads/Rip/01.flac"), path.join(dir, "seeding.flac"));
  session.confirm(album().key);
  const preview = await session.preview();
  assert.deepEqual([preview.counts.tags, preview.counts.untagged], [0, 1]);
  assert.match(preview.groups[0]!.items.find((item) => item.kind === "tags")!.note!, /hard link/);
  await session.apply(preview.id);
  assert.deepEqual(await fs.readFile(path.join(dir, "seeding.flac")), roomy);
});

test("on a share that drops a moved file's fraction of a second and keeps its old name, tags are still written and undone", async (t) => {
  const roomy = flac({ ...TAGS, TITLE: "airbag", TRACKNUMBER: 1 }, 2048);
  const tight = flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 });
  let kept = 0;
  // As an SMB server with a recycle bin does: the linked file keeps only the whole second of its
  // modified time, and the name the move removes lives on out of sight, so two names are counted.
  const share: FileOps = {
    rename: fs.rename,
    link: async (source, target) => {
      await fs.link(source, target);
      await fs.link(source, path.join(path.dirname(String(source)), "..", `.recycled-${kept++}`));
      const { atime, mtimeMs } = await fs.stat(target);
      await fs.utimes(target, atime, new Date(Math.floor(mtimeMs / 1000) * 1000));
    },
  };
  const { dir, session, journals, album } = await setup(
    t,
    { "Downloads/Rip/01.flac": roomy, "Downloads/Rip/02.flac": tight },
    { root: "Downloads", settings: { tags: true }, io: share },
  );
  const when = new Date(1_700_000_000_123);
  for (const name of ["01.flac", "02.flac"]) await fs.utimes(path.join(dir, "Downloads/Rip", name), when, when);
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.counts.tags, 1);
  const result = await session.apply(preview.id);
  assert.deepEqual(result.warnings, []);
  assert.equal((await tagsAt(path.join(dir, "Downloads", ALBUM_DIR, "01 - Airbag.flac"))).releaseId, STANDARD);

  await undoBatch(result.id, journals);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/01.flac")), roomy);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/02.flac")), tight);
});

test("the preview counts a track's names by its path, as applying its tags does", async (t) => {
  const { dir } = await setup(t, { "Rip/01.flac": flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }, 2048) });
  const file = path.join(dir, "Rip/01.flac");
  const plain = await openTags(file);
  await plain.close();
  assert.equal(plain.links, 1);
  // As an SMB share does for a file it keeps in its recycle bin: the path counts two names,
  // while the open file answers with the one a folder listing told the client about.
  const shared = await openTags(file, async () => ({ nlink: 2 }));
  await shared.close();
  assert.equal(shared.links, 2);
});

test("a track given a second name between preview and apply keeps its tags", async (t) => {
  const roomy = flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }, 2048);
  const { dir, session, album } = await setup(t, { "Downloads/Rip/01.flac": roomy }, { root: "Downloads", settings: { tags: true } });
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.counts.tags, 1);
  await fs.link(path.join(dir, "Downloads/Rip/01.flac"), path.join(dir, "seeding.flac"));
  const result = await session.apply(preview.id);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]?.reason ?? "", /hard link/);
  assert.deepEqual(await fs.readFile(path.join(dir, "seeding.flac")), roomy);
});

test("Ogg, Opus and M4A tags are written only with their own setting on", async (t) => {
  const first = flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }, 2048);
  const second = opus({ ...TAGS, TITLE: "paranoid android", TRACKNUMBER: 2, R128_TRACK_GAIN: -512 });
  const files = { "Downloads/Rip/01.flac": first, "Downloads/Rip/02.opus": second };
  const off = await setup(t, files, { root: "Downloads", settings: { tags: true } });
  off.session.confirm(off.album().key);
  const plain = await off.session.preview();
  assert.deepEqual([plain.counts.tags, plain.counts.untagged], [1, 1]);
  assert.match(plain.groups[0]!.items.find((item) => item.kind === "tags" && item.note)!.note!, /turned off in Settings/);

  const { dir, session, journals, album } = await setup(t, files, { root: "Downloads", settings: { tags: true, tagsOtherFormats: true } });
  session.confirm(album().key);
  const preview = await session.preview();
  assert.deepEqual([preview.counts.tags, preview.counts.untagged], [2, 0]);
  const result = await session.apply(preview.id);
  assert.deepEqual(result.warnings, []);
  const moved = path.join(dir, "Downloads", ALBUM_DIR, "02 - Paranoid Android.opus");
  const written = await tagsAt(moved);
  assert.deepEqual([written.title, written.track, written.trackTotal, written.releaseId], ["Paranoid Android", 2, 2, STANDARD]);
  assert.equal((await fs.stat(moved)).size, second.length);
  assert.ok((await fs.readFile(moved)).includes("R128_TRACK_GAIN=-512"));
  await undoBatch(result.id, journals);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/02.opus")), second);
});

test("tags changed after the preview are left alone and the batch goes on; tags changed after the batch stop undo", async (t) => {
  const roomy = flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }, 2048);
  const { dir, session, journals, album } = await setup(
    t,
    { "Rip/01.flac": roomy, "Rip/02.flac": flac({ ...TAGS, TITLE: "Paranoid Android", TRACKNUMBER: 2 }, 2048) },
    { settings: { tags: true } },
  );
  // A whole-second time, so it can be put back exactly after the change below.
  const when = new Date(1_700_000_000_000);
  const changed = path.join(dir, "Rip/01.flac");
  await fs.utimes(changed, when, when);
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.counts.tags, 2);
  // Another tagger edits the file between preview and apply, leaving its size and time as they were.
  const edited = Buffer.from(roomy);
  edited.write("TITLE=Airbog", edited.indexOf("TITLE=Airbag"), "utf8");
  await fs.writeFile(changed, edited);
  await fs.utimes(changed, when, when);
  const result = await session.apply(preview.id);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]?.reason ?? "", /changed since the preview/);
  const first = path.join(dir, ALBUM_DIR, "01 - Airbag.flac");
  const second = path.join(dir, ALBUM_DIR, "02 - Paranoid Android.flac");
  assert.deepEqual(await fs.readFile(first), edited);
  assert.equal((await tagsAt(second)).releaseId, STANDARD);

  // Then the tagged track is edited again after the batch: undo stops rather than overwrite that.
  const after = await fs.readFile(second);
  after.write("X", after.indexOf("TITLE=Paranoid") + 6, "utf8");
  await fs.writeFile(second, after);
  await assert.rejects(undoBatch(result.id, journals), /Tags changed since the batch/);
});

/** A whole second, so setting it again gives the very same time. */
const WHEN = new Date(1_700_000_000_000);

/** An album of two tracks with tags on, applied unless `apply` is false. */
async function taggedAlbum(t: TestContext, { io, apply = true }: { io?: FileOps; apply?: boolean } = {}) {
  const files = {
    "Downloads/Rip/01.flac": flac({ ...TAGS, TITLE: "airbag", TRACKNUMBER: 1 }, 2048),
    "Downloads/Rip/02.flac": flac({ ...TAGS, TITLE: "paranoid android", TRACKNUMBER: 2 }, 2048),
  };
  const made = await setup(t, files, { root: "Downloads", settings: { tags: true }, io });
  const { dir, session, journals, album } = made;
  for (const name of Object.keys(files)) await fs.utimes(path.join(dir, name), WHEN, WHEN);
  session.confirm(album().key);
  const preview = await session.preview();
  assert.equal(preview.counts.tags, 2);
  const result = apply ? await session.apply(preview.id) : null;
  const target = path.join(dir, "Downloads", ALBUM_DIR, "02 - Paranoid Android.flac");
  const back = async () => {
    for (const [name, bytes] of Object.entries(files)) assert.deepEqual(await fs.readFile(path.join(dir, name)), bytes, name);
  };
  const record = async (id: string) => path.join(journals, `${id}.jsonl`);
  return { ...made, files, preview, result, target, back, record };
}

test("a tag write cut off part-way is put right by undo, wherever it was cut", async (t) => {
  for (const share of [0.1, 0.5, 0.9]) {
    const { result, target, back, journals, record } = await taggedAlbum(t);
    const lines = (await fs.readFile(await record(result!.id), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    const index = lines[0].plan.operations.findIndex((op: { type: string; target: string }) => op.type === "tag" && op.target === target);
    const [range] = lines[0].plan.operations[index].ranges;
    // As the power going part-way leaves it: the first bytes new, the rest still old, and no
    // word in the record that this write was finished.
    const before = Buffer.from(range.before, "base64");
    const cut = Math.floor(before.length * share);
    const handle = await fs.open(target, "r+");
    await handle.write(before, cut, before.length - cut, range.at + cut);
    await handle.close();
    const kept = lines.filter((line) => line.type !== "complete" && !(line.type === "done" && line.index >= index));
    await fs.writeFile(await record(result!.id), kept.map((line) => `${JSON.stringify(line)}\n`).join(""));
    await undoBatch(result!.id, journals);
    await back();
  }
});

test("a batch with tags that stopped among its moves can be undone", async (t) => {
  let moves = 0;
  const io: FileOps = {
    rename: fs.rename,
    link: async (source, target) => {
      if (++moves === 2) throw Object.assign(new Error("read error"), { code: "EIO" });
      await fs.link(source, target);
    },
  };
  // The tags of a file are announced along with its move, so both can be on record and neither done.
  const { result, back, journals } = await taggedAlbum(t, { io });
  assert.ok(result!.stopped);
  await undoBatch(result!.id, journals);
  await back();
});

test("a track whose tags the batch left alone does not stop undo", async (t) => {
  const { dir, session, preview, journals, files } = await taggedAlbum(t, { apply: false });
  const source = path.join(dir, "Downloads/Rip/02.flac");
  const edited = Buffer.from(files["Downloads/Rip/02.flac"]);
  edited.write("TITLE=Paranoid", edited.indexOf("TITLE=paranoid"), "utf8");
  await fs.writeFile(source, edited);
  await fs.utimes(source, WHEN, WHEN);
  const result = await session.apply(preview.id);
  assert.match(result.warnings[0]?.reason ?? "", /changed since the preview/);
  await undoBatch(result.id, journals);
  assert.deepEqual(await fs.readFile(source), edited);
});

/** An MP3 with its text, then a cover, then padding, as Picard leaves one. */
function mp3(title: string, track: number, cover: number) {
  const size = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const frame = (id: string, ...data: Buffer[]) => {
    const body = Buffer.concat(data);
    return Buffer.concat([Buffer.from(id), Buffer.from([...size(body.length), 0, 0]), body]);
  };
  const text = (id: string, value: string) => frame(id, Buffer.from(`\0${value}`, "latin1"));
  const body = Buffer.concat([
    ...[["TPE1", "Radiohead"], ["TPE2", "Radiohead"], ["TALB", "OK Computer"], ["TIT2", title], ["TRCK", String(track)]].map(([id, value]) => text(id!, value!)),
    frame("APIC", Buffer.from("\0image/jpeg\0\x03\0", "latin1"), Buffer.from(Uint8Array.from({ length: cover }, (_, i) => (Math.imul(i + track, 2654435761) >>> 13) & 255))),
    Buffer.alloc(2048),
  ]);
  const length = [21, 14, 7, 0].map((shift) => (body.length >> shift) & 127);
  return Buffer.concat([Buffer.from("ID3\x03\0\0", "latin1"), Buffer.from(length), body, Buffer.alloc(400, 0xff)]);
}

/**
 * Makes one write of many bytes fail half-way, as a disk that gives out does: the first half is
 * on the disk. Two tracks with covers make four in a batch: each one's old bytes, then its new.
 */
async function failWrite(t: TestContext, nth: number) {
  const handle = await fs.open(process.execPath, "r");
  const proto = Object.getPrototypeOf(handle) as { write: (this: unknown, ...args: unknown[]) => Promise<unknown> };
  await handle.close();
  const { write } = proto;
  let large = 0;
  return t.mock.method(proto, "write", async function (this: unknown, data: unknown, from: number, length: number, at: number) {
    if (!(data instanceof Uint8Array) || length < 50_000 || ++large !== nth) return write.call(this, data, from, length, at);
    await write.call(this, data, from, length >> 1, at);
    throw Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
  });
}

test("covers are not copied into the record, and a write cut off part-way, in the batch or its undo, loses none of them", async (t) => {
  const files = { "Downloads/Rip/01.mp3": mp3("airbag", 1, 200_000), "Downloads/Rip/02.mp3": mp3("PA", 2, 200_000) };
  const start = async () => {
    const made = await setup(t, files, { root: "Downloads", settings: { tags: true } });
    made.session.confirm(made.album().key);
    const preview = await made.session.preview();
    assert.equal(preview.counts.tags, 2);
    return { ...made, preview };
  };
  const back = async (dir: string) => {
    for (const [name, bytes] of Object.entries(files)) assert.ok(bytes.equals(await fs.readFile(path.join(dir, name))), name);
  };
  // No write fails, then each of the four in turn.
  for (const nth of [0, 1, 2, 3, 4]) {
    const { dir, session, journals, preview } = await start();
    const failing = await failWrite(t, nth);
    const result = await session.apply(preview.id);
    failing.mock.restore();
    assert.equal(!!result.stopped, nth > 0, `write ${nth}: ${result.stopped}`);
    const record = path.join(journals, `${result.id}.jsonl`);
    assert.equal(JSON.parse((await fs.readFile(record, "utf8")).split("\n")[0]!).version, 3);
    assert.ok((await fs.stat(record)).size < 40_000);
    // The old bytes are kept beside the record only while a write is unfinished.
    assert.equal((await fs.readdir(journals)).includes(`${result.id}.tags`), nth > 0);
    if (!nth) assert.equal((await tagsAt(path.join(dir, "Downloads", ALBUM_DIR, "02 - Paranoid Android.mp3"))).releaseId, STANDARD);
    await undoBatch(result.id, journals);
    await back(dir);
    assert.ok(!(await fs.readdir(journals)).includes(`${result.id}.tags`));
  }
  for (const nth of [1, 2, 3, 4]) {
    const { dir, session, journals, preview } = await start();
    const { id } = await session.apply(preview.id);
    const failing = await failWrite(t, nth);
    await assert.rejects(undoBatch(id, journals), /i\/o error|EIO/);
    failing.mock.restore();
    await undoBatch(id, journals);
    await back(dir);
  }
});

test("a moved cover edited after the batch, or a cut-off write without its kept bytes, stops undo", async (t) => {
  for (const cut of [false, true]) {
    const { dir, session, journals, album } = await setup(t, { "Downloads/Rip/01.mp3": mp3("airbag", 1, 200_000) }, { root: "Downloads", settings: { tags: true } });
    session.confirm(album().key);
    const preview = await session.preview();
    const failing = cut ? await failWrite(t, 2) : null;
    const { id } = await session.apply(preview.id);
    failing?.mock.restore();
    const target = path.join(dir, "Downloads", ALBUM_DIR, "01 - Airbag.mp3");
    const now = await fs.readFile(target);
    if (cut) await fs.rm(path.join(journals, `${id}.tags`));
    else {
      now[100_000]! ^= 1;
      await fs.writeFile(target, now);
    }
    await assert.rejects(undoBatch(id, journals), /Tags changed since the batch/);
    assert.ok(now.equals(await fs.readFile(target)), "nothing is written over");
  }
});

test("undo leaves the tags of a track that has gained another name, puts its own name back and says so", async (t) => {
  const { dir, result, target, journals, files } = await taggedAlbum(t);
  const other = path.join(dir, "seeding.flac");
  await fs.link(target, other);
  const tagged = await fs.readFile(target);
  // Stopped once the tags are dealt with, then carried on: the file is still known by its time.
  const stop = new AbortController();
  await assert.rejects(undoBatch(result!.id, journals, undefined, stop.signal, (done) => done === 3 && stop.abort()), /stopped the undo/);
  await undoBatch(result!.id, journals);
  assert.deepEqual(await fs.readFile(other), tagged, "the other name's data is not touched");
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/02.flac")), tagged);
  assert.deepEqual(await fs.readFile(path.join(dir, "Downloads/Rip/01.flac")), files["Downloads/Rip/01.flac"]);
  const said = (await batchChanges(result!.id, journals)).filter((change) => change.message);
  assert.deepEqual(said.map((change) => [change.type, change.target]), [["tag", target]]);
  assert.match(said[0]!.message!, /hard link/);
});

test("while MusicBrainz is busy, lookups say it is waiting and until when", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-music-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "Rip"));
  await fs.writeFile(path.join(dir, "Rip/01.flac"), flac({ ...TAGS, TITLE: "Airbag", TRACKNUMBER: 1 }));
  const asked: URL[] = [];
  const answer = musicbrainz(asked);
  let busy = 2;
  // No limits, so the pauses a 503 asks for are reported but not waited out.
  const providers = new Providers({
    fetcher: async (url) => (busy-- > 0 ? new Response("", { status: 503 }) : answer(url)),
    limits: {},
  });
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const waits: NonNullable<QueueState["lookups"]>["waiting"][] = [];
  const session = new Session({
    providers,
    settings: mergeSettings({}),
    planner: { createPlan, applyPlan: () => Promise.reject(new Error("not used")) },
    defer: (flush) => flush(),
    onUpdate: (update) => {
      applyQueueUpdate(window, update);
      if (update.lookups) waits.push(update.lookups.waiting);
    },
  });
  const before = Date.now();
  await session.addFiles(await scanPaths([dir], { audio: true }));
  await session.settled();
  // Every update while a wait lasts carries it; each new wait is a new end.
  const named = [...new Map(waits.flatMap((wait) => (wait ? [[wait.until, wait] as const] : []))).values()];
  assert.deepEqual(
    named.map((wait) => wait.source),
    ["MusicBrainz", "MusicBrainz"],
  );
  // Each wait ends later than the one before: two seconds, then four.
  assert.ok(named[0]!.until >= before + 2000 && named[1]!.until >= before + 4000);
  // The waits were sat out and the album was still found.
  assert.ok(session.state().groups[0]!.candidates.length > 0);
  assert.deepEqual(window, session.state());
  assert.equal(window.lookups, null);
});

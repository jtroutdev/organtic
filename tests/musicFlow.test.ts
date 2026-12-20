import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyPlan, createPlan, followedRedirect, scanPaths, scanSaved, undoBatch } from "../core/files.ts";
import { Providers } from "../core/providers.ts";
import { readSavedQueue } from "../core/savedQueue.ts";
import { Session } from "../core/session.ts";
import { mergeSettings } from "../core/settings.ts";
import type { AppSettings } from "../core/types.ts";

// Audio files as FLAC writes them: the stream marker, then one Vorbis comment block.
function flac(fields: Record<string, string | number>) {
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
  const head = Buffer.from([0x84, (block.length >> 16) & 255, (block.length >> 8) & 255, block.length & 255]);
  return Buffer.concat([Buffer.from("fLaC"), head, block, Buffer.alloc(32, 0xff)]);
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
const RELEASES: Record<string, ReturnType<typeof releaseJson> & { "cover-art-archive"?: { front: boolean } }> = {
  [STANDARD]: { ...releaseJson(STANDARD, ["Airbag", "Paranoid Android"]), "cover-art-archive": { front: true } },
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
  }: { settings?: Partial<AppSettings>; root?: string; images?: typeof fetch } = {},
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
        applyPlan(plan, journals, images && { link: fs.link, rename: fs.rename, fetch: images }, signal, onProgress),
    },
    defer: (flush) => flush(),
  });
  await session.addFiles(await scanPaths([path.join(dir, root)], { audio: true }));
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
  });
  const group = album();
  assert.equal(group.parsedTitle, "Rip");
  await session.search(group.key, { query: "Radiohead - OK Computer", kind: "music" });
  const query = asked.findLast((url) => url.searchParams.has("query"))!.searchParams.get("query");
  assert.equal(query, 'release:"OK Computer" AND artist:"Radiohead"');
  assert.equal(album().query, "OK Computer");
  const film = session.state().groups.find((item) => item.kind !== "music")!;
  assert.equal(film.tracks, undefined);
  await assert.rejects(session.moveFiles([album().files[0]!.id], film.key), /cannot share a group/);
  await assert.rejects(
    session.setEpisode(album().files[0]!.id, { season: 1, episode: 1, episodeEnd: null }),
    /placed by its release/,
  );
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
  assert.equal(report.files, 2);
  const restored = again.state().groups[0]!;
  assert.equal(restored.status, "confirmed");
  assert.equal(restored.candidates[0]!.album?.artist, "Radiohead");
  assert.deepEqual(restored.files.map((file) => file.target), [
    "Radiohead/OK Computer (1997)/01 - Airbag.flac",
    "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
  ]);
  // A saved music match must carry a release ID of the right shape.
  const broken = structuredClone(saved);
  broken.groups[0]!.match!.candidate.id = 42;
  assert.throws(() => readSavedQueue(broken), /id could not be read/);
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
      "cover.jpg: The image source sent it elsewhere, and only the Cover Art Archive's own redirects are followed.",
    ],
    [
      (async () =>
        new Response(null, { status: 302, headers: { location: `https://ia800.us.archive.org/${++hops}` } })) as typeof fetch,
      "cover.jpg: The image source redirected too many times.",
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
    assert.deepEqual(result.warnings, [warning]);
    assert.deepEqual(await tree(dir), [
      "Radiohead/OK Computer (1997)/01 - Airbag.flac",
      "Radiohead/OK Computer (1997)/02 - Paranoid Android.flac",
    ]);
  }
  assert.equal(hops, 6, "the first request and five redirects, then no more");
});

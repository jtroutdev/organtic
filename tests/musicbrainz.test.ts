import test from "node:test";
import assert from "node:assert/strict";
import { CatalogueClient } from "../core/catalogueClient.ts";
import type { Fetcher } from "../core/catalogueClient.ts";
import { coverArtOf, MusicBrainzSource } from "../core/musicbrainz.ts";
import { readSavedQueue } from "../core/savedQueue.ts";
import type { AnswerStore } from "../core/types.ts";

const RELEASE = "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc";
const track = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;

function source(fetcher: Fetcher, waits: number[] = [], store?: AnswerStore) {
  // No real waiting: a sleep moves a clock of the test's own, and is noted in `waits`.
  let clock = 0;
  const sleep = async (ms: number) => {
    waits.push(ms);
    clock += ms;
  };
  return new MusicBrainzSource(new CatalogueClient({ fetcher, sleep, now: () => clock }), store);
}

test("a search asks for both phrases with a contact in the User-Agent, and keeps only usable releases", async () => {
  const asked: { url: URL; init: RequestInit }[] = [];
  const mb = source(async (url, init) => {
    asked.push({ url, init });
    return Response.json({
      releases: [
        {
          id: RELEASE,
          title: "Album",
          date: "2004-05-17",
          country: "GB",
          disambiguation: "deluxe",
          "track-count": 14,
          "artist-credit": [{ name: "Artist", joinphrase: " feat. " }, { name: "Guest" }],
          media: [{ format: "CD" }, { format: "CD" }, { format: "DVD-Video" }],
        },
        { id: "../../evil", title: "Bad ID" },
        { id: track(1), title: "" },
      ],
    });
  });
  const found = await mb.search({ album: 'Say "Hi"', artist: "A\\B" });
  assert.deepEqual(found, [
    {
      id: RELEASE,
      title: "Album",
      artist: "Artist feat. Guest",
      year: 2004,
      date: "2004-05-17",
      country: "GB",
      format: "2×CD + DVD-Video",
      trackCount: 14,
      disambiguation: "deluxe",
      sourceUrl: `https://musicbrainz.org/release/${RELEASE}`,
    },
  ]);
  const [{ url, init }] = asked as [(typeof asked)[0]];
  assert.equal(url.origin + url.pathname, "https://musicbrainz.org/ws/2/release/");
  assert.equal(url.searchParams.get("query"), 'release:"Say \\"Hi\\"" AND artist:"A\\\\B"');
  assert.equal(url.searchParams.get("fmt"), "json");
  assert.match((init.headers as Record<string, string>)["User-Agent"]!, /^Organtic\/[\d.]+ \( https:\/\/github\.com\/jtroutdev\/organtic \)$/);
  assert.equal(init.redirect, "error");
  // The same search again is answered from the cache.
  await mb.search({ album: 'Say "Hi"', artist: "A\\B" });
  assert.equal(asked.length, 1);
  assert.deepEqual(await mb.search({ album: "  " }), []);
});

test("a release's group is kept only as a MusicBrainz ID, and gives the cover shown when the release has none", async () => {
  const GROUP = "22222222-2222-4222-8222-222222222222";
  const mb = source(async () =>
    Response.json({
      releases: [
        { id: RELEASE, title: "Album", "release-group": { id: GROUP } },
        { id: track(1), title: "Single", "release-group": { id: "../../evil" } },
      ],
    }),
  );
  const [album, single] = await mb.search({ album: "Album" });
  assert.equal(album?.releaseGroupId, GROUP);
  assert.equal(single?.releaseGroupId, undefined);
  assert.deepEqual(coverArtOf(album!), {
    posterThumbUrl: `https://coverartarchive.org/release/${RELEASE}/front-250`,
    posterUrl: `https://coverartarchive.org/release-group/${GROUP}/front-250`,
  });
  assert.deepEqual(coverArtOf(single!), {
    posterThumbUrl: `https://coverartarchive.org/release/${track(1)}/front-250`,
    posterUrl: `https://coverartarchive.org/release/${track(1)}/front-250`,
  });
  // A group ID that is not one is never put into an address.
  assert.equal(coverArtOf({ id: RELEASE, releaseGroupId: "x/../y" }).posterUrl, `https://coverartarchive.org/release/${RELEASE}/front-250`);
});

test("a search that finds nothing is asked again as loose words, without text in brackets", async () => {
  const queries: string[] = [];
  const mb = source(async (url) => {
    const query = url.searchParams.get("query")!;
    queries.push(query);
    return Response.json({ releases: queries.length === 1 ? [] : [{ id: RELEASE, title: "The Album", "artist-credit": [{ name: "Artist" }] }] });
  });
  const found = await mb.search({ album: "The Album [Original Soundtrack] (Remastered)", artist: "Artist AND Friend: Live!" });
  assert.deepEqual(found.map((release) => release.title), ["The Album"]);
  assert.deepEqual(queries, [
    'release:"The Album [Original Soundtrack] (Remastered)" AND artist:"Artist AND Friend: Live!"',
    // Lower case, so "AND" is a word and not an operator; Lucene's other operators escaped.
    "release:(the album) AND artist:(artist and friend\\: live\\!)",
  ]);
  // A name that is all brackets keeps them, escaped.
  queries.length = 0;
  await mb.search({ album: "[4 Tracks]" });
  assert.deepEqual(queries, ['release:"[4 Tracks]"', "release:(\\[4 tracks\\])"]);
});

test("a release lookup gives every track of every medium, in order", async () => {
  const mb = source(async (url) => {
    assert.equal(url.pathname, `/ws/2/release/${RELEASE}`);
    assert.equal(url.searchParams.get("inc"), "recordings artist-credits");
    return Response.json({
      id: RELEASE,
      title: "Album",
      date: "2004",
      "artist-credit": [{ name: "Artist" }],
      "cover-art-archive": { front: true },
      media: [
        {
          position: 1,
          format: "CD",
          tracks: [
            { id: track(1), position: 1, title: "One", length: 200000, recording: { id: track(101) } },
            { id: track(2), position: 2, title: "Two", "artist-credit": [{ name: "Guest" }], recording: { id: track(102), length: 180500 } },
            { id: "bad", position: 3, title: "Dropped" },
          ],
        },
        { position: 2, format: "CD", tracks: [{ id: track(3), position: 1, title: "Three" }] },
        { position: 3, format: "DVD-Video" },
      ],
    });
  });
  const found = await mb.release(RELEASE);
  assert.equal(found.discCount, 2);
  assert.equal(found.trackCount, 3);
  assert.deepEqual(
    found.tracks.map((t) => [t.disc, t.position, t.title, t.artist, t.lengthMs]),
    [
      [1, 1, "One", "Artist", 200000],
      [1, 2, "Two", "Guest", 180500],
      [2, 1, "Three", "Artist", null],
    ],
  );
  assert.equal(found.coverUrl, `https://coverartarchive.org/release/${RELEASE}/front-500`);
  await assert.rejects(mb.release("../ws/2/artist"), /not a MusicBrainz release ID/);
  // A release with no front image chosen has no cover to fetch.
  const bare = source(async () =>
    Response.json({ id: RELEASE, title: "Album", "cover-art-archive": { front: false }, media: [] }),
  );
  assert.equal((await bare.release(RELEASE)).coverUrl, null);
});

test("503 is waited out for about a minute, then reported as busy; other failures say what happened", async () => {
  let calls = 0;
  const busyOnce = source(async () =>
    ++calls === 1 ? new Response("", { status: 503 }) : Response.json({ id: RELEASE, title: "Album", media: [] }),
  );
  assert.equal((await busyOnce.release(RELEASE)).id, RELEASE);
  assert.equal(calls, 2);
  calls = 0;
  const waits: number[] = [];
  const busy = source(async () => {
    calls++;
    return new Response("", { status: 503 });
  }, waits);
  await assert.rejects(busy.release(RELEASE), /MusicBrainz is busy/);
  assert.equal(calls, 6);
  // No wait is over 30 seconds, and they come to about a minute in all.
  const total = waits.reduce((sum, ms) => sum + ms, 0);
  assert.ok(Math.max(...waits) <= 30000);
  assert.ok(total >= 55000 && total <= 70000, `waited ${total} ms`);
  const missing = source(async () => new Response("", { status: 404 }));
  await assert.rejects(missing.release(RELEASE), /no release with that ID/);
  const offline = source(async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(offline.search({ album: "Album" }), /Could not reach MusicBrainz/);
  const moved = source(async () => {
    throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
  });
  await assert.rejects(moved.search({ album: "Album" }), /does not follow/);
  const garbage = source(async () => new Response("not json"));
  await assert.rejects(garbage.search({ album: "Album" }), /invalid data/);
  const wrong = source(async () => Response.json({ id: track(9), title: "Other" }));
  await assert.rejects(wrong.release(RELEASE), /invalid data/);
});

test("answers kept between runs are used before MusicBrainz is asked, each for as long as it stays true", async () => {
  const kept = new Map<string, unknown>();
  const ages: number[] = [];
  const store: AnswerStore = {
    get: async (key, maxAge) => {
      const data = kept.get(key);
      if (data !== undefined) ages.push(typeof maxAge === "function" ? maxAge(data) : maxAge);
      return data;
    },
    set: async (key, data) => void kept.set(key, data),
  };
  let asked = 0;
  const answer: Fetcher = async (url) => {
    asked++;
    if (url.pathname.endsWith(RELEASE)) return Response.json({ id: RELEASE, title: "Album", media: [] });
    return Response.json({ releases: /nothing/i.test(url.searchParams.get("query")!) ? [] : [{ id: RELEASE, title: "Album" }] });
  };
  const first = source(answer, [], store);
  await first.search({ album: "Album" });
  await first.release(RELEASE);
  assert.equal(asked, 2);
  // A new run, with nothing in memory: both are answered from what was kept.
  const second = source(async () => {
    throw new Error("MusicBrainz should not be asked");
  }, [], store);
  assert.deepEqual((await second.search({ album: "Album" })).map((release) => release.id), [RELEASE]);
  assert.equal((await second.release(RELEASE)).title, "Album");
  // A search is used for a week and a release for a month.
  const DAY = 24 * 3600 * 1000;
  assert.deepEqual([...new Set(ages)].sort((a, b) => a - b), [7 * DAY, 30 * DAY]);
  // A search that found nothing is used for a day, so a release added since is found the next.
  kept.clear();
  ages.length = 0;
  asked = 0;
  await source(answer, [], store).search({ album: "Nothing" });
  assert.equal(asked, 2);
  assert.equal(kept.size, 2);
  await source(answer, [], store).search({ album: "Nothing" });
  assert.equal(asked, 2);
  assert.deepEqual(ages, [DAY, DAY]);
  // A busy answer is not kept.
  kept.clear();
  await assert.rejects(source(async () => new Response("", { status: 503 }), [], store).release(RELEASE), /busy/);
  assert.equal(kept.size, 0);
});

test("text loses what does not show, credits and formats have a longest length, and the album can be saved", async () => {
  const mb = source(async () =>
    Response.json({
      id: RELEASE,
      title: "Al\u202ebum\u0000 One\u0007",
      "artist-credit": [{ name: "A", joinphrase: " & ".repeat(5000) }, { name: "B", joinphrase: 7 }],
      media: Array.from({ length: 50 }, (_, i) => ({
        position: i + 1,
        format: `${"Format ".repeat(20)}${i}`,
        "track-count": 999,
        tracks: [{ id: track(i + 1), position: 1, title: "One\u0000Two", "artist-credit": [{ name: "Guest", joinphrase: "\u0000 feat. " }, { name: "Other" }] }],
      })),
    }),
  );
  const found = await mb.release(RELEASE);
  assert.equal(found.title, "Album One");
  assert.equal(found.tracks[0]!.title, "One Two");
  assert.equal(found.tracks[0]!.artist, "Guest feat. Other");
  assert.ok(found.artist.length <= 500 && found.artist.startsWith("A & "));
  assert.ok(found.format.length <= 500);
  // A search's candidate adds up its media, and what is confirmed is read back at the next start.
  const search = source(async () =>
    Response.json({ releases: [{ id: RELEASE, title: "Album", "artist-credit": [{ name: "A", joinphrase: "x".repeat(6000) }], media: Array.from({ length: 50 }, () => ({ "track-count": 999 })) }] }),
  );
  const [{ artist, format, country, trackCount, disambiguation, date }] = (await search.search({ album: "Album" })) as [Awaited<ReturnType<typeof search.search>>[number]];
  assert.equal(trackCount, 9999);
  const group = {
    key: "k", kind: "music", anime: false, parsedTitle: "Album", query: "Album", year: null, numbering: "tmdb",
    files: [{ path: "/m/1.mp3", root: "/m", size: 1 }],
    match: { ordering: null, keepNumbers: false, candidate: { provider: "musicbrainz", kind: "music", id: RELEASE, title: "Album", year: null, overview: "", album: { artist, format, country, trackCount, disambiguation, date } } },
  };
  assert.equal(readSavedQueue({ version: 1, savedAt: new Date().toISOString(), groups: [group], skipped: [] }).groups.length, 1);
});

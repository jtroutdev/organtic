import test from "node:test";
import assert from "node:assert/strict";
import { CatalogueClient } from "../core/catalogueClient.ts";
import type { Fetcher } from "../core/catalogueClient.ts";
import { MusicBrainzSource } from "../core/musicbrainz.ts";

const RELEASE = "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc";
const track = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;

function source(fetcher: Fetcher) {
  // No real waiting: the rate limit's sleeps return at once.
  return new MusicBrainzSource(new CatalogueClient({ fetcher, sleep: async () => {} }));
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

test("503 is waited out a few times, then reported as busy; other failures say what happened", async () => {
  let calls = 0;
  const busyOnce = source(async () => (++calls === 1 ? new Response("", { status: 503 }) : Response.json({ releases: [] })));
  assert.deepEqual(await busyOnce.search({ album: "Album" }), []);
  assert.equal(calls, 2);
  const busy = source(async () => new Response("", { status: 503 }));
  await assert.rejects(busy.search({ album: "Album" }), /MusicBrainz is busy/);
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

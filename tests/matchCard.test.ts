import test from "node:test";
import assert from "node:assert/strict";
import { dark, holds, light, solidIn } from "./colours.ts";
import { drawn, words } from "./draw.ts";
import type { QueueCandidate } from "../core/types.ts";

// The match card as docs/COMPONENTS.md gives it, drawn to markup without a browser.
const draw = await drawn("MatchCard");
/** How many lines stand above the buttons: what lies directly in that part of the card. */
function lines(html: string) {
  let depth = 0;
  let count = 0;
  for (const [, close] of /<div class="lines">(.*?)<\/div>/s.exec(html)![1]!.matchAll(/<(\/?)\w[^>]*>/g))
    if (close) depth--;
    else if (depth++ === 0) count++;
  return count;
}

const film = {
  provider: "tmdb", kind: "movie", id: 593, title: "Solaris", year: 1972, overview: "", fit: "Exact title", weak: false,
} as unknown as QueueCandidate;
const album = {
  ...film, provider: "musicbrainz", kind: "music", id: "r2", title: "OK Computer", year: 2009, fit: "Exact title, 12 of 20 tracks",
  album: { artist: "Radiohead", format: "2×CD", country: "GB", trackCount: 20, disambiguation: "collector's edition", date: "2009-03-24" },
} as unknown as QueueCandidate;

test("a film's card gives its year with its source, then how well it fits, then what can be done", async () => {
  const html = await draw({ candidate: film, source: "TMDB" });
  assert.equal(words(html), "|FILM|Solaris|1972|· TMDB|Exact title|Use this|Details|");
  assert.match(html, /aria-label="Use this: Solaris \(1972\)"/);
  assert.match(html, /aria-label="Details of Solaris \(1972\)"/);
  assert.doesNotMatch(html, /aria-current/);
  const undated = await draw({ candidate: { ...film, year: null }, source: "TVmaze" });
  assert.match(words(undated), /\|Year unknown\|· TVmaze\|/);
  assert.match(undated, /aria-label="Details of Solaris \(year unknown\)"/);
});

test("the card in use says so, and offers only its details", async () => {
  const html = await draw({ candidate: film, source: "TMDB", chosen: true });
  assert.equal(words(html), "|FILM|Solaris|1972|· TMDB|Exact title|In use|Details|");
  assert.match(html, /^<li class="cand on" aria-current="true">/);
});

test("an album's card tells its edition apart, and leaves out what is not known", async () => {
  const card = (more: object) => draw({ candidate: { ...album, album: { ...album.album, ...more } }, source: "MusicBrainz", album: true });
  assert.equal(
    words(await card({})),
    "|MUSIC|OK Computer|Radiohead · collector&#39;s edition|2009|· 2×CD · GB|Exact title, 12 of 20 tracks|Use this|Details|",
  );
  // Two editions can share a title and a year, so the buttons say which one they are for.
  assert.match(await card({}), /aria-label="Use this: OK Computer \(2009\), collector&#39;s edition, 2×CD, GB"/);
  assert.match(words(await card({ disambiguation: "", format: "" })), /\|Radiohead\|2009\|· GB\|/);
  assert.match(words(await card({ format: "", country: "" })), /\|2009\|Exact title/);
});

test("a match being switched to turns its own button, and one that fits badly is marked", async () => {
  assert.match(await draw({ candidate: film, source: "TMDB", loading: true }), /<button[^>]* disabled aria-busy="true"[^>]*aria-label="Use this/);
  assert.match(await draw({ candidate: { ...film, weak: true }, source: "TMDB" }), /<span class="low">Exact title<\/span>/);
});

test("a match being looked up is outlined in the shape of its card, and is not read out", async () => {
  for (const [square, candidate] of [[false, film], [true, album]] as const) {
    const card = await draw({ candidate, source: "TMDB", album: square });
    const outline = await draw({ candidate: null, album: square });
    assert.match(outline, /^<li class="cand[^"]* coming[^"]*" aria-hidden="true">/);
    assert.match(outline, /class="image bone"/);
    assert.equal(lines(outline), lines(card), "as many lines as the card");
    // The words only give each button its width.
    const labels = (html: string) => words(html).split("|").filter((word) => /^(Use this|Details)$/.test(word));
    assert.deepEqual(labels(outline), labels(card));
    assert.doesNotMatch(outline, /<button|<img/);
  }
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`a match card holds its contrast in ${name}, in use or not`, () => {
    const solid = solidIn(theme);
    for (const [surface, edge] of [["surface-control", "outline-control"], ["here", "here-edge"]] as const) {
      for (const text of ["text-main", "text-supporting", "text-warning"]) holds(`${text} on ${surface}`, solid(text), solid(surface), 4.5);
      // The card's edge is seen against the pane it lies on.
      holds(`${edge} on surface-item`, solid(edge), solid("surface-item"), 3);
    }
  });

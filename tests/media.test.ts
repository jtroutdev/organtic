import test from "node:test";
import assert from "node:assert/strict";
import { makeNfo, makeShowNfo, subtitleTag } from "../core/media.ts";
import { parseFilename } from "../core/parse.ts";
import {
  JELLYFIN_TEMPLATES,
  nameOf,
  PLEX_TEMPLATES,
  renderTemplate,
  safeName,
  validateTemplate,
} from "../core/naming.ts";
import type { MediaLike } from "../core/types.ts";

const severance: MediaLike = {
  title: "Severance",
  year: 2022,
  kind: "tv",
  provider: "tmdb",
  id: 95396,
  season: 1,
  episode: 1,
  episodeTitle: "Good News About Hell",
};

test("portable filenames", () => {
  assert.equal(safeName("A: B / C?"), "A B C");
  assert.equal(safeName("CON"), "_CON");
  // Windows reserves the superscript forms as well, but not other digits or longer names.
  assert.equal(safeName("COM¹"), "_COM¹");
  assert.equal(safeName("lpt³.txt"), "_lpt³.txt");
  assert.equal(safeName("COM⁴"), "COM⁴");
  assert.equal(safeName("COM¹1"), "COM¹1");
  // Direction overrides and isolates are dropped; the letters of a right-to-left title are kept.
  assert.equal(safeName("\u202egnp.exe"), "gnp.exe");
  assert.equal(safeName("A\u2066B\u2069 \u202d"), "AB");
  assert.equal(safeName("שלום"), "שלום");
  assert.throws(() => safeName("\u202e\u2066"), /empty/);
  assert.throws(() => safeName("..."));
  // A leading dot would hide the file or folder; one inside the name stays.
  assert.equal(safeName(".hack//SIGN"), "hack SIGN");
  assert.equal(safeName(". . .Ever After"), "Ever After");
  assert.equal(safeName("Mr. Robot"), "Mr. Robot");
  assert.throws(() => safeName(". ."), /empty/);
  assert.throws(() => safeName("界".repeat(80)), /too long/);
  // The folder and the file both lose the leading dot, so neither is hidden; one inside a name stays.
  assert.deepEqual(
    renderTemplate(PLEX_TEMPLATES.episode, { ...severance, title: ".hack//SIGN", year: 2002, episodeTitle: ".Role Play" }),
    ["hack SIGN (2002)", "Season 01", "hack SIGN (2002) - S01E01 - .Role Play"],
  );
});

test("Plex templates render folders and multi-episode ranges", () => {
  assert.deepEqual(renderTemplate(PLEX_TEMPLATES.episode, severance), [
    "Severance (2022)",
    "Season 01",
    "Severance (2022) - S01E01 - Good News About Hell",
  ]);
  assert.equal(
    renderTemplate(PLEX_TEMPLATES.episode, {
      ...severance,
      season: 0,
      episode: 9,
      episodeEnd: 10,
      episodeTitle: "A & B",
    }).at(-1),
    "Severance (2022) - S00E09-E10 - A & B",
  );
  assert.deepEqual(
    renderTemplate(PLEX_TEMPLATES.movie, {
      title: "Face/Off",
      year: 1997,
      kind: "movie",
      provider: "tmdb",
      id: 754,
    }),
    ["Face Off (1997)", "Face Off (1997)"],
  );
});

test("missing values leave no empty brackets, tags or dangling separators", () => {
  // A TVmaze match has no TMDB ID, and this one has no year or episode title.
  assert.deepEqual(
    renderTemplate(PLEX_TEMPLATES.episode, {
      title: "Show",
      year: null,
      kind: "tv",
      provider: "tvmaze",
      id: 5,
      season: 12,
      episode: 100,
    }),
    ["Show", "Season 12", "Show - S12E100"],
  );
  assert.throws(
    () => renderTemplate(PLEX_TEMPLATES.episode, { title: "Show", kind: "tv" }),
    /requires/,
  );
});

test("custom templates are validated before use", () => {
  assert.deepEqual(validateTemplate("{title} - {season}x{episode:00}", "tv"), []);
  assert.deepEqual(
    renderTemplate("{title} - {season}x{episode:00}", severance),
    ["Severance - 1x01"],
  );
  assert.match(validateTemplate("{titel} ({year})", "movie").join(), /Unknown placeholder \{titel\}/);
  assert.match(validateTemplate("../{title}", "movie").join(), /dots/);
  assert.match(validateTemplate("/{title}", "movie").join(), /empty/);
  assert.match(validateTemplate("{title}\\{year}", "movie").join(), /backslash/);
  assert.match(validateTemplate("{title}/Season {season}", "tv").join(), /must include \{title\}/);
  assert.match(validateTemplate("{title} {season}", "tv").join(), /must include \{episode\}/);
  assert.throws(() => renderTemplate("{nope}", severance), /Unknown placeholder/);
});

test("NFO escapes only what XML requires and uses episode-level identifier", () => {
  const nfo = makeNfo({
    title: "A & B",
    kind: "tv",
    season: 1,
    episode: 1,
    episodeTitle: "<Pilot>",
    overview: `It's "Hello" & goodbye`,
    provider: "tvmaze",
    id: 5,
    episodeId: 9,
  });
  // Apostrophes and quotation marks are legal in XML text, so a description reads as written.
  assert.match(nfo, /<plot>It's "Hello" &amp; goodbye<\/plot>/);
  assert.match(nfo, /<title>&lt;Pilot&gt;<\/title>/);
  assert.match(nfo, /<showtitle>A &amp; B/);
  assert.match(nfo, />9<\/uniqueid>/);
  assert.match(nfo, /CC BY-SA/);
});

test("a match without a TMDB ID is tagged with its TVDB or IMDb ID", () => {
  // The Plex preset has no tag; this is the one a custom template can add.
  const TAGGED = "{title} ({year}) {{idsource}-{id}}/{title} S{season:00}E{episode:00}";
  const tvmaze: MediaLike = { ...severance, provider: "tvmaze", id: 44933, tvdbId: 371980, imdbId: "tt11280740" };
  const folder = (template: string, media: MediaLike) => renderTemplate(template, media)[0];
  assert.equal(folder(TAGGED, tvmaze), "Severance (2022) {tvdb-371980}");
  assert.equal(folder(TAGGED, { ...tvmaze, tvdbId: undefined }), "Severance (2022) {imdb-tt11280740}");
  assert.equal(folder(JELLYFIN_TEMPLATES.episode, tvmaze), "Severance (2022) [tvdbid-371980]");
  assert.equal(folder(JELLYFIN_TEMPLATES.episode, severance), "Severance (2022) [tmdbid-95396]");
  // A TMDB match keeps its TMDB tag even when other IDs are known.
  assert.equal(folder(TAGGED, { ...severance, tvdbId: 371980 }), "Severance (2022) {tmdb-95396}");
  // No usable ID at all, or one in an unexpected shape: no tag and no stray brackets.
  const none = { ...tvmaze, tvdbId: undefined, imdbId: "../etc" };
  assert.equal(folder(TAGGED, none), "Severance (2022)");
  assert.equal(folder(JELLYFIN_TEMPLATES.episode, none), "Severance (2022)");
  // The individual placeholders still work in custom templates.
  assert.deepEqual(renderTemplate("{title} [{tvdbid}] [{imdbid}] [{tmdbid}]", { ...tvmaze, kind: "movie" }), [
    "Severance [371980] [tt11280740]",
  ]);
});

test("templates can name episodes by the day they aired", () => {
  const dated: MediaLike = { ...severance, aired: "2022-02-18" };
  const byDate = "{title}/Season {season:00}/{title} - {airdate} - {episodeTitle}";
  assert.deepEqual(validateTemplate(byDate, "tv"), []);
  assert.deepEqual(renderTemplate(byDate, dated), [
    "Severance",
    "Season 01",
    "Severance - 2022-02-18 - Good News About Hell",
  ]);
  // Without a known date the placeholder drops out like any other.
  assert.equal(renderTemplate(byDate, severance).at(-1), "Severance - Good News About Hell");
  assert.equal(renderTemplate(byDate, { ...severance, aired: "soon/../x" }).at(-1), "Severance - Good News About Hell");
  assert.match(validateTemplate("{title} - {episodeTitle}", "tv").join(), /must include \{season\}/);
});

test("NFO text drops the control characters XML 1.0 forbids and keeps tabs and new lines", () => {
  const nfo = makeNfo({
    title: "Bad\u0000Show\u001b",
    kind: "movie",
    year: 2020,
    overview: "Line one\nLine\ttwo\u0008\u000b\u000c￿",
    provider: "tmdb",
    id: 1,
  });
  assert.match(nfo, /<title>BadShow<\/title>/);
  assert.match(nfo, /<plot>Line one\nLine\ttwo<\/plot>/);
  assert.doesNotMatch(nfo, /[\x00-\x08\x0b\x0c\x0e-\x1f￿]/);
});

test("the Jellyfin preset tags a film's file as well as its folder, so its copies group as versions", () => {
  const film: MediaLike = { title: "Spirited Away", year: 2001, kind: "movie", provider: "tmdb", id: 129 };
  assert.deepEqual(renderTemplate(JELLYFIN_TEMPLATES.movie, film), [
    "Spirited Away (2001) [tmdbid-129]",
    "Spirited Away (2001) [tmdbid-129]",
  ]);
  // Without an ID, neither has a tag or stray brackets.
  assert.deepEqual(renderTemplate(JELLYFIN_TEMPLATES.movie, { ...film, provider: "kitsu", id: 176 }), [
    "Spirited Away (2001)",
    "Spirited Away (2001)",
  ]);
});

test("a film's and a show's NFO carry every catalogue ID known, TMDB's as the default", () => {
  const film = makeNfo({
    title: "Spirited Away",
    year: 2001,
    kind: "movie",
    provider: "kitsu",
    id: 176,
    tmdbId: 129,
    imdbId: "tt0245429",
  });
  assert.match(film, /<uniqueid type="kitsu">176<\/uniqueid>/);
  assert.match(film, /<uniqueid type="tmdb" default="true">129<\/uniqueid>/);
  assert.match(film, /<uniqueid type="imdb">tt0245429<\/uniqueid>/);
  // Only one default, and an ID in an unexpected shape is left out.
  assert.equal(makeNfo({ title: "X", kind: "movie", provider: "tmdb", id: 1, imdbId: "../x" }).match(/<uniqueid/g)?.length, 1);
  // Without a TMDB ID the matched source's own is the default.
  assert.match(makeNfo({ title: "X", kind: "movie", provider: "kitsu", id: 5 }), /type="kitsu" default="true"/);

  const show = makeShowNfo({ ...severance, provider: "tvmaze", id: 44933, tvdbId: 371980, imdbId: "tt11280740" });
  assert.match(show, /^<\?xml[^>]+>\n<tvshow>\n  <title>Severance<\/title>\n  <year>2022<\/year>/);
  assert.match(show, /<uniqueid type="tvmaze" default="true">44933<\/uniqueid>/);
  assert.match(show, /<uniqueid type="tvdb">371980<\/uniqueid>/);
  assert.match(show, /CC BY-SA/);
  assert.doesNotMatch(show, /<season>|<episode>|Good News/);
  // An episode carries only its own ID: the show's are not the episode's.
  const episode = makeNfo({ ...severance, provider: "tvmaze", id: 44933, episodeId: 2001, tvdbId: 371980 });
  assert.deepEqual(episode.match(/<uniqueid[^>]*>[^<]*/g), ['<uniqueid type="tvmaze" default="true">2001']);
  // Kitsu has no IDs for episodes, and the entry's is not one.
  assert.doesNotMatch(makeNfo({ ...severance, provider: "kitsu", id: 7442 }), /<uniqueid/);
});

test("a file of several episodes gets one episodedetails for each", () => {
  const nfo = makeNfo({
    ...severance,
    provider: "tvmaze",
    id: 44933,
    season: 2,
    episode: 1,
    episodeEnd: 2,
    episodeTitle: "Hello & Goodbye",
    episodeId: 21,
    parts: [
      { episode: 1, title: "Hello", overview: "First.", aired: "2025-01-17", id: 21 },
      { episode: 2, title: "Goodbye", id: 22 },
    ],
  });
  const blocks = nfo.split("</episodedetails>").filter((block) => block.includes("<episodedetails>"));
  assert.equal(blocks.length, 2);
  assert.match(blocks[0]!, /<title>Hello<\/title>[\s\S]*<plot>First\.<\/plot>[\s\S]*<episode>1<\/episode>[\s\S]*<aired>2025-01-17<\/aired>[\s\S]*>21<\/uniqueid>/);
  assert.match(blocks[1]!, /<title>Goodbye<\/title>[\s\S]*<season>2<\/season>\n  <episode>2<\/episode>[\s\S]*>22<\/uniqueid>/);
  assert.doesNotMatch(blocks[1]!, /<plot>|<aired>/);
  assert.equal(nfo.match(/<\?xml/g)?.length, 1);
  // Without the parts, one block under the joined title, as before.
  const { parts: _, ...joined } = { ...severance, episodeEnd: 2, episodeTitle: "A & B", parts: [] };
  assert.equal(makeNfo(joined).match(/<episodedetails>/g)?.length, 1);
});

test("the Plex preset names a file named by date by its date, without a TVmaze era's year", () => {
  // As TVmaze lists The Daily Show today: one show per era, this one from 2023, with its own
  // season numbers. Plex matched these names, and not the numbered ones, to the right episodes.
  const daily: MediaLike = {
    title: "The Daily Show",
    year: 2023,
    kind: "tv",
    provider: "tvmaze",
    id: 66198,
    season: 2,
    episode: 1,
    episodeTitle: "Zanny Minton Beddoes",
    aired: "2024-02-12",
  };
  const byDate = { episode: null, airDate: "2024-02-12" };
  assert.deepEqual(validateTemplate(PLEX_TEMPLATES.dated!, "tv"), []);
  assert.deepEqual(nameOf(PLEX_TEMPLATES, daily, byDate), [
    "The Daily Show",
    "The Daily Show - 2024-02-12 - Zanny Minton Beddoes",
  ]);
  // The name reads back as the same day.
  assert.equal(parseFilename("The Daily Show - 2024-02-12 - Zanny Minton Beddoes.mkv").airDate, "2024-02-12");
  // A TMDB match's year is the show's own, and stays.
  assert.deepEqual(nameOf(PLEX_TEMPLATES, { ...daily, provider: "tmdb", id: 2224, year: 1996, season: 29 }, byDate), [
    "The Daily Show (1996)",
    "The Daily Show (1996) - 2024-02-12 - Zanny Minton Beddoes",
  ]);
  // A file named by its numbers, a match with no air date, and a layout without a dated template
  // (Jellyfin's, or the person's own) are named by the episode template, as before.
  const numbered = nameOf(PLEX_TEMPLATES, daily, { episode: 1, airDate: null });
  assert.equal(numbered.at(-1), "The Daily Show (2023) - S02E01 - Zanny Minton Beddoes");
  assert.equal(nameOf(PLEX_TEMPLATES, { ...daily, aired: undefined }, byDate).length, 3);
  assert.equal(nameOf(JELLYFIN_TEMPLATES, daily, byDate).length, 3);
  assert.equal(nameOf({ movie: PLEX_TEMPLATES.movie, episode: PLEX_TEMPLATES.episode }, daily, byDate).length, 3);
  assert.equal(nameOf(PLEX_TEMPLATES, daily).length, 3);
  // Films are never named by date.
  assert.deepEqual(nameOf(PLEX_TEMPLATES, { title: "Arrival", year: 2016, kind: "movie" }, byDate), [
    "Arrival (2016)",
    "Arrival (2016)",
  ]);
});

test("a subtitle named for itself is tagged with its language and flags", () => {
  assert.equal(subtitleTag("2_English"), "en");
  assert.equal(subtitleTag("English"), "en");
  assert.equal(subtitleTag("eng"), "en");
  assert.equal(subtitleTag("fr"), "fr");
  assert.equal(subtitleTag("4_English SDH"), "en.sdh");
  assert.equal(subtitleTag("Spanish.Forced"), "es.forced");
  assert.equal(subtitleTag("English CC"), "en.sdh");
  // A track number alone says nothing; anything else unknown is kept, made safe.
  assert.equal(subtitleTag("3"), "");
  assert.equal(subtitleTag("Director's Commentary"), "directors.commentary");
});

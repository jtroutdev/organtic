import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { STOPPED } from "../core/batch.ts";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyPlan, createPlan, scanPaths, scanSaved } from "../core/files.ts";
import { readSavedQueue } from "../core/savedQueue.ts";
import type { SavedQueue } from "../core/savedQueue.ts";
import { applyQueueUpdate } from "../core/queueUpdate.ts";
import { Providers } from "../core/providers.ts";
import { Session } from "../core/session.ts";
import { DEFAULT_SETTINGS, mergeSettings } from "../core/settings.ts";
import type { AppSettings, QueueState, QueueUpdate } from "../core/types.ts";

// A tiny TMDB: two shows, two films sharing a title, and one film.
// The other sources answer, with nothing.
const elsewhere = (url: URL) =>
  url.hostname === "api.themoviedb.org"
    ? null
    : Response.json(url.hostname === "kitsu.io" ? { data: [] } : []);
const tmdb = async (url: URL) => {
  const other = elsewhere(url);
  if (other) return other;
  const query = (url.searchParams.get("query") ?? "").toLowerCase();
  const year = url.searchParams.get("year");
  const at = url.pathname.replace("/3/", "");
  if (at === "search/tv")
    return Response.json({
      results: [
        { id: 95396, name: "Severance", first_air_date: "2022-02-17" },
        { id: 209867, name: "Frieren: Beyond Journey's End", first_air_date: "2023-09-29" },
      ].filter((show) => (query.includes("frieren") ? show.id === 209867 : show.name.toLowerCase() === query)),
    });
  if (at === "search/movie")
    return Response.json({
      results: [
        { id: 593, title: "Solaris", release_date: "1972-03-20" },
        { id: 2103, title: "Solaris", release_date: "2002-11-27" },
        { id: 329865, title: "Arrival", release_date: "2016-11-10" },
      ].filter((film) => film.title.toLowerCase() === query && (!year || film.release_date.startsWith(year))),
    });
  if (/^tv\/\d+$/.test(at)) return Response.json({ seasons: [{ season_number: 1, episode_count: 3 }] });
  const season = /^tv\/(\d+)\/season\/(\d+)$/.exec(at);
  if (season && season[2] === "1")
    return Response.json({
      episodes: [1, 2, 3].map((number) => ({ id: number, episode_number: number, name: `Part ${number}` })),
    });
  return new Response("", { status: 404 });
};

async function setup(t: TestContext, names: string[], settings: Partial<AppSettings> = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of names) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), `bytes of ${name}`);
  }
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const states: QueueUpdate[] = [];
  // What the window holds: the queue as first loaded, with every update applied to it.
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const session = new Session({
    providers,
    settings: mergeSettings(settings),
    planner: {
      createPlan,
      applyPlan: (plan, signal, onProgress) =>
        applyPlan(plan, path.join(dir, ".journals"), undefined, signal, onProgress),
    },
    onUpdate: (update) => {
      states.push(update);
      applyQueueUpdate(window, update);
    },
    defer: (flush) => flush(),
  });
  // Whatever a test did, the window ends up showing exactly the session's queue.
  t.after(() => assert.deepEqual(window, session.state(), "the window's queue drifted from the session's"));
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  const group = (title: string) => session.state().groups.find((g) => g.parsedTitle === title)!;
  return { dir, session, states, group };
}

test("groups a folder, suggests confident matches and flags the rest", async (t) => {
  const { session, states, group, dir } = await setup(t, [
    "Severance.S01E01.1080p.mkv",
    "Severance.S01E02E03.1080p.mkv",
    "Severance.S01E09.1080p.mkv",
    "[SubsPlease] Sousou no Frieren - 02 (1080p) [ABCD1234].mkv",
    "Solaris.mkv",
    "Arrival.2016.1080p.mkv",
    "Arrival.2016-sample.mkv",
  ]);
  assert.ok(states.some((state) => state.groups.some((g) => g.status === "matching")));
  const state = session.state();
  assert.ok(state.groups.every((g) => g.destination === dir && !g.destinationChanged));
  assert.deepEqual(state.skipped.map((file) => file.source), ["Arrival.2016-sample.mkv"]);

  const severance = group("Severance");
  assert.equal(severance.status, "suggested");
  assert.match(severance.reason, /Exact title\. 1 file could not be matched/);
  assert.deepEqual(
    severance.files.map((file) => [file.label, file.target ?? file.issue]),
    [
      ["S01E01", "Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.mkv"],
      ["S01E02-E03", "Severance (2022)/Season 01/Severance (2022) - S01E02-E03 - Part 2 & Part 3.mkv"],
      ["S01E09", "Season 1 episode 9 was not found for this show."],
    ],
  );

  // The filename's title differs from the provider's, so it is offered but not trusted.
  const frieren = group("Sousou no Frieren");
  assert.equal(frieren.status, "review");
  assert.equal(frieren.files[0]!.label, "#2 as S01E02");
  assert.match(frieren.reason, /closest result.*counted from the start/);

  // Two films with the same exact title and no year: nothing is pre-selected.
  const solaris = group("Solaris");
  assert.equal(solaris.status, "unmatched");
  assert.equal(solaris.chosen, null);
  assert.equal(solaris.candidates.length, 2);
  assert.equal(solaris.files[0]!.target, null);

  assert.equal(group("Arrival").candidates[0]!.fit, "Exact title, year matches");
});

test("confirming, previewing and applying renames files and keeps the rest of the queue", async (t) => {
  const { session, group, dir } = await setup(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E01.en.srt",
    "Severance.S01E09.mkv",
    "Arrival.2016.2160p.mkv",
    "Arrival.2016.1080p.mkv",
    "Solaris.mkv",
  ]);
  await assert.rejects(session.preview(), /Confirm at least one group/);
  session.confirmSuggested();
  assert.equal(group("Arrival").status, "confirmed");

  // Both Arrival files resolve to one name; the lesser copy is named as another version.
  const clash = await session.preview();
  assert.equal(clash.blocked, false);
  const arrival = clash.groups.find((g) => g.title === "Arrival")!;
  assert.deepEqual(
    arrival.items.map((item) => [item.from, item.to.split("/").at(-1), item.problem, item.note]),
    [
      ["Arrival.2016.1080p.mkv", "Arrival (2016) - 1080p.mkv", null, 'Named as another version of "Arrival.2016.2160p.mkv".'],
      ["Arrival.2016.2160p.mkv", "Arrival (2016).mkv", null, null],
    ],
  );
  session.exclude(arrival.items[1]!.fileId, true);
  await assert.rejects(session.apply(clash.id), /queue changed/);

  const preview = await session.preview();
  assert.equal(preview.blocked, false);
  assert.deepEqual(preview.counts, { videos: 2, audio: 0, subtitles: 1, metadata: 0, artwork: 0, tags: 0, untagged: 0, folders: 3, removed: 0, renamed: 0, left: 2, operations: 6 });
  assert.deepEqual(preview.newFolders, [
    "Arrival (2016)",
    "Severance (2022)",
    "Severance (2022)/Season 01",
  ]);
  const severance = preview.groups.find((g) => g.title === "Severance")!;
  assert.deepEqual(severance.left, ["Severance.S01E09.mkv"]);
  assert.deepEqual(
    severance.items.map((item) => [item.kind, item.from]),
    [["video", "Severance.S01E01.mkv"], ["subtitle", "Severance.S01E01.en.srt"]],
  );

  assert.deepEqual(await session.apply(preview.id), { id: preview.id, completed: 6, warnings: [], renamed: [] });
  await fs.access(path.join(dir, "Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.en.srt"));
  await fs.access(path.join(dir, "Arrival (2016)/Arrival (2016).mkv"));
  // Unconfirmed and left-out files are still queued.
  assert.deepEqual(
    session.state().groups.map((g) => [g.parsedTitle, g.status, g.files.length]),
    [["Arrival", "review", 1], ["Severance", "review", 1], ["Solaris", "unmatched", 1]],
  );
});

test("each change in a preview names its place in the batch, so its progress says which are made", async (t) => {
  const { session } = await setup(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E01.en.srt",
    "Arrival.2016.mkv",
  ]);
  session.confirmSuggested();
  const preview = await session.preview();
  const changes = preview.groups.flatMap((group) =>
    group.items.map((item) => ({ step: item.step, at: path.join(group.destination, item.to) })),
  );
  assert.equal(changes.length, 3);
  for (const { step } of changes)
    assert.ok(step !== null && step >= 0 && step < preview.counts.operations);
  assert.equal(new Set(changes.map((change) => change.step)).size, changes.length);

  // At every report, a change is on the disk exactly when the batch has passed its place.
  const reports: number[] = [];
  await session.apply(preview.id, undefined, (done) => {
    reports.push(done);
    for (const { step, at } of changes) assert.equal(existsSync(at), step! < done, at);
  });
  assert.deepEqual(reports, Array.from({ length: preview.counts.operations + 1 }, (_, done) => done));
});

test("a batch stopped part-way returns why, and its files leave the queue", async (t) => {
  const { session } = await setup(t, ["Severance.S01E01.mkv", "Arrival.2016.mkv"]);
  session.confirmSuggested();
  const preview = await session.preview();
  const controller = new AbortController();
  const result = await session.apply(preview.id, controller.signal, (done) => {
    if (done === 1) controller.abort();
  });
  assert.equal(result.stopped, STOPPED);
  assert.equal(result.completed, 1);
  // Some may have moved, so none of their paths can be trusted.
  assert.deepEqual(session.state().groups, []);
});

test("a batch stopped by its checks keeps the queue, and a fresh preview applies", async (t) => {
  const { session, group, dir } = await setup(t, ["Severance.S01E01.mkv", "Arrival.2016.mkv"]);
  session.confirmSuggested();
  const stale = await session.preview();
  await fs.writeFile(path.join(dir, "Arrival.2016.mkv"), "rewritten since preview");
  await assert.rejects(session.apply(stale.id), { name: "Error", started: false, message: /source changed/ });
  // Nothing moved, and every confirmation is still there.
  await fs.access(path.join(dir, "Severance.S01E01.mkv"));
  assert.deepEqual(
    session.state().groups.map((g) => [g.parsedTitle, g.status, g.files.length]),
    [["Arrival", "confirmed", 1], ["Severance", "confirmed", 1]],
  );
  assert.equal(session.pending(stale.id), null);
  assert.deepEqual(await fs.readdir(path.join(dir, ".journals")).catch(() => []), []);

  const fresh = await session.preview();
  assert.equal(fresh.blocked, false);
  assert.equal((await session.apply(fresh.id)).completed, fresh.counts.operations);
  await fs.access(path.join(dir, "Arrival (2016)/Arrival (2016).mkv"));
  await fs.access(path.join(dir, "Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.mkv"));
  assert.deepEqual(session.state().groups, []);
  assert.equal(group("Arrival"), undefined);
});

test("choosing, searching again and changing settings update the queue", async (t) => {
  const { session, group } = await setup(t, ["Solaris.mkv", "Movies/Arival.2016.mkv"]);
  await session.choose(group("Solaris").key, 1);
  assert.equal(group("Solaris").status, "confirmed");
  assert.equal(group("Solaris").files[0]!.target, "Solaris (2002)/Solaris (2002).mkv");

  const typo = group("Arival");
  assert.equal(typo.status, "unmatched");
  assert.match(typo.reason, /No results/);
  await session.search(typo.key, { query: "Arrival", kind: "movie" });
  await session.settled();
  assert.equal(group("Arival").status, "suggested");

  session.updateSettings(mergeSettings({ preset: "jellyfin", organize: false }));
  assert.equal(group("Arival").files[0]!.target, "Movies/Arrival (2016) [tmdbid-329865].mkv");
  session.updateSettings(mergeSettings({ preset: "jellyfin" }));
  assert.equal(
    group("Arival").files[0]!.target,
    "Arrival (2016) [tmdbid-329865]/Arrival (2016) [tmdbid-329865].mkv",
  );

  session.remove(group("Solaris").key);
  assert.equal(session.state().groups.length, 1);
  session.clear();
  assert.deepEqual(session.state(), { groups: [], skipped: [], unread: [], lookups: null });
});

test("the queue lists what the last import could not read, until the next import or a clear", async (t) => {
  const { session } = await setup(t, ["in/Arrival.2016.mkv"]);
  assert.deepEqual(session.state().unread, []);
  const unread = [{ path: "/films/Private", reason: "Permission was denied" }];
  await session.addFiles({ files: [], unread });
  await session.settled();
  assert.deepEqual(session.state().unread, unread);
  assert.ok(session.state().groups.length > 0);
  await session.addFiles({ files: [], unread: [] });
  await session.settled();
  assert.deepEqual(session.state().unread, []);
  await session.addFiles({ files: [], unread });
  await session.settled();
  session.clear();
  assert.deepEqual(session.state().unread, []);
});

test("films need a TMDB token, extras can be included, and the destination can change", async (t) => {
  const { session, group, dir } = await setup(t, ["in/Arrival.2016.mkv", "in/Arrival.2016-sample.mkv"]);
  await session.include(session.state().skipped[0]!.id);
  await session.settled();
  assert.equal(session.state().skipped.length, 0);
  assert.equal(group("Arrival").files.length, 2);

  session.confirmSuggested();
  session.exclude(group("Arrival").files[1]!.id, true);
  await fs.mkdir(path.join(dir, "library"));
  session.setDestination(group("Arrival").key, path.join(dir, "library"));
  assert.equal(group("Arrival").destinationChanged, true);
  const preview = await session.preview();
  assert.equal(preview.groups[0]!.destination, path.join(dir, "library"));
  // "in" still holds the excluded sample, so it stays.
  assert.deepEqual(preview.removedFolders, []);
  await session.apply(preview.id);
  await fs.access(path.join(dir, "library/Arrival (2016)/Arrival (2016).mkv"));

  const offline = new Session({
    providers: new Providers({ fetcher: tmdb }),
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
  });
  await fs.writeFile(path.join(dir, "in/Arrival.2016.720p.mkv"), "another copy");
  await offline.addFiles(await scanPaths([path.join(dir, "in")]));
  await offline.settled();
  assert.match(offline.state().groups[0]!.reason, /Add a TMDB token/);
});

test("a leading year is tried as the year when the name as written finds nothing", async (t) => {
  const { group } = await setup(t, [
    "1972 - Solaris.mkv",
    "2002 Solaris (2002).mkv",
    "Arrival.mkv",
    "2016 Arrival.mkv",
    "1999 - Solaris.mkv",
  ]);
  for (const [title, id] of [["1972 - Solaris", 593], ["2002 Solaris", 2103], ["2016 Arrival", 329865]] as const) {
    assert.equal(group(title).status, "suggested", title);
    assert.equal(group(title).candidates[0]!.id, id, title);
    assert.match(group(title).reason, /reading the number in front of the name as its year/, title);
  }
  // The name as written is searched first, and a year with nothing to match is not forced.
  assert.doesNotMatch(group("Arrival").reason, /number in front/);
  assert.equal(group("1999 - Solaris").status, "unmatched");
});

test("an imported show folder is renamed, and files left in the queue follow it", async (t) => {
  const { dir } = await setup(t, [
    "Severance/Severance.S01E01.1080p.mkv",
    "Severance/Severance.S01E09.1080p.mkv",
  ]);
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
  });
  await session.addFiles(await scanPaths([path.join(dir, "Severance")]));
  await session.settled();
  assert.equal(session.state().groups[0]!.destination, path.join(dir, "Severance"));
  session.confirmSuggested();
  const preview = await session.preview();
  // The folder is shown under its new name, beside its old one, not inside it.
  assert.equal(preview.groups[0]!.destination, dir);
  assert.deepEqual(preview.renamedFolders, [{ from: "Severance", to: "Severance (2022)" }]);
  assert.deepEqual(preview.newFolders, ["Severance (2022)/Season 01"]);
  assert.deepEqual(
    preview.groups[0]!.items.map((item) => [item.from, item.to]),
    [["Severance.S01E01.1080p.mkv", "Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.mkv"]],
  );
  assert.equal(preview.counts.renamed, 1);
  await session.apply(preview.id);
  await fs.access(path.join(dir, "Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.mkv"));
  // The episode that was not matched is still queued, under the folder's new name.
  const state = session.state();
  const { destination } = state.groups[0]!;
  assert.equal(destination, path.join(dir, "Severance (2022)"));
  assert.deepEqual(state.groups[0]!.files.map((file) => file.source), ["Severance.S01E09.1080p.mkv"]);
  await fs.access(path.join(destination, "Severance.S01E09.1080p.mkv"));
  // Undoing the batch elsewhere gives the folder its old name back, and the queue follows.
  session.relocate([{ from: path.join(dir, "Severance (2022)"), to: path.join(dir, "Severance") }]);
  assert.equal(session.state().groups[0]!.destination, path.join(dir, "Severance"));
});

test("a film found among a show's episodes can be sent to another folder on its own", async (t) => {
  const { session, group, dir } = await setup(t, [
    "tv/Severance/Severance.S01E01.1080p.mkv",
    "tv/Severance/Arrival.2016.1080p.mkv",
    "tv/Severance/Arrival.2016.1080p.en.srt",
    "movies/keep.txt",
  ]);
  session.clear();
  await session.addFiles(await scanPaths([path.join(dir, "tv/Severance")]));
  await session.settled();
  session.confirmSuggested();
  session.setDestination(group("Arrival").key, path.join(dir, "movies"));
  assert.equal(group("Arrival").destination, path.join(dir, "movies"));
  assert.equal(group("Severance").destination, path.join(dir, "tv/Severance"));
  assert.equal(group("Severance").destinationChanged, false);

  const preview = await session.preview();
  const shown = (kind: string) => preview.groups.find((g) => g.kind === kind)!;
  assert.equal(shown("movie").destination, path.join(dir, "movies"));
  // The show's folder keeps its place and takes the show's name; only the film leaves it.
  assert.equal(shown("tv").destination, path.join(dir, "tv"));
  assert.deepEqual(preview.renamedFolders, [{ from: "Severance", to: "Severance (2022)" }]);
  assert.deepEqual(preview.newFolders.sort(), ["Arrival (2016)", "Severance (2022)/Season 01"]);
  await session.apply(preview.id);
  await fs.access(path.join(dir, "movies/Arrival (2016)/Arrival (2016).mkv"));
  await fs.access(path.join(dir, "movies/Arrival (2016)/Arrival (2016).en.srt"));
  await fs.access(
    path.join(dir, "tv/Severance (2022)/Season 01/Severance (2022) - S01E01 - Part 1.mkv"),
  );
});

test("settings reject unusable templates and ignore junk", () => {
  assert.deepEqual(mergeSettings({ nfo: "yes", language: "english", preset: "nope" }), DEFAULT_SETTINGS);
  assert.equal(mergeSettings({ preset: "jellyfin" }).templates.movie.includes("[{idsource}id-{id}]"), true);
  const custom = mergeSettings({ preset: "custom", templates: { movie: "{title}", episode: "{title} {season}x{episode}" } });
  assert.equal(custom.templates.movie, "{title}");
  assert.throws(
    () => mergeSettings({ preset: "custom", templates: { movie: "{nope}", episode: "{title}" } }),
    /Films: Unknown placeholder \{nope\}.*TV episodes: The filename must include \{season\}/,
  );
  // Every preset names albums the same way; custom settings saved before music take that too.
  assert.equal(mergeSettings({ preset: "jellyfin" }).templates.music, "{albumartist}/{album} ({year})/{disc}-{track:00} - {title}");
  assert.equal(custom.templates.music, DEFAULT_SETTINGS.templates.music);
  const albums = mergeSettings({ preset: "custom", templates: { movie: "{title}", episode: "{title} {season}x{episode}", music: "{artist} - {album}/{track:00} {title}" } });
  assert.equal(albums.templates.music, "{artist} - {album}/{track:00} {title}");
  assert.throws(
    () => mergeSettings({ preset: "custom", templates: { movie: "{title}", episode: "{title} {season}x{episode}", music: "{album}/{title}" } }),
    /Albums: /,
  );
});

test("a wrongly read season or episode can be corrected per file", async (t) => {
  const { session, group } = await setup(t, ["Severance.S01.mkv", "Severance.S01E09.mkv"]);
  const [unnumbered, missing] = group("Severance").files;
  assert.match(missing!.issue!, /episode 9 was not found/);
  assert.match(unnumbered!.issue!, /No episode number/);
  assert.deepEqual(unnumbered!.numbers, { season: 1, episode: null, episodeEnd: null });

  await session.setEpisode(missing!.id, { season: 1, episode: 2, episodeEnd: 3 });
  await session.setEpisode(unnumbered!.id, { season: null, episode: 1, episodeEnd: null });
  assert.deepEqual(
    group("Severance").files.map((file) => [file.label, file.issue, file.target?.split(" - ").slice(1).join(" - ")]),
    [
      ["#1 as S01E01", null, "S01E01 - Part 1.mkv"],
      ["S01E02-E03", null, "S01E02-E03 - Part 2 & Part 3.mkv"],
    ],
  );
  assert.equal(group("Severance").status, "suggested");

  for (const bad of [
    { season: 1, episode: 0, episodeEnd: null },
    { season: -1, episode: 1, episodeEnd: null },
    { season: 1, episode: 2, episodeEnd: 2 },
    { season: 1, episode: 1.5, episodeEnd: null },
  ])
    await assert.rejects(session.setEpisode(missing!.id, bad), /Enter|last episode/);
  await assert.rejects(session.setEpisode("nope", { season: 1, episode: 1, episodeEnd: null }), /no longer/);
});

test("groups can be split and merged by moving files", async (t) => {
  const { session, group } = await setup(t, [
    "Solaris.mkv",
    "Solaris.Directors.Cut.mkv",
    "Severance.S01E01.mkv",
    "Severence.S01E02.mkv",
  ]);
  // A misspelt filename formed its own group; merge it into the right show.
  const typo = group("Severence");
  assert.equal(typo.status, "unmatched");
  const severance = group("Severance");
  session.confirm(severance.key);
  assert.equal(await session.moveFiles([typo.files[0]!.id], severance.key), severance.key);
  await session.settled();
  assert.equal(session.state().groups.some((g) => g.parsedTitle === "Severence"), false);
  assert.deepEqual(
    group("Severance").files.map((file) => [file.label, !!file.target]),
    [["S01E01", true], ["S01E02", true]],
  );
  assert.equal(group("Severance").status, "confirmed");

  // Split: one file leaves for a group of its own, which is looked up like a new import.
  const solaris = group("Solaris");
  assert.equal(solaris.files.length, 1);
  const cut = group("Solaris Directors Cut");
  const merged = await session.moveFiles([cut.files[0]!.id], solaris.key);
  await session.settled();
  assert.equal(group("Solaris").files.length, 2);
  await session.choose(merged, 0);
  const split = await session.moveFiles([group("Solaris").files[1]!.id], null);
  await session.settled();
  assert.notEqual(split, merged);
  assert.equal(group("Solaris").files.length, 1);
  assert.equal(group("Solaris").status, "confirmed");
  const fresh = session.state().groups.find((g) => g.key === split)!;
  assert.deepEqual([fresh.files.length, fresh.status, fresh.kind], [1, "unmatched", "movie"]);

  // Moving a film into a show treats it as an episode that still needs a number.
  await session.moveFiles([fresh.files[0]!.id], group("Severance").key);
  await session.settled();
  assert.match(group("Severance").files[2]!.issue!, /No episode number/);
  assert.match(group("Severance").reason, /1 file could not be matched/);

  await assert.rejects(session.moveFiles([], null), /at least one file/);
  await assert.rejects(session.moveFiles(["nope"], null), /no longer in the queue/);
  await assert.rejects(session.moveFiles([group("Solaris").files[0]!.id], "missing"), /no longer in the queue/);
});

test("lookups report progress and can be cancelled", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const titles = ["Arrival.2016", "Solaris", "Severance.S01E01", "Unknown.One", "Unknown.Two"];
  for (const title of titles) await fs.writeFile(path.join(dir, `${title}.mkv`), title);

  // Requests wait at a gate so the queue can be inspected, and cancelled, mid-flight.
  let open = () => {};
  let gate = new Promise<void>((resolve) => (open = resolve));
  const aborted: boolean[] = [];
  const states: QueueUpdate[] = [];
  const make = () => {
    const providers = new Providers({
      // Without limits a request is sent at once, so the ones held at the gate can be aborted.
      limits: {},
      fetcher: async (url, init) => {
        await gate;
        aborted.push(!!init.signal?.aborted);
        if (init.signal?.aborted) throw new Error("aborted");
        return tmdb(url);
      },
    });
    providers.setToken("test");
    return new Session({
      providers,
      settings: DEFAULT_SETTINGS,
      planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
      onUpdate: (update) => states.push(update),
    defer: (flush) => flush(),
    });
  };
  let session = make();
  const statuses = () => session.state().groups.map((g) => g.status);

  // First run: let everything finish and watch the counter climb.
  await session.addFiles(await scanPaths([dir]));
  assert.deepEqual(session.state().lookups, { done: 0, total: 5, waiting: null });
  assert.deepEqual(statuses(), Array(5).fill("matching"));
  open();
  await session.settled();
  assert.equal(session.state().lookups, null);
  const seen = states.flatMap((state) => (state.lookups ? [state.lookups.done] : []));
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3, 4]);
  assert.ok(!statuses().includes("matching"));

  // Second run, with nothing cached: cancel while three requests are held and two are queued.
  session = make();
  gate = new Promise<void>((resolve) => (open = resolve));
  aborted.length = 0;
  await session.addFiles(await scanPaths([dir]));
  assert.deepEqual(session.state().lookups, { done: 0, total: 5, waiting: null });
  session.cancelLookups();
  assert.equal(session.state().lookups, null);
  assert.deepEqual(statuses(), Array(5).fill("unmatched"));
  assert.match(session.state().groups[0]!.reason, /Lookup cancelled/);
  const before = states.length;
  open();
  await session.settled();
  // The held requests were aborted, and nothing they returned reached the queue.
  assert.ok(aborted.length >= 3 && aborted.every(Boolean));
  assert.equal(states.length, before);
  assert.deepEqual(statuses(), Array(5).fill("unmatched"));
  session.cancelLookups();

  assert.ok(session.state().groups.every((g) => g.chosen === null && /find a match/.test(g.reason)));

  // A cancelled group can still be searched by hand.
  const solaris = session.state().groups.find((g) => g.parsedTitle === "Solaris")!;
  await session.search(solaris.key, { query: "Solaris", kind: "movie" });
  await session.settled();
  assert.equal(session.state().groups.find((g) => g.key === solaris.key)!.candidates.length, 2);

  // A matched group that was only being refreshed keeps its match and status when cancelled.
  await session.search(session.state().groups.find((g) => g.parsedTitle === "Arrival")!.key, {
    query: "Arrival",
    kind: "movie",
  });
  await session.settled();
  const arrival = () => session.state().groups.find((g) => g.parsedTitle === "Arrival")!;
  session.confirm(arrival().key);
  await fs.mkdir(path.join(dir, "more"));
  await fs.writeFile(path.join(dir, "more/Arrival.2016.1080p.mkv"), "second copy");
  gate = new Promise<void>((resolve) => (open = resolve));
  // Its answers are kept, so it is stopped before it has had a turn to use them.
  const adding = session.addFiles(await scanPaths([path.join(dir, "more")]));
  assert.equal(arrival().status, "matching");
  session.cancelLookups();
  open();
  await adding;
  await session.settled();
  assert.deepEqual([arrival().status, arrival().chosen, arrival().files.length], ["confirmed", 0, 2]);
  assert.match(arrival().reason, /Search to refresh/);
});

test("a group can read its files in an alternate order", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["Severance.S01E01.mkv", "Severance.S01E02.mkv"]) await fs.writeFile(path.join(dir, name), name);
  const providers = new Providers({
    fetcher: async (url) =>
      url.pathname.endsWith("/episode_groups")
        ? Response.json({ results: [{ id: "0000beef0001", name: "Disc set", type: 3 }] })
        : url.pathname.includes("/episode_group/")
          ? Response.json({
              groups: [{ order: 1, episodes: [
                { id: 3, name: "Part 3", season_number: 1, episode_number: 3, order: 0 },
                { id: 1, name: "Part 1", season_number: 1, episode_number: 1, order: 1 },
              ] }],
            })
          : tmdb(url),
  });
  providers.setToken("test");
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
  });
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  const group = () => session.state().groups[0]!;
  const names = () => group().files.map((file) => file.target?.split(" - ").slice(1).join(" - "));
  assert.deepEqual(group().orderings, [{ id: "0000beef0001", name: "Disc set · DVD" }]);
  assert.deepEqual([group().ordering, group().keepNumbers], [null, false]);
  assert.deepEqual(names(), ["S01E01 - Part 1.mkv", "S01E02 - Part 2.mkv"]);

  // Read as disc order and converted: the first file is really aired episode 3.
  await session.setOrdering(group().key, "0000beef0001", false);
  assert.deepEqual(names(), ["S01E03 - Part 3.mkv", "S01E01 - Part 1.mkv"]);
  assert.match(group().reason, /read in Disc set · DVD and converted to aired order/);
  // Kept: the disc numbers stay, with the titles of the episodes actually in those slots.
  await session.setOrdering(group().key, "0000beef0001", true);
  assert.deepEqual(names(), ["S01E01 - Part 3.mkv", "S01E02 - Part 1.mkv"]);
  await session.setOrdering(group().key, null, true);
  assert.deepEqual([group().ordering, group().keepNumbers], [null, false]);
  assert.deepEqual(names(), ["S01E01 - Part 1.mkv", "S01E02 - Part 2.mkv"]);

  await assert.rejects(session.setOrdering(group().key, "ffffffff", false), /not available/);
  // Choosing a show again starts from aired order.
  await session.setOrdering(group().key, "0000beef0001", false);
  await session.search(group().key, { query: "Severance", kind: "tv" });
  await session.settled();
  assert.equal(group().ordering, null);
});

test("files named by air date are matched to their episode and can be overridden", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["Daily.2024.03.15.1080p.mkv", "Daily.2024.03.20.1080p.mkv"]) await fs.writeFile(path.join(dir, name), name);
  const providers = new Providers({
    fetcher: async (url) => {
      const other = elsewhere(url);
      if (other) return other;
      const at = url.pathname.replace("/3/", "");
      if (at === "search/tv") return Response.json({ results: [{ id: 7, name: "Daily", first_air_date: "1996-07-22" }] });
      if (at === "tv/7") return Response.json({ seasons: [{ season_number: 29, air_date: "2023-10-16", episode_count: 2 }] });
      if (at === "tv/7/season/29")
        return Response.json({ episodes: [
          { id: 1, episode_number: 66, name: "Friday's Guest", air_date: "2024-03-15" },
          { id: 2, episode_number: 67, name: "Monday's Guest", air_date: "2024-03-18" },
        ] });
      return new Response("", { status: 404 });
    },
  });
  providers.setToken("test");
  const session = new Session({
    providers,
    settings: mergeSettings({ preset: "custom", templates: { movie: "{title}", episode: "{title} - {airdate} - S{season:00}E{episode:00} - {episodeTitle}" } }),
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
  });
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  const group = () => session.state().groups[0]!;
  assert.equal(group().parsedTitle, "Daily");
  assert.deepEqual(
    group().files.map((file) => [file.label, file.target ?? file.issue]),
    [
      ["2024-03-15 as S29E66", "Daily - 2024-03-15 - S29E66 - Friday's Guest.mkv"],
      ["2024-03-20", "No episode of this show is listed as airing on 2024-03-20."],
    ],
  );
  // The date in the name was off; give the real episode by hand.
  await session.setEpisode(group().files[1]!.id, { season: 29, episode: 67, episodeEnd: null });
  assert.deepEqual(
    [group().files[1]!.label, group().files[1]!.target],
    ["S29E67", "Daily - 2024-03-18 - S29E67 - Monday's Guest.mkv"],
  );
});

test("a fansub release is found under its English title, with Kitsu's own entry offered beside it", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["[SubsPlease] Sousou no Frieren - 02 (1080p) [ABCD1234].mkv", "Sousou.no.Frieren.S01E03.mkv"])
    await fs.writeFile(path.join(dir, name), name);
  const asked: string[] = [];
  const make = (settings: Partial<AppSettings> = {}) => {
    const providers = new Providers({
      fetcher: async (url) => {
        if (url.hostname === "kitsu.io") {
          asked.push(url.searchParams.get("filter[text]") ?? "episodes");
          if (url.pathname.endsWith("/episodes"))
            return Response.json({ data: [2, 3].map((number) => ({ attributes: { number, canonicalTitle: `Kitsu ${number}` } })) });
          return Response.json({
            data: [{ id: "46474", attributes: {
              canonicalTitle: "Sousou no Frieren",
              titles: { en: "Frieren: Beyond Journey's End", en_jp: "Sousou no Frieren" },
              startDate: "2023-09-29", subtype: "TV",
            } }],
          });
        }
        // This catalogue only knows the show by its English title.
        if (url.pathname === "/3/search/tv")
          return Response.json({
            results: url.searchParams.get("query") === "Frieren: Beyond Journey's End"
              ? [{ id: 209867, name: "Frieren: Beyond Journey's End", first_air_date: "2023-09-29" }]
              : [],
          });
        return tmdb(url);
      },
    });
    providers.setToken("test");
    return new Session({
      providers,
      settings: mergeSettings(settings),
      planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
    });
  };
  const session = make({ animeSeasons: true });
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  const group = () => session.state().groups[0]!;
  assert.equal(group().status, "suggested");
  assert.equal(group().candidates[0]!.title, "Frieren: Beyond Journey's End");
  assert.match(group().reason, /Found under its other title “Frieren: Beyond Journey's End”, which Kitsu lists for “Sousou no Frieren”/);
  assert.deepEqual(group().files.map((file) => file.label), ["#2 as S01E02", "S01E03"]);
  assert.deepEqual(asked, ["Sousou no Frieren", "Frieren: Beyond Journey's End"]);

  // Both sources list it, which is one match and not two to choose between; TMDB leads.
  assert.deepEqual(group().candidates.map((item) => item.provider), ["tmdb", "kitsu"]);
  assert.equal(group().chosen, 0);
  // Chosen instead, Kitsu names the files from its own entry.
  await session.choose(group().key, 1);
  assert.deepEqual(
    group().files.map((file) => file.target),
    [
      "Frieren Beyond Journey's End (2023)/Season 01/Frieren Beyond Journey's End (2023) - S01E02 - Kitsu 2.mkv",
      "Frieren Beyond Journey's End (2023)/Season 01/Frieren Beyond Journey's End (2023) - S01E03 - Kitsu 3.mkv",
    ],
  );

  // The numbering choice is offered for a Kitsu show and kept when another result is chosen.
  assert.deepEqual([group().numberingChoice, group().numbering], [true, "tmdb"]);
  await session.setNumbering(group().key, "tvdb");
  assert.equal(group().numbering, "tvdb");
  // No mapping list here, so there is no TVDB numbering to use and the group says so.
  assert.match(group().reason, /TVDB numbering is not known for this entry/);
  await session.choose(group().key, 0);
  assert.deepEqual([group().numberingChoice, group().numbering], [false, "tvdb"]);

  // Season mapping is off unless asked for, and without it there is no numbering to choose.
  assert.equal(DEFAULT_SETTINGS.animeSeasons, false);
  const unmapped = make();
  await unmapped.addFiles(await scanPaths([dir]));
  await unmapped.settled();
  await unmapped.choose(unmapped.state().groups[0]!.key, 1);
  assert.equal(unmapped.state().groups[0]!.candidates[1]!.provider, "kitsu");
  assert.equal(unmapped.state().groups[0]!.numberingChoice, false);

  // Turned off, there is no second search: Kitsu's entry is offered, but not trusted.
  asked.length = 0;
  const off = make({ animeTitles: false });
  await off.addFiles(await scanPaths([dir]));
  await off.settled();
  assert.deepEqual(
    [off.state().groups[0]!.status, off.state().groups[0]!.candidates.map((item) => item.provider)],
    ["review", ["kitsu"]],
  );
  assert.deepEqual(asked, ["Sousou no Frieren", "episodes"]);
});

test("TVmaze joins a lookup TMDB is sure of only when asked, and a source that fails is named without hiding the rest", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "Severance.S01E01.mkv"), "x");
  let kitsuDown = true;
  let kitsuAsked = 0;
  const providers = new Providers({
    fetcher: async (url) => {
      if (url.hostname === "kitsu.io" && ++kitsuAsked)
        return kitsuDown ? new Response("", { status: 500 }) : Response.json({ data: [] });
      if (url.pathname === "/search/shows")
        return Response.json([
          { show: { id: 44933, name: "Severance", premiered: "2022-02-18" } },
          { show: { id: 5, name: "Severance Pay", premiered: "2006-01-01" } },
        ]);
      return url.hostname === "api.tvmaze.com" ? new Response("", { status: 404 }) : tmdb(url);
    },
  });
  providers.setToken("test");
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
  });
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  const group = () => session.state().groups[0]!;
  // TMDB is sure, so TVmaze, which allows few calls, was not asked.
  assert.deepEqual(group().candidates.map((item) => [item.provider, item.year]), [["tmdb", 2022]]);
  assert.deepEqual([group().status, group().chosen], ["suggested", 0]);
  assert.match(group().files[0]!.target!, /^Severance \(2022\)\//);
  // Nothing about the name says anime, so Kitsu was not asked.
  assert.deepEqual([group().anime, kitsuAsked], [false, 0]);

  // A search the person asks for asks every source. TVmaze's listing of the same show is not
  // a rival, so the match is still suggested.
  await session.search(group().key, { query: "Severance", kind: "tv" });
  await session.settled();
  assert.deepEqual(
    group().candidates.map((item) => [item.provider, item.year]),
    [["tmdb", 2022], ["tvmaze", 2022], ["tvmaze", 2006]],
  );
  assert.deepEqual([group().status, group().chosen], ["suggested", 0]);

  // Searched as anime, it stays a show and Kitsu joins the sources.
  await session.search(group().key, { query: "Severance", kind: "anime" });
  await session.settled();
  assert.deepEqual([group().anime, group().kind, group().status, kitsuAsked], [true, "tv", "suggested", 1]);
  assert.match(group().reason, /Kitsu could not be searched, so its results are missing\./);
  kitsuDown = false;
  await session.search(group().key, { query: "Severance", kind: "tv" });
  await session.settled();
  assert.deepEqual([group().anime, kitsuAsked], [false, 1]);
  assert.doesNotMatch(group().reason, /could not be searched/);
});

test("files with no usable number are matched by the episode name in the filename", async (t) => {
  const { group } = await setup(t, [
    "Severance/Season 1/Severance - Part 2.mkv",
    "Severance/Season 1/Severance 103.mkv",
    "Severance/Season 1/Severance - Unknown.mkv",
    "Severance - 0101 - Part 1.mkv",
  ]);
  const found = group("Severance");
  assert.deepEqual(
    found.files.map((file) => [file.label, file.issue]).sort((a, b) => (String(a) < String(b) ? -1 : 1)),
    [
      ["S01E01", null],
      ["S01E03", null],
      ["no number", "No episode of this show is named like “unknown”."],
      ["“part 2” as S01E02", null],
    ],
  );
  assert.match(found.reason, /1 file was matched by episode name, having no number\./);
});

test("updates carry only what changed, and a burst of changes goes out as one", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["Severance.S01E01.mkv", "Arrival.2016.mkv", "Solaris.mkv", "Arrival.2016-sample.mkv"])
    await fs.writeFile(path.join(dir, name), name);
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const updates: QueueUpdate[] = [];
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
    onUpdate: (update) => {
      updates.push(update);
      applyQueueUpdate(window, update);
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const keyOf = (title: string) => session.state().groups.find((g) => g.parsedTitle === title)!.key;

  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  await settle();
  assert.deepEqual(window, session.state());
  // The first update gave the order and the lists; later ones leave them out.
  assert.deepEqual(updates[0]!.order, session.state().groups.map((g) => g.key));
  assert.deepEqual(updates[0]!.skipped?.map((file) => file.source), ["Arrival.2016-sample.mkv"]);

  // Two changes in one turn: one update, naming only the two groups.
  updates.length = 0;
  const kept = window.groups.find((g) => g.parsedTitle === "Solaris");
  session.confirm(keyOf("Severance"));
  session.confirm(keyOf("Arrival"));
  await settle();
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0]!.groups.map((g) => g.parsedTitle).sort(), ["Arrival", "Severance"]);
  assert.equal(updates[0]!.order, undefined);
  assert.equal(updates[0]!.skipped, undefined);
  // The untouched group is the same object the window already held.
  assert.equal(window.groups.find((g) => g.parsedTitle === "Solaris"), kept);
  assert.deepEqual(window, session.state());

  // Removing a group sends the new order and nothing else to describe.
  updates.length = 0;
  session.remove(keyOf("Solaris"));
  await settle();
  assert.deepEqual(updates, [{ groups: [], order: session.state().groups.map((g) => g.key), lookups: null }]);

  // A settings change describes every group again, with the new template.
  session.updateSettings(mergeSettings({ preset: "jellyfin" }));
  await settle();
  assert.deepEqual(window, session.state());
  assert.equal(updates.at(-1)!.groups.length, 2);

  session.clear();
  await settle();
  assert.deepEqual(window, { groups: [], skipped: [], unread: [], lookups: null });
});

test("correcting numbers and leaving a file out return once the window has the result", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["Severance.S01E01.mkv", "Severance.S01E09.mkv"])
    await fs.writeFile(path.join(dir, name), name);
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
    onUpdate: (update) => applyQueueUpdate(window, update),
    // As the desktop app does: updates wait about a frame.
    defer: (flush) => setTimeout(flush, 16),
  });
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  for (let tries = 0; tries < 200 && JSON.stringify(window) !== JSON.stringify(session.state()); tries++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const shown = () => window.groups[0]!.files.find((file) => file.source.endsWith("E09.mkv"))!;
  assert.match(shown().issue!, /episode 9 was not found/);

  // Nothing is awaited between the call and reading what the window holds.
  await session.setEpisode(shown().id, { season: 1, episode: 2, episodeEnd: null });
  assert.equal(shown().issue, null);
  assert.equal(shown().label, "S01E02");
  await session.setEpisode(shown().id, { season: 1, episode: 9, episodeEnd: null });
  assert.match(shown().issue!, /episode 9 was not found/);
  await session.exclude(shown().id, true);
  assert.equal(shown().excluded, true);
  await session.exclude(shown().id, false);
  assert.equal(shown().excluded, false);
  // The same for a match: the window moves focus to its card once the choice is in effect.
  await session.choose(window.groups[0]!.key, 0);
  assert.equal(window.groups[0]!.status, "confirmed");
  assert.deepEqual(window, session.state());
});

test("a change to many groups is described a slice at a time and sent once, as the queue is when sent", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["Severance.S01E01.mkv", "Severance.S01E02.mkv", "Arrival.2016.mkv", "Solaris.mkv"])
    await fs.writeFile(path.join(dir, name), name);
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const updates: QueueUpdate[] = [];
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  // Updates go out at once until the test holds the next one back to start it by hand.
  let held: (() => void) | null = null;
  let hold = false;
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
    onUpdate: (update) => {
      updates.push(update);
      applyQueueUpdate(window, update);
    },
    defer: (flush) => (hold ? (held = flush) : queueMicrotask(flush)),
    // Other work is let in after every file.
    describeEvery: 1,
  });
  const keyOf = (title: string) => session.state().groups.find((g) => g.parsedTitle === title)!.key;
  const sent = async (count: number) => {
    while (updates.length < count) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  await session.addFiles(await scanPaths([dir]));
  await session.settled();
  // Each slice waits on a timer, which on Windows can take 15 ms or more: wait for the window to
  // catch up rather than for a fixed time.
  for (let tries = 0; tries < 200 && JSON.stringify(window) !== JSON.stringify(session.state()); tries++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(window, session.state());

  // A settings change reaches every group. While it is being described, one group is removed
  // and another confirmed.
  updates.length = 0;
  hold = true;
  session.updateSettings(mergeSettings({ preset: "jellyfin" }));
  hold = false;
  held!();
  session.remove(keyOf("Solaris"));
  session.confirm(keyOf("Arrival"));
  await sent(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(updates.length, 1, "one update for the whole run of changes");
  assert.deepEqual(updates[0]!.groups.map((g) => g.parsedTitle).sort(), ["Arrival", "Severance"]);
  assert.equal(updates[0]!.groups.find((g) => g.parsedTitle === "Arrival")!.status, "confirmed");
  assert.deepEqual(window, session.state());

  // The next change goes out as usual.
  session.confirm(keyOf("Severance"));
  await sent(2);
  assert.deepEqual(window, session.state());
});

test("a choice must name a candidate by its number, not by a property of the list", async (t) => {
  const { session, group } = await setup(t, ["Solaris.mkv"]);
  const key = group("Solaris").key;
  assert.ok(group("Solaris").candidates.length > 1);
  // "slice" and "length" read off the array and its prototype, and both are truthy.
  const refused: [string, unknown][] = [
    ["slice", "slice"],
    ["length", "length"],
    ["a number written as text", "0"],
    ["a fraction", 1.5],
    ["below the list", -1],
    ["past the list", 99],
    ["null", null],
    ["nothing", undefined],
    ["an object", {}],
  ];
  for (const [what, index] of refused)
    await assert.rejects(
      () => session.choose(key, index as number),
      /Search again and choose a result\./,
      what,
    );
  // Nothing was chosen or confirmed on the way: two films share the title, so it is still open.
  assert.equal(group("Solaris").status, "unmatched");
  assert.equal(group("Solaris").chosen, null);
  await session.choose(key, 1);
  assert.equal(group("Solaris").status, "confirmed");
  assert.equal(group("Solaris").chosen, 1);
});

test("sibling import folders whose names start alike are told apart in the preview", async (t) => {
  const { session, group, dir } = await setup(t, [
    "Arrival/inner/Arrival.2016.mkv",
    "Arrival 2/inner/Solaris.2002.mkv",
  ]);
  session.clear();
  // The shorter root is imported first, so a prefix match would claim the longer one's files.
  await session.addFiles(
    await scanPaths([path.join(dir, "Arrival"), path.join(dir, "Arrival 2")]),
  );
  await session.settled();
  await fs.mkdir(path.join(dir, "library"));
  for (const title of ["Arrival", "Solaris"])
    session.setDestination(group(title).key, path.join(dir, "library"));
  session.confirmSuggested();

  const preview = await session.preview();
  // Each emptied folder is named relative to the root it was imported from, not the one
  // whose name it begins with: "2/inner" would mean the wrong root was used.
  assert.deepEqual(preview.removedFolders.sort(), ["inner", "inner"]);
  await session.apply(preview.id);
  await fs.access(path.join(dir, "library/Arrival (2016)/Arrival (2016).mkv"));
  await fs.access(path.join(dir, "library/Solaris (2002)/Solaris (2002).mkv"));
  // Both source folders are gone from under their own roots, and the roots themselves stay.
  await assert.rejects(fs.access(path.join(dir, "Arrival/inner")));
  await assert.rejects(fs.access(path.join(dir, "Arrival 2/inner")));
  await fs.access(path.join(dir, "Arrival"));
  await fs.access(path.join(dir, "Arrival 2"));
});

test("removing several groups, and a batch that renames no folder, each send one update", async (t) => {
  const { session, states, group } = await setup(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E09.mkv",
    "Arrival.2016.mkv",
    "Solaris.mkv",
  ]);
  const keys = session.state().groups.map((item) => item.key);
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  // Removing a list is one change: one update, carrying the new order and nothing to describe.
  const solaris = group("Solaris").key;
  states.length = 0;
  session.remove([solaris, "not a group"]);
  await settle();
  // A copy, not `states` itself: asserting on the variable narrows its type for the rest.
  assert.deepEqual(states.slice(), [
    { groups: [], order: keys.filter((key) => key !== solaris), lookups: null },
  ]);
  // A list with nothing in the queue in it changes nothing, so no update goes out.
  states.length = 0;
  session.remove(["not a group"]);
  session.remove([]);
  await settle();
  // Not deepEqual against []: that would narrow `states` to never[] for the rest of the test.
  assert.equal(states.length, 0);

  // Applying a batch that renames no folder describes only the groups that lost files:
  // the queue's paths did not move, so the rest keep the descriptions the window holds.
  session.confirm(group("Arrival").key);
  await settle();
  states.length = 0;
  const preview = await session.preview();
  const applied = await session.apply(preview.id);
  assert.deepEqual(applied.renamed, []);
  await settle();
  assert.deepEqual(
    states.map((state) => state.groups.map((item) => item.parsedTitle)),
    [[]],
  );
  assert.deepEqual(
    session.state().groups.map((item) => [item.parsedTitle, item.status]),
    [["Severance", "suggested"]],
  );
});

test("a file's group is found from the index after merges, splits and removals", async (t) => {
  const { session, group } = await setup(t, [
    "Severance.S01E01.mkv",
    "Severence.S01E02.mkv",
    "Solaris.mkv",
  ]);
  const severance = group("Severance").key;
  const moved = group("Severence").files[0]!.id;
  await session.moveFiles([moved], severance);
  await session.settled();

  // Excluding the moved file must mark its new group, not the one it came from.
  session.exclude(moved, true);
  const held = () => session.state().groups.find((g) => g.key === severance)!;
  assert.deepEqual(
    held().files.map((file) => [file.label, file.excluded]),
    [["S01E01", false], ["S01E02", true]],
  );
  session.exclude(moved, false);
  assert.equal(held().files[1]!.excluded, false);

  // And correcting its numbers must renumber it inside that group.
  await session.setEpisode(moved, { season: 2, episode: 5, episodeEnd: null });
  assert.equal(held().files[1]!.label, "S02E05");

  // Split it back out: the index follows it into the group of its own.
  const split = await session.moveFiles([moved], null);
  await session.settled();
  assert.notEqual(split, severance);
  session.exclude(moved, true);
  assert.equal(
    session.state().groups.find((g) => g.key === split)!.files[0]!.excluded,
    true,
  );

  // A removed group takes its files out of the index, so nothing claims them after.
  const solaris = group("Solaris");
  const dropped = solaris.files[0]!.id;
  session.remove(solaris.key);
  session.exclude(dropped, true);
  assert.equal(session.state().groups.some((g) => g.key === solaris.key), false);
  await assert.rejects(
    session.setEpisode(dropped, { season: 1, episode: 1, episodeEnd: null }),
    /no longer in the queue/,
  );
  await assert.rejects(session.moveFiles([dropped], split), /no longer in the queue/);
});

/** The queue's choices as written to disk and read back, as the app does across a restart. */
const throughDisk = (session: Session): SavedQueue =>
  readSavedQueue(JSON.parse(JSON.stringify({ ...session.saved(), savedAt: "2026-12-04T21:14:00.000Z" })));

/** A new session, as after a restart, and what restoring the saved queue into it reports. */
async function restart(dir: string, saved: SavedQueue, settings: Partial<AppSettings> = {}) {
  const providers = new Providers({ fetcher: tmdb });
  providers.setToken("test");
  const session = new Session({
    providers,
    settings: mergeSettings(settings),
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, path.join(dir, ".journals")) },
    defer: (flush) => flush(),
  });
  const scan = await scanSaved([...saved.groups.flatMap((group) => group.files), ...saved.skipped]);
  const report = await session.restore(saved, scan);
  await session.settled();
  const group = (title: string) => session.state().groups.find((g) => g.parsedTitle === title)!;
  return { session, report, group };
}

test("the queue's choices are saved and come back after a restart", async (t) => {
  const { session, group, dir } = await setup(t, [
    "in/Severance.S01E01.mkv",
    "in/Severance.S01E09.mkv",
    "in/Solaris.mkv",
    "in/Arrival.2016.mkv",
    "in/Arrival.2016-sample.mkv",
    "in/Arrival.2016.720p-sample.mkv",
  ]);
  const severance = group("Severance");
  session.confirm(severance.key);
  await session.setEpisode(severance.files[1]!.id, { season: 1, episode: 2, episodeEnd: 3 });
  session.exclude(severance.files[0]!.id, true);
  await fs.mkdir(path.join(dir, "library"));
  session.setDestination(severance.key, path.join(dir, "library"));
  // Solaris has two equal results; the person chooses the 2002 film.
  await session.choose(group("Solaris").key, 1);
  await session.include(session.state().skipped[0]!.id);
  await session.settled();
  // Arrival is suggested and not confirmed, so only its files are saved.
  assert.equal(group("Arrival").status, "suggested");

  const saved = throughDisk(session);
  assert.deepEqual(
    saved.groups.map((item) => [item.parsedTitle, item.match?.candidate.id ?? null]),
    [["Arrival", null], ["Severance", 95396], ["Solaris", 2103]],
  );
  assert.equal(saved.skipped.length, 1, "the sample nobody included is saved as set aside");

  const restored = await restart(dir, saved);
  assert.deepEqual(restored.report, { groups: 3, files: 6, missing: [], changed: [], destinations: [] });
  const back = restored.group("Severance");
  assert.equal(back.status, "confirmed");
  assert.equal(back.destination, path.join(dir, "library"));
  assert.deepEqual(
    back.files.map((file) => [file.label, file.excluded, file.issue]),
    [["S01E01", true, null], ["S01E02-E03", false, null]],
  );
  const solaris = restored.group("Solaris");
  assert.equal(solaris.status, "confirmed");
  assert.equal(solaris.candidates[solaris.chosen!]!.year, 2002);
  assert.equal(restored.group("Arrival").status, "suggested");
  assert.equal(restored.group("Arrival").files.length, 2, "the included sample stays in its group");
  assert.equal(restored.session.state().skipped.length, 1);
  // Saved again, it is the same queue.
  assert.deepEqual(throughDisk(restored.session).groups, saved.groups);
});

test("a restore says which files are gone or changed, and checks what the save says", async (t) => {
  const { session, group, dir } = await setup(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E09.mkv",
    "Arrival.2016.mkv",
  ]);
  const severance = group("Severance");
  session.confirmSuggested();
  await session.setEpisode(severance.files[1]!.id, { season: 1, episode: 2, episodeEnd: null });
  const saved = throughDisk(session);
  // An episode order nobody can vouch for: the show lists none, so it is not used.
  saved.groups[0]!.match!.ordering = "../../account";

  await fs.rm(path.join(dir, "Arrival.2016.mkv"));
  await fs.appendFile(path.join(dir, "Severance.S01E09.mkv"), " and more");
  const restored = await restart(dir, saved);
  assert.deepEqual(restored.report.missing, [
    { path: path.join(dir, "Arrival.2016.mkv"), reason: "It is no longer there" },
  ]);
  assert.deepEqual(restored.report.changed, [path.join(dir, "Severance.S01E09.mkv")]);
  const back = restored.group("Severance");
  assert.equal(back.status, "confirmed");
  assert.equal(back.ordering, null);
  // The changed file is read from its name again, not with the numbers given for the old one.
  assert.match(back.files[1]!.issue!, /episode 9 was not found/);
  assert.equal(restored.session.state().groups.length, 1, "a group with no file left is not restored");
});

test("a restore into a queue that has the same group keeps both, and skips files already queued", async (t) => {
  const { session, group, dir } = await setup(t, ["Severance.S01E01.mkv", "Severance.S01E02.mkv"]);
  session.confirmSuggested();
  const saved = throughDisk(session);
  session.remove(group("Severance").key);
  await session.addFiles(await scanPaths([path.join(dir, "Severance.S01E01.mkv")]));
  await session.settled();
  const scan = await scanSaved(saved.groups[0]!.files);
  const report = await session.restore(saved, scan);
  await session.settled();
  assert.deepEqual([report.files, report.missing], [1, []]);
  const groups = session.state().groups;
  assert.deepEqual(
    groups.map((item) => [item.key.startsWith("manual:"), item.files.length, item.status]),
    [[false, 1, "suggested"], [true, 1, "confirmed"]],
  );
});

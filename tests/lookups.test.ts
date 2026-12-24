import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyPlan, createPlan, scanPaths } from "../core/files.ts";
import { Providers } from "../core/providers.ts";
import { applyQueueUpdate } from "../core/queueUpdate.ts";
import { Session } from "../core/session.ts";
import { mergeSettings } from "../core/settings.ts";
import type { QueueState } from "../core/types.ts";

// What can go on in the queue while lookups are on their way. Requests are held open by name, so
// each overlap below really happens instead of depending on which answer is quicker.

const FILMS = [
  { id: 593, title: "Solaris", release_date: "1972-03-20" },
  { id: 2103, title: "Solaris", release_date: "2002-11-27" },
  { id: 329865, title: "Arrival", release_date: "2016-11-10" },
  ...["One", "Two", "Three", "Four", "Five"].map((name, index) => ({
    id: index + 1,
    title: `Slow ${name}`,
    release_date: "2001-01-01",
  })),
];
function answer(url: URL) {
  if (url.hostname !== "api.themoviedb.org") return Response.json(url.hostname === "kitsu.io" ? { data: [] } : []);
  const at = url.pathname.replace("/3/", "");
  const query = (url.searchParams.get("query") ?? "").toLowerCase();
  if (at === "search/tv")
    return Response.json({
      results: query === "severance" ? [{ id: 95396, name: "Severance", first_air_date: "2022-02-17" }] : [],
    });
  if (at === "search/movie") return Response.json({ results: FILMS.filter((film) => film.title.toLowerCase() === query) });
  if (/^tv\/\d+$/.test(at)) return Response.json({ seasons: [{ season_number: 1, episode_count: 5 }] });
  if (/^tv\/\d+\/season\/1$/.test(at))
    return Response.json({
      episodes: [1, 2, 3, 4, 5].map((number) => ({ id: number, episode_number: number, name: `Part ${number}` })),
    });
  return new Response("", { status: 404 });
}
const SLOW = ["Slow.One.2001", "Slow.Two.2001", "Slow.Three.2001", "Slow.Four.2001", "Slow.Five.2001"];

async function setup(t: TestContext, token = true) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const holds: { what: RegExp; until: Promise<void> }[] = [];
  const asked: string[] = [];
  const providers = new Providers({
    limits: {},
    fetcher: async (url, init) => {
      asked.push(decodeURIComponent(url.href));
      const held = holds.find((hold) => hold.what.test(asked.at(-1)!.replaceAll("+", " ")));
      if (held)
        await Promise.race([
          held.until,
          new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
        ]);
      return answer(url);
    },
  });
  if (token) providers.setToken("test");
  const window: QueueState = { groups: [], skipped: [], unread: [], lookups: null };
  const session = new Session({
    providers,
    settings: mergeSettings({}),
    planner: {
      createPlan,
      applyPlan: (plan, signal, onProgress) =>
        applyPlan(plan, path.join(dir, ".journals"), undefined, signal, onProgress),
    },
    onUpdate: (update) => applyQueueUpdate(window, update),
  });
  let folders = 0;
  /** Adds files from a folder of their own, and returns while their lookups run. */
  async function add(...names: string[]) {
    const folder = path.join(dir, `in${++folders}`);
    await fs.mkdir(folder);
    for (const name of names) await fs.writeFile(path.join(folder, `${name}.mkv`), name);
    await session.addFiles(await scanPaths([folder]));
  }
  const find = (title: string) => session.state().groups.find((group) => group.parsedTitle === title)!;
  /** Holds every request whose address matches, until the function returned is called. */
  function hold(what: RegExp) {
    let release = () => {};
    const entry = { what, until: new Promise<void>((resolve) => (release = resolve)) };
    holds.push(entry);
    return () => {
      holds.splice(holds.indexOf(entry), 1);
      release();
    };
  }
  /** Lets everything that is not held go as far as it can. */
  const rest = async () => {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
  };
  t.after(async () => {
    await session.settled();
    assert.deepEqual(window, session.state(), "the window's queue drifted from the session's");
    assert.ok(session.state().groups.every((group) => group.status !== "matching"), "a group was left looking up");
    assert.equal(session.state().lookups, null);
  });
  return { dir, providers, session, window, asked, add, find, hold, rest };
}

test("adding returns once the groups are in the queue, and the rest of the queue can be used", async (t) => {
  const { session, window, add, find, hold } = await setup(t);
  await add("Arrival.2016", "Solaris", "Severance.S01E01", "Severence.S01E02");
  await session.settled();
  const release = hold(/query=Slow/);
  await add(...SLOW);
  assert.equal(window.groups.length, 9);
  assert.deepEqual(window.lookups, { done: 0, total: 5, waiting: null });
  assert.equal(find("Slow One").status, "matching");

  session.confirm(find("Arrival").key);
  assert.equal(find("Arrival").status, "confirmed");
  await session.search(find("Solaris").key, { query: "Arrival", kind: "movie" });
  await session.moveFiles([find("Severence").files[0]!.id], find("Severance").key);
  await add("Solaris.2002");
  await session.choose(find("Severance").key, 0);
  assert.deepEqual([find("Severance").status, find("Severance").files.map((file) => !!file.target)], [
    "confirmed",
    [true, true],
  ]);
  assert.equal(window.lookups?.done, 0, "the folder's lookups were still held all along");
  release();
  await session.settled();
  assert.equal(find("Slow Five").status, "suggested");
});

test("a search by hand goes ahead of the groups a folder added, and is not looked up again", async (t) => {
  const { session, asked, add, find, hold, rest } = await setup(t);
  const release = hold(/query=Slow/);
  await add(...SLOW);
  // They are taken by name, so Three and Two wait in line. The last of them is searched by hand.
  const last = find("Slow Two").key;
  assert.match(find("Slow Two").reason, /Waiting/);
  await session.search(last, { query: "Arrival", kind: "movie" });
  assert.equal(find("Slow Two").status, "matching", "the window hears back while it is under way");
  await rest();
  assert.equal(find("Slow Two").status, "suggested");
  await session.choose(last, 0);
  assert.equal(session.state().lookups?.done, 1, "it is no longer waited for");
  release();
  await session.settled();
  assert.deepEqual([find("Slow Two").status, find("Slow Two").candidates[0]!.title], ["confirmed", "Arrival"]);
  assert.ok(!asked.some((url) => /Slow.Two/.test(url)), "its place in line was given up");
});

for (const [when, what] of [
  ["its match is looked for", /search\/tv/],
  ["its names are looked up", /season\/1/],
] as const)
  test(`files merged into a group while ${when} are placed with the rest`, async (t) => {
    const { session, add, find, hold, rest } = await setup(t);
    await add("Severence.S01E02");
    await session.settled();
    const release = hold(what);
    await add("Severance.S01E01");
    await rest();
    assert.equal(find("Severance").status, "matching");
    const key = await session.moveFiles([find("Severence").files[0]!.id], find("Severance").key);
    assert.equal(key, find("Severance").key);
    assert.equal(find("Severence"), undefined);
    // Its numbers can be corrected too, and the correction is heard back with its result.
    const saving = session.setEpisode(find("Severance").files[1]!.id, { season: 1, episode: 4, episodeEnd: null });
    release();
    await saving;
    assert.equal(find("Severance").status, "suggested");
    assert.deepEqual(
      find("Severance").files.map((file) => [file.label, !!file.target]),
      [["S01E01", true], ["S01E04", true]],
    );
  });

test("a match chosen by hand is not undone by a lookup that was waiting", async (t) => {
  const { session, add, find, hold } = await setup(t);
  await add("Solaris");
  await session.settled();
  const release = hold(/query=Slow/);
  await add("Slow.One.2001", "Slow.Two.2001", "Slow.Three.2001");
  await session.choose(find("Solaris").key, 0);
  // A second copy joins it and waits in line behind the three that are held.
  await add("Solaris.1080p");
  assert.equal(find("Solaris").status, "matching");
  await session.choose(find("Solaris").key, 1);
  const chosen = () => [find("Solaris").status, find("Solaris").chosen, find("Solaris").files.length];
  assert.deepEqual(chosen(), ["confirmed", 1, 2]);
  release();
  await session.settled();
  assert.deepEqual(chosen(), ["confirmed", 1, 2]);
});

test("files added to a group being searched by hand do not end the search", async (t) => {
  const { session, add, find, hold } = await setup(t);
  await add("Solaris");
  await session.settled();
  await session.choose(find("Solaris").key, 0);
  const release = hold(/query=Arrival/);
  await session.search(find("Solaris").key, { query: "Arrival", kind: "movie" });
  await add("Solaris.1080p");
  release();
  await session.settled();
  assert.deepEqual(
    [find("Solaris").candidates[0]!.title, find("Solaris").files.map((file) => !!file.target)],
    ["Arrival", [true, true]],
  );
});

test("Stop ends a folder's lookups and leaves what was asked for by hand", async (t) => {
  const { session, add, find, hold } = await setup(t);
  await add("Solaris", "Severance.S01E01");
  await session.settled();
  const release = hold(/query=(Slow|Arrival)|season\/1/);
  await add(...SLOW);
  await session.search(find("Solaris").key, { query: "Arrival", kind: "movie" });
  session.cancelLookups();
  assert.equal(session.state().lookups, null);
  assert.equal(find("Slow One").status, "unmatched");
  assert.equal(find("Solaris").status, "matching");
  release();
  await session.settled();
  assert.equal(find("Solaris").candidates[0]!.title, "Arrival");
  assert.ok(SLOW.every((name) => /cancelled/.test(find(name.slice(0, -5).replace(".", " ")).reason)));
});

test("a group can be removed while it is looked up, and added again", async (t) => {
  const { session, dir, add, find, hold } = await setup(t);
  const release = hold(/query=Slow/);
  await add(...SLOW);
  session.remove(["Slow One", "Slow Three", "Slow Two"].map((title) => find(title).key));
  assert.deepEqual(session.state().lookups, { done: 2, total: 5, waiting: null });
  await session.addFiles(await scanPaths([path.join(dir, "in1", "Slow.One.2001.mkv")]));
  assert.equal(find("Slow One").status, "matching");
  release();
  await session.settled();
  assert.deepEqual(
    session.state().groups.map((group) => [group.parsedTitle, group.status]),
    [["Slow Five", "suggested"], ["Slow Four", "suggested"], ["Slow One", "suggested"]],
  );
});

test("clearing the queue ends its lookups", async (t) => {
  const { session, window, add, hold, rest } = await setup(t);
  const release = hold(/query=Slow/);
  await add(...SLOW);
  session.clear();
  await rest();
  assert.deepEqual([window.groups, window.lookups], [[], null]);
  release();
  await session.settled();
  assert.deepEqual(window.groups, []);
});

test("a preview outlasts lookups of other groups, but not a change to its own", async (t) => {
  const { session, dir, add, find, hold } = await setup(t);
  await add("Arrival.2016", "Severance.S01E01");
  await session.settled();
  session.confirm(find("Arrival").key);
  session.confirm(find("Severance").key);
  const release = hold(/query=Slow/);
  await add("Slow.One.2001");
  const first = await session.preview();
  release();
  await session.settled();
  assert.equal(find("Slow One").status, "suggested");
  assert.ok(session.pending(first.id), "nothing in it changed");
  await session.setEpisode(find("Severance").files[0]!.id, { season: 1, episode: 2, episodeEnd: null });
  assert.equal(find("Severance").status, "confirmed");
  assert.equal(session.pending(first.id), null);
  // Confirming one more, and a setting, change it too.
  const second = await session.preview();
  session.confirm(find("Slow One").key);
  assert.equal(session.pending(second.id), null);
  const third = await session.preview();
  session.updateSettings(mergeSettings({ organize: false }));
  assert.equal(session.pending(third.id), null);
  // An applied one is not applied twice, with other groups left in the queue.
  session.remove(find("Slow One").key);
  await add("Slow.Two.2001");
  await session.settled();
  const last = await session.preview();
  await session.apply(last.id);
  assert.equal(session.pending(last.id), null);
  assert.deepEqual(session.state().groups.map((group) => group.parsedTitle), ["Slow Two"]);
  assert.ok(await fs.stat(dir));
});

test("a group asked about before a token was added is tried again with it", async (t) => {
  const { session, providers, add, find, hold, rest } = await setup(t, false);
  await add("Arrival.2016");
  await session.settled();
  assert.match(find("Arrival").reason, /Add a TMDB token/);
  // A show is asked about at TVmaze without a token, so this one is on its way when it comes.
  const release = hold(/tvmaze/);
  await add("Severance.S01E01");
  await rest();
  providers.setToken("test");
  session.retryUnmatched();
  await rest();
  assert.equal(find("Arrival").status, "suggested");
  assert.equal(find("Severance").status, "matching");
  release();
  await rest();
  await session.settled();
  assert.equal(find("Severance").status, "suggested");
});

test("a confirmed match is saved as confirmed while its names are looked up again", async (t) => {
  const { session, add, find, hold } = await setup(t);
  await add("Severance.S01E01");
  await session.settled();
  const release = hold(/season\/1/);
  const choosing = session.choose(find("Severance").key, 0);
  assert.equal(find("Severance").status, "matching");
  assert.equal(session.saved().groups[0]!.match?.candidate.title, "Severance");
  release();
  await choosing;
  assert.equal(find("Severance").status, "confirmed");
});

test("lookups answered from what was kept let other work run between them", async (t) => {
  const { session, window, asked, add } = await setup(t);
  const names = Array.from({ length: 30 }, (_, index) => `Kept.Number${"abcdefghijklmnopqrstuvwxyzABCD"[index]}${index % 2 ? "x" : "y"}.S01E01`);
  await add(...names);
  await session.settled();
  const before = asked.length;
  session.clear();
  await add(...names);
  // One turn of the event loop: a click or a timer waiting for its turn gets it here.
  await new Promise((resolve) => setImmediate(resolve));
  const { lookups } = session.state();
  assert.ok(lookups && lookups.done < lookups.total, "every lookup ran before anything else could");
  await session.settled();
  assert.equal(asked.length, before, "the second time, nothing was asked again");
  assert.equal(window.groups.length, session.state().groups.length);
});

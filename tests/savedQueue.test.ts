import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { scanSaved } from "../core/files.ts";
import { readSavedQueue, summarise } from "../core/savedQueue.ts";
import type { SavedQueue } from "../core/savedQueue.ts";
import { QueueSaver, readQueue, UNREADABLE_QUEUE } from "../desktop/queueFile.ts";

async function folder(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-queue-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A saved queue as the app writes it: one confirmed show, one film to look up, one sample. */
const sample = (dir = "/media"): SavedQueue => ({
  version: 1,
  savedAt: "2026-12-04T21:14:00.000Z",
  groups: [
    {
      key: "tv:severance",
      kind: "tv",
      anime: false,
      parsedTitle: "Severance",
      query: "Severance",
      year: null,
      numbering: "tmdb",
      destination: `${dir}/library`,
      files: [
        { path: `${dir}/Severance.S01E01.mkv`, root: dir, size: 10, excluded: true },
        {
          path: `${dir}/Severance.S01E09.mkv`,
          root: dir,
          size: 10,
          numbers: { season: 1, episode: 2, episodeEnd: 3 },
        },
      ],
      match: {
        candidate: {
          provider: "tmdb",
          kind: "tv",
          id: 95396,
          title: "Severance",
          year: 2022,
          overview: "",
          tvdbId: 371980,
          imdbId: "tt11280740",
          posterUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
        },
        ordering: null,
        keepNumbers: false,
      },
    },
    {
      key: "movie:arrival:2016",
      kind: "movie",
      anime: false,
      parsedTitle: "Arrival",
      query: "Arrival",
      year: 2016,
      numbering: "tmdb",
      files: [{ path: `${dir}/Arrival.2016.mkv`, root: dir, size: 10 }],
    },
  ],
  skipped: [{ path: `${dir}/Arrival.2016-sample.mkv`, root: dir, size: 3 }],
});

test("a saved queue is read back as written, and summarised for the offer", () => {
  const saved = sample();
  assert.deepEqual(readSavedQueue(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(summarise(saved), {
    savedAt: "2026-12-04T21:14:00.000Z",
    groups: 2,
    files: 4,
    confirmed: 1,
  });
});

test("a damaged or foreign saved queue is refused whole, saying why", () => {
  const broken = (change: (saved: Record<string, any>) => void) => {
    const saved = JSON.parse(JSON.stringify(sample()));
    change(saved);
    return () => readSavedQueue(saved);
  };
  assert.throws(broken((saved) => (saved.version = 2)), /newer version of Organtic/);
  assert.throws(broken((saved) => delete saved.version), /not in a format/);
  assert.throws(() => readSavedQueue(null), /could not be read/);
  assert.throws(() => readSavedQueue([]), /could not be read/);
  assert.throws(broken((saved) => (saved.savedAt = "yesterday")), /time could not be read/);
  assert.throws(broken((saved) => (saved.groups[1].key = "tv:severance")), /names a group twice/);
  assert.throws(broken((saved) => (saved.groups[1].files = [])), /has no files/);
  assert.throws(broken((saved) => (saved.groups[0].files[0].size = -1)), /size could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].files[0].path = 42)), /path could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].kind = "anime")), /kind could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].kind = "music")), /match is of another kind/);
  assert.throws(broken((saved) => (saved.groups[0].files[1].numbers.episode = 1.5)), /episode could not be read/);
  // A match's ids go into the sources' addresses, so only whole positive numbers are taken.
  for (const id of ["95396", -1, 0, 1.5, "1/../../account", null])
    assert.throws(broken((saved) => (saved.groups[0].match.candidate.id = id)), /id could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].match.candidate.tmdbId = "1?x")), /id could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].match.candidate.provider = "evil")), /source could not be read/);
  assert.throws(broken((saved) => (saved.groups[0].match.candidate.kind = "movie")), /another kind/);
  assert.throws(
    broken((saved) => (saved.groups[0].match.candidate.posterUrl = "http://example.com/a.jpg")),
    /link could not be read/,
  );
  assert.throws(broken((saved) => (saved.groups[0].match.candidate.imdbId = "../x")), /IMDb id/);
  assert.throws(
    broken((saved) => (saved.groups = Array.from({ length: 20001 }, () => saved.groups[1]))),
    /could not be read/,
  );
});

test("saved files are found again only as an import would find them", async (t) => {
  const dir = await folder(t);
  const root = path.join(dir, "in");
  await fs.mkdir(path.join(root, "Season 1"), { recursive: true });
  const at = (name: string) => path.join(root, name);
  await fs.writeFile(at("Season 1/Show.S01E01.mkv"), "video");
  await fs.writeFile(at("notes.txt"), "text");
  await fs.writeFile(path.join(dir, "Outside.mkv"), "video");
  let links = true;
  try {
    await fs.symlink(path.join(dir, "Outside.mkv"), at("Link.mkv"));
  } catch {
    links = false;
  }
  const scan = await scanSaved([
    { path: at("Season 1/Show.S01E01.mkv"), root },
    { path: at("Season 1/Show.S01E01.mkv"), root },
    { path: at("Gone.mkv"), root },
    { path: at("notes.txt"), root },
    // A path the save says is under the folder, but that leaves it.
    { path: path.join(root, "../Outside.mkv"), root },
    { path: at("Show.S01E02.mkv"), root: path.join(dir, "missing") },
    { path: "relative.mkv", root },
    ...(links ? [{ path: at("Link.mkv"), root }] : []),
  ]);
  assert.deepEqual(
    scan.files.map((file) => [file.path, file.root, file.parsed.season, file.parsed.episode]),
    [[at("Season 1/Show.S01E01.mkv"), root, 1, 1]],
  );
  assert.deepEqual(scan.unread, [
    { path: at("Gone.mkv"), reason: "It is no longer there" },
    { path: at("notes.txt"), reason: "It is no longer a video or audio file" },
    { path: path.join(root, "../Outside.mkv"), reason: "It is no longer inside the folder it was added from" },
    {
      path: at("Show.S01E02.mkv"),
      reason: "The folder it was added from cannot be read: It is no longer there",
    },
    { path: "relative.mkv", reason: "The saved path could not be read" },
    ...(links ? [{ path: at("Link.mkv"), reason: "A link to another place; links are not followed" }] : []),
  ]);
});

test("a missing saved queue is none; an unreadable one is moved aside and said", async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, "queue.json");
  assert.deepEqual(await readQueue(file), {});
  await fs.writeFile(file, JSON.stringify(sample(dir)));
  assert.deepEqual((await readQueue(file)).saved, sample(dir));
  await fs.writeFile(file, '{"version": 1, "groups": [');
  const read = await readQueue(file);
  assert.equal(read.kept, true);
  assert.ok(read.problem instanceof SyntaxError);
  assert.deepEqual(await fs.readdir(dir), [UNREADABLE_QUEUE]);
});

/** A session stand-in whose queue the test sets. */
function standIn() {
  let queue: Omit<SavedQueue, "savedAt"> = { version: 1, groups: [], skipped: [] };
  return {
    session: {
      saved: () => queue,
      get empty() {
        return !queue.groups.length && !queue.skipped.length;
      },
    },
    set: (next: Omit<SavedQueue, "savedAt">) => {
      queue = next;
    },
  };
}

test("the queue on offer is left alone until it is restored or a new queue starts", async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, "queue.json");
  const offered = sample(dir);
  await fs.writeFile(file, JSON.stringify(offered));
  const { session, set } = standIn();
  const saver = new QueueSaver({
    file,
    session,
    offered,
    delay: 0,
    now: () => new Date("2026-12-05T08:00:00.000Z"),
  });
  assert.equal(saver.offer()?.files, 4);

  // Settings changed with nothing queued: no save, and the old queue is still on offer.
  saver.changed();
  await saver.flush();
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), offered);
  assert.equal(saver.offer()?.groups, 2);

  // A file added: a new queue, saved in place of the old one, for the owner alone.
  const { savedAt: _savedAt, ...fresh } = sample(dir);
  const added = { ...fresh, groups: [fresh.groups[1]!], skipped: [] };
  set(added);
  saver.changed();
  assert.equal(saver.offer(), null);
  await saver.flush();
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), {
    ...added,
    savedAt: "2026-12-05T08:00:00.000Z",
  });
  if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(dir), ["queue.json"]);

  // Emptied: the file goes.
  set({ version: 1, groups: [], skipped: [] });
  saver.changed();
  await saver.flush();
  assert.deepEqual(await fs.readdir(dir), []);
});

test("restoring takes the offer once; changes are saved soon after, and at once on quitting", async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, "queue.json");
  const offered = sample(dir);
  const { session, set } = standIn();
  const saver = new QueueSaver({ file, session, offered, delay: 60_000 });
  assert.deepEqual(saver.take(), offered);
  assert.equal(saver.take(), null);
  assert.equal(saver.offer(), null);

  const { savedAt: _savedAt, ...queue } = offered;
  set(queue);
  saver.changed();
  // Still within its delay: nothing written yet, until the app quits.
  await fs.access(file).then(() => assert.fail("written before its time"), () => {});
  saver.flushNow();
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).groups, queue.groups);
  assert.deepEqual(await fs.readdir(dir), ["queue.json"]);
  // Nothing waiting: quitting writes nothing more.
  await fs.rm(file);
  saver.flushNow();
  assert.deepEqual(await fs.readdir(dir), []);
});

test("a stream of changes cannot hold a save back for long", async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, "queue.json");
  const { session, set } = standIn();
  const { savedAt: _savedAt, ...queue } = sample(dir);
  set(queue);
  // A change every 10 ms never leaves the 40 ms quiet a save waits for, so only the longest
  // wait can write it while the changes go on.
  const saver = new QueueSaver({ file, session, delay: 40, longest: 60 });
  const written = () => fs.access(file).then(() => true, () => false);
  const started = Date.now();
  while (!(await written()) && Date.now() - started < 2000) {
    saver.changed();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(await written(), "the save waited for the changes to stop");
  await saver.flush();
});

import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  batchChanges,
  scanPaths,
  createPlan,
  applyPlan,
  BatchNotStarted,
  undoBatch,
  onSameDrive,
  history,
  readHistoryIndex,
  removeBatch,
} from "../core/files.ts";
import type { HistoryCache } from "../core/files.ts";
import type { Media, PlanOptions, Selection } from "../core/types.ts";
/** Stand-in image bytes: a real header for the kind, then something to tell copies apart. */
const MAGIC: Record<string, number[]> = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};
const bytes = (kind: string, tail = "") =>
  Buffer.concat([Buffer.from(MAGIC[kind] ?? []), Buffer.from(tail)]);

const media: Media = {
  kind: "movie",
  title: "Arrival",
  year: 2016,
  provider: "tmdb",
  id: 329865,
  overview: "Hello",
};
// Most tests exercise renaming within the file's own folder.
const planInPlace = (selections: Selection[], options: PlanOptions = {}) =>
  createPlan(selections, { organize: false, ...options });
async function fixture(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "organtic-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, "Arrival.2016.1080p.mkv");
  await fs.writeFile(source, "untouched video bytes");
  const { files } = await scanPaths([source]);
  // The scan found exactly the one file this fixture wrote.
  return { dir, source, file: files[0]!, journals: path.join(dir, "journals") };
}
test("renames video and language subtitles, creates metadata, and undoes after restart", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(
    path.join(f.dir, "Arrival.2016.1080p.en.forced.srt"),
    "subtitle",
  );
  const plan = await planInPlace([{ file: f.file, media }], { nfo: true });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.operations.length, 3);
  await applyPlan(plan, f.journals);
  assert.equal(
    await fs.readFile(path.join(f.dir, "Arrival (2016).mkv"), "utf8"),
    "untouched video bytes",
  );
  assert.equal((await history(f.journals))[0]!.status, "complete");
  await undoBatch(plan.id, f.journals);
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");
  assert.equal(
    await fs.readFile(
      path.join(f.dir, "Arrival.2016.1080p.en.forced.srt"),
      "utf8",
    ),
    "subtitle",
  );
  await assert.rejects(fs.stat(path.join(f.dir, "Arrival (2016).nfo")), {
    code: "ENOENT",
  });
  assert.equal((await history(f.journals))[0]!.status, "undone");
});
test("existing destinations and duplicate target names block entire batch", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, "ARRIVAL (2016).MKV"), "existing");
  const plan = await planInPlace([{ file: f.file, media }]);
  assert.match(plan.errors.join(), /already exists/);
  await assert.rejects(applyPlan(plan, f.journals));
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");
  const duplicate = await planInPlace([
    { file: f.file, media },
    { file: f.file, media },
  ]);
  assert.match(duplicate.errors.join(), /same destination/);
});
test("revalidates source and target after preview", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await fs.writeFile(f.source, "changed");
  await assert.rejects(applyPlan(plan, f.journals), (error) => {
    assert.ok(error instanceof BatchNotStarted);
    assert.match(error.message, /source changed/);
    return true;
  });
  assert.deepEqual(await fs.readdir(f.journals).catch(() => []), []);
  const fresh = await planInPlace([{ file: f.file, media }]);
  await fs.writeFile(fresh.operations[0]!.target, "do not overwrite");
  await assert.rejects(applyPlan(fresh, f.journals), /destination now exists/);
  assert.equal(
    await fs.readFile(fresh.operations[0]!.target, "utf8"),
    "do not overwrite",
  );
});
test("undo refuses modified destinations and metadata", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }], { nfo: true });
  await applyPlan(plan, f.journals);
  const nfo = plan.operations.find((op) => op.type === "write")!;
  await fs.writeFile(nfo.target, "user changed metadata");
  await assert.rejects(undoBatch(plan.id, f.journals), /Metadata changed/);
  assert.equal(await fs.readFile(nfo.target, "utf8"), "user changed metadata");
});
test("recovers a journal interrupted between link and source removal", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await fs.mkdir(f.journals);
  await fs.writeFile(
    path.join(f.journals, `${plan.id}.jsonl`),
    JSON.stringify({ type: "plan", plan }) +
      "\n" +
      JSON.stringify({ type: "intent", index: 0 }) +
      "\n",
  );
  await fs.link(f.source, plan.operations[0]!.target);
  assert.equal((await history(f.journals))[0]!.status, "interrupted");
  await undoBatch(plan.id, f.journals);
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");
  await assert.rejects(fs.stat(plan.operations[0]!.target), { code: "ENOENT" });
});
test("recovery does not overwrite an occupied original path", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await applyPlan(plan, f.journals);
  await fs.writeFile(f.source, "new file");
  await assert.rejects(
    undoBatch(plan.id, f.journals),
    /Original path is occupied/,
  );
  assert.equal(await fs.readFile(f.source, "utf8"), "new file");
});
test("a scan counts what it finds, finds the same with nobody listening, and ends when it is asked to", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "organtic-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ["a.mkv", "b.mkv", "c.mkv", "notes.txt"]) await fs.writeFile(path.join(dir, name), name);
  const counts: number[] = [];
  const heard = await scanPaths([dir], { onFound: (files) => void counts.push(files) });
  assert.deepEqual(counts, [1, 2, 3]);
  assert.deepEqual((await scanPaths([dir])).files.map((file) => file.name), heard.files.map((file) => file.name));
  const controller = new AbortController();
  const found: number[] = [];
  await assert.rejects(
    scanPaths([dir], {
      signal: controller.signal,
      onFound: (files) => {
        found.push(files);
        controller.abort();
      },
    }),
    { name: "AbortError" },
  );
  // It ends at the next file, and what it had found is not handed over.
  assert.deepEqual(found, [1]);
});

test("scanner excludes symlinks and unrelated files", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, "notes.txt"), "skip");
  try {
    await fs.symlink(f.source, path.join(f.dir, "link.mkv"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EPERM")
      return t.skip("Windows requires symlink privileges");
    throw e;
  }
  const result = await scanPaths([f.dir, f.source]);
  assert.equal(result.files.length, 1);
  assert.deepEqual(result.unread, [
    { path: path.join(f.dir, "link.mkv"), reason: "A link to another place; links are not followed" },
  ]);
});
test("unchanged names can still create NFO, and an NFO already beside the video is kept", async (t) => {
  const f = await fixture(t);
  await fs.rename(f.source, path.join(f.dir, "Arrival (2016).mkv"));
  const { files } = await scanPaths([f.dir]);
  const plan = await planInPlace([{ file: files[0]!, media }], { nfo: true });
  assert.equal(plan.operations.length, 1);
  assert.deepEqual(plan.errors, []);
  await applyPlan(plan, f.journals);
  // Planning the same library again has nothing to write and nothing to clash with.
  const again = await planInPlace([{ file: files[0]!, media }], { nfo: true });
  assert.deepEqual(again.operations, []);
  assert.deepEqual(again.issues, []);
  assert.deepEqual(again.errors, ["These files already have their proposed names."]);
  // A video on its way to a name whose NFO is already there moves without writing another.
  await fs.rename(path.join(f.dir, "Arrival (2016).mkv"), f.source);
  const moving = await planInPlace([{ file: f.file, media }], { nfo: true });
  assert.deepEqual(moving.errors, []);
  assert.deepEqual(moving.operations.map((op) => op.type), ["move"]);
});

test("a second copy of a film is named as another version and shares the written NFO", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, "Arrival.2016.720p.avi"), "another copy");
  const { files } = await scanPaths([f.dir]);
  const names = (plan: Awaited<ReturnType<typeof createPlan>>) =>
    plan.operations.map((op) => `${op.type} ${path.basename(op.target)}`).sort();
  const plan = await planInPlace(files.map((file) => ({ file, media })), { nfo: true });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(names(plan), [
    "move Arrival (2016) - 720p.avi",
    "move Arrival (2016).mkv",
    "write Arrival (2016).nfo",
  ]);
  assert.deepEqual(
    plan.previews.map((item) => item.changes[0]!.note),
    [undefined, 'Named as another version of "Arrival.2016.1080p.mkv".'],
  );
  // The lesser copy's own NFO follows it; the order the files are given in does not matter.
  await fs.writeFile(path.join(f.dir, "Arrival.2016.720p.nfo"), "its own metadata");
  const kept = await planInPlace(
    files.toReversed().map((file) => ({ file, media })),
    { nfo: true },
  );
  assert.deepEqual(kept.errors, []);
  assert.deepEqual(names(kept), [
    "move Arrival (2016) - 720p.avi",
    "move Arrival (2016) - 720p.nfo",
    "move Arrival (2016).mkv",
    "write Arrival (2016).nfo",
  ]);
});

test("recovers an incomplete final journal record without corrupting later events", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await applyPlan(plan, f.journals);
  await fs.appendFile(path.join(f.journals, `${plan.id}.jsonl`), '{"type":');
  await undoBatch(plan.id, f.journals);
  assert.equal((await history(f.journals))[0]!.status, "undone");
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");
});
test("case-only renames and Unicode-equivalent destinations are blocked", async (t) => {
  const f = await fixture(t);
  await fs.rename(f.source, path.join(f.dir, "arrival (2016).mkv"));
  const { files } = await scanPaths([f.dir]);
  const plan = await planInPlace([{ file: files[0]!, media }]);
  assert.match(plan.errors.join(), /already exists/);
  await fs.writeFile(path.join(f.dir, "Cafe\u0301 (2016).mkv"), "existing");
  const unicodePlan = await planInPlace([
    { file: files[0]!, media: { ...media, title: "Café" } },
  ]);
  assert.match(unicodePlan.errors.join(), /already exists/);
});
test('metadata-only plans still revalidate their video source', async t => {
  const f = await fixture(t);
  const named = path.join(f.dir, 'Arrival (2016).mkv');
  await fs.rename(f.source, named);
  const { files } = await scanPaths([named]);
  const plan = await planInPlace([{ file: files[0]!, media }], { nfo: true });
  await fs.writeFile(named, 'replacement video');
  await assert.rejects(applyPlan(plan, f.journals), /source changed/);
  await assert.rejects(fs.stat(path.join(f.dir, 'Arrival (2016).nfo')), { code: 'ENOENT' });
});

const episode = (number: number, title: string, extra: Partial<Media> = {}): Media => ({
  kind: "tv",
  title: "Severance",
  year: 2022,
  provider: "tmdb",
  id: 95396,
  overview: "",
  season: 1,
  episode: number,
  episodeTitle: title,
  ...extra,
});
async function library(t: TestContext, names: string[]) {
  const dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of names) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), `bytes of ${name}`);
  }
  const { files } = await scanPaths([dir]);
  const byName = (name: string) =>
    files.find((file) => file.path === path.join(dir, name))!;
  return { dir, files, byName, journals: path.join(dir, ".journals") };
}
async function tree(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !entry.parentPath.includes(".journals"))
    .map((entry) =>
      path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/"),
    )
    .sort();
}

test("organises a messy download into Plex folders and undoes it completely", async (t) => {
  const messy = [
    "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E01.1080p.WEB-DL-GRP.mkv",
    "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E01.1080p.WEB-DL-GRP.en.srt",
    "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E02E03.1080p.WEB-DL-GRP.mkv",
    "Arrival.2016.1080p.BluRay-GRP/arrival-grp.mkv",
  ];
  const lib = await library(t, messy);
  const double = lib.byName(messy[2]!);
  assert.equal(double.parsed.episodeEnd, 3);
  const plan = await createPlan([
    { file: lib.byName(messy[0]!), media: episode(1, "Good News About Hell") },
    {
      file: double,
      media: episode(2, "Half Loop & In Perpetuity", { episodeEnd: 3 }),
    },
    { file: lib.byName(messy[3]!), media },
  ]);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.operations.map((op) => op.type),
    ["mkdir", "mkdir", "mkdir", "move", "move", "move", "move", "rmdir", "rmdir"],
  );
  await applyPlan(plan, lib.journals);
  const show = "Severance (2022)/Season 01/Severance (2022) - ";
  assert.deepEqual(await tree(lib.dir), [
    "Arrival (2016)/Arrival (2016).mkv",
    `${show}S01E01 - Good News About Hell.en.srt`,
    `${show}S01E01 - Good News About Hell.mkv`,
    `${show}S01E02-E03 - Half Loop & In Perpetuity.mkv`,
  ]);
  // Both release folders were emptied, so they are gone.
  assert.deepEqual((await fs.readdir(lib.dir)).filter((n) => n !== ".journals").sort(), [
    "Arrival (2016)",
    "Severance (2022)",
  ]);
  await undoBatch(plan.id, lib.journals);
  assert.deepEqual(await tree(lib.dir), [...messy].sort());
  // Folders the batch created are removed again; the originals were never touched.
  assert.deepEqual((await fs.readdir(lib.dir)).filter((n) => n !== ".journals").sort(), [
    "Arrival.2016.1080p.BluRay-GRP",
    "Severance.S01.1080p.WEB-DL-GRP",
  ]);
});

test("an imported folder that is its title's own folder is renamed, not nested", async (t) => {
  const original = [
    "Severance/Season 1/Severance.S01E01.mkv",
    "Severance/Season 1/Severance.S01E02.mkv",
    "Severance/notes.txt",
  ];
  const lib = await library(t, original);
  const root = path.join(lib.dir, "Severance");
  const { files } = await scanPaths([root]);
  assert.equal(files[0]!.root, root);
  const plan = await createPlan(
    files.map((file, index) => ({ file, media: episode(index + 1, `Part ${index + 1}`) })),
    { nfo: true },
  );
  assert.deepEqual(plan.errors, []);
  // Everything happens inside the folder under its old name; it takes its new one last.
  assert.deepEqual(
    plan.operations.map((op) => op.type),
    ["mkdir", "move", "move", "write", "write", "write", "rmdir", "rename"],
  );
  assert.deepEqual(plan.operations.at(-1), {
    type: "rename",
    source: root,
    target: path.join(lib.dir, "Severance (2022)"),
  });
  const applied = await applyPlan(plan, lib.journals);
  assert.deepEqual(applied.renamed, [{ from: root, to: path.join(lib.dir, "Severance (2022)") }]);
  const show = "Severance (2022)/Season 01/Severance (2022) - ";
  assert.deepEqual(await tree(lib.dir), [
    `${show}S01E01 - Part 1.mkv`,
    `${show}S01E01 - Part 1.nfo`,
    `${show}S01E02 - Part 2.mkv`,
    `${show}S01E02 - Part 2.nfo`,
    // Whatever else was in the folder is still in it.
    "Severance (2022)/notes.txt",
    // The folder is the show's, so its NFO is written there.
    "Severance (2022)/tvshow.nfo",
  ]);
  assert.deepEqual((await batchChanges(plan.id, lib.journals)).at(-1), {
    type: "rename",
    source: root,
    target: path.join(lib.dir, "Severance (2022)"),
    outcome: "done",
  });
  const undone = await undoBatch(plan.id, lib.journals);
  assert.deepEqual(undone.renamed, [{ from: path.join(lib.dir, "Severance (2022)"), to: root }]);
  assert.deepEqual(await tree(lib.dir), [...original].sort());
});

test("an imported folder keeps its name unless it is clearly one title's and the name is free", async (t) => {
  const lib = await library(t, [
    "Downloads/Severance.S01E01.mkv",
    "Mixed/Severance.S01E01.mkv",
    "Mixed/Arrival.2016.mkv",
    "Severance/Severance.S01E01.mkv",
    "Severance (2022)/keep.txt",
    "arrival (2016) 1080p/Arrival.2016.mkv",
    "elsewhere/ARRIVAL (2016)/Arrival.2016.mkv",
    "Arrival (1996)/Arrival.2016.mkv",
  ]);
  const planFor = async (folder: string, options: PlanOptions = {}) => {
    const { files } = await scanPaths([path.join(lib.dir, folder)]);
    const plan = await createPlan(
      files.map((file) => ({ file, media: /Arrival/.test(file.name) ? media : episode(1, "Pilot") })),
      options,
    );
    assert.deepEqual(plan.errors, []);
    return plan.operations.map((op) =>
      [op.type, path.relative(lib.dir, op.target).replaceAll(path.sep, "/")].join(" "),
    );
  };
  // Not named after the show, or holding more than one title: title folders go inside.
  assert.deepEqual((await planFor("Downloads")).slice(0, 2), [
    "mkdir Downloads/Severance (2022)",
    "mkdir Downloads/Severance (2022)/Season 01",
  ]);
  assert.ok(!(await planFor("Mixed")).some((op) => op.startsWith("rename")));
  // The new name already belongs to another folder.
  assert.deepEqual(await planFor("Severance"), [
    "mkdir Severance/Severance (2022)",
    "mkdir Severance/Severance (2022)/Season 01",
    "move Severance/Severance (2022)/Season 01/Severance (2022) - S01E01 - Pilot.mkv",
  ]);
  // A release folder for one film: the film is renamed where it is, then the folder.
  assert.deepEqual(await planFor("arrival (2016) 1080p"), [
    "move arrival (2016) 1080p/Arrival (2016).mkv",
    "rename Arrival (2016)",
  ]);
  // A name that differs only by case is kept; one with another year is another title.
  assert.deepEqual(await planFor("elsewhere/ARRIVAL (2016)"), ["move elsewhere/ARRIVAL (2016)/Arrival (2016).mkv"]);
  assert.ok(!(await planFor("Arrival (1996)")).some((op) => op.startsWith("rename")));
  // Renaming in place never touches folders.
  assert.deepEqual(await planFor("arrival (2016) 1080p", { organize: false }), [
    "move arrival (2016) 1080p/Arrival (2016).mkv",
  ]);
});

test("reuses an existing show folder that differs only by case, and keeps it on undo", async (t) => {
  const lib = await library(t, [
    "severance (2022)/Season 01/keep.txt",
    "Severance.S01E01.mkv",
  ]);
  const plan = await createPlan([
    { file: lib.byName("Severance.S01E01.mkv"), media: episode(1, "Pilot") },
  ]);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.operations.map((op) => op.type),
    ["move"],
  );
  await applyPlan(plan, lib.journals);
  const moved =
    "severance (2022)/Season 01/Severance (2022) - S01E01 - Pilot.mkv";
  assert.ok((await tree(lib.dir)).includes(moved));
  await undoBatch(plan.id, lib.journals);
  assert.deepEqual(await tree(lib.dir), [
    "Severance.S01E01.mkv",
    "severance (2022)/Season 01/keep.txt",
  ]);
});

test("a file in the way of a planned folder blocks the plan", async (t) => {
  const lib = await library(t, ["Arrival.2016.mkv", "Arrival (2016)"]);
  const plan = await createPlan([{ file: lib.byName("Arrival.2016.mkv"), media }]);
  assert.match(plan.errors.join(), /in the way/);
});

test("two different episodes resolving to one are reported, not overwritten", async (t) => {
  const lib = await library(t, ["a/Severance.S01E01.mkv", "b/Severance.S01E02.mkv"]);
  const plan = await createPlan(
    lib.files.map((file) => ({ file, media: episode(1, "Pilot") })),
  );
  assert.match(
    plan.errors.join(),
    /same destination: "a.Severance\.S01E01\.mkv" and "b.Severance\.S01E02\.mkv"/,
  );
  await assert.rejects(applyPlan(plan, lib.journals));
});

test("copies of one episode are named as versions, the best keeping the plain name", async (t) => {
  const lib = await library(t, [
    "sd/Severance.S01E01.720p.WEB-DL.x264.mkv",
    "sd/Severance.S01E01.720p.WEB-DL.x264.en.srt",
    "hd/Severance.S01E01.1080p.WEB-DL.x265.mkv",
    // Nothing in these names tells them apart from the best copy.
    "Severance S01-S02 1080p x265/Season 1/Severance 101 older rip.avi",
    "plain/Severance - One.avi",
    "same/Severance.S01E01.mkv",
    "twin/Severance.S01E01.mkv",
  ]);
  const one = (name: string) => ({ file: lib.byName(name), media: episode(1, "One") });
  const plan = await createPlan(
    [
      "sd/Severance.S01E01.720p.WEB-DL.x264.mkv",
      "hd/Severance.S01E01.1080p.WEB-DL.x265.mkv",
      "Severance S01-S02 1080p x265/Season 1/Severance 101 older rip.avi",
      "plain/Severance - One.avi",
    ].map(one),
    { nfo: true },
  );
  assert.deepEqual(plan.errors, []);
  // Same size and nothing to tell them apart: named, and pointed out.
  const twins = await createPlan([one("same/Severance.S01E01.mkv"), one("twin/Severance.S01E01.mkv")]);
  assert.deepEqual(twins.errors, []);
  assert.deepEqual(
    twins.previews.map((item) => [path.basename(item.target), item.changes[0]!.note]),
    [
      ["Severance (2022) - S01E01 - One.mkv", undefined],
      ["Severance (2022) - S01E01 - One - Copy 2.mkv", 'Likely an exact duplicate of "Severance.S01E01.mkv".'],
    ],
  );
  const season = "Severance (2022)/Season 01";
  await applyPlan(plan, lib.journals);
  assert.deepEqual(
    (await tree(lib.dir)).filter((name) => name.startsWith(season)).map((name) => path.basename(name)),
    [
      "Severance (2022) - S01E01 - One - 720p x264.en.srt",
      "Severance (2022) - S01E01 - One - 720p x264.mkv",
      "Severance (2022) - S01E01 - One - Copy 2.avi",
      "Severance (2022) - S01E01 - One - Copy 3.avi",
      "Severance (2022) - S01E01 - One.mkv",
      "Severance (2022) - S01E01 - One.nfo",
    ],
  );
});

test("falls back to a guarded rename where hard links are unsupported", async (t) => {
  const f = await fixture(t);
  const noLinks = {
    link: async () => {
      throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    },
    rename: fs.rename,
  };
  const plan = await createPlan([{ file: f.file, media }]);
  await applyPlan(plan, f.journals, noLinks);
  const target = path.join(f.dir, "Arrival (2016)/Arrival (2016).mkv");
  assert.equal(await fs.readFile(target, "utf8"), "untouched video bytes");
  await assert.rejects(fs.stat(f.source), { code: "ENOENT" });
  await undoBatch(plan.id, f.journals, noLinks);
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");

  // The fallback still refuses to replace a file that appeared after the preview checks.
  const again = await planInPlace([{ file: f.file, media }]);
  const occupied = again.operations[0]!.target;
  const racing = {
    link: async () => {
      await fs.writeFile(occupied, "someone else's file");
      throw Object.assign(new Error("not supported"), { code: "ENOTSUP" });
    },
    rename: fs.rename,
  };
  assert.match((await applyPlan(again, f.journals, racing)).stopped ?? "", /already exists/);
  assert.equal(await fs.readFile(occupied, "utf8"), "someone else's file");
  assert.equal(await fs.readFile(f.source, "utf8"), "untouched video bytes");
});

test("removes only the source folders a batch truly empties", async (t) => {
  const lib = await library(t, [
    "Severance/Season 1/Severance.S01E01.mkv",
    "Kept/Season 1/Severance.S01E02.mkv",
    "Kept/Season 1/notes.txt",
    "Hidden/Severance.S01E04.mkv",
    "Hidden/.nomedia",
    "Severance (2022)/S1/Severance.S01E05.mkv",
  ]);
  const titles: Record<string, number> = { E01: 1, E02: 2, E04: 4, E05: 5 };
  const selections = lib.files.map((file) => {
    const number = titles[/E0\d/.exec(file.name)![0]]!;
    return { file, media: episode(number, `Part ${number}`) };
  });
  const rmdirs = (plan: { operations: { type: string; target: string }[] }) =>
    plan.operations
      .filter((op) => op.type === "rmdir")
      .map((op) => path.relative(lib.dir, op.target).replaceAll(path.sep, "/"));

  const plan = await createPlan(selections);
  assert.deepEqual(plan.errors, []);
  // Children before parents; a folder with a leftover or hidden file, a folder that
  // receives files, and the imported folder itself all stay.
  assert.deepEqual(rmdirs(plan), [
    "Severance (2022)/S1",
    "Severance/Season 1",
    "Severance",
  ]);
  assert.deepEqual(rmdirs(await createPlan(selections, { removeEmpty: false })), []);
  // A file added on its own never has its folder removed, however empty it ends up.
  const single = await scanPaths([path.join(lib.dir, "Severance/Season 1/Severance.S01E01.mkv")]);
  assert.deepEqual(rmdirs(await createPlan([{ file: single.files[0]!, media: episode(1, "Part 1") }])), []);

  // Something appears in a doomed folder after the preview: it is left alone, not an error.
  await fs.writeFile(path.join(lib.dir, "Severance/Season 1/late.txt"), "arrived late");
  await applyPlan(plan, lib.journals);
  const folders = async () =>
    (await fs.readdir(lib.dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.parentPath.includes(".journals") && entry.name !== ".journals")
      .map((entry) => path.relative(lib.dir, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/"))
      .sort();
  assert.deepEqual(await folders(), [
    "Hidden",
    "Kept",
    "Kept/Season 1",
    "Severance",
    "Severance (2022)",
    "Severance (2022)/Season 01",
    "Severance/Season 1",
  ]);
  await undoBatch(plan.id, lib.journals);
  assert.ok((await folders()).includes("Severance (2022)/S1"));
  await fs.access(path.join(lib.dir, "Severance (2022)/S1/Severance.S01E05.mkv"));
  await fs.access(path.join(lib.dir, "Severance/Season 1/Severance.S01E01.mkv"));
});

test("downloads posters and backdrops into title folders without replacing or failing the batch", async (t) => {
  const lib = await library(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E02.mkv",
    "Arrival.2016.mkv",
    "Dune.2021.mkv",
    "Dune (2021)/Poster.PNG",
  ]);
  const art = (name: string) => ({
    posterUrl: `https://image.tmdb.org/t/p/original/${name}-poster.jpg`,
    backdropUrl: `https://image.tmdb.org/t/p/original/${name}-backdrop.png`,
  });
  const selections = [
    { file: lib.byName("Severance.S01E01.mkv"), media: episode(1, "One", art("severance")) },
    { file: lib.byName("Severance.S01E02.mkv"), media: episode(2, "Two", art("severance")) },
    { file: lib.byName("Arrival.2016.mkv"), media: { ...media, ...art("arrival"), backdropUrl: "https://evil.example/x.jpg" } },
    { file: lib.byName("Dune.2021.mkv"), media: { ...media, title: "Dune", year: 2021, id: 438631, ...art("dune") } },
  ];
  const downloads = (plan: { operations: { type: string; target: string }[] }) =>
    plan.operations
      .filter((op) => op.type === "download")
      .map((op) => path.relative(lib.dir, op.target).replaceAll(path.sep, "/"));

  assert.deepEqual(downloads(await createPlan(selections)), []);
  assert.deepEqual(downloads(await createPlan(selections, { artwork: true, organize: false })), []);
  const plan = await createPlan(selections, { artwork: true });
  assert.deepEqual(plan.errors, []);
  // Once per title folder; an address from an unknown host is ignored; Dune already has a poster.
  assert.deepEqual(downloads(plan), [
    "Severance (2022)/poster.jpg",
    "Severance (2022)/fanart.png",
    "Arrival (2016)/poster.jpg",
    "Dune (2021)/fanart.png",
  ]);

  const requested: string[] = [];
  const io = {
    link: fs.link,
    rename: fs.rename,
    fetch: (async (url: string) => {
      requested.push(url);
      if (url.includes("arrival")) return new Response("", { status: 404 });
      if (url.includes("dune"))
        return new Response("<html>not an image</html>", { headers: { "content-type": "text/html" } });
      // Real first bytes: a file is saved only when they agree with the name it is saved under.
      return new Response(bytes(url.endsWith(".png") ? "png" : "jpeg", url), {
        headers: { "content-type": "image/jpeg" },
      });
    }) as typeof fetch,
  };
  const result = await applyPlan(plan, lib.journals, io);
  assert.equal(requested.length, 4);
  assert.deepEqual(result.warnings, [
    { name: "poster.jpg", reason: "The image source returned HTTP 404." },
    { name: "fanart.png", reason: "The source did not return an image." },
  ]);
  // Every rename still happened, and only the two good images were saved.
  assert.equal(result.completed, plan.operations.length - 2);
  const files = await tree(lib.dir);
  assert.ok(files.includes("Arrival (2016)/Arrival (2016).mkv"));
  assert.deepEqual(files.filter((name) => /poster|fanart/i.test(name)), [
    "Dune (2021)/Poster.PNG",
    "Severance (2022)/fanart.png",
    "Severance (2022)/poster.jpg",
  ]);
  assert.equal((await history(lib.journals))[0]!.status, "complete");

  // Undo removes the images it saved, except one that has since been replaced by hand —
  // even a replacement of exactly the same length, which the size alone could not tell apart.
  const mine = path.join(lib.dir, "Severance (2022)/poster.jpg");
  const was = (await fs.stat(mine)).size;
  await new Promise((resolve) => setTimeout(resolve, 10));
  await fs.writeFile(mine, Buffer.alloc(was, 0x61));
  assert.equal((await fs.stat(mine)).size, was, "the replacement is the same length");
  await undoBatch(plan.id, lib.journals);
  assert.deepEqual(await tree(lib.dir), [
    "Arrival.2016.mkv",
    "Dune (2021)/Poster.PNG",
    "Dune.2021.mkv",
    "Severance (2022)/poster.jpg",
    "Severance.S01E01.mkv",
    "Severance.S01E02.mkv",
  ]);
});

test("downloads one poster per season beside its episodes", async (t) => {
  const lib = await library(t, [
    "Severance.S01E01.mkv",
    "Severance.S01E02.mkv",
    "Severance.S02E01.mkv",
    "Severance.S00E01.mkv",
    "Severance.S03E01.mkv",
    "Severance (2022)/Season 03/Season03.png",
  ]);
  const poster = (season: number) => ({
    season,
    seasonPosterUrl: `https://image.tmdb.org/t/p/original/s${season}.jpg`,
  });
  const selections = [
    { file: lib.byName("Severance.S01E01.mkv"), media: episode(1, "One", poster(1)) },
    { file: lib.byName("Severance.S01E02.mkv"), media: episode(2, "Two", poster(1)) },
    { file: lib.byName("Severance.S02E01.mkv"), media: episode(1, "Three", poster(2)) },
    { file: lib.byName("Severance.S00E01.mkv"), media: episode(1, "Special", poster(0)) },
    { file: lib.byName("Severance.S03E01.mkv"), media: episode(1, "Four", poster(3)) },
  ];
  const downloads = (plan: { operations: { type: string; target: string }[] }) =>
    plan.operations
      .filter((op) => op.type === "download")
      .map((op) => path.relative(lib.dir, op.target).replaceAll(path.sep, "/"));
  const show = "Severance (2022)";
  // Once per season; season 3 already has a poster under Plex's other name.
  assert.deepEqual(downloads(await createPlan(selections, { artwork: true })), [
    `${show}/Season 01/season01-poster.jpg`,
    `${show}/Season 02/season02-poster.jpg`,
    `${show}/Season 00/season-specials-poster.jpg`,
  ]);
  // A layout without season folders puts them in the show folder, where the names still differ.
  const flat = await createPlan(selections.slice(0, 3), {
    artwork: true,
    templates: { movie: "{title}", episode: "{title}/{title} S{season:00}E{episode:00}" },
  });
  assert.deepEqual(downloads(flat), ["Severance/season01-poster.jpg", "Severance/season02-poster.jpg"]);
  assert.deepEqual(downloads(await createPlan(selections)), []);
});

test("existing NFO files and artwork move with their video or its folder", async (t) => {
  const lib = await library(t, [
    // A film folder as another organiser would leave it.
    "Arrival.2016.1080p/Arrival.2016.1080p.mkv",
    "Arrival.2016.1080p/Arrival.2016.1080p.nfo",
    "Arrival.2016.1080p/Arrival.2016.1080p-poster.jpg",
    "Arrival.2016.1080p/Arrival.2016.1080p.en.srt",
    "Arrival.2016.1080p/poster.jpg",
    "Arrival.2016.1080p/fanart.jpg",
    "Arrival.2016.1080p/movie.nfo",
    "Arrival.2016.1080p/notes.txt",
    // A season folder: season artwork follows, show-level files do not.
    "Show/Season 1/Severance.S01E01.mkv",
    "Show/Season 1/Severance.S01E01-thumb.jpg",
    "Show/Season 1/season01-poster.jpg",
    "Show/Season 1/poster.jpg",
    // Two films in one folder: the folder's poster belongs to neither.
    "Mixed/Dune.2021.mkv",
    "Mixed/Dune.2021-2.mkv",
    "Mixed/Dune.2021-2-poster.jpg",
    "Mixed/poster.jpg",
    // The destination already has a poster; the incoming one stays behind.
    "Solaris.1972/Solaris.1972.mkv",
    "Solaris.1972/poster.jpg",
    "Solaris (1972)/poster.jpg",
  ]);
  const film = (title: string, year: number, id: number, extra: Partial<Media> = {}): Media => ({
    ...media, title, year, id, ...extra,
  });
  const selections = [
    { file: lib.byName("Arrival.2016.1080p/Arrival.2016.1080p.mkv"), media: film("Arrival", 2016, 329865, {
        posterUrl: "https://image.tmdb.org/t/p/original/p.jpg",
        backdropUrl: "https://image.tmdb.org/t/p/original/b.jpg",
      }) },
    { file: lib.byName("Show/Season 1/Severance.S01E01.mkv"), media: episode(1, "One", {
        seasonPosterUrl: "https://image.tmdb.org/t/p/original/s1.jpg",
      }) },
    { file: lib.byName("Mixed/Dune.2021.mkv"), media: film("Dune", 2021, 438631) },
    { file: lib.byName("Solaris.1972/Solaris.1972.mkv"), media: film("Solaris", 1972, 593) },
  ];
  const moved = async (options = {}) => {
    const plan = await createPlan(selections, { nfo: true, artwork: true, ...options });
    assert.deepEqual(plan.errors, []);
    return plan;
  };
  const plan = await moved();
  // Nothing is downloaded or written where an existing file is already on its way.
  assert.deepEqual(plan.operations.filter((op) => op.type === "download"), []);
  assert.deepEqual(
    plan.operations.filter((op) => op.type === "write").map((op) => path.basename(op.target)),
    ["Severance (2022) - S01E01 - One.nfo", "Dune (2021).nfo", "Solaris (1972).nfo", "tvshow.nfo"],
  );
  await applyPlan(plan, lib.journals);
  assert.deepEqual(await tree(lib.dir), [
    "Arrival (2016)/Arrival (2016)-poster.jpg",
    "Arrival (2016)/Arrival (2016).en.srt",
    "Arrival (2016)/Arrival (2016).mkv",
    "Arrival (2016)/Arrival (2016).nfo",
    "Arrival (2016)/fanart.jpg",
    "Arrival (2016)/movie.nfo",
    "Arrival (2016)/poster.jpg",
    "Arrival.2016.1080p/notes.txt",
    "Dune (2021)/Dune (2021).mkv",
    "Dune (2021)/Dune (2021).nfo",
    "Mixed/Dune.2021-2-poster.jpg",
    "Mixed/Dune.2021-2.mkv",
    "Mixed/poster.jpg",
    "Severance (2022)/Season 01/Severance (2022) - S01E01 - One-thumb.jpg",
    "Severance (2022)/Season 01/Severance (2022) - S01E01 - One.mkv",
    "Severance (2022)/Season 01/Severance (2022) - S01E01 - One.nfo",
    "Severance (2022)/Season 01/season01-poster.jpg",
    "Severance (2022)/tvshow.nfo",
    "Show/Season 1/poster.jpg",
    "Solaris (1972)/Solaris (1972).mkv",
    "Solaris (1972)/Solaris (1972).nfo",
    "Solaris (1972)/poster.jpg",
    "Solaris.1972/poster.jpg",
  ]);
  await undoBatch(plan.id, lib.journals);
  assert.equal((await tree(lib.dir)).length, 19);
  await fs.access(path.join(lib.dir, "Arrival.2016.1080p/movie.nfo"));

  // Turned off, only the video and its subtitles move, and the gaps are filled as before.
  const without = await moved({ sidecars: false });
  assert.deepEqual(
    without.operations.filter((op) => op.type === "move").map((op) => path.extname(op.target)).sort(),
    [".mkv", ".mkv", ".mkv", ".mkv", ".srt"],
  );
  assert.equal(without.operations.filter((op) => op.type === "download").length, 3);
  assert.equal(without.operations.filter((op) => op.type === "write").length, 5);
});

test("a show's own files follow it only when the whole show is reorganised", async (t) => {
  const lib = await library(t, [
    // A whole show in season folders, as Kodi or another organiser would leave it.
    "Severance/tvshow.nfo",
    "Severance/poster.jpg",
    "Severance/fanart.jpg",
    "Severance/season01-poster.jpg",
    "Severance/notes.txt",
    "Severance/Season 1/Severance.S01E01.mkv",
    "Severance/Season 2/Severance.S02E01.mkv",
    // Episodes directly in the show folder.
    "Flat Show/tvshow.nfo",
    "Flat Show/banner.jpg",
    "Flat Show/The.Bear.S01E01.mkv",
    // Only part of this show is in the batch.
    "Partial/tvshow.nfo",
    "Partial/poster.jpg",
    "Partial/Season 1/Andor.S01E01.mkv",
    "Partial/Season 1/Andor.S01E02.mkv",
  ]);
  const show = (title: string, id: number, season: number, number: number): Media =>
    episode(number, "Part", { title, id, season, posterUrl: `https://image.tmdb.org/t/p/original/${id}.jpg` });
  const selections = [
    { file: lib.byName("Severance/Season 1/Severance.S01E01.mkv"), media: show("Severance", 95396, 1, 1) },
    { file: lib.byName("Severance/Season 2/Severance.S02E01.mkv"), media: show("Severance", 95396, 2, 1) },
    { file: lib.byName("Flat Show/The.Bear.S01E01.mkv"), media: show("The Bear", 136315, 1, 1) },
    { file: lib.byName("Partial/Season 1/Andor.S01E01.mkv"), media: show("Andor", 83867, 1, 1) },
  ];
  const plan = await createPlan(selections, { artwork: true });
  assert.deepEqual(plan.errors, []);
  // Severance brings its own poster, so only the other two shows get one downloaded.
  assert.deepEqual(
    plan.operations.filter((op) => op.type === "download").map((op) => path.relative(lib.dir, op.target).replaceAll(path.sep, "/")),
    ["The Bear (2022)/poster.jpg", "Andor (2022)/poster.jpg"],
  );
  await applyPlan(plan, lib.journals, {
    link: fs.link,
    rename: fs.rename,
    fetch: (async () => new Response("image", { headers: { "content-type": "image/jpeg" } })) as typeof fetch,
  });
  const after = await tree(lib.dir);
  const sev = "Severance (2022)";
  for (const name of ["tvshow.nfo", "poster.jpg", "fanart.jpg", "season01-poster.jpg"])
    assert.ok(after.includes(`${sev}/${name}`), name);
  assert.ok(after.includes("Severance/notes.txt"));
  assert.ok(after.includes("The Bear (2022)/tvshow.nfo"));
  assert.ok(after.includes("The Bear (2022)/banner.jpg"));
  // The emptied flat show folder is gone; the partly reorganised show keeps its files.
  assert.ok(!after.some((name) => name.startsWith("Flat Show/")));
  assert.ok(after.includes("Partial/tvshow.nfo") && after.includes("Partial/poster.jpg"));
  assert.ok(after.includes("Partial/Season 1/Andor.S01E02.mkv"));

  await undoBatch(plan.id, lib.journals);
  const restored = await tree(lib.dir);
  assert.equal(restored.length, 14);
  assert.ok(restored.includes("Severance/tvshow.nfo") && restored.includes("Flat Show/banner.jpg"));

  // Turned off, show files stay put.
  const without = await createPlan(selections, { sidecars: false });
  assert.ok(!without.operations.some((op) => op.type === "move" && /tvshow|poster|fanart|banner/.test(op.target)));

  // With NFO files on, the shows that bring their own tvshow.nfo keep it. Andor's stays in
  // its old folder with the episode left behind, so its new folder gets one.
  const written = (await createPlan(selections, { nfo: true })).operations
    .filter((op) => op.type === "write" && path.basename(op.target) === "tvshow.nfo")
    .map((op) => path.relative(lib.dir, op.target).replaceAll(path.sep, "/"));
  assert.deepEqual(written, ["Andor (2022)/tvshow.nfo"]);
  // Moving only the videos, every show's own stays behind and each new folder gets one,
  // written once however many of its episodes are in the batch.
  const bare = (await createPlan(selections, { nfo: true, sidecars: false })).operations
    .filter((op) => op.type === "write" && path.basename(op.target) === "tvshow.nfo");
  assert.equal(bare.length, 3);
  // Renamed in place there is no show folder to put one in.
  assert.ok(
    !(await createPlan(selections, { nfo: true, organize: false })).operations.some(
      (op) => path.basename(op.target) === "tvshow.nfo",
    ),
  );
});

test("a tvshow.nfo already in the show's folder is kept", async (t) => {
  const lib = await library(t, ["Severance (2022)/tvshow.nfo", "Downloads/Severance.S01E01.mkv"]);
  const plan = await createPlan(
    [{ file: lib.byName("Downloads/Severance.S01E01.mkv"), media: episode(1, "One") }],
    { nfo: true },
  );
  assert.deepEqual(plan.errors, []);
  assert.ok(!plan.operations.some((op) => path.basename(op.target) === "tvshow.nfo"));
});

test("a folder on another drive is told apart from one on the same drive", async (t) => {
  const f = await fixture(t);
  assert.equal(await onSameDrive(f.dir, [f.file!.path, path.join(f.dir, "gone.mkv")]), true);
  // Needs a second filesystem to compare with; /dev/shm is one on most Linux systems.
  const other = await fs.stat("/dev/shm").catch(() => null);
  if (!other || other.dev === (await fs.stat(f.dir)).dev) return t.skip("no second drive here");
  assert.equal(await onSameDrive("/dev/shm", [f.file!.path]), false);
});

test("in a folder of many videos, each subtitle and sidecar goes with the longest video name it starts with", async (t) => {
  const lib = await library(t, [
    "Films/Dune.mkv",
    "Films/Dune.en.srt",
    "Films/Dune.en.forced.srt",
    "Films/Dune-poster.jpg",
    "Films/Dune-2.mkv",
    "Films/Dune-2.srt",
    "Films/Dune-2-poster.jpg",
    "Films/Dune-2.nfo",
    "Films/Dune.2.mkv",
    "Films/Dune.2.en.srt",
    // A subtitle is only ever named after its video with a dot, so this one has no video.
    "Films/Dune-extra.srt",
    "Films/Arrival.mkv",
    "Films/Arrival.EN.SRT",
  ]);
  const film = (title: string, year: number, id: number): Media => ({ ...media, title, year, id });
  const plan = await createPlan(
    [
      { file: lib.byName("Films/Dune.mkv"), media: film("Dune", 1984, 841) },
      { file: lib.byName("Films/Dune-2.mkv"), media: film("Dune", 2021, 438631) },
      { file: lib.byName("Films/Dune.2.mkv"), media: film("Dune Part Two", 2024, 693134) },
      { file: lib.byName("Films/Arrival.mkv"), media: film("Arrival", 2016, 329865) },
    ],
    { organize: false },
  );
  assert.deepEqual(plan.errors, []);
  const moves = Object.fromEntries(
    plan.operations.flatMap((op) =>
      op.type === "move" ? [[path.basename(op.source), path.basename(op.target)]] : [],
    ),
  );
  assert.deepEqual(moves, {
    "Dune.mkv": "Dune (1984).mkv",
    "Dune.en.srt": "Dune (1984).en.srt",
    "Dune.en.forced.srt": "Dune (1984).en.forced.srt",
    "Dune-poster.jpg": "Dune (1984)-poster.jpg",
    "Dune-2.mkv": "Dune (2021).mkv",
    "Dune-2.srt": "Dune (2021).srt",
    "Dune-2-poster.jpg": "Dune (2021)-poster.jpg",
    "Dune-2.nfo": "Dune (2021).nfo",
    "Dune.2.mkv": "Dune Part Two (2024).mkv",
    "Dune.2.en.srt": "Dune Part Two (2024).en.srt",
    "Arrival.mkv": "Arrival (2016).mkv",
    "Arrival.EN.SRT": "Arrival (2016).EN.SRT",
  });
});

test("subtitles in a Subs folder beside the video go with it, named for their language", async (t) => {
  const messy = [
    "Arrival.2016.1080p/Arrival.2016.1080p.mkv",
    "Arrival.2016.1080p/Subs/2_English.srt",
    "Arrival.2016.1080p/Subs/3_English.srt",
    "Arrival.2016.1080p/Subs/4_English SDH.srt",
    "Arrival.2016.1080p/Subs/5_Spanish.idx",
    "Arrival.2016.1080p/Subs/5_Spanish.sub",
    "Severance.S01/Severance.S01E01.mkv",
    "Severance.S01/Severance.S01E02.mkv",
    "Severance.S01/Subtitles/Severance.S01E01/2_English.srt",
    "Severance.S01/Subtitles/Severance.S01E02/2_English.srt",
    "Severance.S01/Subtitles/Severance.S01E02/Severance.S01E02.fr.srt",
    "Severance.S01/Subtitles/Severance.S01E01.de.srt",
    // Two videos share this folder, so a subtitle named after neither stays where it is.
    "Severance.S01/Subtitles/Stray.srt",
  ];
  const lib = await library(t, messy);
  const plan = await createPlan([
    { file: lib.byName(messy[0]!), media },
    { file: lib.byName(messy[6]!), media: episode(1, "Good News About Hell") },
    { file: lib.byName(messy[7]!), media: episode(2, "Half Loop") },
  ]);
  assert.deepEqual(plan.errors, []);
  await applyPlan(plan, lib.journals);
  const film = "Arrival (2016)/Arrival (2016)";
  const show = "Severance (2022)/Season 01/Severance (2022) - ";
  assert.deepEqual(await tree(lib.dir), [
    `${film}.en.2.srt`,
    `${film}.en.sdh.srt`,
    `${film}.en.srt`,
    `${film}.es.idx`,
    `${film}.es.sub`,
    `${film}.mkv`,
    `${show}S01E01 - Good News About Hell.de.srt`,
    `${show}S01E01 - Good News About Hell.en.srt`,
    `${show}S01E01 - Good News About Hell.mkv`,
    `${show}S01E02 - Half Loop.en.srt`,
    `${show}S01E02 - Half Loop.fr.srt`,
    `${show}S01E02 - Half Loop.mkv`,
    "Severance.S01/Subtitles/Stray.srt",
  ]);
  // The emptied subtitle folders went with the film's release folder.
  assert.deepEqual((await fs.readdir(lib.dir)).filter((n) => n !== ".journals").sort(), [
    "Arrival (2016)",
    "Severance (2022)",
    "Severance.S01",
  ]);
  await undoBatch(plan.id, lib.journals);
  assert.deepEqual(await tree(lib.dir), [...messy].sort());
});

test("a video that already has its name still takes its subtitles out of a Subs folder", async (t) => {
  const tidy = [
    "Arrival (2016)/Arrival (2016).mkv",
    "Arrival (2016)/Arrival (2016).en.srt",
    "Arrival (2016)/Subs/English.srt",
    "Arrival (2016)/Subs/French.srt",
  ];
  const lib = await library(t, tidy);
  const plan = await createPlan([{ file: lib.byName(tidy[0]!), media }]);
  assert.deepEqual(plan.errors, []);
  // Only the subtitles move; what is already in place is left alone.
  assert.deepEqual(
    plan.operations.flatMap((op) => (op.type === "move" ? [path.basename(op.source)] : [])),
    ["English.srt", "French.srt"],
  );
  await applyPlan(plan, lib.journals);
  assert.deepEqual(await tree(lib.dir), [
    "Arrival (2016)/Arrival (2016).en.2.srt",
    "Arrival (2016)/Arrival (2016).en.srt",
    "Arrival (2016)/Arrival (2016).fr.srt",
    "Arrival (2016)/Arrival (2016).mkv",
  ]);
  assert.deepEqual(await fs.readdir(path.join(lib.dir, "Arrival (2016)")).then((n) => n.sort()), [
    "Arrival (2016).en.2.srt",
    "Arrival (2016).en.srt",
    "Arrival (2016).fr.srt",
    "Arrival (2016).mkv",
  ]);
  await undoBatch(plan.id, lib.journals);
  assert.deepEqual(await tree(lib.dir), [...tidy].sort());
});

test("a file reached twice in one import is listed once", async (t) => {
  const lib = await library(t, ["Show/Severance.S01E01.mkv"]);
  const { files } = await scanPaths([
    lib.dir,
    path.join(lib.dir, "Show"),
    path.join(lib.dir, "Show/Severance.S01E01.mkv"),
  ]);
  assert.deepEqual(files.map((file) => file.name), ["Severance.S01E01.mkv"]);
});

test("the check before a batch refuses a destination that appeared beside many planned files", async (t) => {
  const names = Array.from({ length: 40 }, (_, at) => `Show/Severance.S01E${String(at + 1).padStart(2, "0")}.mkv`);
  const lib = await library(t, names);
  const plan = await createPlan(
    lib.files.map((file, at) => ({ file, media: episode(at + 1, `Part ${at + 1}`) })),
    { organize: false },
  );
  assert.deepEqual(plan.errors, []);
  const last = plan.operations.at(-1)!;
  await fs.writeFile(last.target, "arrived after the preview");
  await assert.rejects(applyPlan(plan, lib.journals), /A destination now exists/);
  for (const name of names) await fs.access(path.join(lib.dir, name));
});

test("History lists a summary per batch and loads one batch's changes on its own", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }], { nfo: true });
  await applyPlan(plan, f.journals);
  const [summary] = await history(f.journals);
  // The plan holds real paths, which on macOS and Windows differ from the temporary folder's name.
  const [move, write] = plan.operations;
  assert.equal(move?.type, "move");
  assert.equal(write?.type, "write");
  assert.deepEqual(summary, {
    id: plan.id,
    createdAt: plan.createdAt,
    count: 2,
    status: "complete",
    outcomes: { done: 2 },
    root: path.dirname(move!.target) + path.sep,
  });
  assert.deepEqual(await batchChanges(plan.id, f.journals), [
    { type: "move", source: move!.type === "move" ? move!.source : "", target: move!.target, outcome: "done" },
    { type: "write", target: write!.target, outcome: "done" },
  ]);
  assert.equal(path.basename(move!.target), "Arrival (2016).mkv");
  await assert.rejects(batchChanges("../../etc/passwd", f.journals), /Invalid batch/);
});

test("History reads a record again only when it has changed", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await applyPlan(plan, f.journals);
  const cache: HistoryCache = new Map();
  const [first] = await history(f.journals, cache);
  // Unchanged: the same summary comes back without the record being parsed.
  const [again] = await history(f.journals, cache);
  assert.equal(again, first);
  await undoBatch(plan.id, f.journals);
  const [undone] = await history(f.journals, cache);
  assert.notEqual(undone, first);
  assert.equal(undone!.status, "undone");
  // A record that is gone is forgotten.
  await removeBatch(plan.id, f.journals);
  assert.deepEqual(await history(f.journals, cache), []);
  assert.equal(cache.size, 0);
});

test("a finished or undone batch can be removed from History, an interrupted one cannot", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await applyPlan(plan, f.journals);
  await removeBatch(plan.id, f.journals);
  assert.deepEqual(await history(f.journals), []);
  // Removing the record leaves the renamed file where the batch put it.
  assert.equal(await fs.readFile(path.join(f.dir, "Arrival (2016).mkv"), "utf8"), "untouched video bytes");
  await assert.rejects(undoBatch(plan.id, f.journals), { code: "ENOENT" });

  const back = await scanPaths([path.join(f.dir, "Arrival (2016).mkv")]);
  const again = await planInPlace([{ file: back.files[0]!, media: { ...media, year: 2017 } }]);
  await applyPlan(again, f.journals);
  await undoBatch(again.id, f.journals);
  await removeBatch(again.id, f.journals);
  assert.deepEqual(await history(f.journals), []);

  // Cut short after its move was announced, as a crash leaves it.
  const fresh = await scanPaths([path.join(f.dir, "Arrival (2016).mkv")]);
  const cut = await planInPlace([{ file: fresh.files[0]!, media: { ...media, year: 2018 } }]);
  await fs.writeFile(
    path.join(f.journals, `${cut.id}.jsonl`),
    `${JSON.stringify({ type: "plan", version: 1, plan: cut })}\n${JSON.stringify({ type: "intent", index: 0 })}\n`,
  );
  await assert.rejects(removeBatch(cut.id, f.journals), /Undo it first/);
  assert.equal((await history(f.journals))[0]!.status, "interrupted");
  // An unreadable record is left for recovery by hand.
  const damaged = "00000000-0000-0000-0000-000000000000";
  await fs.writeFile(path.join(f.journals, `${damaged}.jsonl`), "not a record\n{}\n");
  await assert.rejects(removeBatch(damaged, f.journals), /damaged/);
  await assert.rejects(removeBatch("not-a-batch", f.journals), /Invalid batch/);

  // A batch id must be a string. An object whose toString answers differently each time would
  // otherwise have one name tested and another opened, since test() and the file name each
  // convert it separately.
  let answers = 0;
  const shifty = {
    toString: () => (answers++ === 0 ? damaged : "../outside"),
  } as unknown as string;
  await assert.rejects(removeBatch(shifty, f.journals), /Invalid batch/);
  await assert.rejects(undoBatch(shifty, f.journals), /Invalid batch/);
  await assert.rejects(batchChanges(shifty, f.journals), /Invalid batch/);
  assert.equal(answers, 0, "the value was refused before it was ever converted");
});

test("a folder is canonicalized once, and aliases still collapse to one file", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-scan-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "real/Season 01"), { recursive: true });
  for (const name of ["a.mkv", "b.mkv", "c.mkv"])
    await fs.writeFile(path.join(dir, "real/Season 01", name), "bytes");
  await fs.writeFile(path.join(dir, "real/top.mkv"), "bytes");
  await fs.symlink(path.join(dir, "real"), path.join(dir, "alias"));

  // The same file named twice, once through a link, is one file, under its real path.
  const both = await scanPaths([
    path.join(dir, "real/top.mkv"),
    path.join(dir, "alias/top.mkv"),
  ]);
  assert.deepEqual(both.files.map((file) => file.path), [path.join(dir, "real/top.mkv")]);

  // A whole folder: every file is found, each under the canonical folder, nested ones included.
  const walked = await scanPaths([path.join(dir, "real")]);
  assert.deepEqual(
    walked.files.map((file) => path.relative(dir, file.path)),
    // Built with path.join: Windows reports these with its own separator.
    [
      path.join("real", "Season 01", "a.mkv"),
      path.join("real", "Season 01", "b.mkv"),
      path.join("real", "Season 01", "c.mkv"),
      path.join("real", "top.mkv"),
    ],
  );
  assert.deepEqual(walked.files.map((file) => file.root), Array(4).fill(path.join(dir, "real")));

  // The link itself is reported rather than followed, so nothing is imported twice.
  const linked = await scanPaths([path.join(dir, "alias")]);
  assert.deepEqual(linked.files, []);
  assert.match(linked.unread[0]!.reason, /links are not followed/);
});

test("History keeps its summaries beside the records, so a restart reads no record it already knows", async (t) => {
  const f = await fixture(t);
  const plan = await planInPlace([{ file: f.file, media }]);
  await applyPlan(plan, f.journals);
  const record = path.join(f.journals, `${plan.id}.jsonl`);
  // A modification time this test sets itself, so restoring it below is exact.
  const when = new Date(1_700_000_000_000);
  await fs.utimes(record, when, when);

  // Opening History writes the index beside the records.
  const first = await history(f.journals, new Map());
  const index = path.join(f.journals, "history-index.json");
  const held = JSON.parse(await fs.readFile(index, "utf8"));
  assert.equal(held.version, 1);
  assert.deepEqual(held.records[`${plan.id}.jsonl`].summary, first[0]);

  // A fresh start reads that index and does not parse the record again: the record is replaced
  // with nonsense of the same length and modification time, which the index cannot have read.
  const { size } = await fs.stat(record);
  await fs.writeFile(record, "x".repeat(size));
  await fs.utimes(record, when, when);
  const cache = await readHistoryIndex(f.journals);
  assert.deepEqual(await history(f.journals, cache), first);
  // Without the index the same record is read, and reads as damaged.
  assert.equal((await history(f.journals, new Map()))[0]!.status, "damaged");

  // An index that cannot be read, or that was written by a newer version, is simply ignored.
  for (const junk of ["not json", '{"version":2,"records":{}}', '{"records":null}', "[]"]) {
    await fs.writeFile(index, junk);
    assert.deepEqual(await readHistoryIndex(f.journals), new Map());
  }
  await fs.rm(index);
  assert.deepEqual(await readHistoryIndex(f.journals), new Map());
  assert.deepEqual(await readHistoryIndex(path.join(f.journals, "nowhere")), new Map());
});

test("an image is saved only when its own first bytes say what it is", async (t) => {
  const lib = await library(t, ["Arrival.2016.mkv"]);
  const file = lib.byName("Arrival.2016.mkv");
  const run = async (reply: () => Response, url = "https://image.tmdb.org/t/p/original/a-poster.jpg") => {
    const plan = await createPlan(
      [{ file, media: { ...media, posterUrl: url, backdropUrl: undefined } }],
      { artwork: true },
    );
    const result = await applyPlan(plan, lib.journals, {
      link: fs.link,
      rename: fs.rename,
      fetch: (async () => reply()) as typeof fetch,
    });
    const saved = await fs
      .readFile(path.join(lib.dir, "Arrival (2016)/poster.jpg"))
      .catch(() => null);
    // Put the file back where it started for the next run.
    await undoBatch(plan.id, lib.journals);
    return { warnings: result.warnings, saved };
  };
  const image = (kind: string, type = `image/${kind}`) =>
    new Response(bytes(kind, "and then some pixels"), { headers: { "content-type": type } });

  // What it says it is, and is: saved.
  const good = await run(() => image("jpeg"));
  assert.deepEqual(good.warnings, []);
  assert.match(String(good.saved), /and then some pixels/);

  // A reply that calls itself an image but is not one: refused, and nothing is left behind.
  const lying = await run(() =>
    new Response("<html>not an image at all</html>", { headers: { "content-type": "image/jpeg" } }),
  );
  assert.deepEqual(lying.warnings, [{ name: "poster.jpg", reason: "The source did not return an image." }]);
  assert.equal(lying.saved, null);

  // A real image, but not the kind the name it would be saved under says: refused.
  const wrong = await run(() => image("png", "image/jpeg"));
  assert.match(wrong.warnings[0]!.reason, /returned a PNG image for a \.jpg file/);
  assert.equal(wrong.saved, null);

  // Too short to tell: refused rather than guessed at.
  const stub = await run(() => new Response(Buffer.from([0xff, 0xd8]), { headers: { "content-type": "image/jpeg" } }));
  assert.deepEqual(stub.warnings, [{ name: "poster.jpg", reason: "The source did not return an image." }]);
  assert.equal(stub.saved, null);

  // Empty: refused.
  const empty = await run(() => new Response("", { headers: { "content-type": "image/jpeg" } }));
  assert.deepEqual(empty.warnings, [{ name: "poster.jpg", reason: "The source did not return an image." }]);
  assert.equal(empty.saved, null);
});

test("a file named by date is planned under the name Plex places by date", async (t) => {
  const lib = await library(t, ["Downloads/The.Daily.Show.2024.02.12.Zanny.Minton.Beddoes.mkv"]);
  const file = lib.byName("Downloads/The.Daily.Show.2024.02.12.Zanny.Minton.Beddoes.mkv");
  assert.equal(file.parsed.airDate, "2024-02-12");
  const plan = await createPlan([
    {
      file,
      media: episode(1, "Zanny Minton Beddoes", {
        title: "The Daily Show",
        year: 2023,
        provider: "tvmaze",
        id: 66198,
        season: 2,
        aired: "2024-02-12",
      }),
    },
  ]);
  assert.deepEqual(plan.errors, []);
  assert.equal(
    path.relative(lib.dir, plan.previews[0]!.target).replaceAll(path.sep, "/"),
    "The Daily Show/The Daily Show - 2024-02-12 - Zanny Minton Beddoes.mkv",
  );
});

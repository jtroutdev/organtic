import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { STOPPED, STOPPED_BEFORE } from "../core/batch.ts";
import { scanPaths, createPlan, applyPlan, undoBatch, history, BatchNotStarted, JOURNAL_VERSION } from "../core/files.ts";
import type { FileOps } from "../core/files.ts";
import type { Media, Plan } from "../core/types.ts";

const MESSY = [
  "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E01.1080p.WEB-DL-GRP.mkv",
  "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E01.1080p.WEB-DL-GRP.en.srt",
  "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E02.1080p.WEB-DL-GRP.mkv",
  "Arrival.2016.1080p.BluRay-GRP/arrival-grp.mkv",
  "Arrival.2016.1080p.BluRay-GRP/Subs/notes.txt",
];
const film: Media = {
  kind: "movie",
  title: "Arrival",
  year: 2016,
  provider: "tmdb",
  id: 329865,
  overview: "Hello",
};
const episode = (number: number, title: string): Media => ({
  kind: "tv",
  title: "Severance",
  year: 2022,
  provider: "tmdb",
  id: 95396,
  overview: "",
  season: 1,
  episode: number,
  episodeTitle: title,
});

/** A messy download and the plan that organises it: folders made and removed, moves and NFO files. */
async function library(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of MESSY) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), `bytes of ${name}`);
  }
  const { files } = await scanPaths([dir]);
  const at = (name: string) => files.find((file) => file.path === path.join(dir, name))!;
  const plan = await createPlan(
    [
      { file: at(MESSY[0]!), media: episode(1, "Good News About Hell") },
      { file: at(MESSY[2]!), media: episode(2, "Half Loop") },
      { file: at(MESSY[3]!), media: film },
    ],
    { nfo: true },
  );
  assert.deepEqual(plan.errors, []);
  const journals = path.join(dir, ".journals");
  return { dir, plan, journals, journal: path.join(journals, `${plan.id}.jsonl`) };
}

/** Every folder and file under a library with each file's contents, so an undo can be compared exactly. */
async function snapshot(dir: string): Promise<Record<string, string | null>> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const found: [string, string | null][] = [];
  for (const entry of entries) {
    const full = path.join(entry.parentPath, entry.name);
    const name = path.relative(dir, full).replaceAll(path.sep, "/");
    if (name.startsWith(".journals")) continue;
    found.push([name, entry.isFile() ? await fs.readFile(full, "utf8") : null]);
  }
  return Object.fromEntries(found.sort(([a], [b]) => a.localeCompare(b)));
}

const failure = () => Object.assign(new Error("input/output error"), { code: "EIO" });
const noLinks = () => Object.assign(new Error("operation not permitted"), { code: "EPERM" });

/** File calls that fail once, on the chosen call; `links: false` is a volume without hard links. */
function failingOn(call: number, links = true): FileOps {
  let calls = 0;
  const hit = () => calls++ === call;
  return {
    link: async (source, target) => {
      if (!links) throw noLinks();
      if (hit()) throw failure();
      return fs.link(source, target);
    },
    rename: async (source, target) => {
      if (hit()) throw failure();
      return fs.rename(source, target);
    },
  };
}
const linkless = failingOn(-1, false);

const moves = (plan: Plan) => plan.operations.filter((op) => op.type === "move").length;
const linesOf = async (journal: string) =>
  (await fs.readFile(journal, "utf8")).split("\n").filter(Boolean);
const statusOf = async (journals: string) => (await history(journals))[0]?.status;

test("the plan under test makes and removes folders, moves files and writes metadata", async (t) => {
  const { plan } = await library(t);
  const types = new Set(plan.operations.map((op) => op.type));
  assert.deepEqual([...types].sort(), ["mkdir", "move", "rmdir", "write"]);
  assert.ok(moves(plan) >= 4);
});

for (const links of [true, false]) {
  const volume = links ? "with hard links" : "without hard links";
  test(`a batch that fails at any move is undone to exactly what was there, ${volume}`, async (t) => {
    const count = moves((await library(t)).plan);
    for (let call = 0; call < count; call++) {
      const lib = await library(t);
      const before = await snapshot(lib.dir);
      const ended = await applyPlan(lib.plan, lib.journals, failingOn(call, links));
      assert.match(ended.stopped ?? "", /^The disk reported a read or write error/, `move ${call}`);
      assert.ok(ended.completed < lib.plan.operations.length, `move ${call}`);
      assert.equal(await statusOf(lib.journals), "interrupted", `move ${call}`);
      assert.notDeepEqual(await snapshot(lib.dir), before, `move ${call} left nothing to undo`);
      await undoBatch(lib.plan.id, lib.journals, links ? fs : linkless);
      assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
      assert.equal(await statusOf(lib.journals), "undone", `move ${call}`);
    }
  });

  test(`an undo that fails at any move finishes on the next attempt, ${volume}`, async (t) => {
    const count = moves((await library(t)).plan);
    for (let call = 0; call < count; call++) {
      const lib = await library(t);
      const before = await snapshot(lib.dir);
      await applyPlan(lib.plan, lib.journals, links ? fs : linkless);
      await assert.rejects(
        undoBatch(lib.plan.id, lib.journals, failingOn(call, links)),
        /input\/output error/,
        `move ${call}`,
      );
      assert.equal(await statusOf(lib.journals), "complete", `move ${call}`);
      await undoBatch(lib.plan.id, lib.journals, links ? fs : linkless);
      assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
      assert.equal(await statusOf(lib.journals), "undone", `move ${call}`);
      await assert.rejects(undoBatch(lib.plan.id, lib.journals), /already been undone/);
    }
  });
}

/** File calls that ask to stop during the chosen call, which still goes ahead. */
function stoppingOn(call: number, controller: AbortController): FileOps {
  let calls = 0;
  const hit = () => {
    if (calls++ === call) controller.abort();
  };
  return {
    link: async (source, target) => (hit(), fs.link(source, target)),
    rename: async (source, target) => (hit(), fs.rename(source, target)),
  };
}

test("a batch stopped during any move finishes that move, records the stop and is undone exactly", async (t) => {
  const count = moves((await library(t)).plan);
  for (let call = 0; call < count; call++) {
    const lib = await library(t);
    const before = await snapshot(lib.dir);
    const controller = new AbortController();
    const ended = await applyPlan(lib.plan, lib.journals, stoppingOn(call, controller), controller.signal);
    assert.equal(ended.stopped, STOPPED, `move ${call}`);
    const lines = await linesOf(lib.journal);
    // The stop names the last operation begun, so those announced after it read as not started.
    const stop = JSON.parse(lines.at(-1)!);
    assert.deepEqual({ ...stop, started: undefined }, { type: "failed", message: STOPPED, started: undefined }, `move ${call}`);
    assert.equal(stop.started, Math.max(...lines.filter((line) => line.includes('"done"')).map((line) => JSON.parse(line).index)), `move ${call}`);
    // The move in hand was finished: its last record before the stop says it was done.
    assert.match(lines.at(-2)!, /"type":"done"/, `move ${call}`);
    const [summary] = await history(lib.journals);
    assert.equal(summary?.status, "interrupted", `move ${call}`);
    assert.equal(summary?.stopped, STOPPED, `move ${call}`);
    assert.equal(summary?.outcomes.done, ended.completed, `move ${call}`);
    assert.ok(summary?.outcomes.pending, `move ${call} left nothing unstarted`);
    assert.ok(!summary?.outcomes.failed, `move ${call}`);
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
    assert.equal(await statusOf(lib.journals), "undone", `move ${call}`);
  }
});

test("a batch asked to stop before it begins changes nothing and leaves no record", async (t) => {
  const lib = await library(t);
  const before = await snapshot(lib.dir);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    applyPlan(lib.plan, lib.journals, fs, controller.signal),
    (error: Error) => error instanceof BatchNotStarted && /You stopped the batch\. Nothing was changed\./.test(error.message),
  );
  assert.deepEqual(await snapshot(lib.dir), before);
  await assert.rejects(fs.access(lib.journal));
});

test("a batch stopped while its files are checked changes nothing and leaves no record", async (t) => {
  const lib = await library(t);
  const before = await snapshot(lib.dir);
  const controller = new AbortController();
  // The checks have begun by the time the call returns its promise, and none is done.
  const applying = applyPlan(lib.plan, lib.journals, fs, controller.signal);
  controller.abort();
  await assert.rejects(applying, (error: Error) => error instanceof BatchNotStarted && error.message === STOPPED_BEFORE);
  assert.deepEqual(await snapshot(lib.dir), before);
  await assert.rejects(fs.access(lib.journal));
});

test("an undo stopped during any move finishes that move and carries on from there next time", async (t) => {
  const count = moves((await library(t)).plan);
  for (let call = 0; call < count - 1; call++) {
    const lib = await library(t);
    const before = await snapshot(lib.dir);
    await applyPlan(lib.plan, lib.journals);
    const controller = new AbortController();
    await assert.rejects(
      undoBatch(lib.plan.id, lib.journals, stoppingOn(call, controller), controller.signal),
      /You stopped the undo part-way/,
      `move ${call}`,
    );
    const lines = await linesOf(lib.journal);
    assert.match(lines.at(-1)!, /"undo-done"/, `move ${call}`);
    assert.notDeepEqual(await snapshot(lib.dir), before, `move ${call} put everything back`);
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
    assert.equal(await statusOf(lib.journals), "undone", `move ${call}`);
  }
});

/**
 * Leaves a library as a crash would: the first `done` operations carried out, and the journal
 * holding the whole plan followed by their records.
 */
async function stoppedAfter(t: TestContext, done: number) {
  const lib = await library(t);
  const before = await snapshot(lib.dir);
  const part = { ...lib.plan, operations: lib.plan.operations.slice(0, done) };
  await applyPlan(part, lib.journals);
  const [, ...records] = await linesOf(lib.journal);
  assert.equal(records.pop(), JSON.stringify({ type: "complete" }));
  const write = (lines: string[], tail = "") =>
    fs.writeFile(
      lib.journal,
      [JSON.stringify({ type: "plan", plan: lib.plan }), ...lines].join("\n") + "\n" + tail,
    );
  await write(records);
  return { ...lib, before, records, write };
}

test("a crash between any two journal records is undone to exactly what was there", async (t) => {
  const total = (await library(t)).plan.operations.length;
  const intent = (index: number) => JSON.stringify({ type: "intent", index });
  const cases: [string, (lib: Awaited<ReturnType<typeof stoppedAfter>>, done: number) => Promise<void>][] = [
    ["after an operation was recorded", async () => {}],
    // The operation happened but the process died before saying so.
    ["before an operation was recorded", (lib) => lib.write(lib.records.slice(0, -1))],
    // The next operation was announced and never started.
    ["after the next operation was announced", async (lib, done) => {
      if (done < total) await lib.write([...lib.records, intent(done)]);
    }],
    ["in the middle of writing a record", (lib) => lib.write(lib.records, '{"type":"int')],
  ];
  for (const [when, arrange] of cases)
    for (let done = 1; done <= total; done++) {
      const lib = await stoppedAfter(t, done);
      await arrange(lib, done);
      const where = `${when}, ${done} of ${total} done`;
      assert.equal(await statusOf(lib.journals), "interrupted", where);
      await undoBatch(lib.plan.id, lib.journals);
      assert.deepEqual(await snapshot(lib.dir), lib.before, where);
      assert.equal(await statusOf(lib.journals), "undone", where);
    }
});

test("a crash between linking a file's new name and removing its old one is undone", async (t) => {
  const { plan } = await library(t);
  for (const [index, op] of plan.operations.entries()) {
    if (op.type !== "move") continue;
    const lib = await stoppedAfter(t, index);
    const next = lib.plan.operations[index]!;
    assert.ok(next.type === "move");
    await fs.link(next.source, next.target);
    await lib.write([...lib.records, JSON.stringify({ type: "intent", index })]);
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), lib.before, `operation ${index}`);
  }
});

test("a move announced but never made, with another file at its target, is passed over and undo carries on", async (t) => {
  const { plan } = await library(t);
  for (const [index, op] of plan.operations.entries()) {
    if (op.type !== "move") continue;
    const lib = await stoppedAfter(t, index);
    const next = lib.plan.operations[index]!;
    assert.ok(next.type === "move");
    // Another program put its own file where this move was headed; the move itself never ran.
    await fs.mkdir(path.dirname(next.target), { recursive: true });
    await fs.writeFile(next.target, "someone else's file");
    await lib.write([...lib.records, JSON.stringify({ type: "intent", index })]);
    await undoBatch(lib.plan.id, lib.journals);
    const after = await snapshot(lib.dir);
    const where = `operation ${index}`;
    for (const [name, contents] of Object.entries(lib.before))
      assert.equal(after[name], contents, `${where}: ${name}`);
    assert.equal(await fs.readFile(next.target, "utf8"), "someone else's file", where);
    assert.equal(await statusOf(lib.journals), "undone", where);
  }
});

test("a move that was done is not passed over, even when its old name looks untouched", async (t) => {
  const lib = await library(t);
  await applyPlan(lib.plan, lib.journals);
  const move = lib.plan.operations.find((op) => op.type === "move")!;
  assert.ok(move.type === "move");
  // After the batch, a file just like the original appears at the old name and the renamed
  // one is replaced: the move did happen, so neither is passed over.
  const original = await fs.readFile(move.target);
  await fs.mkdir(path.dirname(move.source), { recursive: true });
  await fs.writeFile(move.source, original);
  await fs.utimes(move.source, move.fingerprint.mtimeMs / 1000, move.fingerprint.mtimeMs / 1000);
  await fs.rm(move.target);
  await fs.writeFile(move.target, "changed");
  await assert.rejects(undoBatch(lib.plan.id, lib.journals), /recovery stopped/);
  assert.equal(await fs.readFile(move.target, "utf8"), "changed");
});

test("the plan record carries the journal format, and a record without one is read as the first", async (t) => {
  const lib = await library(t);
  await applyPlan(lib.plan, lib.journals);
  const [first] = await linesOf(lib.journal);
  // A batch without tags keeps the first format, so builds from before tags can still undo it.
  assert.equal(JSON.parse(first!).version, 1);
  assert.equal(JOURNAL_VERSION, 2);
  // Journals written before the version existed.
  const old = await stoppedAfter(t, 2);
  assert.equal(JSON.parse((await linesOf(old.journal))[0]!).version, undefined);
  await undoBatch(old.plan.id, old.journals);
  assert.deepEqual(await snapshot(old.dir), old.before);
});

test("a record from a newer journal format is refused, not undone", async (t) => {
  const lib = await library(t);
  await applyPlan(lib.plan, lib.journals);
  const after = await snapshot(lib.dir);
  const [first, ...rest] = await linesOf(lib.journal);
  await fs.writeFile(
    lib.journal,
    [JSON.stringify({ ...JSON.parse(first!), version: JOURNAL_VERSION + 1 }), ...rest].join("\n") + "\n",
  );
  await assert.rejects(undoBatch(lib.plan.id, lib.journals), /newer version of Organtic/);
  assert.deepEqual(await snapshot(lib.dir), after);
});

test("an undo that stopped before recording its last step finishes on the next attempt", async (t) => {
  const count = moves((await library(t)).plan);
  for (let call = 1; call < count; call++) {
    const lib = await library(t);
    const before = await snapshot(lib.dir);
    await applyPlan(lib.plan, lib.journals);
    await assert.rejects(undoBatch(lib.plan.id, lib.journals, failingOn(call)), /input\/output error/);
    // The last step was put back, but the process died before saying so.
    const lines = await linesOf(lib.journal);
    assert.match(lines.at(-1)!, /"undo-done"/, `move ${call}`);
    await fs.writeFile(lib.journal, lines.slice(0, -1).join("\n") + "\n");
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
    assert.equal(await statusOf(lib.journals), "undone", `move ${call}`);
  }
});

test("a journal damaged in the middle is reported and left alone", async (t) => {
  const lib = await library(t);
  await applyPlan(lib.plan, lib.journals);
  const after = await snapshot(lib.dir);
  const lines = await linesOf(lib.journal);
  lines[2] = lines[2]!.slice(0, 5);
  await fs.writeFile(lib.journal, lines.join("\n") + "\n");
  assert.equal(await statusOf(lib.journals), "damaged");
  await assert.rejects(undoBatch(lib.plan.id, lib.journals), /Journal is damaged/);
  assert.deepEqual(await snapshot(lib.dir), after);
  assert.equal(await fs.readFile(lib.journal, "utf8"), lines.join("\n") + "\n");
});

/** A season of `count` episodes in one folder, organised with NFO files: longer than one run of announcements. */
async function season(t: TestContext, count: number) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "Severance.S01"));
  const names = Array.from({ length: count }, (_, at) => `Severance.S01/Severance.S01E${String(at + 1).padStart(3, "0")}.mkv`);
  for (const name of names) await fs.writeFile(path.join(dir, name), `bytes of ${name}`);
  const { files } = await scanPaths([dir]);
  const plan = await createPlan(
    files.map((file, at) => ({ file, media: episode(at + 1, `Part ${at + 1}`) })),
    { nfo: true },
  );
  assert.deepEqual(plan.errors, []);
  const journals = path.join(dir, ".journals");
  return { dir, plan, journals, journal: path.join(journals, `${plan.id}.jsonl`) };
}

test("a long batch announces its operations a run at a time and reports its progress", async (t) => {
  const lib = await season(t, 100);
  const total = lib.plan.operations.length;
  assert.ok(total > 128, "the plan spans more than two runs");
  const progress: number[] = [];
  await applyPlan(lib.plan, lib.journals, fs, undefined, (done, of) => {
    assert.equal(of, total);
    progress.push(done);
  });
  // Reported at the start, then after every operation.
  assert.deepEqual(progress, Array.from({ length: total + 1 }, (_, at) => at));
  const records = (await linesOf(lib.journal)).slice(1).map((line) => JSON.parse(line));
  // Each run is announced in full before its first operation is recorded as done.
  for (const [at, record] of records.entries())
    if (record.type === "done") {
      const run = Math.floor(record.index / 64);
      const last = Math.min(run * 64 + 63, total - 1);
      assert.ok(records.slice(0, at).some((r) => r.type === "intent" && r.index === last), `operation ${record.index}`);
      assert.ok(!records.slice(0, at).some((r) => r.type === "intent" && r.index > last), `operation ${record.index}`);
    }
  assert.deepEqual(records.at(-1), { type: "complete" });

  const undone: number[] = [];
  await undoBatch(lib.plan.id, lib.journals, fs, undefined, (done, of) => {
    assert.equal(of, total);
    undone.push(done);
  });
  assert.deepEqual(undone, Array.from({ length: total + 1 }, (_, at) => at));
  assert.equal(await statusOf(lib.journals), "undone");
});

test("a long batch stopped at or around the end of a run shows the rest as not started and is undone exactly", async (t) => {
  const count = moves((await season(t, 100)).plan);
  for (const call of [0, 30, 31, 32, 33, 63, 64, count - 1]) {
    const lib = await season(t, 100);
    const before = await snapshot(lib.dir);
    const controller = new AbortController();
    // The NFO files are written after the last move, so even that stop leaves work undone.
    const ended = await applyPlan(lib.plan, lib.journals, stoppingOn(call, controller), controller.signal);
    assert.equal(ended.stopped, STOPPED, `move ${call}`);
    const [summary] = await history(lib.journals);
    assert.ok(!summary?.outcomes.failed, `move ${call}`);
    assert.ok(summary?.outcomes.pending, `move ${call}`);
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), before, `move ${call}`);
  }
});

test("a crash with a run announced and only part of it recorded is undone exactly", async (t) => {
  const lib = await season(t, 60);
  const before = await snapshot(lib.dir);
  const total = lib.plan.operations.length;
  for (const done of [1, 63, 64, 65, 100, total - 1]) {
    // Carry out the first `done` operations, then leave the journal as a crash would: the whole
    // run announced, and the last few records that had not reached the disk lost.
    const part = { ...lib.plan, operations: lib.plan.operations.slice(0, done) };
    await applyPlan(part, lib.journals);
    const [, ...records] = await linesOf(lib.journal);
    assert.equal(records.pop(), JSON.stringify({ type: "complete" }));
    const runEnd = Math.min(Math.ceil(done / 64) * 64, total);
    const announced = new Set(records.filter((line) => line.includes('"intent"')));
    for (let index = 0; index < runEnd; index++) announced.add(JSON.stringify({ type: "intent", index }));
    const lost = records.filter((line) => line.includes('"done"')).slice(-3);
    const kept = [...announced, ...records.filter((line) => !line.includes('"intent"') && !lost.includes(line))];
    await fs.writeFile(lib.journal, [JSON.stringify({ type: "plan", plan: lib.plan }), ...kept].join("\n") + "\n");
    assert.equal(await statusOf(lib.journals), "interrupted", `${done} done`);
    await undoBatch(lib.plan.id, lib.journals);
    assert.deepEqual(await snapshot(lib.dir), before, `${done} done`);
    await fs.rm(lib.journals, { recursive: true });
  }
});

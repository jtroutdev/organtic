import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPlan } from "../core/plan.ts";
import type { PlanEntry, PlanFs } from "../core/plan.ts";
import { createPlan as planOnDisk, scanPaths } from "../core/files.ts";
import type { Media } from "../core/types.ts";

const media: Media = {
  provider: "tmdb",
  kind: "movie",
  id: 329865,
  title: "Arrival",
  year: 2016,
  overview: "",
};

/** The same folder as a filesystem held in memory, so the planner can be given either. */
function inMemory(tree: Record<string, number>): PlanFs {
  const children = new Map<string, Set<string>>();
  for (const file of Object.keys(tree)) {
    let where = file;
    for (let parent = path.dirname(where); parent !== where; parent = path.dirname(where)) {
      let held = children.get(parent);
      if (!held) children.set(parent, (held = new Set()));
      held.add(path.basename(where));
      where = parent;
    }
  }
  const missing = (where: string) =>
    Object.assign(new Error(`ENOENT: ${where}`), { code: "ENOENT" });
  return {
    readdir: ((dir: string, options?: { withFileTypes: true }) => {
      const held = children.get(dir);
      if (!held) return Promise.reject(missing(dir));
      const names = [...held].sort();
      if (!options?.withFileTypes) return Promise.resolve(names);
      const entries: PlanEntry[] = names.map((name) => ({
        name,
        isDirectory: () => children.has(path.join(dir, name)),
      }));
      return Promise.resolve(entries);
    }) as PlanFs["readdir"],
    lstat: (file: string) => {
      const folder = children.has(file);
      const size = tree[file];
      if (!folder && size === undefined) return Promise.reject(missing(file));
      return Promise.resolve({
        isFile: () => !folder,
        isDirectory: () => folder,
        isSymbolicLink: () => false,
        dev: 1,
        ino: 0,
        size: size ?? 0,
        mtimeMs: 0,
      });
    },
  };
}

test("the same files plan the same way on disk and in memory", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const names = [
    "Arrival.2016.1080p.mkv",
    "Arrival.2016.1080p.en.srt",
    "Arrival.2016.1080p.nfo",
    "poster.jpg",
  ];
  const tree: Record<string, number> = {};
  for (const name of names) {
    const file = path.join(dir, name);
    await fs.writeFile(file, name);
    tree[file] = name.length;
  }
  const { files } = await scanPaths([dir]);
  const selections = files.map((file) => ({ file, media }));
  const options = { subtitles: true, sidecars: true, nfo: true, organize: true };

  const onDisk = await planOnDisk(selections, options);
  const inMem = await createPlan(selections, options, {
    fs: inMemory(tree),
    path,
  });

  // The identifier and the time differ by design; everything the batch would do must not.
  const shape = (plan: typeof onDisk) =>
    plan.operations.map((op) => [op.type, op.target, "source" in op ? op.source : null]);
  assert.deepEqual(shape(inMem), shape(onDisk));
  assert.deepEqual(inMem.errors, onDisk.errors);
  assert.deepEqual(inMem.issues, onDisk.issues);
  assert.deepEqual(
    inMem.previews.map((p) => [p.source, p.target, p.changes.length]),
    onDisk.previews.map((p) => [p.source, p.target, p.changes.length]),
  );
  assert.ok(onDisk.operations.length > 3, "the fixture plans more than a bare rename");
  // The sizes come from the stand-in's own numbers, which is what makes it a stand-in.
  const moved = inMem.operations.find((op) => op.type === "move");
  assert.equal(moved?.fingerprint.size, "Arrival.2016.1080p.mkv".length);
});

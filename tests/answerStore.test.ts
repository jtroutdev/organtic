import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DiskAnswerStore } from "../core/answerStore.ts";

const DAY = 24 * 3600 * 1000;

async function folder(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "organtic-answers-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, "cache", "musicbrainz");
}
const fileOf = (dir: string, key: string) =>
  path.join(dir, `${createHash("sha256").update(key).digest("hex")}.json`);

test("an answer kept is given back under its key while young enough, and nothing else is", async (t) => {
  const dir = await folder(t);
  let now = 1_000_000;
  const store = new DiskAnswerStore({ dir, now: () => now });
  await store.set("https://musicbrainz.org/ws/2/release/a", { title: "Album" });
  assert.deepEqual(await store.get("https://musicbrainz.org/ws/2/release/a", 7 * DAY), { title: "Album" });
  assert.equal(await store.get("https://musicbrainz.org/ws/2/release/b", 7 * DAY), undefined);
  // Older than the age asked for is no answer; the store's own longest age caps any asked for.
  now += 8 * DAY;
  assert.equal(await store.get("https://musicbrainz.org/ws/2/release/a", 7 * DAY), undefined);
  assert.deepEqual(await store.get("https://musicbrainz.org/ws/2/release/a", 30 * DAY), { title: "Album" });
  now += 30 * DAY;
  assert.equal(await store.get("https://musicbrainz.org/ws/2/release/a", 365 * DAY), undefined);
  // The age may depend on the answer.
  assert.deepEqual(await store.get("https://musicbrainz.org/ws/2/release/a", (data) => ((data as { title: string }).title === "Album" ? 365 * DAY : DAY)), undefined);
  now -= 30 * DAY;
  assert.deepEqual(await store.get("https://musicbrainz.org/ws/2/release/a", (data) => ((data as { title: string }).title === "Album" ? 10 * DAY : DAY)), { title: "Album" });
  assert.equal(await store.get("https://musicbrainz.org/ws/2/release/a", () => DAY), undefined);
  // A clock set back is no reason to trust an answer from the future.
  now = 0;
  assert.equal(await store.get("https://musicbrainz.org/ws/2/release/a", 30 * DAY), undefined);
});

test("files are for their owner alone, written whole, and a file that does not fit is no answer", async (t) => {
  const dir = await folder(t);
  const store = new DiskAnswerStore({ dir });
  await store.set("key", { n: 1 });
  await store.set("key", { n: 2 });
  assert.deepEqual(await store.get("key", DAY), { n: 2 });
  assert.deepEqual(await fs.readdir(dir), [path.basename(fileOf(dir, "key"))]);
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700);
    assert.equal((await fs.stat(fileOf(dir, "key"))).mode & 0o777, 0o600);
  }
  // Another key in the file, as a clash of hashes would leave, is not this key's answer.
  await fs.writeFile(fileOf(dir, "other"), JSON.stringify({ version: 1, key: "key", savedAt: Date.now(), data: 1 }));
  assert.equal(await store.get("other", DAY), undefined);
  for (const body of ["", "{", "null", JSON.stringify({ version: 2, key: "other", savedAt: Date.now(), data: 1 }), JSON.stringify({ version: 1, key: "other", data: 1 })]) {
    await fs.writeFile(fileOf(dir, "other"), body);
    assert.equal(await store.get("other", DAY), undefined, body);
  }
});

test("a store that cannot write passes over it", async (t) => {
  const dir = await folder(t);
  await fs.mkdir(path.dirname(dir), { recursive: true });
  // Where the folder should be, a file.
  await fs.writeFile(dir, "not a folder");
  const store = new DiskAnswerStore({ dir });
  await store.set("key", { n: 1 });
  assert.equal(await store.get("key", DAY), undefined);
});

test("writing trims answers past their age, then the oldest past the size, and nothing else", async (t) => {
  const dir = await folder(t);
  let now = 100 * DAY;
  const store = new DiskAnswerStore({ dir, maxAge: 30 * DAY, maxBytes: 700, now: () => now });
  const write = async (key: string, ageDays: number) => {
    await store.set(key, { pad: "x".repeat(150) });
    const at = new Date(now - ageDays * DAY);
    await fs.utimes(fileOf(dir, key), at, at);
  };
  await write("first", 0);
  await write("stale", 40);
  await write("older", 3);
  await write("old", 2);
  await write("new", 1);
  await fs.writeFile(path.join(dir, "notes.txt"), "not the store's");
  await store.trim();
  const left = (await fs.readdir(dir)).sort();
  const name = (key: string) => path.basename(fileOf(dir, key));
  // Each answer is about 200 bytes: past its age goes, then the oldest until 700 bytes or fewer.
  assert.deepEqual(left, [name("first"), name("new"), name("old"), "notes.txt"].sort());
});

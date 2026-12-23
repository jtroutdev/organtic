import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { drawn, words } from "./draw.ts";

// What shows while the app works, and where files are dropped, as docs/COMPONENTS.md gives them.
const SRC = join(import.meta.dirname, "..", "src");
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".vue"))
  .map((file) => ({ file: file.replaceAll("\\", "/"), text: readFileSync(join(SRC, file), "utf8") }));
const holding = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();
type Draw = Awaited<ReturnType<typeof drawn>>;
const [bone, item, change, stats, poster, drop, reading] = (await Promise.all(
  ["SkeletonBlock", "ListItem", "ChangeRow", "SummaryStats", "PosterImage", "DropZone", "ReadingFiles"].map(drawn),
)) as [Draw, Draw, Draw, Draw, Draw, Draw, Draw];
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

test("an outline of every shape is kept from a screen reader", async () => {
  for (const shape of ["line", "image", "block", "button", "pill"])
    assert.match(await bone({ shape }, "Done"), /^<span class="[^"]+" aria-hidden="true">/, shape);
});

test("a row with nothing known yet is outlined by its own component, and cannot be pressed", async () => {
  const row = await item({});
  assert.doesNotMatch(row, /<button|tabindex/);
  assert.match(row, /^<div class="item" aria-hidden="true">/);
  // Its name, its state, and the block its count will be on.
  assert.equal(count(row, /class="line/g), 2);
  assert.equal(count(row, /class="bone coming"/g), 1);
  assert.match(await item({ note: "Ready", current: false }, "Arrival"), /^<button/);
  const plain = await change({});
  assert.equal(count(plain, /class="line/g), 2);
  assert.doesNotMatch(plain, /class="pill|role="listitem"/);
  assert.match(await change({ ends: true }), /class="pill bone"/);
  assert.equal(count(await stats({}), /class="line number"/g), 4);
});

test("a picture on its way shows a picture's sign, and one there is none of shows words", async () => {
  const waiting = await poster({ src: "https://example.test/poster.jpg", placeholder: "FILM" });
  assert.match(waiting, /class="image bone"/);
  assert.match(waiting, /<img[^>]* alt=""/);
  assert.equal(words(waiting), "|");
  assert.match(await poster({ placeholder: "FILM" }), /aria-hidden="true">FILM</);
});

test("only a component with a layout of its own draws outlines, and History's first read", () => {
  assert.deepEqual(holding(/<SkeletonBlock\b/), [
    "components/ChangeRow.vue",
    "components/ListItem.vue",
    "components/MatchCard.vue",
    "components/PosterImage.vue",
    "components/SummaryStats.vue",
    "pages/HistoryPage.vue",
  ]);
});

test("files are dropped in one kind of zone, on Add files and over the other pages", async () => {
  assert.deepEqual(holding(/<DropZone\b/), ["App.vue", "pages/AddPage.vue"]);
  assert.match(await drop({ over: true }, "Drop to add"), /^<div class="drop over">/);
  assert.match(await drop({ still: true }, "Reading files"), /^<div class="drop still">/);
});

test("the bar for files being read counts them and can stop", async () => {
  const bar = await reading({ reading: { files: 214 } });
  assert.match(bar, /role="group" aria-label="Reading files"/);
  assert.equal(words(bar), "|Reading files, 214 found|Stop|");
  assert.match(bar, /aria-label="Stop reading files"/);
});

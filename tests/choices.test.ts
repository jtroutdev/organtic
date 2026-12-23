import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { colour, dark, holds, light, rgb, solidIn } from "./colours.ts";
import type { Rgb } from "./colours.ts";
import { drawn, words } from "./draw.ts";

// Tabs, steps, list views, sets of options and sort headings, as docs/COMPONENTS.md gives them.
const [tab, steps, view, set, sort] = await Promise.all(
  ["NavTab", "WizardSteps", "ViewTab", "SegmentedSet", "SortHeading"].map(drawn),
) as [Draw, Draw, Draw, Draw, Draw];
type Draw = Awaited<ReturnType<typeof drawn>>;

test("a set of options is one named group of radio buttons with one Tab stop, at the one that is on", async () => {
  const props = { label: "Type", options: [["movie", "Film"], ["tv", "TV"], ["anime", "Anime"]], modelValue: "tv" };
  const html = await set(props);
  assert.match(html, /^<div class="seg" role="radiogroup" aria-label="Type">/);
  const buttons = [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
  assert.deepEqual(buttons.map((tag) => /aria-checked="(\w+)"/.exec(tag)?.[1]), ["false", "true", "false"]);
  assert.deepEqual(buttons.map((tag) => /tabindex="(-?\d)"/.exec(tag)?.[1]), ["-1", "0", "-1"]);
  assert.equal(words(html), "|Film|TV|Anime|");
});

test("a tab held by running work does not dim", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "src", "components", "NavTab.vue"), "utf8");
  assert.doesNotMatch(source, /opacity/);
});

test("a set that is held says so and keeps its Tab stop, so focus is not lost while its choice is carried out", async () => {
  const html = await set({ label: "Number as", options: [["tmdb", "TMDB"], ["tvdb", "TVDB"]], modelValue: "tmdb", disabled: true });
  assert.match(html, /role="radiogroup"[^>]* aria-disabled="true"/);
  assert.doesNotMatch(html, / disabled/);
  assert.match(html, /tabindex="0"/);
});

test("a list view gives its count and says whether it is on", async () => {
  const html = await view({ pressed: true, count: 0 }, "Confirmed");
  assert.match(html, /aria-pressed="true"/);
  assert.equal(words(html), "|Confirmed|0|");
  assert.match(await view({ pressed: false, count: 3 }, "Problems"), /aria-pressed="false"/);
});

test("a tab says it is the page on screen, or the view of it, and nothing when it is not", async () => {
  assert.match(await tab({ current: true }, "History"), /aria-current="page"/);
  assert.match(await tab({ current: "view" }, "Summary"), /aria-current="true"/);
  assert.doesNotMatch(await tab({ current: false }, "History"), /aria-current/);
});

const flow = [
  { id: "add", label: "Add files", open: true, count: null, unit: "" },
  { id: "review", label: "Matching", open: true, count: 7, unit: " groups in the queue" },
  { id: "preview", label: "Preview", open: false, count: null, unit: "" },
  { id: null, label: "Done", open: false, count: null, unit: "" },
];
test("only a step that can be gone to is a button, and the one on screen is marked", async () => {
  const html = await steps({ steps: flow, at: 2 });
  assert.equal(html.match(/<button/g)?.length, 1);
  assert.match(html, /<button class="step done"/);
  assert.match(html, /<span class="step at" aria-current="step">/);
  assert.equal(words(html), "|Finished:|Add files|2|Matching|7|groups in the queue|3|Preview|4|Done|");
});

test("from another page the wizard's step is the way back, and a running batch holds them all", async () => {
  const away = await steps({ steps: flow, at: 2, away: true });
  assert.match(away, /<button class="step at back"/);
  assert.match(words(away), /\|Back to\|Matching\|7\|/);
  assert.doesNotMatch(away, /aria-current/);
  assert.doesNotMatch(await steps({ steps: flow, at: 2, away: true, held: true }), /<button/);
});

test("a sort heading says how its column is sorted", async () => {
  assert.match(words(await sort({}, "New name")), /^\|New name\|, not sorted\|$/);
  assert.match(words(await sort({ direction: "asc" }, "New name")), /sorted ascending/);
  assert.match(words(await sort({ direction: "desc" }, "New name")), /sorted descending/);
});

test("list views sit in a named group, and a set offers no more than three options", () => {
  const pages = join(import.meta.dirname, "..", "src", "pages");
  let groups = 0;
  for (const file of readdirSync(pages)) {
    const page = readFileSync(join(pages, file), "utf8");
    for (const { index } of page.matchAll(/<ViewTab\b/g)) {
      const group = page.lastIndexOf('class="views"', index);
      assert.ok(group >= 0, `${file}: a list view outside its group`);
      assert.match(page.slice(group, page.indexOf(">", group)), /role="group" aria-label="[^"]+"/, `${file}: list views with no name`);
      groups++;
    }
    for (const [, name] of page.matchAll(/<SegmentedSet\b[^>]*?:options="(\w+)"/g)) {
      const list = new RegExp(`const ${name}\\b[^=]*=\\s*(?:computed[^(]*\\([^[]*)?\\[([\\s\\S]*?)\\n?\\](?: as const)?[;)]`).exec(page)?.[1];
      assert.ok(list, `${file}: the options ${name} were not found`);
      const count = list.match(/\[\s*"/g)?.length ?? 0;
      assert.ok(count >= 2 && count <= 3, `${file}: ${name} has ${count} options`);
    }
  }
  assert.ok(groups >= 4);
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`tabs, steps, views, sets and sort headings hold their contrast in ${name}`, () => {
    const solid = solidIn(theme);
    const under = (role: string, surface: string) => {
      const { lch, alpha } = colour(theme, `--color-${role}`);
      const top = rgb(lch);
      return solid(surface).map((v, i) => v + (top[i]! - v) * alpha) as Rgb;
    };
    for (const surface of ["surface-app", "surface-collection", "surface-item"]) {
      holds(`text-supporting on ${surface}`, solid("text-supporting"), solid(surface), 4.5);
      for (const tint of ["tint-choice", "tint-action"])
        holds(`text-main on ${tint} over ${surface}`, solid("text-main"), under(tint, surface), 4.5);
      for (const edge of ["here-edge", "focus", "outline-control"]) holds(`${edge} on ${surface}`, solid(edge), solid(surface), 3);
    }
    holds("text-main on here", solid("text-main"), solid("here"), 4.5);
    holds("text-quiet on surface-app", solid("text-quiet"), solid("surface-app"), 4.5);
    holds("text-quiet on surface-item", solid("text-quiet"), solid("surface-item"), 4.5);
    holds("on-action on action", solid("on-action"), solid("action"), 4.5);
    holds("on-success on success", solid("on-success"), solid("success"), 4.5);
  });

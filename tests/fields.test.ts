import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { h } from "vue";
import { colour, dark, holds, light, rgb, solidIn } from "./colours.ts";
import type { Rgb } from "./colours.ts";
import { trackNumberErrors } from "../core/music.ts";
import { episodeNumberErrors } from "../core/parse.ts";
import { typed, unreadable } from "../src/typed.ts";
import { drawn, words } from "./draw.ts";

// Text inputs, drop-downs, tick boxes and the names around them, as docs/COMPONENTS.md gives them.
type Draw = Awaited<ReturnType<typeof drawn>>;
const [input, select, field, tick, option] = await Promise.all(
  ["TextInput", "SelectInput", "FormField", "TickBox", "CheckOption"].map(drawn),
) as [Draw, Draw, Draw, Draw, Draw];
const src = join(import.meta.dirname, "..", "src");
const read = (...path: string[]) => readFileSync(join(src, ...path), "utf8");

test("a text input is never spell-checked, and says when what it holds cannot be used", async () => {
  const plain = await input({ modelValue: "Dune" });
  assert.match(plain, /spellcheck="false"/);
  assert.doesNotMatch(plain, /aria-invalid/);
  assert.match(await input({ modelValue: "", invalid: true }), /aria-invalid="true"/);
});

test("a number keeps its up and down arrows", () => {
  assert.doesNotMatch(read("components", "input.css") + read("components", "TextInput.vue"), /textfield|spin-button/);
});

test("what is not a number is refused, and is not taken for an empty field", async () => {
  assert.equal(typed(""), null);
  assert.equal(typed(" "), null);
  assert.equal(typed(7), 7);
  assert.equal(typed("007"), 7);
  for (const value of [Number.NaN, -1, 1.5, "-", "1e3", "two"]) assert.ok(Number.isNaN(typed(value)), String(value));
  // The browser calls a lone "-" empty, and says only here that it is not.
  assert.equal(unreadable({ validity: { badInput: true } }), true);
  assert.equal(unreadable({ validity: { badInput: false } }), false);
  const none = typed(Number.NaN);
  assert.match(episodeNumberErrors({ season: none, episode: 1 }).season, /leave it empty/);
  assert.notEqual(episodeNumberErrors({ episode: 1, episodeEnd: none }).episodeEnd, "");
  assert.match(trackNumberErrors({ disc: none, track: 1 }).disc, /leave it empty/);
  // The field never shows NaN in place of what was typed.
  assert.doesNotMatch(await input({ modelValue: Number.NaN, type: "number" }), /NaN/);
});

test("a field or a tick box that is held says so and stays focusable", async () => {
  for (const [name, html] of [
    ["drop-down", await select({ modelValue: "a", disabled: true }, "")],
    ["tick box", await tick({ checked: true, disabled: true })],
    ["blocked tick box", await tick({ blocked: true })],
  ] as const) {
    assert.match(html, /aria-disabled="true"/, name);
    assert.doesNotMatch(html, / disabled/, name);
  }
  for (const html of [await select({ modelValue: "a" }, ""), await tick({ checked: true })])
    assert.doesNotMatch(html, /disabled/);
});

test("only a tick box that waits for another option dims", async () => {
  assert.doesNotMatch(read("components", "input.css") + read("components", "SelectInput.vue"), /opacity:(?!1[;}])/);
  assert.deepEqual(read("components", "TickBox.vue").match(/[^\n}]*\{[^}]*opacity[^}]*\}/g), [
    "input.blocked{opacity:var(--opacity-disabled);cursor:not-allowed}",
  ]);
  assert.match(await option({ label: "A", note: "Needs B on", checked: false, blocked: true }), /class="blocked"/);
  assert.doesNotMatch(await option({ label: "A", note: "Says what it does", checked: false, disabled: true }), /blocked/);
});

const slots = { default: (given: never) => h("input", given), note: () => "Example: Dune" };
test("a form field names its control, and links the one line under it", async () => {
  const html = await field({ label: "Films template", id: "films" }, slots);
  assert.match(html, /<label class="fieldname" for="films">Films template<\/label>/);
  assert.match(html, /<input id="films" aria-describedby="films-note">/);
  assert.match(html, /<div id="films-note" class="under" aria-live="polite">/);
  assert.equal(words(html), "|Films template|Example: Dune|");
  assert.doesNotMatch(await field({ label: "Titles in", id: "in" }, { default: slots.default }), /describedby|note/);
});

test("what is wrong takes the place of the note, and is read out once", async () => {
  const noted = await field({ label: "Films template", id: "films", error: "Unknown placeholder" }, slots);
  assert.equal(words(noted), "|Films template|Unknown placeholder|");
  assert.doesNotMatch(noted, /role="alert"/);
  const bare = await field({ label: "TVDB API key", id: "key", error: "Rejected" }, { default: slots.default });
  assert.match(bare, /role="alert"/);
  assert.doesNotMatch(bare, /aria-live/);
});

test("every field and tick box in the app has a name that does not go when it is filled in", () => {
  let found = 0;
  for (const folder of ["pages", "components"])
    for (const file of readdirSync(join(src, folder)).filter((name) => name.endsWith(".vue"))) {
      const template = /<template>[\s\S]*<\/template>/.exec(read(folder, file))?.[0] ?? "";
      for (const { 0: tag, index } of template.matchAll(/<(?:TextInput|SelectInput|TickBox)\b(?:"[^"]*"|[^">])*>/g)) {
        const before = template.slice(0, index);
        const inLabel = before.lastIndexOf("<label") > before.lastIndexOf("</label");
        const inField = tag.includes('v-bind="field"') && before.lastIndexOf("<FormField") > before.lastIndexOf("</FormField");
        assert.ok(inLabel || inField || /aria-label=/.test(tag), `${file}: ${tag.replace(/\s+/g, " ").slice(0, 80)} has no name`);
        found++;
      }
    }
  assert.ok(found >= 20, `${found} found`);
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`fields and tick boxes hold their contrast in ${name}`, () => {
    const solid = solidIn(theme);
    const { lch, alpha } = colour(theme, "--color-tint-choice");
    const tinted = solid("surface-popup").map((v, i) => v + (rgb(lch)[i]! - v) * alpha) as Rgb;
    holds("typed text", solid("text-main"), solid("surface-control"), 4.5);
    holds("hint", solid("text-quiet"), solid("surface-control"), 4.5);
    holds("choice under the pointer", solid("text-main"), tinted, 4.5);
    holds("choice in use", solid("text-main"), solid("here"), 4.5);
    holds("tick in its box", solid("on-action"), solid("action"), 4.5);
    for (const surface of ["surface-collection", "surface-item", "surface-popup"]) {
      for (const role of ["text-supporting", "text-error"]) holds(`${role} on ${surface}`, solid(role), solid(surface), 4.5);
      for (const edge of ["outline-control", "outline-action", "text-error", "here-edge", "focus"])
        holds(`${edge} on ${surface}`, solid(edge), solid(surface), 3);
    }
    holds("ticked box on the selected row", solid("here-edge"), solid("here"), 3);
    holds("empty box on the selected row", solid("outline-control-strong"), solid("here"), 3);
    // A problem row's form stands on the warning fill.
    holds("field name on a problem row", solid("text-supporting"), solid("warning"), 4.5);
    holds("field edge on a problem row", solid("outline-control-strong"), solid("warning"), 3);
    holds("ticked box on a problem row", solid("here-edge"), solid("warning"), 3);
    holds("error edge on a problem row", solid("text-error"), solid("warning"), 3);
  });

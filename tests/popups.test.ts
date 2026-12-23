import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "vue/compiler-sfc";
import { drawn, words } from "./draw.ts";

// What opens over the page: dialogs, the Options menu and tooltips, as docs/COMPONENTS.md gives them.
const ROOT = join(import.meta.dirname, "..");
const files = (folder: string) =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(vue|ts)$/.test(file))
    .map((file) => ({ file: file.replaceAll("\\", "/"), text: readFileSync(join(ROOT, folder, file), "utf8") }));
const holding = (folder: string, pattern: RegExp) => files(folder).filter(({ text }) => pattern.test(text)).map(({ file }) => file);
type Draw = Awaited<ReturnType<typeof drawn>>;
const [dialog, merge, menu] = (await Promise.all(["AppDialog", "MergeDialog", "OptionsMenu"].map(drawn))) as [Draw, Draw, Draw];

test("one component draws every dialog, one the menu, and one place asks in a system pop-up", () => {
  assert.deepEqual(holding("src", /<dialog\b/), ["components/AppDialog.vue"]);
  assert.deepEqual(holding("src", /^\s*<\w+[^>]*\spopover\b/m), ["components/OptionsMenu.vue"]);
  assert.deepEqual(holding("desktop", /showMessageBox\(/), ["main.ts"]);
  assert.deepEqual(holding("src", /window\.(confirm|alert|prompt)\(|(?<![.\w])(alert|prompt)\(/), []);
});

test("a dialog is named by its heading, closes on a press outside, and holds its buttons last", async () => {
  const slots = { title: () => "Merge", default: () => "Words", actions: () => "Buttons" };
  for (const reading of [false, true]) {
    const html = await dialog({ reading }, slots as never);
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    assert.ok(id && html.includes(`<h2 id="${id}"`), html);
    assert.match(html, /closedby="any"/);
    assert.equal(words(html), "|Merge|Words|Buttons|");
    assert.match(html, /<form class="row" method="dialog">/);
    // Closed, what there is to read is no stop for the keyboard; it takes focus only as it opens.
    assert.doesNotMatch(html, /tabindex/);
    assert.equal(/<div class="body" autofocus/.test(html), reading);
  }
});

test("a dialog's buttons are the one that closes it, then at most one primary, and it is last", () => {
  type Prop = { type: number; name: string; value?: { content: string }; arg?: { content: string }; exp?: { content: string } };
  type Node = { type: number; tag?: string; children?: Node[]; props?: Prop[] };
  const inside = (node: Node): Node[] => (node.children ?? []).filter((child) => child.type === 1).flatMap((child) => [child, ...inside(child)]);
  const slot = (node: Node) => node.props?.find((prop) => prop.name === "slot")?.arg?.content;
  const value = (node: Node, name: string) =>
    node.props?.find((prop) => (prop.type === 6 && prop.name === name) || prop.arg?.content === name);
  let seen = 0;
  for (const { file, text } of files("src").filter((item) => item.file.endsWith(".vue"))) {
    const ast = parse(text).descriptor.template?.ast as unknown as Node | undefined;
    for (const node of ast ? inside(ast).filter((item) => item.tag === "AppDialog") : []) {
      seen++;
      const given = (node.children ?? []).filter((child) => child.tag === "template");
      assert.ok(given.some((child) => slot(child) === "title"), file);
      const buttons = inside(given.find((child) => slot(child) === "actions")!).filter((item) => item.tag === "ActionButton");
      assert.equal(value(buttons[0]!, "type")?.value?.content, "submit", `${file}: the first closes it`);
      assert.ok(buttons.length <= 2, file);
      for (const later of buttons.slice(1)) assert.equal(value(later, "variant")?.value?.content, "primary", file);
    }
  }
  assert.equal(seen, 3, "the dialogs were not read from the templates");
});

test("a merge waits for a group to be chosen, and does not list the words that say so", async () => {
  const group = (key: string, title: string) => ({ key, kind: "movie", parsedTitle: title, candidates: [], chosen: null, files: [] });
  const options = [group("a", "Arrival"), group("b", "Dune")];
  const waiting = await merge({ title: "Merge Solaris", options, modelValue: "" });
  assert.match(waiting, /<option value="" hidden>Choose a group<\/option>/);
  assert.match(waiting, /<button class="btn primary"[^>]*aria-disabled="true"/);
  const ready = await merge({ title: "Merge Solaris", options, modelValue: "b" });
  assert.doesNotMatch(ready, /Choose a group/);
  assert.doesNotMatch(ready, /aria-disabled/);
  // A group that left the queue while the dialog was open is no choice any more.
  assert.match(await merge({ title: "Merge Solaris", options, modelValue: "gone" }), /aria-disabled="true"/);
});

test("the menu belongs to its button, and each option's note is read out with it", async () => {
  const options = [{ key: "nfo", label: "Write NFO files", note: "Read by Kodi", checked: true }, { key: "tags", label: "Write tags", note: "In place", checked: false }];
  const html = await menu({ id: "options", label: "Options", options });
  assert.match(html, /<button[^>]*popovertarget="options"/);
  assert.match(html, /<div id="options"[^>]*role="group" aria-label="Options"/);
  assert.match(words(html), /Options\|1\|turned on/);
  assert.match(words(html), /Write NFO files\|\. Read by Kodi/);
});

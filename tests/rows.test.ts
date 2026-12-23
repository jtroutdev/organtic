import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "vue/compiler-sfc";
import { dark, holds, light, solidIn } from "./colours.ts";
import { drawn, words } from "./draw.ts";

// The rules for rows, as docs/COMPONENTS.md gives them.
const SRC = join(import.meta.dirname, "..", "src");
type Prop = { type: number; name: string; value?: { content: string }; arg?: { content: string } };
type Node = { type: number; tag?: string; content?: unknown; children?: Node[]; props?: Prop[]; loc: { start: { line: number } } };
const all = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".vue"))
  .flatMap((file) => {
    const found: { at: string; node: Node; above: Node[] }[] = [];
    const walk = (node: Node, above: Node[]) => {
      found.push({ at: `${file}:${node.loc.start.line}`, node, above });
      for (const child of node.children ?? []) if (typeof child === "object") walk(child, [...above, node]);
    };
    const ast = parse(readFileSync(join(SRC, file), "utf8")).descriptor.template?.ast;
    if (ast) walk(ast as unknown as Node, []);
    return found;
  });
const has = (node: Node, name: string) => (node.props ?? []).some((prop) => prop.name === name || prop.arg?.content === name);
const isList = (node: Node) =>
  node.tag === "AsideList" || (node.props ?? []).some((prop) => prop.name === "role" && prop.value?.content === "list");

test("every row sits in a list, and only headings and rows still loading do not", () => {
  for (const [tag, least] of [["FileRow", 4], ["ChangeRow", 5], ["NameRow", 5]] as const) {
    const rows = all.filter(({ node }) => node.tag === tag);
    assert.ok(rows.length >= least, `${tag} was not read from the templates`);
    for (const { at, node, above } of rows) {
      const bound = (node.props ?? []).some((prop) => prop.name === "bind" && !prop.arg);
      const loading = tag === "ChangeRow" && !has(node, "after") && !bound;
      assert.equal(above.some(isList), !has(node, "heading") && !loading, `${at} ${tag}`);
    }
  }
});

test("a change reads as its old name, what becomes of it, and its new one", async () => {
  const draw = await drawn("ChangeRow");
  const read = async (props: Record<string, unknown>) => words(await draw(props)).replace(/^\||\|$/g, "");
  assert.equal(await read({ before: "old.mkv", after: "New.mkv" }), "old.mkv|becomes|New.mkv");
  assert.equal(await read({ what: "new folder", after: "Season 01/", folder: true }), "new folder|:|Season 01/");
  assert.equal(await read({ before: "old/", gone: "removed empty folder" }), "old/|,|removed empty folder");
  assert.equal(
    await read({ before: "a.mkv", after: "B.mkv", outcome: ["bad", "Failed"], reason: "The disk is full." }),
    "a.mkv|becomes|B.mkv|Failed|The disk is full.",
  );
});

test("a change is a row of its list, its heading is not, and one on its way is an outline", async () => {
  const draw = await drawn("ChangeRow");
  assert.match(await draw({ before: "a", after: "b" }), /role="listitem"/);
  const heading = await draw({ heading: true }, { before: () => "Old name", after: () => "New name" });
  assert.doesNotMatch(heading, /listitem/);
  assert.ok(heading.indexOf("Old name") < heading.indexOf("New name"));
  const loading = await draw({});
  assert.doesNotMatch(loading, /listitem|becomes/);
  // With nothing at the end of its row, the new name has the room.
  assert.doesNotMatch(await draw({ before: "a", after: "b" }), /class="end"/);
});

test("a path leaves out the folder said above it, and never cuts its ending", async () => {
  const draw = await drawn("FilePath");
  const parts = async (props: Record<string, unknown>) => words(await draw(props)).replace(/^\||\|$/g, "");
  assert.equal(await parts({ path: "Show/S01/a.en.srt", within: "Show/" }), "S01/|a|.en.srt");
  assert.equal(await parts({ path: "Other/a.mkv", within: "Show/" }), "Other/|a|.mkv", "a folder it is not in stays");
  assert.match(await draw({ path: "a.mkv" }), /class="end">\.mkv</);
});

test("a folder is said above a column only when there is one", async () => {
  const draw = await drawn("InFolder");
  assert.equal(words(await draw({ folder: "" })), "");
  assert.match(words(await draw({ folder: "Show/" })), /in\s*\|Show\/\|/);
});

test("a file left alone gives its name, why, and the one thing to do about it", async () => {
  const draw = await drawn("NameRow");
  const row = await draw({ name: "a-sample.mkv", reason: "Sample" }, "Include");
  assert.match(row, /role="listitem"/);
  assert.equal(words(row), "|a-sample.mkv|Sample|Include|");
  assert.equal(words(await draw({ name: "old/" })), "|old/|");
});

test("lists side by side open one at a time, and each is named", async () => {
  const draw = await drawn("AsideList");
  const html = await draw({ label: "2 items could not be read", tone: "warn" }, "rows");
  assert.match(html, /<details name="aside">/);
  assert.match(html, /role="list" aria-label="2 items could not be read"/);
});

test("a list item gives an album's artist before its state", async () => {
  const draw = await drawn("ListItem");
  assert.match(words(await draw({ current: false, note: "Ready", by: "Radiohead" }, "OK Computer")), /OK Computer\|Radiohead\|·\|Ready/);
  assert.doesNotMatch(words(await draw({ current: false, note: "Ready" }, "Severance")), /·/);
});

test("the interface has no arrow characters", () => {
  for (const { at, node } of all) if (node.type === 2) assert.doesNotMatch(String(node.content), /[←-⇿➔-➾]/, at);
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`every row holds its contrast in ${name}`, () => {
    const solid = solidIn(theme);
    for (const surface of ["surface-item", "surface-collection", "here"])
      for (const text of ["text-main", "text-supporting", "text-warning", "text-error"])
        holds(`${text} on ${surface}`, solid(text), solid(surface), 4.5);
    // A kind of change, a column's heading and a change still to come.
    holds("text-quiet on surface-item", solid("text-quiet"), solid("surface-item"), 4.5);
    // The problem being worked on.
    for (const text of ["text-main", "text-supporting", "on-warning"]) holds(`${text} on warning`, solid(text), solid("warning"), 4.5);
  });

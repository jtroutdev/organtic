import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "vue/compiler-sfc";
import { drawn, words } from "./draw.ts";

// The rules for areas and bars, as docs/COMPONENTS.md gives them.
const SRC = join(import.meta.dirname, "..", "src");
type Prop = { type: number; name: string; value?: { content: string }; arg?: { content: string } };
type Node = { type: number; tag?: string; children?: Node[]; props?: Prop[]; loc: { start: { line: number } } };
const pages = readdirSync(join(SRC, "pages")).map((file) => ({
  file,
  ast: parse(readFileSync(join(SRC, "pages", file), "utf8")).descriptor.template!.ast as unknown as Node,
}));
const elements = (node: Node) => (node.children ?? []).filter((child) => child.type === 1);
const within = (node: Node): Node[] => elements(node).flatMap((child) => [child, ...within(child)]);
const slotOf = (node: Node) => (node.tag === "template" ? (node.props ?? []).find((prop) => prop.name === "slot")?.arg?.content : undefined);
const value = (node: Node, name: string) => (node.props ?? []).find((prop) => prop.type === 6 && prop.name === name)?.value?.content;
/** The components a slot can hold, through any `v-if` around them. */
const held = (node: Node): Node[] => elements(node).flatMap((child) => (child.tag === "template" && !slotOf(child) ? held(child) : [child]));
const uses = (tag: string) => pages.flatMap(({ file, ast }) => within(ast).filter((node) => node.tag === tag).map((node) => ({ at: `${file}:${node.loc.start.line}`, node })));
const slots = (node: Node) => new Map(elements(node).flatMap((child) => (slotOf(child) ? [[slotOf(child)!, child] as const] : [])));

test("every split names its list over it, or has a bar that does, and opens its pane with an item header", () => {
  const splits = uses("SplitView");
  assert.ok(splits.length >= 4, "the splits were not read from the templates");
  for (const { at, node } of splits) {
    const given = slots(node);
    assert.ok(given.has("head") || given.has("bar"), at);
    if (given.has("head")) assert.deepEqual(held(given.get("head")!).map((item) => item.tag), ["ListHeader"], at);
    if (given.has("bar")) assert.deepEqual(held(given.get("bar")!).map((item) => item.tag), ["PaneBar"], at);
    const top = held(given.get("item")!);
    assert.ok(top.length > 0 && top.every((item) => item.tag === "ItemHeader"), at);
    for (const bar of ["float", "over"])
      if (given.has(bar)) assert.ok(held(given.get(bar)!).every((item) => ["FloatingBar", "LookupProgress", "ReadingFiles"].includes(item.tag!)), `${at} ${bar}`);
  }
});

test("a pane holds sections and nothing else", () => {
  for (const { at, node } of uses("SplitView")) {
    const inside = held(node).filter((item) => !slotOf(item));
    assert.ok(inside.length > 0, at);
    assert.deepEqual([...new Set(inside.map((item) => item.tag))], ["PaneSection"], at);
  }
});

test("a page that is one area has an item header, unless one target fills it", () => {
  for (const { at, node } of uses("PageArea")) {
    const fills = (node.props ?? []).some((prop) => prop.name === "fill");
    const head = slots(node).get("head");
    assert.equal(!!head, !fills, at);
    if (head) assert.deepEqual(held(head).map((item) => item.tag), ["ItemHeader"], at);
  }
});

test("a section of rows holds a list, and only one does", () => {
  for (const { at, node } of uses("PaneSection"))
    assert.equal(within(node).some((item) => value(item, "class")?.split(" ").includes("scroll")), value(node, "kind") === "rows", at);
});

test("every page has one heading of the first level at a time", async () => {
  const draw = await drawn("ListHeader");
  assert.match(await draw({ name: "History" }), /<h1 class="heading" tabindex="-1">History<\/h1>/);
  assert.match(await draw({ name: "Queue", as: "h2" }), /<h2 class="heading">Queue<\/h2>/);
  assert.match(await (await drawn("PaneBar"))({ name: "Changes" }), /<h1 class="heading" tabindex="-1">Changes<\/h1>/);
});

test("a header reads as its name, what can be done, then the line about it, and draws no empty part", async () => {
  const item = await drawn("ItemHeader");
  assert.equal(words(await item({}, { default: () => "Severance", action: () => "Confirm", more: () => "Exact title." })), "|Severance|Confirm|Exact title.|");
  assert.doesNotMatch(await item({}, "Severance"), /actions|more/);
  const list = await drawn("ListHeader");
  assert.equal(words(await list({ name: "Queue", as: "h2" }, { default: () => "Files", views: () => "All" })), "|Queue|Files|All|");
  assert.doesNotMatch(await list({ name: "Settings" }), /row|views/);
});

test("a section gives its heading, what stands beside it, and its note, in that order", async () => {
  const draw = await drawn("PaneSection");
  const html = await draw({ heading: "TVmaze" }, { beside: () => "Set", note: () => "TV shows only.", default: () => "field" });
  assert.equal(words(html), "|TVmaze|Set|TV shows only.|field|");
  assert.match(html, /<h3>TVmaze<\/h3>/);
  assert.doesNotMatch(await draw({ kind: "tools" }, "search"), /<h3|<p/);
});

test("a floating bar is a named group, and a form when it holds a field", async () => {
  const draw = await drawn("FloatingBar");
  assert.match(await draw({ label: "Suggested matches" }, "5 suggested"), /^<div class="floating" role="group" aria-label="Suggested matches">/);
  assert.match(await draw({ label: "Move the selected files", as: "form" }, "1 selected"), /^<form class="floating" role="group" aria-label="Move the selected files">/);
  for (const { at, node } of uses("FloatingBar"))
    assert.equal(within(node).some((item) => /^(SelectInput|TextInput)$/.test(item.tag!)), value(node, "as") === "form", at);
});

test("every bar has the same room above and below its controls, so that the lines meet", () => {
  for (const bar of ["ListHeader", "ItemHeader", "PaneBar", "StepFooter"]) {
    const css = readFileSync(join(SRC, "components", `${bar}.vue`), "utf8");
    assert.match(css, /padding:var\(--space-nested\) var\(--space-surface\)/, bar);
  }
  for (const bar of ["ListHeader", "ItemHeader"])
    assert.match(readFileSync(join(SRC, "components", `${bar}.vue`), "utf8"), /min-height:var\(--size-control\)/, bar);
});

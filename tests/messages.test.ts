import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "vue/compiler-sfc";
import { byPerson, STOPPED, STOPPED_BEFORE, UNDO_STOPPED } from "../core/batch.ts";
import { dark, holds, light, solidIn } from "./colours.ts";

// The rules for messages and status, as docs/COMPONENTS.md gives them.
const SRC = join(import.meta.dirname, "..", "src");
type Prop = { type: number; name: string; value?: { content: string }; arg?: { content: string }; exp?: { content: string } };
type Node = { type: number; tag?: string; content?: unknown; children?: Node[]; props?: Prop[]; loc: { start: { line: number } } };

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".vue"));
const all = files.flatMap((file) => {
  const found: { at: string; node: Node }[] = [];
  const walk = (node: Node) => {
    found.push({ at: `${file}:${node.loc.start.line}`, node });
    for (const child of node.children ?? []) if (typeof child === "object") walk(child);
  };
  const ast = parse(readFileSync(join(SRC, file), "utf8")).descriptor.template?.ast;
  if (ast) walk(ast as unknown as Node);
  return found;
});
const named = (tag: string) => all.filter(({ node }) => node.tag === tag);
const inside = (node: Node): Node[] => (node.children ?? []).flatMap((child) => [child, ...inside(child)]);
const has = (node: Node, name: string) => (node.props ?? []).some((prop) => prop.name === name || prop.arg?.content === name);

test("every message, label and line of status says its tone", () => {
  for (const [tag, least] of [["NoticeBanner", 8], ["StatusPill", 5], ["StatusText", 10]] as const) {
    assert.ok(named(tag).length >= least, `${tag} was not read from the templates`);
    for (const { at, node } of named(tag)) assert.ok(has(node, "tone"), `${at} ${tag} has no tone`);
  }
});

test("a message has at most one button, and never the primary", () => {
  for (const { at, node } of named("NoticeBanner")) {
    const buttons = inside(node).filter((child) => child.tag === "ActionButton");
    assert.ok(buttons.length <= 1, `${at} has ${buttons.length} buttons`);
    for (const button of buttons) assert.ok(!has(button, "variant"), `${at} has a button that is not the default`);
  }
});

test("a label is one to three words", () => {
  for (const { at, node } of named("StatusPill"))
    for (const child of inside(node))
      if (child.type === 2) assert.ok(String(child.content).trim().split(/\s+/).length <= 3, `${at} is too long`);
});

test("the interface says changes, not operations", () => {
  for (const { at, node } of all) if (node.type === 2) assert.doesNotMatch(String(node.content), /\boperations?\b/i, at);
});

test("what a person stopped is told apart from what failed", () => {
  for (const message of [STOPPED, STOPPED_BEFORE, UNDO_STOPPED]) assert.ok(byPerson(message), message);
  for (const message of [undefined, "", "The disk is full: /m/You stopped the batch.mkv"]) assert.ok(!byPerson(message), message);
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`every status holds its contrast in ${name}`, () => {
    const solid = solidIn(theme);
    for (const fill of ["success", "warning", "error", "waiting"]) holds(`words on ${fill}`, solid(`on-${fill}`), solid(fill), 4.5);
    for (const text of ["text-warning", "text-error", "text-supporting"])
      for (const surface of ["surface-item", "surface-collection", "surface-popup", "here"])
        holds(`${text} on ${surface}`, solid(text), solid(surface), 4.5);
    // The progress bar, on the floating bar and on the rule of a page's band.
    for (const under of ["surface-control", "outline-area"]) holds(`progress on ${under}`, solid("progress"), solid(under), 3);
    // Dismiss and Restore on the grey message take the focus ring's step for their edge.
    holds("a grey message's button under the pointer", solid("focus"), solid("waiting"), 3);
  });

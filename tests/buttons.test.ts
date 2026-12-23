import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "vue/compiler-sfc";
import { colour, dark, holds, light, rgb, solidIn } from "./colours.ts";
import type { Rgb } from "./colours.ts";

// The button's rules, as docs/COMPONENTS.md gives them, read from the templates and the tokens.
const SRC = join(import.meta.dirname, "..", "src");
type Node = {
  type: number;
  tag?: string;
  content?: unknown;
  children?: Node[];
  props?: {
    type: number;
    name: string;
    value?: { content: string };
    arg?: { content: string };
    exp?: { content: string };
  }[];
  loc: { source: string; start: { line: number } };
};
type Button = { at: string; props: Record<string, string>; label: string; within: string[] };

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".vue"));
const words = (node: Node): string =>
  (node.children ?? [])
    // An element's or a line's own text; what is bound is left out.
    .map((child) => (child.type === 2 ? String(child.content) : child.type === 1 ? words(child) : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
const buttons: Button[] = files.flatMap((file) => {
  const found: Button[] = [];
  const walk = (node: Node, within: string[]) => {
    if (node.tag === "ActionButton") {
      const props: Record<string, string> = {};
      for (const prop of node.props ?? [])
        if (prop.type === 6) props[prop.name] = prop.value?.content ?? "";
        else if (prop.name === "bind" && prop.arg) props[prop.arg.content] = prop.exp?.content ?? "";
      found.push({ at: `${file}:${node.loc.start.line} "${words(node)}"`, props, label: words(node), within });
    }
    for (const child of node.children ?? []) walk(child, node.tag ? [...within, node.tag] : within);
  };
  const ast = parse(readFileSync(join(SRC, file), "utf8")).descriptor.template?.ast;
  if (ast) walk(ast as unknown as Node, []);
  return found;
});

test("a button is given only the properties it has", () => {
  assert.ok(buttons.length > 50, "the templates were not read");
  for (const { at, props } of buttons)
    for (const old of ["busy", "unavailable", "current"]) assert.ok(!(old in props), `${at} is given ${old}`);
});

test("a button that removes is red, and never the primary", () => {
  for (const { at, props, label } of buttons) {
    if (/^(Remove|Clear queue)\b/.test(label)) assert.ok("removes" in props, `${at} is not marked as removing`);
    if ("removes" in props) assert.notEqual(props.variant, "primary", `${at} removes and is a primary`);
  }
});

test("a button in a row is small, and a small one is never the primary", () => {
  for (const { at, props, within } of buttons) {
    if (within.some((tag) => ["FileRow", "ChangeRow", "NameRow"].includes(tag))) assert.equal(props.size, "small", at);
    if (props.size === "small") assert.notEqual(props.variant, "primary", at);
  }
});

test("a button's spoken name holds the words on it", () => {
  for (const { at, props, label } of buttons)
    if (props["aria-label"] && label)
      assert.ok(props["aria-label"].toLowerCase().includes(label.toLowerCase()), `${at} is called "${props["aria-label"]}"`);
});

test("a plus stands for the word Add", () => {
  for (const { at, props } of buttons) if (props.icon) assert.match(props["aria-label"] ?? "", /^Add /, at);
});

for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`every button holds its contrast in ${name}, at rest, hovered, pressed and focused`, () => {
    const solid = solidIn(theme);
    const tinted = (surface: string, tint: string) => {
      const { lch, alpha } = colour(theme, `--color-${tint}`);
      const under = solid(surface);
      return rgb(lch).map((v, at) => v * alpha + under[at]! * (1 - alpha)) as Rgb;
    };
    for (const fill of ["action", "action-hover", "action-pressed"]) holds(fill, solid("on-action"), solid(fill), 4.5);

    const plain = ["surface-item", "surface-collection", "surface-app", "surface-popup", "surface-control"];
    for (const surface of [...plain, "waiting", "warning", "error", "here"]) {
      const onFill = !plain.includes(surface);
      const own = ["error", "warning"].includes(surface) ? [`tint-on-${surface}`, `on-${surface}`, `on-${surface}`] : ["tint-action", "outline-action", "focus"];
      const looks = [["text-main", onFill ? "outline-control-strong" : "outline-control", ...own], ["text-supporting", "", ...own]];
      // An episode code that is wrong is a button in the warning colour, off the fill.
      if (surface === "surface-item") looks.push(["text-warning", "outline-control", ...own]);
      if (!onFill) looks.push(["text-error", "outline-remove", "tint-remove", "outline-remove-strong", "outline-remove-strong"]);
      for (const [text, edge, tint, hoverEdge, ring] of looks as [string, string, string, string, string][]) {
        // A quiet button's words turn to the main text colour under the pointer.
        const over = text === "text-supporting" ? "text-main" : text;
        holds(`${text} on ${surface}`, solid(text), solid(surface), 4.5);
        holds(`${over} on ${surface} hovered`, solid(over), tinted(surface, tint), 4.5);
        holds(`${over} on ${surface} pressed`, solid(over), tinted(surface, `${tint}-pressed`), 4.5);
        if (edge) holds(`${edge} on ${surface}`, solid(edge), solid(surface), 3);
        if (edge) holds(`${hoverEdge} on ${surface}`, solid(hoverEdge), solid(surface), 3);
        holds(`the ring ${ring} on ${surface}`, solid(ring), solid(surface), 3);
      }
    }
  });

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The interface's colour tokens as src/style.css sets them, for tests that measure contrast. */
// The colours, worked out as the browser does: oklch to sRGB, and a tint laid over in sRGB.
export type Rgb = [number, number, number];
const css = readFileSync(join(import.meta.dirname, "..", "src", "style.css"), "utf8");
const block = (from: number) => css.slice(css.indexOf("{", from) + 1, css.indexOf("\n}", from));
const declared = (text: string) =>
  new Map([...text.matchAll(/(--[\w-]+):([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]));
export const dark = declared(block(css.indexOf(":root{")));
export const light = new Map([...dark, ...declared(css.slice(css.indexOf("@media (prefers-color-scheme:light)")).split("\n}}")[0]!)]);

export function colour(theme: Map<string, string>, name: string): { lch: number[]; alpha: number } {
  const value = theme.get(name);
  assert.ok(value, `${name} is not set`);
  const from = /^oklch\(from var\((--[\w-]+)\) l c h \/ ([\d.]+)\)$/.exec(value);
  if (from) return { lch: colour(theme, from[1]!).lch, alpha: Number(from[2]) };
  const to = /^var\((--[\w-]+)\)$/.exec(value);
  if (to) return colour(theme, to[1]!);
  const raw = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value);
  assert.ok(raw, `${name} is ${value}, which this test cannot read`);
  return { lch: [Number(raw[1]) / 100, Number(raw[2]), Number(raw[3])], alpha: 1 };
}
export function rgb([l, c, h]: number[]): Rgb {
  const a = c! * Math.cos((h! * Math.PI) / 180);
  const b = c! * Math.sin((h! * Math.PI) / 180);
  const L = (l! + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l! - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l! - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((x) => {
    const v = Math.min(1, Math.max(0, x));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  }) as Rgb;
}
const luminance = (colours: Rgb) => {
  const [r, g, b] = colours.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(one: Rgb, other: Rgb) {
  const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** The solid colour of a role, e.g. `solidIn(dark)("surface-item")`. */
export const solidIn = (theme: Map<string, string>) => (role: string) => rgb(colour(theme, `--color-${role}`).lch);
export function holds(what: string, one: Rgb, other: Rgb, least: number) {
  const ratio = contrast(one, other);
  assert.ok(ratio >= least, `${what} is ${ratio.toFixed(2)} to 1, under ${least}`);
}

import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { productionPolicy } from "../scripts/pagePolicy.ts";
import { serveApp } from "../desktop/appProtocol.ts";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFile(path.join(root, file), "utf8");
const policyOf = (html: string) => /Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1] ?? "";

test("the built page's policy reaches no dev server and allows no form", async () => {
  const source = await read("index.html");
  assert.match(policyOf(source), /ws:\/\/127\.0\.0\.1:\*/, "the dev server keeps its websocket");
  const built = policyOf(productionPolicy(source));
  assert.doesNotMatch(built, /ws:/);
  assert.match(built, /(^|; )connect-src 'self'(;|$)/);
  assert.match(built, /(^|; )form-action 'none'(;|$)/);
  // Everything else is left as it was.
  assert.equal(built, policyOf(source).replace(" ws://127.0.0.1:*", ""));
});

test("the build refuses a page whose policy it cannot change", () => {
  assert.throws(() => productionPolicy("<html></html>"), /no content security policy/);
  assert.throws(
    () =>
      productionPolicy(
        `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ws://localhost:*" />`,
      ),
    /no longer has/,
  );
});

test("the packaged app turns off Node's ways in and checks its archive", async () => {
  const { build } = JSON.parse(await read("package.json")) as {
    build: { electronFuses?: Record<string, boolean> };
  };
  assert.deepEqual(build.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    enableCookieEncryption: true,
    // The page is served over app://, so the file protocol keeps no extra privileges.
    grantFileProtocolExtraPrivileges: false,
  });
});

test("the package ships no node_modules: the interface is bundled, the desktop process needs only Electron", async () => {
  const { dependencies } = JSON.parse(await read("package.json")) as {
    dependencies?: Record<string, string>;
  };
  assert.deepEqual(dependencies ?? {}, {});
});

test("the window's own scheme serves the built interface and nothing else", async () => {
  const dist = path.join(root, "dist");
  const page = await serveApp("app://organtic/index.html", dist);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(await page.text(), /<title>Organtic<\/title>/);

  // Each type the build writes is served as itself, so nothing is sniffed.
  const icon = await serveApp("app://organtic/icon.png", dist);
  assert.equal(icon.headers.get("content-type"), "image/png");

  // A path that climbs out of dist, however it is written, is refused rather than read.
  for (const url of [
    "app://organtic/../package.json",
    "app://organtic/..%2fpackage.json",
    "app://organtic/assets/../../package.json",
    "app://organtic/",
    // Another host on the same scheme is not this app.
    "app://elsewhere/index.html",
    // A file type the interface never ships.
    "app://organtic/index.ts",
    "app://organtic/nothing-here.js",
    "not a url",
  ])
    assert.equal((await serveApp(url, dist)).status >= 400, true, url);
});

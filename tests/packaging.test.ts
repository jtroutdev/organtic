import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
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

test("the window's own scheme serves the built interface and nothing else", async (t) => {
  // A stand-in for the built folder: the test writes it, so it does not need a build first.
  const dist = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-dist-")));
  t.after(() => fs.rm(dist, { recursive: true, force: true }));
  await fs.mkdir(path.join(dist, "assets"));
  await fs.writeFile(path.join(dist, "index.html"), "<title>Organtic</title>");
  await fs.writeFile(path.join(dist, "icon.png"), "pretend png");
  await fs.writeFile(path.join(dist, "assets", "index.js"), "// script");
  await fs.writeFile(path.join(dist, "index.ts"), "// never shipped");
  // Somewhere above it, which nothing served may reach.
  await fs.writeFile(path.join(dist, "..", path.basename(dist) + ".secret"), "not for the page");

  const page = await serveApp("app://organtic/index.html", dist);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(await page.text(), /<title>Organtic<\/title>/);

  // Each type the build writes is served as itself, so nothing is sniffed.
  assert.equal(
    (await serveApp("app://organtic/icon.png", dist)).headers.get("content-type"),
    "image/png",
  );
  assert.equal(
    (await serveApp("app://organtic/assets/index.js", dist)).headers.get("content-type"),
    "text/javascript; charset=utf-8",
  );

  const outside = `app://organtic/../${path.basename(dist)}.secret`;
  // A path that climbs out of the folder, however it is written, is refused rather than read.
  for (const url of [
    outside,
    outside.replace("/../", "/..%2f"),
    `app://organtic/assets/../..${outside.slice("app://organtic/..".length)}`,
    "app://organtic/",
    // Another host on the same scheme is not this app.
    "app://elsewhere/index.html",
    // A file type the interface never ships, even where the file is there.
    "app://organtic/index.ts",
    "app://organtic/nothing-here.js",
    "not a url",
  ])
    assert.equal((await serveApp(url, dist)).status >= 400, true, url);
});

test("a release is checked the same way a pull request is", async () => {
  const [ci, release] = await Promise.all([
    read(".github/workflows/ci.yml"),
    read(".github/workflows/release.yml"),
  ]);
  // Every command a pull request is gated on has to run before a release is built too.
  // `package` and `dist` differ by design: one builds an unpacked tree, the other installers.
  const commands = [...ci.matchAll(/^\s*(?:- )?run: (.+)$/gm)]
    .map(([, command]) => command!.trim())
    .filter((command) => command !== "npm run package");
  assert.ok(commands.length >= 6, "the checks could not be read out of ci.yml");
  for (const command of commands)
    assert.ok(
      release.includes(command),
      `release.yml does not run "${command}", so a tag could ship past it`,
    );
  // And the audit stops the release before anything is built or attested.
  assert.match(release, /^\s*needs: audit$/m);
});

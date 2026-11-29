import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { productionPolicy } from "../scripts/pagePolicy.ts";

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
    // The page is loaded from a file: URL, which needs the file protocol's usual access.
    grantFileProtocolExtraPrivileges: true,
  });
});

test("the package ships no node_modules: the interface is bundled, the desktop process needs only Electron", async () => {
  const { dependencies } = JSON.parse(await read("package.json")) as {
    dependencies?: Record<string, string>;
  };
  assert.deepEqual(dependencies ?? {}, {});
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

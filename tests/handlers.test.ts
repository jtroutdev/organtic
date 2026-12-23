import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OpenDialogOptions } from "electron";
import { STOPPED } from "../core/batch.ts";
import { Providers } from "../core/providers.ts";
import { Session } from "../core/session.ts";
import { createPlan, applyPlan } from "../core/files.ts";
import { DEFAULT_SETTINGS } from "../core/settings.ts";
import { AppLog } from "../desktop/appLog.ts";
import { ExitGuard } from "../desktop/exitGuard.ts";
import { QUEUE_FILE, QueueSaver } from "../desktop/queueFile.ts";
import type { SavedQueue } from "../core/savedQueue.ts";
import { registerHandlers, SETTINGS_FILE, LAST_FOLDER_FILE, zoomKey } from "../desktop/handlers.ts";
import type { AppWindow, Sender } from "../desktop/handlers.ts";
import { Keys, TOKEN_FILE, TVDB_FILE } from "../desktop/keys.ts";
import type { Keychain } from "../desktop/keys.ts";
import { fakeKeychain, tvdbLogin } from "./standIns.ts";

const UI_URL = "file:///app/dist/index.html";

type Listener = (event: Sender, ...args: unknown[]) => Promise<unknown>;

/**
 * The handlers registered against stand-ins for Electron: an `ipcMain` that records its
 * listeners, a window, dialogs whose answers the test sets, and a shell that records what it
 * was asked to open. `call` sends a request from the window's own page.
 */
async function setup(
  t: TestContext,
  options: { keychain?: Keychain; notice?: string; offered?: SavedQueue } = {},
) {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "organtic-handlers-"));
  t.after(() => fs.rm(userData, { recursive: true, force: true }));
  const journalDir = path.join(userData, "history");

  const listeners = new Map<string, Listener>();
  const ipc = { handle: (channel: string, listener: Listener) => void listeners.set(channel, listener) };
  const mainFrame = { url: UI_URL };
  const sent: [string, unknown][] = [];
  const zooms: number[] = [];
  const window: AppWindow = {
    webContents: {
      mainFrame,
      send: (channel, payload) => void sent.push([channel, payload]),
      setZoomFactor: (factor) => void zooms.push(factor),
    },
  };
  let open: AppWindow | undefined = window;
  const answers = { openDialog: { canceled: true, filePaths: [] as string[] } };
  const pickers: OpenDialogOptions[] = [];
  const opened: string[] = [];
  const shown: string[] = [];

  const providers = new Providers({ fetcher: tvdbLogin, limits: {} });
  const log = new AppLog({ file: path.join(userData, "logs", "organtic.log"), home: os.homedir() });
  const keys = new Keys({
    keychain: options.keychain ?? fakeKeychain(),
    platform: "linux",
    folder: userData,
    providers,
    secret: (value) => log.secret(value),
  });
  const session = new Session({
    providers,
    settings: DEFAULT_SETTINGS,
    planner: { createPlan, applyPlan: (plan) => applyPlan(plan, journalDir) },
    defer: (flush) => flush(),
  });
  const guard = new ExitGuard({ ask: async () => "keep", exit: () => {} });
  const queue = options.offered
    ? new QueueSaver({ file: path.join(userData, QUEUE_FILE), session, offered: options.offered })
    : undefined;
  const animeMap = { enabled: DEFAULT_SETTINGS.animeSeasons };

  const control = await registerHandlers({
    ipc,
    dialogs: {
      showOpenDialog: async (picker) => (pickers.push(picker), answers.openDialog),
    },
    shell: {
      openExternal: async (url) => void opened.push(url),
      showItemInFolder: (file) => void shown.push(file),
    },
    window: () => open,
    uiUrl: UI_URL,
    userData,
    journalDir,
    session,
    keys,
    animeMap,
    log,
    guard,
    version: "0.1.0",
    settings: DEFAULT_SETTINGS,
    ...(options.notice ? { notice: options.notice } : {}),
    ...(queue ? { queue } : {}),
  });

  const fromWindow: Sender = { sender: window.webContents, senderFrame: mainFrame };
  const send = (event: Sender, name: string, ...args: unknown[]) => {
    const listener = listeners.get(`media:${name}`);
    assert.ok(listener, `nothing handles media:${name}`);
    return listener(event, ...args);
  };
  const exists = (name: string) =>
    fs.access(path.join(userData, name)).then(() => true, () => false);
  const logged = () => fs.readFile(log.file, "utf8").catch(() => "");
  return {
    userData,
    listeners,
    window,
    mainFrame,
    sent,
    zooms,
    control,
    answers,
    pickers,
    opened,
    shown,
    providers,
    session,
    guard,
    animeMap,
    log,
    exists,
    logged,
    closeWindow: () => (open = undefined),
    call: (name: string, ...args: unknown[]) => send(fromWindow, name, ...args),
    send,
  };
}

test("every request the preload bridge offers has a handler", async (t) => {
  const { listeners } = await setup(t);
  const preload = await fs.readFile(path.join(import.meta.dirname, "../desktop/preload.cjs"), "utf8");
  const names = [...preload.matchAll(/invoke\("([A-Za-z]+)"\)|^\s+"([A-Za-z]+)",$/gm)].map(
    ([, invoked, listed]) => invoked ?? listed,
  );
  assert.ok(names.length > 20, "the preload's request names were not found");
  for (const name of names) assert.ok(listeners.has(`media:${name}`), `media:${name} has no handler`);
});

test("a request from anywhere but the interface's own page is refused, logged, and not acted on", async (t) => {
  const { send, window, mainFrame, opened, logged, closeWindow } = await setup(t);
  const otherPage = { url: "https://example.com/" };
  const untrusted: [string, Sender][] = [
    ["another window", { sender: {}, senderFrame: mainFrame }],
    ["a frame inside the page", { sender: window.webContents, senderFrame: { url: UI_URL } }],
    ["the main frame showing another page", { sender: window.webContents, senderFrame: otherPage }],
    ["a frame that has gone", { sender: window.webContents, senderFrame: null }],
  ];
  for (const [what, event] of untrusted)
    await assert.rejects(send(event, "openReference", "tmdb"), /Untrusted request/, what);
  // The main frame navigated away from the interface.
  mainFrame.url = "https://example.com/";
  await assert.rejects(send({ sender: window.webContents, senderFrame: mainFrame }, "openReference", "tmdb"), /Untrusted/);
  mainFrame.url = UI_URL;
  // No window: a request still in flight when it closed.
  closeWindow();
  await assert.rejects(send({ sender: window.webContents, senderFrame: mainFrame }, "openReference", "tmdb"), /Untrusted/);
  assert.deepEqual(opened, []);
  assert.match(await logged(), /openReference[\s\S]*Untrusted request/);
});

test("a request from the interface is handled", async (t) => {
  const { call, opened, shown } = await setup(t);
  await call("openReference", "tmdb");
  assert.deepEqual(opened, ["https://www.themoviedb.org"]);
  await call("showLog");
  assert.equal(shown.length, 1);
});

test("only listed references and source pages are opened", async (t) => {
  const { call, opened } = await setup(t);
  await assert.rejects(call("openReference", "toString"), /Unknown reference/);
  await assert.rejects(call("openReference", "https://example.com"), /Unknown reference/);
  await assert.rejects(call("openSourcePage", "https://example.com/"), /cannot be opened/);
  assert.deepEqual(opened, []);
});

test("dropped paths must be a short list of absolute paths", async (t) => {
  const { call, userData, session } = await setup(t);
  for (const paths of ["/a/file.mkv", ["relative/file.mkv"], [42], Array(2001).fill("/a.mkv")])
    await assert.rejects(call("addPaths", paths), /could not be added/);
  await fs.writeFile(path.join(userData, "Arrival.2016.mkv"), "");
  await call("addPaths", [path.join(userData, "Arrival.2016.mkv")]);
  assert.equal(session.state().groups.length, 1);
  // Music is taken from what is dropped as well as video.
  await fs.mkdir(path.join(userData, "Some Album"));
  await fs.writeFile(path.join(userData, "Some Album", "01 - Intro.flac"), "");
  await call("addPaths", [path.join(userData, "Some Album")]);
  assert.deepEqual(session.state().groups.map((group) => group.kind).sort(), ["movie", "music"]);
});

test("the window hears how reading goes: its start, what came of it, and an end when it fails", async (t) => {
  const { call, userData, answers, sent } = await setup(t);
  const heard = () => sent.splice(0).filter(([channel]) => channel === "media:reading").map(([, reading]) => reading);
  const media = path.join(userData, "media");
  await fs.mkdir(path.join(media, "none"), { recursive: true });
  for (const name of ["Arrival.2016.mkv", "Dune.2021.mkv"]) await fs.writeFile(path.join(media, name), "");
  // A picker closed without a choice reads nothing, and an open one is not reading yet.
  await call("addFolder");
  assert.deepEqual(heard(), []);
  answers.openDialog = { canceled: false, filePaths: [media] };
  await call("addFolder");
  assert.deepEqual(heard(), [{ files: 0 }, { files: 2, added: 2, unread: 0 }]);
  // The same folder again, and one with nothing in it.
  await call("addPaths", [media]);
  assert.deepEqual(heard(), [{ files: 0 }, { files: 2, added: 0, unread: 0 }]);
  await call("addPaths", [path.join(media, "none"), path.join(media, "gone")]);
  assert.deepEqual(heard(), [{ files: 0 }, { files: 0, added: 0, unread: 1 }]);
});

test("Stop ends reading at once, with nothing added, and does not reach for a batch", async (t) => {
  const { call, userData, sent, session, guard, logged } = await setup(t);
  const media = path.join(userData, "media");
  await fs.mkdir(media);
  for (let index = 0; index < 300; index++) await fs.writeFile(path.join(media, `Film.${index}.2001.mkv`), "");
  let stops = 0;
  guard.stop = () => {
    stops++;
  };
  const adding = call("addPaths", [media]);
  await call("stop");
  await adding;
  assert.equal(session.state().groups.length, 0);
  assert.equal(stops, 0);
  assert.equal(sent.filter(([channel]) => channel === "media:reading").at(-1)![1], null);
  // Asking for a stop is no failure, and with nothing being read Stop is the batch's again.
  assert.equal(await logged(), "");
  await call("stop");
  assert.equal(stops, 1);
  // Nothing is left behind that would keep the files out later.
  await call("addPaths", [media]);
  assert.equal(session.state().groups.flatMap((group) => group.files).length, 300);
});

test("load says a settings notice once, and the version", async (t) => {
  const { call } = await setup(t, { notice: "Your saved settings could not be read." });
  const first = (await call("load")) as { notice?: string; about: { version: string } };
  assert.equal(first.notice, "Your saved settings could not be read.");
  assert.equal(first.about.version, "0.1.0");
  const second = (await call("load")) as { notice?: string };
  assert.equal(second.notice, undefined);
});

test("saved settings are written, merged with what was there, and passed on", async (t) => {
  const { call, userData, animeMap } = await setup(t);
  const saved = (await call("saveSettings", { animeSeasons: !DEFAULT_SETTINGS.animeSeasons })) as typeof DEFAULT_SETTINGS;
  assert.equal(saved.animeSeasons, !DEFAULT_SETTINGS.animeSeasons);
  assert.equal(animeMap.enabled, saved.animeSeasons);
  const written = JSON.parse(await fs.readFile(path.join(userData, SETTINGS_FILE), "utf8"));
  assert.deepEqual(written, saved);
  const loaded = (await call("load")) as { settings: typeof DEFAULT_SETTINGS };
  assert.deepEqual(loaded.settings, saved);
});

test("a token is never written without a keychain", async (t) => {
  const { call, exists, providers } = await setup(t, { keychain: fakeKeychain({ available: false }) });
  const sources = await call("setToken", "abc123");
  assert.deepEqual(sources, { tmdb: "session", tvdb: "none", canSave: false });
  assert.equal(providers.hasToken, true);
  assert.equal(await exists(TOKEN_FILE), false);
});

test("a token or key given through the window is hidden from the log", async (t) => {
  const { call, log, logged } = await setup(t);
  await call("setToken", "a-token-long-enough-to-be-one");
  // A key typed into the wrong box and refused is hidden too: it is still a credential.
  await assert.rejects(
    call("setTvdbKey", "offline-key-long-enough", "9876"),
    /Could not reach TVDB/,
  );
  // Something later fails with the values in its message.
  log.error(
    "Lookup",
    new Error("a-token-long-enough-to-be-one and offline-key-long-enough and 9876 were in a message"),
  );
  const text = await logged();
  assert.match(text, /were in a message/);
  assert.doesNotMatch(text, /a-token-long|offline-key-long/);
  // The four-digit PIN is not: see tests/appLog.test.ts for why.
  assert.match(text, /9876/);
});

test("a TVDB key that TVDB refuses is not kept", async (t) => {
  const { call, exists, providers } = await setup(t);
  const result = (await call("setTvdbKey", "wrong", "")) as { refused?: string; sources: { tvdb: string } };
  assert.match(result.refused ?? "", /TVDB rejected that key/);
  assert.equal(result.sources.tvdb, "none");
  assert.equal(providers.hasTvdbKey, false);
  assert.equal(await exists(TVDB_FILE), false);
  const kept = (await call("setTvdbKey", "good", "")) as { sources: { tvdb: string } };
  assert.equal(kept.sources.tvdb, "saved");
  assert.equal(await exists(TVDB_FILE), true);
});

test("a picked folder is added and remembered for the next picker", async (t) => {
  const { call, userData, answers, pickers, session } = await setup(t);
  const media = path.join(userData, "media");
  await fs.mkdir(media);
  await fs.writeFile(path.join(media, "Arrival.2016.mkv"), "");
  answers.openDialog = { canceled: false, filePaths: [media] };
  await call("addFolder");
  assert.equal(session.state().groups.length, 1);
  const remembered = path.join(userData, LAST_FOLDER_FILE);
  assert.equal(await fs.readFile(remembered, "utf8"), userData);
  // It holds a path from the person's own disk, so only they may read it.
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(remembered)).mode & 0o777, 0o600);
    assert.equal((await fs.stat(userData)).mode & 0o777, 0o700);
  }
  // A file written before this was a concern is corrected the next time it is written.
  await fs.chmod(remembered, 0o644);
  answers.openDialog = { canceled: false, filePaths: [media] };
  await call("addFolder");
  if (process.platform !== "win32")
    assert.equal((await fs.stat(remembered)).mode & 0o777, 0o600);
  answers.openDialog = { canceled: true, filePaths: [] };
  await call("addFiles");
  assert.equal(pickers.at(-1)!.defaultPath, userData);
  assert.deepEqual(pickers.at(-1)!.properties, ["openFile", "multiSelections"]);
  assert.deepEqual(pickers.at(-1)!.filters?.map((filter) => filter.name), ["Video and music", "Video", "Music"]);
  assert.ok(pickers.at(-1)!.filters?.[0]?.extensions.includes("flac"));
});

test("apply needs the preview it was shown, and removing or undoing needs a batch that exists", async (t) => {
  const { call, exists, session } = await setup(t);
  await assert.rejects(call("apply", "no-such-preview"), /Open Preview again/);
  // Preview is the confirmation, so apply starts with the plan it showed.
  const applied: string[] = [];
  t.mock.method(session, "pending", (id: string) =>
    id === "shown" ? ({ operations: [] } as unknown as ReturnType<Session["pending"]>) : null,
  );
  t.mock.method(session, "apply", async (id: string) => (applied.push(id), { completed: 0 }));
  assert.deepEqual(await call("apply", "shown"), { completed: 0 });
  assert.deepEqual(applied, ["shown"]);
  // History asks on the page before it sends either; an ID that names no batch is refused here.
  await assert.rejects(call("removeBatch", "anything"), /Invalid batch/);
  await assert.rejects(call("undo", "anything"), /Invalid batch/);
  assert.equal(await exists("history"), false);
});

test("a batch that something cut short is logged, and one the person stopped is not", async (t) => {
  const { call, session, logged } = await setup(t);
  t.mock.method(session, "pending", () => ({ operations: [] }) as unknown as ReturnType<Session["pending"]>);
  let stopped = STOPPED;
  t.mock.method(session, "apply", async (id: string) => ({ id, completed: 1, warnings: [], renamed: [], stopped }));
  assert.equal(((await call("apply", "shown")) as { stopped: string }).stopped, STOPPED);
  assert.doesNotMatch(await logged(), /You stopped/);
  stopped = "The disk is full: /m/a.nfo";
  await call("apply", "shown");
  assert.match(await logged(), /The disk is full/);
});

test("a batch cannot be removed from History while another is running", async (t) => {
  const { call, guard } = await setup(t);
  let finish = () => {};
  const running = guard.run("apply", () => new Promise<void>((resolve) => (finish = resolve)));
  await assert.rejects(call("removeBatch", "anything"), /A batch is running/);
  finish();
  await running;
});

test("a second batch is refused while one runs", async (t) => {
  const { call, guard } = await setup(t);
  let finish = () => {};
  const running = guard.run("apply", () => new Promise<void>((resolve) => (finish = resolve)));
  await assert.rejects(call("undo", "anything"), /already running/);
  await assert.rejects(call("apply", "anything"), /already running/);
  finish();
  await running;
});

test("an argument of the wrong type is refused before it is used", async (t) => {
  const { call, session, logged } = await setup(t);
  // Every request whose signature says text refuses anything else, rather than passing it on.
  const refusals: [string, unknown[]][] = [
    ["search", [{}, { title: "Solaris" }]],
    ["choose", [null, 0]],
    ["confirm", [{}]],
    ["remove", [7]],
    ["include", [{}]],
    ["exclude", [7, true]],
    ["setNumbering", [{}, "tvdb"]],
    ["setOrdering", [{}, null, false]],
    ["setEpisode", [{}, { episode: 1 }]],
    ["setTrack", [{}, { disc: null, track: 1 }]],
    ["resetDestination", [{}]],
    ["chooseDestination", [{}]],
    ["batch", [{}]],
    ["apply", [{}]],
    ["setToken", [{}]],
    ["setTvdbKey", [{}, ""]],
    ["openSourcePage", [{}]],
    ["moveFiles", [[{}], null]],
    ["moveFiles", ["not a list", null]],
    // A list of group keys is accepted, but every key in it must be text.
    ["remove", [[7]]],
    ["remove", [["a group", null]]],
  ];
  for (const [name, args] of refusals)
    await assert.rejects(
      () => call(name, ...args),
      /could not be read|could not be moved|could not be removed/,
      name,
    );
  // A list of keys is passed on, and keys the queue does not hold are passed over.
  assert.equal(await call("remove", ["one", "two"]), undefined);
  // The queue is untouched and each refusal was logged.
  assert.deepEqual(session.state().groups, []);
  const log = await logged();
  for (const [name] of refusals) assert.match(log, new RegExp(name));
});

test("the saved queue is offered on load, restored once, and its files and folders checked", async (t) => {
  const media = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "organtic-media-")));
  t.after(() => fs.rm(media, { recursive: true, force: true }));
  for (const name of ["Show.S01E01.mkv", "Show.S01E02.mkv"]) await fs.writeFile(path.join(media, name), "video");
  const offered: SavedQueue = {
    version: 1,
    savedAt: "2026-12-04T21:14:00.000Z",
    groups: [
      {
        key: "tv:show",
        kind: "tv",
        anime: false,
        parsedTitle: "Show",
        query: "Show",
        year: null,
        numbering: "tmdb",
        destination: path.join(media, "gone"),
        files: ["Show.S01E01.mkv", "Show.S01E02.mkv", "Show.S01E03.mkv"].map((name) => ({
          path: path.join(media, name),
          root: media,
          size: 5,
        })),
      },
    ],
    skipped: [],
  };
  const { call, session, sent } = await setup(t, { offered });
  const loaded = (await call("load")) as { saved: unknown };
  assert.deepEqual(loaded.saved, { savedAt: offered.savedAt, groups: 1, files: 3, confirmed: 0 });

  const report = await call("restoreQueue");
  // It counts towards the files that were saved, and ends whether or not they were all found.
  const heard = sent.filter(([channel]) => channel === "media:reading").map(([, reading]) => reading);
  assert.deepEqual([heard[0], heard.at(-1)], [{ files: 0, total: 3 }, null]);
  assert.deepEqual(report, {
    groups: 1,
    files: 2,
    missing: [{ path: path.join(media, "Show.S01E03.mkv"), reason: "It is no longer there" }],
    changed: [],
    destinations: ["Show"],
  });
  const [group] = session.state().groups;
  assert.deepEqual(group?.files.map((file) => file.path), [
    path.join(media, "Show.S01E01.mkv"),
    path.join(media, "Show.S01E02.mkv"),
  ]);
  assert.equal(group?.destinationChanged, false);
  assert.equal(((await call("load")) as { saved: unknown }).saved, null);
  await assert.rejects(call("restoreQueue"), /no saved queue/);
});

test("with no saved queue there is nothing to offer or restore", async (t) => {
  const { call } = await setup(t);
  assert.equal(((await call("load")) as { saved: unknown }).saved, null);
  await assert.rejects(call("restoreQueue"), /no saved queue/);
});

test("the zoom keys step the interface's size, save it and tell the window", async (t) => {
  const { control, zooms, sent, userData, call, session } = await setup(t);
  let described = 0;
  const update = session.updateSettings.bind(session);
  session.updateSettings = (settings) => (described++, update(settings));
  await control.zoom("in");
  await control.zoom("in");
  assert.deepEqual(zooms, [1.1, 1.25]);
  assert.equal(control.settings().zoom, 125);
  assert.deepEqual(sent.filter(([channel]) => channel === "media:settings").map(([, s]) => (s as typeof DEFAULT_SETTINGS).zoom), [110, 125]);
  const written = JSON.parse(await fs.readFile(path.join(userData, SETTINGS_FILE), "utf8"));
  assert.equal(written.zoom, 125);
  // At the end of the range nothing changes and nothing is sent.
  await control.zoom("reset");
  await control.zoom("out");
  await control.zoom("out");
  await control.zoom("out");
  assert.equal(control.settings().zoom, 80);
  const count = zooms.length;
  await control.zoom("out");
  assert.equal(zooms.length, count);
  // The size from Settings is applied too; neither way describes the queue's groups again.
  const saved = (await call("saveSettings", { ...control.settings(), zoom: 150 })) as typeof DEFAULT_SETTINGS;
  assert.equal(saved.zoom, 150);
  assert.equal(zooms.at(-1), 1.5);
  assert.equal(described, 0);
  await call("saveSettings", { ...control.settings(), nfo: !saved.nfo });
  assert.equal(described, 1);
  assert.equal(zooms.at(-1), 1.5);
});

test("a held zoom key saves one write at a time, ending on the last size", async (t) => {
  const { control, userData } = await setup(t);
  await Promise.all(["in", "in", "in", "out", "in", "in"].map((step) => control.zoom(step as "in" | "out")));
  assert.equal(control.settings().zoom, 175);
  const written = JSON.parse(await fs.readFile(path.join(userData, SETTINGS_FILE), "utf8"));
  assert.equal(written.zoom, 175);
  assert.deepEqual(await fs.readdir(userData).then((names) => names.filter((name) => name.endsWith(".tmp"))), []);
});

test("zoom keys are Ctrl, or Command on macOS, with plus, minus or 0", () => {
  const key = (over: Partial<Parameters<typeof zoomKey>[0]>) => ({
    type: "keyDown", key: "", code: "", control: false, meta: false, alt: false, ...over,
  });
  assert.equal(zoomKey(key({ control: true, key: "=" }), "linux"), "in");
  assert.equal(zoomKey(key({ control: true, key: "+" }), "win32"), "in");
  assert.equal(zoomKey(key({ control: true, code: "NumpadAdd", key: "+" }), "linux"), "in");
  assert.equal(zoomKey(key({ control: true, key: "-" }), "linux"), "out");
  assert.equal(zoomKey(key({ control: true, code: "NumpadSubtract" }), "linux"), "out");
  assert.equal(zoomKey(key({ control: true, key: "0" }), "linux"), "reset");
  assert.equal(zoomKey(key({ meta: true, key: "=" }), "darwin"), "in");
  // Not Ctrl on macOS, not Command elsewhere, not with Alt, not on release, not another key.
  assert.equal(zoomKey(key({ control: true, key: "=" }), "darwin"), undefined);
  assert.equal(zoomKey(key({ meta: true, key: "=" }), "linux"), undefined);
  assert.equal(zoomKey(key({ control: true, alt: true, key: "=" }), "linux"), undefined);
  assert.equal(zoomKey(key({ control: true, key: "=", type: "keyUp" }), "linux"), undefined);
  assert.equal(zoomKey(key({ control: true, key: "i" }), "linux"), undefined);
  assert.equal(zoomKey(key({ key: "=" }), "linux"), undefined);
});

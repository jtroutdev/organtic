import test from "node:test";
import assert from "node:assert/strict";
import { STOPPED, UNDO_STOPPED } from "../core/batch.ts";
import type { BatchResult } from "../core/batch.ts";
import type { MediaApi } from "../core/api.ts";
import type { AppSettings, BatchChange, BatchProgress, QueueGroup, QueueUpdate, Reading } from "../core/types.ts";
import {
  api,
  apply,
  confirmAndNext,
  go,
  init,
  loadHistory,
  restoreProblems,
  restoreQueue,
  run,
  runAside,
  runBatch,
  selectNext,
  showBatch,
  stop,
  stopReading,
  store,
  useApi,
} from "../src/store.ts";

// The store is one module for the whole window, so each test starts it from the same state.
const EMPTY = JSON.parse(JSON.stringify(store));
const settle = () => new Promise((resolve) => setImmediate(resolve));

const group = (key: string, status: QueueGroup["status"]): QueueGroup =>
  ({
    key,
    kind: "tv",
    parsedTitle: key,
    status,
    reason: "",
    candidates: [{ provider: "tmdb", kind: "tv", id: 1, title: key, year: 2020, overview: "" }],
    chosen: 0,
    query: key,
    orderings: [],
    ordering: null,
    keepNumbers: false,
    numbering: "tmdb",
    files: [],
    destination: "/media",
    destinationChanged: false,
  }) as unknown as QueueGroup;

/** A stand-in bridge: every request resolves at once unless a test says otherwise. */
function fakeApi(over: Partial<MediaApi> = {}) {
  const calls: string[] = [];
  const api = new Proxy(
    {
      desktop: true,
      onQueue: () => {},
      onProgress: () => {},
      onReading: () => {},
      onSettings: () => {},
      load: async () => ({
        queue: { groups: [], skipped: [], unread: [], lookups: null },
        settings: store.settings,
        sources: { tmdb: "none", tvdb: "none", canSave: false },
        about: { version: "test", logFile: null },
      }),
      ...over,
    } as unknown as MediaApi,
    {
      get(target, name: string) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function" || name.startsWith("on")) return value;
        return (...args: unknown[]) => {
          calls.push(name);
          return (value as (...a: unknown[]) => unknown)(...args);
        };
      },
    },
  );
  useApi(api);
  return calls;
}

test.beforeEach(() => {
  Object.assign(store, JSON.parse(JSON.stringify(EMPTY)));
  store.error = "";
});

test("a failed request becomes a message, without the wrapping Electron adds", async () => {
  fakeApi();
  const result = await run(async () => {
    throw new Error(
      "Error invoking remote method 'media:preview': Error: Confirm at least one group.",
    );
  });
  assert.equal(result, undefined);
  assert.equal(store.error, "Confirm at least one group.");
  assert.equal(store.busy, false);
  // A request that works clears the last message and leaves nothing busy.
  assert.equal(await run(async () => "done"), "done");
  assert.equal(store.error, "");
});

test("what one group waits for does not hold the window, and still says why it failed", async () => {
  fakeApi();
  let end = () => {};
  const choosing = runAside(() => new Promise<void>((resolve) => (end = resolve)));
  assert.equal(store.busy, false);
  // An action beside it holds the window only for as long as it takes itself.
  const adding = run(async () => "added");
  assert.equal(store.busy, true);
  assert.equal(await adding, "added");
  assert.equal(store.busy, false);
  end();
  await choosing;
  await runAside(async () => {
    throw new Error("Search again and choose a result.");
  });
  assert.deepEqual([store.error, store.busy], ["Search again and choose a result.", false]);
});

test("confirming moves to the next group still needing attention, wrapping round", async () => {
  fakeApi({ confirm: async () => {} });
  store.queue.groups = [
    group("a", "confirmed"),
    group("b", "suggested"),
    group("c", "confirmed"),
    group("d", "review"),
  ];
  store.selected = "b";
  await confirmAndNext();
  assert.equal(store.selected, "d");
  // From the last one, it comes back round to the first that is not confirmed.
  selectNext("d");
  assert.equal(store.selected, "b");
  // Nothing to confirm: a group still being looked up is left alone.
  store.queue.groups = [group("e", "matching")];
  store.selected = "e";
  const calls = fakeApi({ confirm: async () => {} });
  await confirmAndNext();
  assert.deepEqual(calls, []);
});

test("one preview is built at a time, and changes while it is on its way ask for one more", async () => {
  let building = 0;
  let release = () => {};
  const calls = fakeApi({
    preview: async () => {
      building++;
      await new Promise<void>((resolve) => (release = resolve));
      return { id: `p${building}`, groups: [], counts: {}, errors: [] } as never;
    },
  });
  store.queue.groups = [group("a", "confirmed")];
  const first = go("preview");
  await settle();
  assert.equal(store.previewLoading, true);
  // Three changes while the first is still out ask for exactly one more, not three.
  const during = [go("preview"), go("preview"), go("preview")];
  await settle();
  assert.equal(building, 1);
  release();
  await settle();
  assert.equal(building, 2);
  release();
  await Promise.all([first, ...during]);
  assert.equal(building, 2);
  assert.equal(calls.filter((name) => name === "preview").length, 2);
  assert.equal(store.previewLoading, false);
  assert.equal(store.preview?.id, "p2");
});

test("a batch chosen while another is loading wins, and the one it replaced is dropped", async () => {
  const waiting = new Map<string, (changes: BatchChange[]) => void>();
  fakeApi({
    history: async () => [
      { id: "one", status: "complete", count: 1, createdAt: "2026-01-01", outcomes: {}, root: "" },
      { id: "two", status: "complete", count: 1, createdAt: "2026-01-02", outcomes: {}, root: "" },
    ],
    batch: ((id: string) =>
      new Promise((resolve) => waiting.set(id, resolve))) as MediaApi["batch"],
  });
  store.batches = [];
  const listed = loadHistory();
  await settle();
  // History selects its first batch and asks for its changes.
  assert.equal(store.batchSelected, "one");
  const second = showBatch("two");
  await settle();
  assert.equal(store.batchSelected, "two");
  // The first batch's changes arrive late: they are not shown, because another was chosen.
  waiting.get("one")!([{ type: "move", target: "/a", outcome: "done" }]);
  await settle();
  // Compared as a boolean: asserting on the value itself narrows it for the rest of the test.
  assert.equal(store.changes === null, true);
  waiting.get("two")!([{ type: "move", target: "/b", outcome: "done" }]);
  await Promise.all([listed, second]);
  assert.equal(store.changesOf, "two");
  assert.equal(store.changes?.length, 1);
  assert.equal(store.changes?.[0]?.target, "/b");
});

test("an unreadable record is not asked for, and a batch already shown is not read again", async () => {
  const calls = fakeApi({
    batch: async () => [{ type: "move", target: "/a", outcome: "done" }] as never,
  });
  store.batches = [
    { id: "bad", status: "damaged", count: 0, createdAt: "", outcomes: {}, root: "" },
    { id: "ok", status: "complete", count: 1, createdAt: "2026-01-01", outcomes: {}, root: "" },
  ];
  await showBatch("bad");
  assert.equal(calls.length, 0);
  assert.equal(store.changes === null, true);
  await showBatch("ok");
  assert.equal(calls.filter((name) => name === "batch").length, 1);
  await showBatch("ok");
  assert.equal(calls.filter((name) => name === "batch").length, 1);
});

test("Preview is built again for a change to a confirmed group, not for a lookup elsewhere", async () => {
  let sendUpdate: (update: QueueUpdate) => void = () => {};
  const calls = fakeApi({
    onQueue: ((listener: (update: QueueUpdate) => void) => (sendUpdate = listener)) as never,
    preview: async () => ({ id: "p", groups: [], counts: {}, errors: [] }) as never,
  });
  await init();
  store.page = "preview";
  store.queue.groups = [group("a", "confirmed"), group("b", "matching")];
  const previews = () => calls.filter((name) => name === "preview").length;

  // A group still being looked up, elsewhere in the queue: nothing to rebuild.
  sendUpdate({ groups: [group("b", "suggested")], lookups: null });
  await settle();
  assert.equal(previews(), 0);
  // A confirmed group changed: the preview on screen no longer matches the queue.
  sendUpdate({ groups: [group("a", "confirmed")], lookups: null });
  await settle();
  assert.equal(previews(), 1);
  // A group added or removed changes the order, which can change the preview too.
  sendUpdate({ groups: [], order: ["a"], lookups: null });
  await settle();
  assert.equal(previews(), 2);
});

test("a restore says in words what could not come back as it was, and is offered once", async () => {
  assert.equal(
    restoreProblems({ groups: 2, files: 5, missing: [], changed: [], destinations: [] }),
    "",
  );
  assert.equal(
    restoreProblems({
      groups: 2,
      files: 5,
      missing: ["/m/a.mkv", "/m/b.mkv", "C:\\m\\c.mkv", "/m/d.mkv"].map((path) => ({ path, reason: "gone" })),
      changed: ["/m/e.mkv"],
      destinations: ["Severance", "Arrival"],
    }),
    "4 files from the saved queue were not found again and are left out: a.mkv, b.mkv, c.mkv and 1 more. " +
      "1 file changed since the queue was saved, so any numbers corrected by hand for it were dropped: e.mkv. " +
      "The folder chosen for Severance and Arrival is gone or on another drive, so they are organised where their files were added from.",
  );

  fakeApi({
    load: async () => ({
      queue: { groups: [], skipped: [], unread: [], lookups: null },
      settings: store.settings,
      sources: { tmdb: "none", tvdb: "none", canSave: false },
      about: { version: "test", logFile: null },
      saved: { savedAt: "2026-12-04T21:14:00.000Z", groups: 1, files: 2, confirmed: 1 },
    }),
    restoreQueue: async () => ({
      groups: 1,
      files: 1,
      missing: [{ path: "/m/a.mkv", reason: "gone" }],
      changed: [],
      destinations: [],
    }),
  });
  await init();
  assert.equal(store.saved?.files, 2);
  await restoreQueue();
  assert.equal(store.saved, null);
  assert.equal(store.page, "review");
  assert.match(store.startNotice, /^1 file from the saved queue was not found again and is left out: a\.mkv\.$/);
});

test("a running batch holds the window: a second Apply, a page change and another action leave it running and heard", async () => {
  let report: (progress: BatchProgress) => void = () => {};
  let finish: (result: BatchResult) => void = () => {};
  const calls = fakeApi({
    onProgress: ((listener: (progress: BatchProgress) => void) => (report = listener)) as never,
    apply: (() => new Promise((resolve) => (finish = resolve))) as never,
    stop: async () => {},
    history: async () => [],
    preview: async () => ({ id: "p", groups: [], counts: {}, errors: [] }) as never,
  });
  await init();
  store.page = "preview";
  store.preview = {
    id: "p1",
    blocked: false,
    groups: [{ destination: "/media" }],
    counts: { operations: 4 },
  } as never;
  const count = (name: string) => calls.filter((call) => call === name).length;

  const running = apply();
  await settle();
  assert.equal(store.batch, "apply");
  report({ kind: "apply", done: 1, total: 4 });
  assert.deepEqual(store.progress, { kind: "apply", done: 1, total: 4 });

  // Ctrl+Enter, or a second press, is passed over: no second request, no error, progress kept.
  await apply();
  assert.equal(count("apply"), 1);
  assert.equal(store.error, "");
  assert.equal(store.progress?.done, 1);
  // The page stays where the batch is.
  await go("history");
  assert.equal(store.page, "preview");
  assert.equal(count("history"), 0);
  // Another action ending does not make the window look idle or stop the progress being heard.
  await run(async () => "done");
  assert.equal(store.busy, true);
  report({ kind: "undo", done: 3, total: 9 });
  report({ kind: "apply", done: 2, total: 4 });
  assert.deepEqual(store.progress, { kind: "apply", done: 2, total: 4 });

  // Stop is asked once, and says it is stopping until the batch returns.
  await stop();
  await stop();
  assert.equal(count("stop"), 1);
  assert.equal(store.stopping, true);

  finish({ id: "p1", completed: 4, warnings: [], renamed: [] });
  await running;
  assert.equal(store.batch, null);
  assert.equal(store.stopping, false);
  assert.equal(store.busy, false);
  assert.equal(store.applied?.completed, 4);
  // A last report that arrives after the batch has returned is not shown.
  report({ kind: "apply", done: 4, total: 4 });
  assert.equal(store.progress, null);
  // With the batch over, the window moves again.
  await go("history");
  assert.equal(store.page, "history");
});

test("a preview with problems, or one not on screen, is not applied", async () => {
  const calls = fakeApi({ apply: async () => ({ completed: 1 }) as never });
  store.page = "preview";
  store.preview = { id: "p1", blocked: true, groups: [] } as never;
  await apply();
  store.preview = { id: "p1", blocked: false, groups: [] } as never;
  store.page = "history";
  await apply();
  assert.deepEqual(calls, []);
  assert.equal(store.batch, null);
});

test("Preview opens on its summary from the queue and after a batch that could not start, and as it was left from History", async () => {
  const plan = { id: "p", groups: [], counts: {}, errors: [], blocked: false };
  fakeApi({
    preview: (async () => plan) as unknown as MediaApi["preview"],
    history: async () => [],
    apply: async () => {
      throw new Error("A source changed.");
    },
  });
  store.queue.groups = [group("a", "confirmed")];
  await go("review");
  await go("preview");
  assert.equal(store.previewSelected, null);
  store.previewSelected = "a";
  await go("history");
  await go("preview");
  assert.equal(store.previewSelected, "a");
  await apply();
  assert.equal(store.previewSelected, null);
  assert.match(store.error, /A source changed/);
  store.previewSelected = "a";
  await go("review");
  await go("preview");
  assert.equal(store.previewSelected, null);
});

test("a batch that ends early shows what it made and why, and says so aloud", async () => {
  for (const [stopped, heard] of [
    [STOPPED, "You stopped the batch. 14 changes made. 1 could not be made."],
    ["The disk is full: /m/a.nfo", "The disk is full: /m/a.nfo. 14 changes made. 1 could not be made."],
  ] as const) {
    fakeApi({
      apply: async () => ({
        id: "p1",
        completed: 14,
        warnings: [{ name: "Alien: Romulus.jpg", reason: "The image source could not be reached." }],
        renamed: [],
        stopped,
      }),
    });
    store.page = "preview";
    store.previewSelected = "a";
    store.preview = { id: "p1", blocked: false, groups: [{ destination: "/m" }, { destination: "/m" }], counts: { operations: 35 } } as never;
    await apply();
    await settle();
    // It is an outcome, not an error over an empty page.
    assert.equal(store.error, "");
    assert.equal(store.preview, null);
    assert.equal(store.previewSelected, null);
    assert.deepEqual(store.applied, {
      completed: 14,
      destinations: ["/m"],
      warnings: [{ name: "Alien: Romulus.jpg", reason: "The image source could not be reached." }],
      stopped,
      total: 35,
    });
    assert.equal(store.notice, heard);
    store.applied = null;
  }
});

test("a failure's message stays while the action is tried again, and goes when it works", async () => {
  fakeApi();
  const failing = async () => {
    throw new Error("MusicBrainz is busy.");
  };
  await run(failing);
  const first = store.failures;
  let during = "";
  await run(async () => {
    during = store.error;
    await failing();
  });
  assert.equal(during, "MusicBrainz is busy.");
  // The same words again count as a new message, so they are read out again.
  assert.equal(store.failures, first + 1);
  await run(async () => "done");
  assert.equal(store.error, "");
});

test("why an undo ended stays on screen while History is loaded again", async () => {
  for (const message of [UNDO_STOPPED, "Renamed file changed; recovery stopped: /m/a.mkv"]) {
    fakeApi({
      history: async () => [],
      undo: async () => {
        throw new Error(message);
      },
    });
    await runBatch("undo", () => api.undo("b"), () => loadHistory());
    assert.equal(store.error, message);
    assert.equal(store.batch, null);
  }
  // The next action that goes through clears it.
  await run(async () => "done");
  assert.equal(store.error, "");
});

test("a source's wait is announced once as it begins, and lookups say when they start and finish", async () => {
  let sendUpdate: (update: QueueUpdate) => void = () => {};
  fakeApi({ onQueue: ((listener: (update: QueueUpdate) => void) => (sendUpdate = listener)) as never });
  await init();
  store.queue.lookups = null;
  const heard: string[] = [];
  const said = async () => {
    await settle();
    heard.push(store.notice);
  };
  sendUpdate({ groups: [], lookups: { done: 0, total: 3, waiting: null } });
  await said();
  sendUpdate({ groups: [], lookups: { done: 0, total: 3, waiting: { source: "MusicBrainz", until: Date.now() + 2000 } } });
  await said();
  // The same source waiting longer is not said again; the footer counts it down.
  store.notice = "";
  sendUpdate({ groups: [], lookups: { done: 1, total: 3, waiting: { source: "MusicBrainz", until: Date.now() + 4000 } } });
  await said();
  sendUpdate({ groups: [], lookups: null });
  await said();
  assert.deepEqual(heard, [
    "Looking up 3 groups.",
    "MusicBrainz is busy. Lookups will carry on when it answers.",
    "",
    "Lookups finished.",
  ]);
});

test("files being read are counted, open Matching once they are in, and say so when none were", async () => {
  let tell: (reading: Reading | null) => void = () => {};
  let sendUpdate: (update: QueueUpdate) => void = () => {};
  const calls = fakeApi({
    onReading: ((listener: typeof tell) => (tell = listener)) as never,
    onQueue: ((listener: typeof sendUpdate) => (sendUpdate = listener)) as never,
    stop: async () => tell(null),
  });
  await init();
  await go("add");
  tell({ files: 0 });
  tell({ files: 12 });
  assert.equal(store.reading?.files, 12);
  assert.equal(store.page, "add");
  // Their lookups may still be running: the page does not wait for the call to return.
  tell({ files: 14, added: 14, unread: 0 });
  await settle();
  assert.deepEqual([store.reading?.files, store.page, store.nothing], [14, "review", ""]);
  // Until the queue has them it still says it is reading, and it is too late to stop.
  await stopReading();
  assert.ok(!calls.includes("stop"));
  sendUpdate({ groups: [group("a", "matching")], order: ["a"], lookups: null });
  assert.equal(store.reading, null);

  await go("add");
  tell({ files: 0 });
  tell({ files: 14, added: 0, unread: 0 });
  await settle();
  assert.deepEqual([store.page, store.nothing], ["add", "Those 14 files are in the queue already."]);
  // Reading again takes the last message away, and a stop leaves none.
  tell({ files: 0 });
  assert.equal(store.nothing, "");
  await stopReading();
  await settle();
  assert.ok(calls.includes("stop"));
  assert.deepEqual([store.reading, store.nothing, store.notice], [null, "", "Stopped. Nothing was added."]);
  tell({ files: 0 });
  tell({ files: 0, added: 0, unread: 0 });
  assert.equal(store.nothing, "No video or music files were found there.");
  // What could not be read is listed on Matching, so that is where the message is read.
  tell({ files: 0, added: 0, unread: 2 });
  await settle();
  assert.deepEqual([store.page, store.nothing], ["review", "No video or music files were found there. 2 items could not be read."]);
  // Someone who has gone elsewhere stays there.
  await go("settings");
  tell({ files: 3, added: 3, unread: 0 });
  await settle();
  assert.equal(store.page, "settings");
});

test("History is empty only once it has been read, and keeps what it had when it cannot be", async () => {
  const batch = { id: "one", createdAt: "", count: 1, status: "complete", outcomes: { done: 1 }, root: "" } as const;
  const change: BatchChange = { type: "mkdir", target: "/m", outcome: "done" };
  let changes: (value: BatchChange[]) => void = () => {};
  const answers = { history: async (): Promise<(typeof batch)[]> => { throw new Error("The disk could not be read."); } };
  fakeApi({ history: () => answers.history(), batch: () => new Promise((resolve) => (changes = resolve)) });
  await go("history");
  assert.deepEqual([store.historyRead, store.error], [false, "The disk could not be read."]);
  const failing = answers.history;
  answers.history = async () => [batch];
  const first = loadHistory();
  await settle();
  changes([change]);
  await first;
  assert.deepEqual([store.historyRead, store.batches.length, store.changesOf], [true, 1, "one"]);
  // Read again, the changes on screen stay until the new ones are here.
  const second = loadHistory();
  await settle();
  assert.deepEqual(store.changes, [change]);
  changes([]);
  await second;
  assert.deepEqual(store.changes, []);
  answers.history = failing;
  await loadHistory();
  assert.equal(store.batches.length, 1);
});

test("a preview being worked out again is not applied", async () => {
  const calls = fakeApi();
  store.page = "preview";
  store.preview = { id: "one", blocked: false, groups: [], counts: {} } as never;
  store.previewLoading = true;
  await apply();
  assert.ok(!calls.includes("apply"));
});

test("settings changed from the zoom keys reach the store", async () => {
  let tell: (settings: AppSettings) => void = () => {};
  fakeApi({ onSettings: ((listener: (settings: AppSettings) => void) => (tell = listener)) as never });
  await init();
  tell({ ...store.settings, zoom: 125 });
  assert.equal(store.settings.zoom, 125);
});

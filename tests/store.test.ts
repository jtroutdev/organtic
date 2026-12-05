import test from "node:test";
import assert from "node:assert/strict";
import type { MediaApi } from "../core/api.ts";
import type { BatchChange, QueueGroup, QueueUpdate } from "../core/types.ts";
import {
  confirmAndNext,
  go,
  init,
  loadHistory,
  restoreProblems,
  restoreQueue,
  run,
  selectNext,
  showBatch,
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

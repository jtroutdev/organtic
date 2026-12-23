import { reactive } from "vue";
import type { AboutState, MediaApi } from "../core/api.ts";
import { applyQueueUpdate } from "../core/queueUpdate.ts";
import type { Unmade } from "../core/batch.ts";
import type { RestoreReport, SavedQueueSummary } from "../core/savedQueue.ts";
import { DEFAULT_SETTINGS } from "../core/settings.ts";
import type {
  AppSettings,
  BatchChange,
  BatchProgress,
  Reading,
  BatchSummary,
  GroupStatus,
  PreviewState,
  QueueGroup,
  QueueState,
  SourcesState,
} from "../core/types.ts";
import { demoApi } from "./demo.ts";
import type { Tone } from "./tone.ts";

/**
 * What the store talks to. The browser stand-in by default, so this module reaches for no
 * window of its own and can be driven by its own tests; `src/main.ts` hands it the desktop
 * bridge when the app has one.
 */
export let api: MediaApi = demoApi;
export function useApi(next: MediaApi) {
  api = next;
}

export type Page = "add" | "review" | "preview" | "history" | "settings";
export type Filter = "all" | "todo" | "confirmed";

/** Pill colour and wording for each state a group can be in. */
export const STATUS: Record<GroupStatus, [tone: Tone, label: string]> = {
  matching: ["off", "Looking up"],
  suggested: ["off", "Suggested"],
  review: ["warn", "Check this match"],
  unmatched: ["bad", "Choose a match"],
  confirmed: ["ok", "Confirmed"],
};

export const store = reactive({
  page: "review" as Page,
  /** The wizard page last shown, which the stepper keeps marking from History and Settings. */
  wizard: "review" as "add" | "review" | "preview",
  queue: {
    groups: [],
    skipped: [],
    unread: [],
    lookups: null,
  } as QueueState,
  settings: DEFAULT_SETTINGS as AppSettings,
  sources: { tmdb: "none", tvdb: "none", canSave: false } as SourcesState,
  about: { version: "", logFile: null } as AboutState,
  /** Something from start-up the person should know, such as settings that could not be read. */
  startNotice: "",
  /** The queue the last run saved, while it can still be restored. */
  saved: null as SavedQueueSummary | null,
  filter: "all" as Filter,
  selected: null as string | null,
  preview: null as PreviewState | null,
  /** A preview is being built. With none to show yet, the page draws its outline instead. */
  previewLoading: false,
  /** The group shown in Preview, or null for the summary of them all. */
  previewSelected: null as string | null,
  applied: null as {
    completed: number;
    /** The folders the batch organised into, one unless groups were sent to different ones. */
    destinations: string[];
    warnings: Unmade[];
    /** Why the batch ended before its last change; empty when it did not. */
    stopped: string;
    /** How many changes it had to make. */
    total: number;
  } | null,
  batches: [] as BatchSummary[],
  batchSelected: null as string | null,
  /** The changes of the batch named by `changesOf`, loaded when it is selected. */
  changes: null as BatchChange[] | null,
  changesOf: null as string | null,
  section: "naming",
  /** Why the last action failed. It stays until it is dismissed or an action goes through. */
  error: "",
  /** Counts failures, so one with the same words as the last is still read out. */
  failures: 0,
  /** The latest outcome, read out by screen readers without moving focus. */
  notice: "",
  /** Counts completed page changes, so focus can move once the new page has its content. */
  visits: 0,
  /** Something the person asked for is still on its way; true while any of them is. */
  busy: false,
  /**
   * The batch being applied or undone, from the moment it is asked for until it returns. While
   * one runs the window holds still: no page changes and nothing is added, so Stop is the one
   * thing that can end it.
   */
  batch: null as BatchProgress["kind"] | null,
  /** Stop was pressed and the batch is finishing the file in hand. */
  stopping: false,
  /** Files being read into the queue; null when none are. */
  reading: null as Reading | null,
  /** Why adding added nothing. It stays until it is dismissed or files are read again. */
  nothing: "",
  /** Files are held over the window. */
  dropping: false,
  /** History has been read once, so an empty list means that there is nothing in it. */
  historyRead: false,
  /** How far the running batch or undo has got; null when none is running. */
  progress: null as BatchProgress | null,
});

export function announce(message: string) {
  // Cleared first so repeating the same message is still read out.
  store.notice = "";
  queueMicrotask(() => (store.notice = message));
}

/** A message that may have come from the system without its full stop. */
export const sentence = (text: string) => text.replace(/[^.!?]$/, "$&.");
export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;
export const confirmed = () =>
  store.queue.groups.filter((group) => group.status === "confirmed");
/** Groups still waiting on the user. Preview opens once every group is confirmed or removed. */
export const unconfirmed = () =>
  store.queue.groups.filter((group) => group.status !== "confirmed").length;
export const canPreview = () => confirmed().length > 0 && !unconfirmed();
export const filtered = (): QueueGroup[] =>
  store.queue.groups.filter((group) =>
    store.filter === "todo"
      ? group.status !== "confirmed"
      : store.filter === "confirmed"
        ? group.status === "confirmed"
        : true,
  );

/** The group shown on Review: the selected one, or the first in the current filter. */
export function currentGroup(): QueueGroup | undefined {
  const groups = filtered();
  return groups.find((group) => group.key === store.selected) ?? groups[0];
}
/** A candidate's own name, since its position in the list is not stable while a lookup runs. */
export const idOf = (candidate: { provider: string; id: unknown }) =>
  `${candidate.provider}-${String(candidate.id)}`;
export const nameOf = (group: QueueGroup) => {
  const chosen = group.chosen == null ? null : group.candidates[group.chosen];
  return chosen
    ? `${chosen.title} (${chosen.year ?? "year unknown"})`
    : group.parsedTitle || "Unnamed";
};
/** Selects the next group still needing attention after `from`, wrapping round. */
export function selectNext(from: string) {
  const all = store.queue.groups;
  const index = all.findIndex((group) => group.key === from);
  const rest = [...all.slice(index + 1), ...all.slice(0, index)];
  store.selected =
    (rest.find((group) => group.status !== "confirmed") ?? rest[0])?.key ?? null;
}
export async function confirmAndNext() {
  const group = currentGroup();
  if (
    !group ||
    group.chosen == null ||
    group.status === "matching" ||
    group.status === "confirmed"
  )
    return;
  await run(() => api.confirm(group.key));
  announce(`Confirmed ${nameOf(group)}.`);
  selectNext(group.key);
}

/** An error's message, without the wrapping Electron adds on its way from the desktop process. */
export const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );

/**
 * Actions still on their way. Counted, not flagged: one that ends while a batch is running, such
 * as loading History, must not leave the window looking idle and the batch's progress unheard.
 */
let actions = 0;
/** Says on screen why something failed. */
export function fail(error: unknown) {
  store.error = messageOf(error);
  store.failures++;
}
/**
 * Runs an action whose work shows on its own group, such as switching to another match, and
 * turns a failure into a message on screen. The rest of the window is not held for it.
 */
export async function runAside<T>(action: () => Promise<T>): Promise<T | undefined> {
  // The last message stays while the action is tried again, so the page does not jump twice.
  const before = store.failures;
  try {
    const result = await action();
    // Nor does what is loaded again after a batch or an undo take away why it ended.
    if (store.failures === before && !store.batch) store.error = "";
    return result;
  } catch (error) {
    fail(error);
    return undefined;
  }
}
/**
 * Runs one user action as `runAside` does, and holds the window until it returns. Requests that
 * start lookups return once the queue has the change, so the window is never held for a source.
 */
export async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
  actions++;
  store.busy = true;
  try {
    return await runAside(action);
  } finally {
    store.busy = --actions > 0;
  }
}

/**
 * Runs an apply or an undo as one action, and only when no batch is running: a second request,
 * from a shortcut or a second press, is passed over rather than refused with an error, which
 * would also clear the running batch's progress. `after` puts its outcome on screen before the
 * window is let go, so the page the batch ends on is the one focus is moved to.
 */
export async function runBatch<T>(
  kind: BatchProgress["kind"],
  action: () => Promise<T>,
  after: (result: T | undefined) => Promise<void> | void,
) {
  if (store.batch) return;
  store.batch = kind;
  store.error = "";
  store.stopping = false;
  try {
    await after(await run(action));
  } finally {
    store.batch = null;
    store.stopping = false;
    store.progress = null;
  }
}

/**
 * The preview being built. One is built at a time: a change to the queue while it is on its
 * way asks for one more once it is back, however many changes there were.
 */
let loading: Promise<void> | null = null;
let again = false;
async function buildPreview() {
  store.previewLoading = true;
  try {
    do {
      again = false;
      if (!confirmed().length) {
        store.preview = null;
        continue;
      }
      try {
        store.preview = await api.preview();
      } catch (error) {
        store.preview = null;
        fail(error);
      }
    } while (again);
  } finally {
    store.previewLoading = false;
  }
}
async function loadPreview() {
  if (loading) {
    again = true;
    return loading;
  }
  loading = buildPreview();
  try {
    await loading;
  } finally {
    loading = null;
  }
}

export async function loadHistory() {
  const batches = await run(() => api.history());
  // What was on screen stays when it could not be read again.
  if (!batches) return;
  store.batches = batches;
  store.historyRead = true;
  const kept = store.batches.find((batch) => batch.id === store.batchSelected);
  // The batch on screen may have changed since, so its changes are read again; until they are
  // here the ones on screen stay.
  await showBatch((kept ?? store.batches[0])?.id, true);
}

let changesWanted: string | undefined;
/** Selects a batch in History and loads its changes, unless they are on screen already. */
export async function showBatch(id: string | undefined, again = false) {
  store.batchSelected = id ?? null;
  if (!id || (store.changesOf === id && !again)) return;
  changesWanted = id;
  if (store.changesOf !== id) {
    store.changes = null;
    store.changesOf = null;
  }
  // An unreadable record has no changes to show.
  if (store.batches.find((batch) => batch.id === id)?.status === "damaged") return;
  try {
    const changes = await api.batch(id);
    // Another batch was chosen while this one loaded.
    if (changesWanted !== id) return;
    store.changes = changes;
    store.changesOf = id;
  } catch (error) {
    if (changesWanted === id) fail(error);
  }
}

export async function go(page: Page) {
  // A running batch keeps its page on screen until it ends.
  if (store.batch) return;
  store.page = page;
  store.error = "";
  // Leaving the result of a batch starts the next one from the queue.
  if (page !== "preview" && store.applied) store.wizard = "review";
  if (page !== "preview") store.applied = null;
  // Coming from the queue, Preview opens on its summary; back from History or Settings it is as it was left.
  if (page === "add" || page === "review") store.previewSelected = null;
  if (page === "add" || page === "review" || page === "preview") store.wizard = page;
  if (page === "preview") await loadPreview();
  if (page === "history") await loadHistory();
  store.visits++;
}

export async function saveSettings(change: Partial<AppSettings>) {
  // A plain copy: the desktop bridge cannot pass the reactive proxy around the nested templates.
  const settings: AppSettings = JSON.parse(
    JSON.stringify({ ...store.settings, ...change }),
  );
  const saved = await run(() => api.saveSettings(settings));
  if (saved) {
    store.settings = saved;
    announce("Settings saved.");
  }
  return !!saved;
}

export async function apply() {
  const preview = store.preview;
  // One that is being worked out again no longer says what would happen.
  if (!preview || preview.blocked || store.previewLoading || store.page !== "preview") return;
  await runBatch(
    "apply",
    () => api.apply(preview.id),
    (result) => showOutcome(preview, result),
  );
}

/** What a batch's outcome leaves on screen: Preview again from what is left, or Done. */
async function showOutcome(
  preview: PreviewState,
  result: Awaited<ReturnType<MediaApi["apply"]>> | undefined,
) {
  store.previewSelected = null;
  if (!result) {
    // Nothing was changed. Preview is built again, which can fail while the queue is still
    // catching up; the batch's own message is the one to keep.
    const message = store.error;
    await loadPreview();
    if (message) store.error = message;
    return;
  }
  const left = result.warnings.length;
  announce(
    `${sentence(result.stopped ?? "")} ${plural(result.completed, "change")} made.${left ? ` ${left} could not be made.` : ""}`.trim(),
  );
  const destinations = [...new Set(preview.groups.map((group) => group.destination))];
  store.applied = {
    completed: result.completed,
    destinations,
    warnings: result.warnings,
    stopped: result.stopped ?? "",
    total: preview.counts.operations,
  };
  store.preview = null;
}

/** Stop was pressed while files were read; whether it was in time is known when reading ends. */
let stopAsked = false;
/** Files were read and are on their way into a queue that was empty: the page says so until then. */
let arriving = false;
/** Gives up reading files. Nothing is added, unless they were all in just before. */
export async function stopReading() {
  if (!store.reading || arriving) return;
  stopAsked = true;
  await api.stop();
}

/** Asks the running batch or undo to stop once the file in hand is done. */
export async function stop() {
  if (!store.batch || store.stopping) return;
  // Not through run(): the batch it stops is still the action in progress.
  store.stopping = true;
  try {
    await api.stop();
    announce("Stopping after the file in hand.");
  } catch (error) {
    store.stopping = false;
    fail(error);
  }
}

/** The file's own name, from a path in either system's form. */
const fileName = (value: string) => value.split(/[\\/]/).pop() || value;
/** A few names and how many more, as a sentence ends a list. */
function some(names: string[]) {
  const shown = names.slice(0, 3);
  const rest = names.length - shown.length;
  if (rest) return `${shown.join(", ")} and ${rest} more`;
  const last = shown.pop() ?? "";
  return shown.length ? `${shown.join(", ")} and ${last}` : last;
}

/** What a restore could not bring back as it was, in words; empty when everything came back. */
export function restoreProblems(report: RestoreReport): string {
  return [
    report.missing.length
      ? `${plural(report.missing.length, "file")} from the saved queue ${report.missing.length === 1 ? "was" : "were"} not found again and ${report.missing.length === 1 ? "is" : "are"} left out: ${some(report.missing.map((item) => fileName(item.path)))}.`
      : "",
    report.changed.length
      ? `${plural(report.changed.length, "file")} changed since the queue was saved, so any numbers corrected by hand for ${report.changed.length === 1 ? "it were" : "them were"} dropped: ${some(report.changed.map(fileName))}.`
      : "",
    report.destinations.length
      ? `The folder chosen for ${some(report.destinations)} is gone or on another drive, so ${report.destinations.length === 1 ? "it is" : "they are"} organised where ${report.destinations.length === 1 ? "its" : "their"} files were added from.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const emptyQueue = () => !store.queue.groups.length && !store.queue.skipped.length;
/** Follows files being read, and says so when nothing came of it. */
function follow(reading: Reading | null) {
  if (reading && !store.reading) store.nothing = "";
  const ended = reading?.added !== undefined || !reading;
  if (!reading && stopAsked) announce("Stopped. Nothing was added.");
  if (ended) stopAsked = false;
  // Matching is Add files until the queue holds something, which takes a moment for many files.
  arriving = !!reading?.added && emptyQueue();
  store.reading = ended && !arriving ? null : reading;
  if (reading?.added === undefined) return;
  const { files, added, unread } = reading;
  // Matching has the files now, while their lookups run, and it lists what could not be read.
  if (store.page === "add" && (added || unread)) void go("review");
  if (!added)
    store.nothing = files
      ? `${files === 1 ? "That file is" : `Those ${files} files are`} in the queue already.`
      : `No video or music files were found there.${unread ? ` ${plural(unread, "item")} could not be read.` : ""}`;
}

/** Brings back the queue the last run saved, and says what could not come back as it was. */
export async function restoreQueue() {
  await go("review");
  try {
    const report = await run(() => api.restoreQueue());
    if (!report) return;
    announce(
      `Restored ${plural(report.files, "file")} in ${plural(report.groups, "group")}.`,
    );
    const problems = restoreProblems(report);
    if (problems) store.startNotice = problems;
  } finally {
    // Offered once: the saved queue is in the queue now, or could not be read.
    store.saved = null;
  }
}

export async function init() {
  api.onProgress((progress) => {
    // A last report can arrive after the call it belongs to has returned.
    if (store.batch === progress.kind) store.progress = progress;
  });
  api.onReading(follow);
  // The interface's size, changed from its keys: Settings shows the size in use.
  api.onSettings((settings) => {
    store.settings = settings;
  });
  api.onQueue((update) => {
    if (update.lookups && !store.queue.lookups)
      announce(`Looking up ${plural(update.lookups.total, "group")}.`);
    if (!update.lookups && store.queue.lookups) announce("Lookups finished.");
    // Said once as a wait begins; the footer counts it down for those who can see it.
    const waiting = update.lookups?.waiting;
    if (waiting && waiting.source !== store.queue.lookups?.waiting?.source)
      announce(`${waiting.source} is busy. Lookups will carry on when it answers.`);
    // What is on screen in Preview must always match the queue it was built from. It is built
    // from confirmed groups only, so it is built again when one is added, changed or removed,
    // not for a lookup elsewhere in the queue.
    const shown = new Set(confirmed().map((group) => group.key));
    const affects =
      !!update.order ||
      update.groups.some((group) => group.status === "confirmed" || shown.has(group.key));
    applyQueueUpdate(store.queue, update);
    // Adding files starts a new queue, which takes the saved one's place.
    if (store.saved && !emptyQueue()) store.saved = null;
    if (arriving && !emptyQueue()) {
      arriving = false;
      store.reading = null;
    }
    if (affects && store.page === "preview" && !store.applied) void loadPreview();
  });
  const loaded = await run(() => api.load());
  if (!loaded) return;
  store.queue = loaded.queue;
  store.settings = loaded.settings;
  store.sources = loaded.sources;
  store.about = loaded.about;
  store.startNotice = loaded.notice ?? "";
  store.saved = loaded.saved;
}

<script setup lang="ts">
import { computed, nextTick, ref, toRaw, watch } from "vue";
import { commonFolder } from "../../core/paths.ts";
import type {
  Catalogue,
  MediaKind,
  QueueFile,
} from "../../core/types.ts";
import ActionButton from "../components/ActionButton.vue";
import AppDialog from "../components/AppDialog.vue";
import CandidateDetails from "../components/CandidateDetails.vue";
import EpisodeCode from "../components/EpisodeCode.vue";
import FilePath from "../components/FilePath.vue";
import InFolder from "../components/InFolder.vue";
import NameRow from "../components/NameRow.vue";
import AsideList from "../components/AsideList.vue";
import GroupHeading from "../components/GroupHeading.vue";
import FloatingBar from "../components/FloatingBar.vue";
import FileRow from "../components/FileRow.vue";
import GroupRow from "../components/GroupRow.vue";
import InlineAsk from "../components/InlineAsk.vue";
import LookupProgress from "../components/LookupProgress.vue";
import ReadingFiles from "../components/ReadingFiles.vue";
import { useHeld } from "../held.ts";
import ItemHeader from "../components/ItemHeader.vue";
import ListHeader from "../components/ListHeader.vue";
import PaneSection from "../components/PaneSection.vue";
import MatchCard from "../components/MatchCard.vue";
import MergeDialog from "../components/MergeDialog.vue";
import SegmentedSet from "../components/SegmentedSet.vue";
import SelectInput from "../components/SelectInput.vue";
import SortHeading from "../components/SortHeading.vue";
import SplitView from "../components/SplitView.vue";
import StatusPill from "../components/StatusPill.vue";
import StatusText from "../components/StatusText.vue";
import StepFooter from "../components/StepFooter.vue";
import TextInput from "../components/TextInput.vue";
import TickBox from "../components/TickBox.vue";
import ViewTab from "../components/ViewTab.vue";
import WebLink from "../components/WebLink.vue";
import { trackNumberErrors } from "../../core/music.ts";
import { episodeNumberErrors } from "../../core/parse.ts";
import { focusOn } from "../focus.ts";
import { vTip } from "../tip.ts";
import {
  STATUS,
  announce,
  api,
  confirmAndNext,
  confirmed,
  currentGroup,
  fail,
  filtered,
  go,
  idOf,
  nameOf,
  plural,
  run,
  runAside,
  selectNext,
  store,
  unconfirmed,
  stopReading,
} from "../store.ts";
import type { Filter } from "../store.ts";

const groups = computed(filtered);
const group = computed(currentGroup);
const match = computed(() =>
  group.value?.chosen == null
    ? null
    : group.value.candidates[group.value.chosen],
);
const suggested = computed(
  () => store.queue.groups.filter((item) => item.status === "suggested").length,
);
const readyFiles = computed(() =>
  confirmed().reduce(
    (total, item) =>
      total + item.files.filter((file) => file.target && !file.excluded).length,
    0,
  ),
);
const waiting = computed(unconfirmed);
/** Why Preview cannot be opened yet, said beside its button and by the button itself. */
const notReady = computed(() =>
  waiting.value
    ? `${plural(waiting.value, "group")} left to confirm`
    : readyFiles.value
      ? undefined
      : "No confirmed file has a match",
);
// Clearing takes every confirmation with it, so it asks once more.
const clearing = ref(false);
async function keepQueue() {
  clearing.value = false;
  await focusOn("#clear-queue");
}
// A file left out of the batch is no longer a problem to solve.
const isProblem = (file: QueueFile) => !!file.issue && !file.excluded;
const filters: [Filter, string][] = [
  ["all", "All"],
  ["todo", "Needs you"],
  ["confirmed", "Confirmed"],
];
const countFor = (filter: Filter) =>
  store.queue.groups.filter((item) =>
    filter === "all" ? true : (item.status === "confirmed") === (filter === "confirmed"),
  ).length;

// The search form starts from the selected group and is the user's to edit.
const query = ref("");
const kind = ref<MediaKind | "anime">("movie");
watch(
  () => [group.value?.key, group.value?.query, group.value?.kind, group.value?.anime],
  () => {
    if (!group.value) return;
    query.value = group.value.query;
    kind.value = group.value.anime ? "anime" : group.value.kind;
  },
  { immediate: true },
);
const SOURCES = { tmdb: "TMDB", tvmaze: "TVmaze", kitsu: "Kitsu", musicbrainz: "MusicBrainz" };
const kinds = computed<[MediaKind | "anime", string, string?][]>(() => [
  ["movie", "Film"],
  ["tv", "TV"],
  ["anime", "Anime", `Also searches Kitsu, as a ${group.value?.kind === "tv" ? "show" : "film"}`],
]);
const NUMBERINGS: [Catalogue, string, string?][] = [
  ["tmdb", "TMDB"],
  ["tvdb", "TVDB", "Places more specials; needs the show set to TVDB ordering in Plex"],
];

// Everything known about a candidate stays in a dialog until it is needed to tell two apart.
const details = ref<InstanceType<typeof CandidateDetails>>();
/** The match being switched to, while what its files will be called is fetched. */
const choosing = ref<{ key: string; index: number; from: number | null } | null>(null);
/** The match in use, which stays the one it was until the files have their names from another. */
const inUse = computed(() =>
  choosing.value?.key === group.value?.key ? (choosing.value?.from ?? null) : (group.value?.chosen ?? null),
);
async function choose(index: number) {
  const { key, chosen } = group.value!;
  const mine = { key, index, from: chosen };
  choosing.value = mine;
  await runAside(() => api.choose(key, index));
  // Another group's match may be on its way by now.
  if (toRaw(choosing.value) === mine) choosing.value = null;
  await nextTick();
  // The button that was pressed goes once its match is in use. The keyboard stays on that card,
  // unless the person has moved on meanwhile.
  if (group.value?.key === key && document.activeElement === document.body)
    await focusOn(`.strip>:nth-child(${index + 1}) button`);
}
// How the group was read and why this match was offered.
const why = computed(() => {
  const current = group.value;
  if (!current) return "";
  const read =
    match.value && current.parsedTitle.toLowerCase() !== match.value.title.toLowerCase()
      ? `Read as “${current.parsedTitle}”. `
      : "";
  return read + current.reason;
});
/** Coloured only when the group waits on the person; the pill beside its name says the rest. */
const whyTone = computed(() => {
  const status = group.value?.status;
  return status === "review" || status === "unmatched" ? STATUS[status][0] : "off";
});
/** What an empty view of the queue means. */
const nothing = computed(() =>
  store.filter === "todo" ? "Every group is confirmed. Preview shows their new names." : "No group is confirmed yet.",
);

const reading = useHeld(() => !!store.reading);
/** Holds what acts on the group on screen: its own lookup, which holds no other group, or an action. */
const busy = computed(() => store.busy || group.value?.status === "matching");
/** The group is being looked up. Switching to another match shows on that match's card instead. */
const matching = computed(
  () => group.value?.status === "matching" && choosing.value?.key !== group.value.key,
);
/** Its lookup has lasted long enough to say why the match cannot be confirmed yet. */
const unsettled = useHeld(() => group.value?.status === "matching");
// The file set aside that is on its way into the queue, shown on its own button.
const including = ref<string | null>(null);
async function include(fileId: string) {
  including.value = fileId;
  await run(() => api.include(fileId));
  including.value = null;
}
async function remove() {
  const current = group.value!;
  selectNext(current.key);
  await run(() => api.remove(current.key));
  announce(`Removed ${nameOf(current)} from the queue.`);
  // The button that had focus went with the group.
  await focusOn(".pane");
}
async function confirmAll() {
  await run(api.confirmSuggested);
  announce("Suggested groups confirmed.");
  // The bar that held the button goes once nothing is left to confirm.
  await focusOn(".pane");
}
// Ticked groups are merged or removed together. Only those in the current view count, so
// nothing out of sight is changed.
const tickedKeys = ref<string[]>([]);
const tickedSet = computed(() => new Set(tickedKeys.value));
const ticked = computed(() => groups.value.filter((item) => tickedSet.value.has(item.key)));
// Where a shift-click range starts: the last group ticked or unticked.
let anchor: string | null = null;
function tick(key: string, on: boolean, range: boolean) {
  const keys = groups.value.map((item) => item.key);
  const from = range && anchor ? keys.indexOf(anchor) : -1;
  const at = keys.indexOf(key);
  const span = from < 0 ? [key] : keys.slice(Math.min(from, at), Math.max(from, at) + 1);
  const rest = tickedKeys.value.filter((item) => !span.includes(item));
  tickedKeys.value = on ? [...rest, ...span] : rest;
  anchor = key;
}
/** Ticks every group in the view, or clears the ticks when there are any. */
async function tickAll(box: HTMLInputElement) {
  tickedKeys.value = ticked.value.length ? [] : groups.value.map((item) => item.key);
  // Clearing a mixed box leaves it ticked in the page, since its bound value was already off.
  await nextTick();
  box.checked = ticked.value.length > 0;
}
// A plain click opens a group; with Ctrl or Shift held it ticks instead.
function open(event: MouseEvent, key: string) {
  if (event.shiftKey) tick(key, true, true);
  else if (event.ctrlKey || event.metaKey) tick(key, !tickedKeys.value.includes(key), false);
  else store.selected = key;
}
/** Unticks the files. Focus stays on the list, or returns to it from the bar, which goes. */
async function clearPicked(event: KeyboardEvent) {
  const from = pickedHere.value[0];
  const at = event.target as HTMLElement;
  // In the form a row opens, Escape closes the form.
  if (!from || at.closest(".edit")) return;
  picked.value = [];
  announce("Selection cleared.");
  if (!at.closest(".files")) await focusOn(`[data-file="${CSS.escape(from)}"] input`);
}
/** Clears the ticks and hands focus back to the list, since the bar it may have been on goes. */
function clearTicks() {
  if (!ticked.value.length) return;
  untick();
  announce("Selection cleared.");
  void focusOn('.item[aria-current="true"]');
}
function untick() {
  tickedKeys.value = [];
}
// Ticks belong to the tab they were made in.
watch(
  () => store.filter,
  () => {
    untick();
    anchor = null;
  },
);
// Merging asks which group to keep: one of the ticked groups, or, for the group on screen, any other.
const mergeDialog = ref<InstanceType<typeof MergeDialog>>();
const mergeScope = ref<"ticked" | "group">("group");
const mergeTo = ref("");
// Music and video never share a group, so neither is offered the other.
const mergeable = computed(() =>
  others.value.filter((item) => (item.kind === "music") === (group.value?.kind === "music")),
);
const mixed = computed(() => new Set(ticked.value.map((item) => item.kind === "music")).size > 1);
const mergeOptions = computed(() =>
  mergeScope.value === "ticked" ? ticked.value : mergeable.value,
);
function startMerge(scope: "ticked" | "group") {
  mergeScope.value = scope;
  // Of the ticked groups, the one on screen is kept unless another is picked, else the first matched.
  // Any other group is as likely as the next, so then the person picks, unless there is only one.
  const options = mergeOptions.value;
  const kept =
    scope === "group" && options.length > 1
      ? undefined
      : (options.find((item) => item.key === group.value?.key) ??
        options.find((item) => item.chosen != null) ??
        options[0]);
  mergeTo.value = kept?.key ?? "";
  mergeDialog.value?.open();
}
async function merge() {
  const to = mergeTo.value;
  if (store.busy || !mergeOptions.value.some((item) => item.key === to)) return;
  const from =
    mergeScope.value === "ticked"
      ? ticked.value.filter((item) => item.key !== to)
      : store.queue.groups.filter((item) => item.key === group.value?.key);
  if (!from.length) return;
  const words = from.length > 1 ? plural(from.length, "group") : nameOf(from[0]!);
  const target = await run(() =>
    api.moveFiles(
      from.flatMap((item) => item.files.map((file) => file.id)),
      to,
    ),
  );
  if (!target) return;
  untick();
  store.selected = target;
  announce(`Merged ${words} into ${nameOf(group.value!)}.`);
  await focusOn(".pane");
}
async function removeTicked() {
  if (store.busy) return;
  const keys = ticked.value.map((item) => item.key);
  const all = store.queue.groups;
  const at = all.findIndex((item) => item.key === group.value?.key);
  if (keys.includes(all[at]?.key ?? "")) {
    const rest = [...all.slice(at + 1), ...all.slice(0, at)].filter(
      (item) => !keys.includes(item.key),
    );
    store.selected =
      (rest.find((item) => item.status !== "confirmed") ?? rest[0])?.key ?? null;
  }
  // One request, so the queue is sent once however many groups were ticked.
  await run(() => api.remove(keys));
  untick();
  announce(`Removed ${plural(keys.length, "group")} from the queue.`);
  await focusOn(".pane");
}
// Splitting: ticked files move to another group or a new one.
const NEW_GROUP = "";
const picked = ref<string[]>([]);
const moveTo = ref(NEW_GROUP);
const others = computed(() =>
  store.queue.groups.filter((item) => item.key !== group.value?.key),
);
// A lone file in the only group has nowhere to go.
const canMove = computed(
  () => (group.value?.files.length ?? 0) > 1 || others.value.length > 0,
);
// Only files still in this group count, in case the queue changed underneath the ticks.
const pickedHere = computed(() =>
  picked.value.filter((id) => group.value?.files.some((file) => file.id === id)),
);
// A show with a thousand episodes asks this once per row, so it is a set, not a search.
const pickedSet = computed(() => new Set(picked.value));
const allPicked = computed(
  () => !!group.value && pickedHere.value.length === group.value.files.length,
);
// As in the queue, Shift ticks every file from the last one ticked to this one.
let pickedLast: string | null = null;
function pickFile(id: string, on: boolean, range = false) {
  const ids = files.value.map((file) => file.id);
  const from = range && pickedLast ? ids.indexOf(pickedLast) : -1;
  const at = ids.indexOf(id);
  const span = from < 0 ? [id] : ids.slice(Math.min(from, at), Math.max(from, at) + 1);
  const rest = picked.value.filter((item) => !span.includes(item));
  picked.value = on ? [...rest, ...span] : rest;
  pickedLast = id;
}
/** The folders every file of the group is in now and will be in, each said once over its column. */
const folders = computed(() => {
  const all = group.value?.files ?? [];
  return {
    source: commonFolder(all.map((file) => file.source)),
    target: commonFolder(all.flatMap((file) => (file.target && !file.excluded && !file.issue ? [file.target] : []))),
  };
});
// The files are one stop for Tab: the row last used, or the first. Up and Down go from row to row,
// staying on the tick box or the code.
const lastStop = ref("");
const stop = computed(() =>
  files.value.some((file) => file.id === lastStop.value) ? lastStop.value : files.value[0]?.id,
);
const rowOf = (target: EventTarget | null) => (target as HTMLElement).closest<HTMLElement>("[data-file]");
function stopAt(event: FocusEvent) {
  lastStop.value = rowOf(event.target)?.dataset.file ?? lastStop.value;
}
function moveRow(event: KeyboardEvent) {
  const kind = ["input[type=checkbox]", ".ep"].find((name) => (event.target as HTMLElement).matches(name));
  if (!kind) return;
  const all = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(kind)];
  const at = all.indexOf(event.target as HTMLElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  all[to]?.focus();
  all[to]?.scrollIntoView({ block: "nearest" });
}
function pickAll(on: boolean) {
  picked.value = on ? group.value!.files.map((file) => file.id) : [];
}
async function movePicked() {
  if (store.busy || !pickedHere.value.length) return;
  const current = group.value!;
  const ids = pickedHere.value;
  const target = await run(() => api.moveFiles(ids, moveTo.value || null));
  picked.value = [];
  moveTo.value = NEW_GROUP;
  if (!target) return focusOn(".pane");
  announce(`Moved ${plural(ids.length, "file")}.`);
  // Follow the files only when the group they left no longer exists.
  if (ids.length === current.files.length) store.selected = target;
  await focusOn(".pane");
}
watch(
  () => group.value?.key,
  () => {
    picked.value = [];
    moveTo.value = NEW_GROUP;
  },
);

// One file's season and episode, or a track's disc and track, can be corrected at a time; empty
// fields mean "none".
const editing = ref<string | null>(null);
const numbers = ref({ season: "", episode: "", episodeEnd: "" });
const trackNumbers = ref({ disc: "", track: "" });
// The session's own rules, applied here so a wrong number is marked at the field it was typed in.
// They are stated once, in core/parse.ts, and the session refuses the same values.
// Nothing is marked until a save has been tried.
const numbersTried = ref(false);
/** A typed field as a number: empty is null, and anything but digits is refused by the rules. */
const typed = (value: string | number) => {
  const text = String(value).trim();
  if (text === "") return null;
  return /^\d+$/.test(text) ? Number(text) : Number.NaN;
};
const numberErrors = computed(() =>
  episodeNumberErrors({
    season: typed(numbers.value.season),
    episode: typed(numbers.value.episode),
    episodeEnd: typed(numbers.value.episodeEnd),
  }),
);
const numbersError = computed(
  () =>
    (numbersTried.value &&
      (numberErrors.value.season || numberErrors.value.episode || numberErrors.value.episodeEnd)) ||
    "",
);
// A track's rules are stated once too, in core/music.ts.
const trackErrors = computed(() =>
  trackNumberErrors({ disc: typed(trackNumbers.value.disc), track: typed(trackNumbers.value.track) }),
);
const trackError = computed(
  () => (numbersTried.value && (trackErrors.value.disc || trackErrors.value.track)) || "",
);
/** Whether this group's files have numbers to correct here: episodes, or the tracks of an album. */
const numbered = computed(() => group.value?.kind === "tv" || group.value?.kind === "music");
const saveName = computed(() =>
  group.value?.kind === "tv" ? "Save the season and episode" : "Save the disc and track",
);
function show(file: QueueFile | undefined) {
  editing.value = file?.id ?? null;
  numbersTried.value = false;
  if (!file) return;
  numbers.value = {
    season: String(file.numbers.season ?? ""),
    episode: String(file.numbers.episode ?? ""),
    episodeEnd: String(file.numbers.episodeEnd ?? ""),
  };
  trackNumbers.value = { disc: String(file.track?.disc ?? ""), track: String(file.track?.track ?? "") };
}
/** Opens a file's form, brings its row into view and puts the keyboard in it. */
async function edit(file: QueueFile) {
  show(file);
  await nextTick();
  const row = document.querySelector<HTMLElement>(`[data-file="${CSS.escape(file.id)}"]`);
  row?.scrollIntoView({ block: "nearest" });
  row?.querySelector<HTMLElement>(".edit input, .edit button")?.focus();
}
// The files can be sorted by any column; a third press of a heading puts the queue's order back.
type SortBy = "episode" | "source" | "target";
const sort = ref<{ by: SortBy; down: boolean } | null>(null);
function sortBy(by: SortBy) {
  sort.value =
    sort.value?.by !== by ? { by, down: false } : sort.value.down ? null : { by, down: true };
  announce(
    sort.value
      ? `Sorted by ${{ episode: "episode", source: "current name", target: "new name" }[by]}, ${sort.value.down ? "descending" : "ascending"}.`
      : "Back in the queue's order.",
  );
}
const direction = (by: SortBy) =>
  sort.value?.by === by ? (sort.value.down ? "desc" : "asc") : null;
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** The selected group's files in the order they are listed. */
const files = computed(() => {
  const all = group.value?.files ?? [];
  const order = sort.value;
  if (!order) return all;
  const compare = {
    episode: (a: QueueFile, b: QueueFile) =>
      (a.numbers.season ?? 0) - (b.numbers.season ?? 0) ||
      (a.numbers.episode ?? 0) - (b.numbers.episode ?? 0),
    source: () => 0,
    // A file with no new name yet goes after those that have one, whichever way the rest run.
    target: (a: QueueFile, b: QueueFile) =>
      a.target && b.target
        ? names.compare(a.target, b.target)
        : (order.down ? -1 : 1) * (Number(!a.target) - Number(!b.target)),
  }[order.by];
  return [...all].sort(
    (a, b) => (order.down ? -1 : 1) * (compare(a, b) || names.compare(a.source, b.source)),
  );
});
// An album's files can be listed against its release instead: each track with the file placed on
// it, then any file that is on none. The choice holds from album to album.
const view = ref<"files" | "tracks">("files");
const tracks = computed(() => (view.value === "tracks" ? (group.value?.tracks ?? null) : null));
const fileById = computed(() => new Map(group.value?.files.map((file) => [file.id, file])));
const offTracks = computed(() => {
  const placed = new Set(tracks.value?.map((track) => track.fileId));
  return tracks.value ? (group.value?.files.filter((file) => !placed.has(file.id)) ?? []) : [];
});
const missing = computed(() => group.value?.tracks?.filter((track) => !track.fileId).length ?? 0);
/** A length as a player shows it: 4:44, or 1:02:10 past an hour. */
function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`;
}
// Problems are walked like search results: one at a time, back and forth, each opening its form
// where it sits in the list.
const problemFiles = computed(() => files.value.filter(isProblem));
const problemAt = computed(() =>
  problemFiles.value.findIndex((file) => file.id === editing.value),
);
function step(by: 1 | -1) {
  const list = problemFiles.value;
  if (!list.length) return;
  const to =
    problemAt.value < 0
      ? by > 0
        ? 0
        : list.length - 1
      : (problemAt.value + by + list.length) % list.length;
  const file = list[to]!;
  void edit(file);
  announce(`Problem ${to + 1} of ${list.length}: ${file.issue}`);
}
/**
 * Once a problem is dealt with: on to the next one down the list, wrapping round. The call that
 * dealt with it returns only after the queue holds its result, so the list read here is current.
 */
async function onward(fileId: string) {
  await nextTick();
  const list = files.value;
  const from = list.findIndex((file) => file.id === fileId);
  const next = [...list.slice(from + 1), ...list.slice(0, Math.max(from, 0))].find(isProblem);
  if (next) return edit(next);
  // Still unsolved and the only one: stay on it.
  if (list.some((file) => file.id === fileId && isProblem(file))) return;
  closeEdit(fileId);
  announce("No problems left in this group.");
}
const includeAgain = (fileId: string) => run(() => api.exclude(fileId, false));
async function leaveOut(fileId: string) {
  if (store.busy) return;
  await run(() => api.exclude(fileId, true));
  await onward(fileId);
}
// A group opens on its first problem, without taking the keyboard from the queue.
watch(
  () => group.value?.key,
  () => show(problemFiles.value[0]),
  { immediate: true },
);
// Closing the form removes the control that had focus; hand it back to the file's episode button.
function closeEdit(fileId: string) {
  editing.value = null;
  void focusOn(`[data-file="${fileId}"] .ep`);
}
async function saveNumbers(fileId: string, thenNext = false) {
  const { season, episode, episodeEnd } = numbers.value;
  store.error = "";
  numbersTried.value = true;
  if (numbersError.value) {
    await focusOn('.edit [aria-invalid="true"]');
    return;
  }
  try {
    await api.setEpisode(fileId, {
      season: typed(season),
      episode: typed(episode)!,
      episodeEnd: typed(episodeEnd),
    });
    announce("Season and episode updated.");
    // The rest of the window can be used meanwhile, so another file or group may be on screen.
    if (editing.value !== fileId) return;
    if (thenNext) await onward(fileId);
    else closeEdit(fileId);
  } catch (error) {
    // Keep the form open so the numbers can be fixed.
    fail(error);
  }
}
async function saveTrack(fileId: string, thenNext = false) {
  store.error = "";
  numbersTried.value = true;
  if (trackError.value) {
    await focusOn('.edit [aria-invalid="true"]');
    return;
  }
  try {
    await api.setTrack(fileId, {
      disc: typed(trackNumbers.value.disc),
      track: typed(trackNumbers.value.track)!,
    });
    announce("Disc and track updated.");
    if (editing.value !== fileId) return;
    if (thenNext) await onward(fileId);
    else closeEdit(fileId);
  } catch (error) {
    fail(error);
  }
}
const setNumbering = (numbering: Catalogue) =>
  runAside(async () => {
    await api.setNumbering(group.value!.key, numbering);
    announce(`Numbered as ${numbering === "tvdb" ? "TVDB" : "TMDB"} lists them.`);
  });
const setOrdering = (id: string | null, keepNumbers: boolean) =>
  runAside(async () => {
    await api.setOrdering(group.value!.key, id, keepNumbers);
    announce("Episode order updated.");
  });
async function search() {
  await run(() =>
    api.search(group.value!.key, {
      query: query.value,
      kind: kind.value,
    }),
  );
}
</script>

<template>
  <div class="page">
    <h1 class="sr-only">Matching</h1>
    <SplitView :current="group?.key" list="Groups" detail="Selected group" :aria-busy="group?.status === 'matching'">
      <template #head>
        <ListHeader name="Queue" as="h2">
          <div class="row" role="group" aria-label="Add to the queue">
            <ActionButton icon="plus" aria-label="Add files" :disabled="store.busy" @click="run(api.addFiles)">
              Files
            </ActionButton>
            <ActionButton icon="plus" aria-label="Add folder" :disabled="store.busy" @click="run(api.addFolder)">
              Folder
            </ActionButton>
          </div>
          <template #views>
            <!-- With some ticked, the box clears them, as Escape does. -->
            <label v-if="groups.length > 1" class="pick" @keydown.esc="clearTicks">
              <TickBox
                :aria-label="ticked.length && ticked.length < groups.length ? 'Clear the selection' : 'Select all groups'"
                :checked="ticked.length === groups.length"
                :indeterminate="ticked.length > 0 && ticked.length < groups.length"
                @change="tickAll($event.target as HTMLInputElement)"
              />
            </label>
            <span class="views" role="group" aria-label="Which groups to list">
              <ViewTab
                v-for="[id, label] in filters"
                :key="id"
                :pressed="store.filter === id"
                :count="countFor(id)"
                @click="store.filter = id"
              >
                {{ label }}
              </ViewTab>
            </span>
          </template>
        </ListHeader>
      </template>
      <template v-if="store.queue.skipped.length || store.queue.unread.length" #foot>
        <AsideList v-if="store.queue.unread.length" tone="warn" :label="`${plural(store.queue.unread.length, 'item')} could not be read`">
          <NameRow v-for="item in store.queue.unread" :key="item.path" :name="item.path" :reason="item.reason" tone="warn" />
        </AsideList>
        <AsideList v-if="store.queue.skipped.length" :label="`${plural(store.queue.skipped.length, 'file')} set aside as samples or extras`">
          <NameRow v-for="file in store.queue.skipped" :key="file.id" :name="file.source" :reason="file.reason[0]!.toUpperCase() + file.reason.slice(1)">
            <ActionButton
              size="small"
              :aria-label="`Include ${file.source}`"
              :loading="including === file.id"
              :disabled="store.busy"
              @click="include(file.id)"
            >
              Include
            </ActionButton>
          </NameRow>
        </AsideList>
      </template>
      <!-- One bar for the queue as a whole: the groups in hand first, then what is running, then
           what can be confirmed at once. -->
      <template v-if="ticked.length || reading || store.queue.lookups || suggested" #float>
        <FloatingBar v-if="ticked.length" label="Selected groups" @keydown.esc="clearTicks">
          {{ ticked.length }} selected
          <template #action>
            <ActionButton
              v-if="ticked.length > 1"
              aria-haspopup="dialog"
              aria-label="Merge the selected groups"
              :blocked="mixed ? 'An album cannot be merged with a film or show' : undefined"
              :disabled="store.busy"
              @click="startMerge('ticked')"
            >
              Merge
            </ActionButton>
            <ActionButton
              :variant="ticked.length > 1 ? 'quiet' : 'default'"
              removes
              aria-label="Remove the selected groups from the queue"
              :disabled="store.busy"
              @click="removeTicked"
            >
              Remove
            </ActionButton>
          </template>
        </FloatingBar>
        <ReadingFiles v-else-if="reading && store.reading" :reading="store.reading" @stop="stopReading().then(() => focusOn('.pane'))" />
        <LookupProgress
          v-else-if="store.queue.lookups"
          :lookups="store.queue.lookups"
          @stop="run(api.cancelLookups).then(() => announce('Lookups stopped.'))"
        />
        <FloatingBar v-else label="Suggested matches">
          {{ suggested }} suggested {{ suggested === 1 ? "match" : "matches" }}
          <template #action>
            <ActionButton
              aria-label="Confirm all suggested matches"
              :disabled="store.busy"
              @click="confirmAll"
            >
              Confirm all
            </ActionButton>
          </template>
        </FloatingBar>
      </template>
      <template #side>
        <GroupRow
          v-for="item in groups"
          :key="item.key"
          :item="item"
          :current="item.key === group?.key"
          :ticked="tickedSet.has(item.key)"
          @tick="(on, range) => tick(item.key, on, range)"
          @open="open($event, item.key)"
          @keydown.esc="clearTicks"
        />
      </template>

      <template v-if="group" #item>
        <ItemHeader>
          <GroupHeading
            :kind="group.kind"
            :tone="STATUS[group.status][0]"
            :status="STATUS[group.status][1]"
          >
            {{ match?.title ?? (group.parsedTitle || "Unnamed") }}
            <span v-if="match" class="supporting">{{
              `${match.album ? `by ${match.album.artist} ` : ""}(${match.year ?? "year unknown"})`
            }}</span>
          </GroupHeading>
          <template #action>
            <ActionButton
              v-if="mergeable.length"
              variant="quiet"
              aria-haspopup="dialog"
              aria-label="Merge this group into another"
              :disabled="busy"
              :loading="matching"
              @click="startMerge('group')"
            >
              Merge
            </ActionButton>
            <ActionButton
              variant="quiet"
              removes
              aria-label="Remove this group from the queue"
              :disabled="store.busy"
              @click="remove"
            >
              Remove
            </ActionButton>
            <ActionButton
              v-if="group.status !== 'confirmed' && match"
              variant="primary"
              :blocked="unsettled ? 'It is still being looked up' : undefined"
              :disabled="busy && !unsettled"
              @click="confirmAndNext"
            >
              Confirm and next
            </ActionButton>
            <ActionButton v-else @click="selectNext(group.key)">Next group</ActionButton>
          </template>
          <template v-if="why" #more><StatusText as="p" :tone="whyTone">{{ why }}</StatusText></template>
        </ItemHeader>
      </template>
      <template v-if="group">
        <PaneSection kind="tools">
          <div class="row between">
            <form class="row" novalidate @submit.prevent="search">
              <TextInput
                id="search-title"
                v-model="query"
                v-tip="group.kind === 'music' ? 'An album, or Artist - Album to search for the artist too' : undefined"
                class="search"
                :aria-label="group.kind === 'music' ? 'Search album' : 'Search title'"
                :placeholder="group.kind === 'music' ? 'Album, or Artist - Album' : 'Title'"
                aria-required="true"
                maxlength="200"
              />
              <!-- Albums have one source and one kind, so there is nothing to choose. -->
              <SegmentedSet v-if="group.kind !== 'music'" v-model="kind" label="Type" :options="kinds" />
              <ActionButton
                type="submit"
                :blocked="query.trim() ? undefined : `Enter ${group.kind === 'music' ? 'an album' : 'a title'} to search for`"
                :disabled="busy"
                :loading="matching"
              >
                Search
              </ActionButton>
              <span v-if="group.candidates.length > 1" class="supporting">{{ group.candidates.length }} matches</span>
            </form>
            <div
              v-if="group.kind === 'tv' && group.orderings.length"
              class="row numbers sort"
            >
              <label
                >Episode order
                <SelectInput
                  class="wide"
                  :model-value="group.ordering ?? ''"
                  :disabled="busy"
                  @update:model-value="setOrdering($event || null, group.keepNumbers)"
                >
                  <option value="">Aired order</option>
                  <option
                    v-for="item in group.orderings"
                    :key="item.id"
                    :value="item.id"
                  >
                    {{ item.name }}
                  </option>
                </SelectInput></label
              >
              <label v-if="group.ordering" class="pick">
                <TickBox
                  :checked="group.keepNumbers"
                  :disabled="busy"
                  @change="
                    setOrdering(
                      group.ordering,
                      ($event.target as HTMLInputElement).checked,
                    )
                  "
                />
                Keep these numbers in the new names
              </label>
            </div>
          </div>
          <div v-if="group.numberingChoice" class="row numbers">
            <span class="fieldname"
              >Number seasons and episodes as</span
            >
            <SegmentedSet
              label="Number seasons and episodes as"
              :options="NUMBERINGS"
              :model-value="group.numbering"
              :disabled="busy"
              @update:model-value="setNumbering"
            />
          </div>
          <ul
            v-if="group.candidates.length || group.status === 'matching'"
            class="strip"
            :class="{ albums: group.kind === 'music' }"
            role="list"
            aria-label="Matches"
            :aria-busy="group.status === 'matching' || undefined"
          >
            <!-- A match being looked up takes its room at once, so the files below stay put. -->
            <MatchCard v-if="!group.candidates.length" :candidate="null" :album="group.kind === 'music'" />
            <MatchCard
              v-for="(candidate, index) in group.candidates"
              :key="idOf(candidate)"
              :candidate="candidate"
              :source="SOURCES[candidate.provider]"
              :chosen="inUse === index"
              :album="candidate.kind === 'music'"
              :disabled="busy"
              :loading="choosing?.key === group.key && choosing.index === index"
              @use="choose(index)"
              @details="details?.open(idOf(candidate))"
            />
          </ul>
        </PaneSection>
        <PaneSection kind="rows">
          <div class="files scroll" @keydown.esc="clearPicked">
            <FileRow heading>
              <span v-if="group.tracks" class="pick small">
                <TickBox
                  v-if="!tracks && canMove && group.files.length > 1"
                  aria-label="Select all files"
                  :checked="allPicked"
                  :indeterminate="pickedHere.length > 0 && !allPicked"
                  @change="pickAll(($event.target as HTMLInputElement).checked)"
                />
                <span class="views" role="group" aria-label="List the album by">
                  <ViewTab :pressed="!tracks" :count="group.files.length" @click="view = 'files'">Files</ViewTab>
                  <ViewTab
                    v-tip="missing ? `${plural(missing, 'track')} with no file` : 'Every track has a file'"
                    :pressed="!!tracks"
                    :count="group.tracks.length"
                    @click="view = 'tracks'"
                    >Tracks</ViewTab
                  >
                </span>
              </span>
              <template v-if="tracks">
                <span class="small">Title</span>
                <span class="row nowrap colhead"><span class="small">File&nbsp;</span><InFolder :folder="folders.source" /></span>
              </template>
              <span v-if="!group.tracks" class="pick small">
                <TickBox
                  v-if="canMove && group.files.length > 1"
                  aria-label="Select all files"
                  :checked="allPicked"
                  :indeterminate="pickedHere.length > 0 && !allPicked"
                  @change="pickAll(($event.target as HTMLInputElement).checked)"
                />
                <SortHeading
                  v-if="group.kind === 'tv'"
                  v-tip="'Sort by episode'"
                  :direction="direction('episode')"
                  @click="sortBy('episode')"
                >
                  {{ plural(group.files.length, "file") }}
                </SortHeading>
                <template v-else>{{ plural(group.files.length, "file") }}</template>
              </span>
              <template v-if="!tracks">
                <span class="row nowrap colhead">
                  <SortHeading :direction="direction('source')" @click="sortBy('source')">
                    Current name
                  </SortHeading>
                  <InFolder :folder="folders.source" />
                </span>
                <span class="row between nowrap">
                  <span class="row nowrap colhead">
                    <SortHeading :direction="direction('target')" @click="sortBy('target')">
                      New name
                    </SortHeading>
                    <InFolder :folder="folders.target" />
                  </span>
                  <span
                    v-if="problemFiles.length"
                    class="row nowrap problems"
                    role="group"
                    aria-label="Problems in this group"
                  >
                    <StatusPill tone="warn">{{
                      problemAt < 0
                        ? plural(problemFiles.length, "problem")
                        : `Problem ${problemAt + 1} of ${problemFiles.length}`
                    }}</StatusPill>
                    <ActionButton size="small" data-step="-1" aria-label="Previous problem" @click="step(-1)">
                      Previous
                    </ActionButton>
                    <ActionButton size="small" data-step="1" aria-label="Next problem" @click="step(1)">
                      Next
                    </ActionButton>
                  </span>
                </span>
              </template>
            </FileRow>
            <div v-if="tracks" class="rows" role="list" :aria-label="plural(tracks.length, 'track')">
              <FileRow v-for="track in tracks" :key="track.label" :problem="!track.fileId">
                <EpisodeCode :problem="!track.fileId">{{ track.label }}</EpisodeCode>
                <span class="row between nowrap"
                  ><span class="clip">{{ track.title }}</span
                  ><span v-if="track.lengthMs" class="supporting mono">{{ duration(track.lengthMs) }}</span></span
                >
                <template v-if="track.fileId && fileById.get(track.fileId)">
                  <span v-if="fileById.get(track.fileId)!.excluded" class="supporting"
                    >Left out of the next batch:
                    <FilePath :path="fileById.get(track.fileId)!.source" supporting
                  /></span>
                  <FilePath v-else :path="fileById.get(track.fileId)!.source" :within="folders.source" :tip="fileById.get(track.fileId)!.path" />
                </template>
                <StatusText v-else tone="warn">No file for this track</StatusText>
              </FileRow>
              <FileRow v-for="file in offTracks" :key="file.id" problem>
                <EpisodeCode problem>{{ file.label }}</EpisodeCode>
                <span class="supporting">On no track</span>
                <FilePath :path="file.source" :tip="file.path" :within="folders.source" supporting />
              </FileRow>
            </div>
            <div v-else class="rows" role="list" :aria-label="plural(group.files.length, 'file')" @focusin="stopAt" @keydown="moveRow">
              <FileRow
                v-for="file in files"
                :key="file.id"
                :problem="isProblem(file)"
                :current="editing === file.id && isProblem(file)"
                :data-file="file.id"
              >
                <span class="row nowrap code">
                  <label v-if="canMove" class="pick"><TickBox
                    :checked="pickedSet.has(file.id)"
                    :value="file.id"
                    :aria-label="`Select ${file.source}`"
                    :tabindex="stop === file.id ? 0 : -1"
                    @click="pickFile(file.id, ($event.target as HTMLInputElement).checked, $event.shiftKey)"
                  /></label>
                  <EpisodeCode
                    v-if="numbered"
                    :tabindex="stop === file.id ? 0 : -1"
                    v-tip="group.kind === 'tv' ? 'Change season or episode' : 'Change disc or track'"
                    editable
                    :problem="isProblem(file)"
                    :aria-label="`${file.label}: change ${group.kind === 'tv' ? 'season or episode' : 'disc or track'} for ${file.source}`"
                    :aria-expanded="editing === file.id"
                    @click="edit(file)"
                  >
                    {{ file.label }}
                  </EpisodeCode>
                  <EpisodeCode v-else :problem="isProblem(file)">{{ file.label }}</EpisodeCode>
                </span>
                <FilePath :path="file.source" :tip="file.path" :within="folders.source" supporting />
                <span v-if="file.excluded"
                  ><span class="supporting">Left out of the next batch. </span>
                  <ActionButton
                    size="small"
                    :aria-label="`Include ${file.source}`"
                    :disabled="busy"
                    @click="includeAgain(file.id)"
                  >
                    Include
                  </ActionButton></span
                >
                <StatusText v-else-if="file.issue" tone="warn">{{ file.issue }}</StatusText>
                <span v-else-if="file.target" class="new"><span class="sr-only">becomes </span><FilePath :path="file.target" :within="folders.target" /></span>
                <span v-else class="supporting">Appears once {{ group.status === "matching" ? "it is looked up" : "a match is chosen" }}.</span>
                <form
                  v-if="editing === file.id && (numbered || isProblem(file))"
                  class="row numbers edit"
                  novalidate
                  :aria-label="
                    group.kind === 'tv'
                      ? `Season and episode for ${file.source}`
                      : group.kind === 'music'
                        ? `Disc and track for ${file.source}`
                        : `Problem with ${file.source}`
                  "
                  @submit.prevent="
                    group.kind === 'tv'
                      ? saveNumbers(file.id, isProblem(file))
                      : group.kind === 'music' && saveTrack(file.id, isProblem(file))
                  "
                  @keydown.esc="closeEdit(file.id)"
                >
                  <template v-if="group.kind === 'tv'">
                    <label
                      >Season
                      <TextInput v-model="numbers.season" size="small" type="number" min="0" max="999" placeholder="none"
                        :invalid="numbersTried && !!numberErrors.season" aria-describedby="numbers-error"
                    /></label>
                    <label
                      >Episode
                      <TextInput v-model="numbers.episode" size="small" type="number" min="1" max="9999" aria-required="true"
                        :invalid="numbersTried && !!numberErrors.episode" aria-describedby="numbers-error"
                    /></label>
                    <label
                      ><span aria-hidden="true">to</span
                      ><span class="sr-only">Last episode, for a multi-episode file</span>
                      <TextInput v-model="numbers.episodeEnd" size="small" type="number" min="2" max="9999" placeholder="single"
                        :invalid="numbersTried && !!numberErrors.episodeEnd" aria-describedby="numbers-error"
                    /></label>
                  </template>
                  <template v-else-if="group.kind === 'music'">
                    <label
                      >Disc
                      <TextInput v-model="trackNumbers.disc" size="small" type="number" min="1" max="99" placeholder="none"
                        :invalid="numbersTried && !!trackErrors.disc" aria-describedby="track-error"
                    /></label>
                    <label
                      >Track
                      <TextInput v-model="trackNumbers.track" size="small" type="number" min="1" max="999" aria-required="true"
                        :invalid="numbersTried && !!trackErrors.track" aria-describedby="track-error"
                    /></label>
                  </template>
                  <template v-if="isProblem(file)">
                    <!-- Both move on to the next problem. -->
                    <ActionButton v-if="numbered" size="small" type="submit" :aria-label="saveName" :disabled="busy" :loading="matching">
                      Save
                    </ActionButton>
                    <ActionButton
                      size="small"
                      :aria-label="`Leave out ${file.source}`"
                      :disabled="busy"
                      @click="leaveOut(file.id)"
                    >
                      Leave out
                    </ActionButton>
                  </template>
                  <template v-else>
                    <ActionButton size="small" type="submit" :aria-label="saveName" :disabled="busy" :loading="matching">Save</ActionButton>
                    <ActionButton variant="quiet" size="small" @click="closeEdit(file.id)">Cancel</ActionButton>
                  </template>
                  <!-- Last, so that the buttons stay where they are when it appears. -->
                  <StatusText v-if="group.kind === 'tv' && numbersError" id="numbers-error" tone="bad" role="alert">{{ numbersError }}</StatusText>
                  <StatusText v-else-if="group.kind === 'music' && trackError" id="track-error" tone="bad" role="alert">{{ trackError }}</StatusText>
                </form>
              </FileRow>
            </div>
          </div>
        </PaneSection>

      </template>
      <PaneSection v-else><p class="supporting">{{ nothing }}</p></PaneSection>
      <template v-if="pickedHere.length" #over>
        <FloatingBar as="form" label="Move the selected files" @submit.prevent="movePicked" @keydown.esc="clearPicked">
          {{ pickedHere.length }} selected
          <template #action>
            <span class="numbers"><label
                >Move to
                <SelectInput v-model="moveTo" class="wide">
                  <option :value="NEW_GROUP">A new group</option>
                  <option v-for="item in others" :key="item.key" :value="item.key">
                    {{ nameOf(item) }}
                  </option>
                </SelectInput></label
              ></span>
            <ActionButton type="submit" aria-label="Move the selected files" :disabled="busy" :loading="matching">Move</ActionButton>
          </template>
        </FloatingBar>
      </template>
    </SplitView>

    <StepFooter>
      <template #back>
        <InlineAsk
          v-if="clearing"
          :question="`Clear ${plural(store.queue.groups.length, 'group')}?`"
          keep="Keep"
          act="Clear"
          removes
          :disabled="store.busy"
          @keep="keepQueue"
          @act="run(api.clear)"
        />
        <ActionButton v-else id="clear-queue" removes :disabled="store.busy" @click="clearing = true">
          Clear queue
        </ActionButton>
      </template>
      <span v-if="notReady" class="supporting">{{ notReady }}</span>
      <ActionButton variant="primary" :blocked="notReady" @click="go('preview')">
        Preview changes
      </ActionButton>
    </StepFooter>
    <MergeDialog
      ref="mergeDialog"
      v-model="mergeTo"
      :title="mergeScope === 'ticked' ? `Merge ${plural(ticked.length, 'group')}` : `Merge ${group ? nameOf(group) : 'group'}`"
      :options="mergeOptions"
      :busy="store.busy"
      @merge="merge"
    />
    <!-- Always in the page: a queue update while the dialog is open must not take it away. -->
    <CandidateDetails
      ref="details"
      :candidates="group?.candidates ?? []"
      :chosen="inUse"
      :disabled="busy"
      @choose="choose"
    />
  </div>
</template>

<style scoped>
.views{display:flex;flex-wrap:wrap;gap:0 var(--space-md);align-items:center}
.sort{flex:1 1 auto;justify-content:flex-end}
.input.search{flex:0 1 var(--size-field);width:var(--size-field)}
/* The words of a card get 220px or more beside its poster. */
.strip{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(calc(var(--size-poster) + 220px),380px);justify-content:start;gap:var(--space-nested);overflow-x:auto;padding:0 0 var(--space-dense);list-style:none}
.strip.albums{grid-auto-columns:minmax(calc(1.5 * var(--size-poster) + 220px),420px)}
/* A row scrolled to stops clear of the column headings. */
.files{display:grid;grid-template-columns:max-content minmax(0,2fr) minmax(0,3fr);grid-auto-rows:max-content;align-content:start;column-gap:var(--space-surface);scroll-padding-top:calc(var(--size-control) + var(--space-nested))}
.edit{grid-column:2/-1}
.nowrap{flex-wrap:nowrap}
.rows{display:contents}
.new,.colhead{min-width:0}
.colhead{gap:0}
.problems{flex:none}
.code{gap:0;align-items:stretch}
.code:has(>.pick){padding-left:0}
.code>.pick{padding-inline:var(--space-surface) var(--space-nested)}
.code>.ep{align-self:center}
.clip{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (max-width:760px){
  .files{grid-template-columns:max-content minmax(0,1fr)}
  .cols .between{flex-wrap:wrap}
}
</style>

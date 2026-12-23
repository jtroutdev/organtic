<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { byPerson } from "../../core/batch.ts";
import type { BatchChange, BatchStatus, BatchSummary, ChangeOutcome } from "../../core/types.ts";
import ActionButton from "../components/ActionButton.vue";
import ChangeRow from "../components/ChangeRow.vue";
import InlineAsk from "../components/InlineAsk.vue";
import ItemHeader from "../components/ItemHeader.vue";
import ListHeader from "../components/ListHeader.vue";
import PaneSection from "../components/PaneSection.vue";
import ListItem from "../components/ListItem.vue";
import NoticeBanner from "../components/NoticeBanner.vue";
import PageArea from "../components/PageArea.vue";
import ViewTab from "../components/ViewTab.vue";
import { vTip } from "../tip.ts";
import SkeletonBlock from "../components/SkeletonBlock.vue";
import SplitView from "../components/SplitView.vue";
import StatusPill from "../components/StatusPill.vue";
import { focusOn } from "../focus.ts";
import type { Tone } from "../tone.ts";
import {
  announce,
  api,
  loadHistory,
  plural,
  run,
  runBatch,
  sentence,
  showBatch,
  stop,
  store,
} from "../store.ts";

const STATUS: Record<BatchStatus | "stopped", [tone: Tone, label: string]> = {
  complete: ["ok", "Complete"],
  interrupted: ["bad", "Interrupted"],
  stopped: ["warn", "Stopped"],
  undone: ["off", "Undone"],
  damaged: ["bad", "Unreadable"],
};
/** A batch the person ended is told apart from one that something went wrong in. */
const stateOf = (item: BatchSummary) =>
  STATUS[item.status === "interrupted" && byPerson(item.stopped) ? "stopped" : item.status];
const batch = computed(
  () =>
    store.batches.find((item) => item.id === store.batchSelected) ??
    store.batches[0],
);
// Paths are shown from the folder the whole batch happened in, which is named once.
const root = computed(() => batch.value?.root ?? "");
/** The selected batch's changes, or null while they load. */
const changes = computed(() =>
  store.changesOf === batch.value?.id ? store.changes : null,
);
// Rows that stand in while the changes load: as many as there will be, up to a screenful.
const LOADING = 8;
/** Batches that stand in while History is read for the first time, when how many there are is not known. */
const UNKNOWN = 3;
const refreshing = ref(false);
async function refresh() {
  refreshing.value = true;
  await loadHistory();
  refreshing.value = false;
}
/** How many changes are listed at first, and how many more each press adds. */
const PAGE = 200;
const MORE = 500;
const FILTERS = [
  ["all", "All", "Every change the batch planned"],
  ["problems", "Problems", "Failed, skipped and not started"],
] as const;
const filter = ref<"all" | "problems">("all");
const shown = ref(PAGE);
/** The changes the filter keeps, and the ones listed so far. */
const listed = computed(() =>
  (changes.value ?? []).filter(
    (op) => filter.value === "all" || op.outcome !== "done",
  ),
);
const visible = computed(() => listed.value.slice(0, shown.value));
const step = computed(() => Math.min(MORE, listed.value.length - shown.value));
// A different batch, or a different filter, starts from the top again.
watch([() => batch.value?.id, filter], () => (shown.value = PAGE));
async function showMore() {
  shown.value += MORE;
  announce(`Showing ${visible.value.length} of ${plural(listed.value.length, "change")}.`);
  // The button pressed is gone once everything is listed: focus goes to the list.
  if (shown.value >= listed.value.length) await focusOn(".scroll");
}
const short = (path: string) =>
  root.value && path.startsWith(root.value) ? path.slice(root.value.length) : path;
/** A message with its paths shortened the same way. */
const within = (message: string) =>
  root.value ? message.replaceAll(root.value, "") : message;
const KINDS = {
  mkdir: "new folder",
  rmdir: "removed empty folder",
  download: "downloaded artwork",
  tag: "album tags written",
};
/** A change's two sides: a file's old and new name, or what was made, or the folder that went. */
function namesOf({ type, source, target }: BatchChange) {
  const after = short(target);
  if (type === "rmdir") return { before: `${after}/`, gone: KINDS.rmdir };
  if (type === "move" || type === "rename")
    return { before: short(source ?? ""), beforeTip: source, after };
  if (type === "mkdir") return { what: KINDS.mkdir, after: `${after}/` };
  return { what: type === "download" || type === "tag" ? KINDS[type] : "new metadata file", after };
}
const OUTCOME: Record<ChangeOutcome, [tone: Tone, label: string]> = {
  done: ["ok", "Done"],
  failed: ["bad", "Failed"],
  skipped: ["warn", "Skipped"],
  pending: ["off", "Not started"],
};
// A batch where everything went through has nothing to tell apart, so its rows stay plain.
const mixed = computed(() =>
  Object.entries(batch.value?.outcomes ?? {}).some(([outcome, count]) => outcome !== "done" && count),
);
const tally = computed(() => {
  const counts = batch.value?.outcomes ?? {};
  return (["done", "failed", "skipped", "pending"] as const)
    .filter((outcome) => counts[outcome])
    .map((outcome) => `${counts[outcome]} ${OUTCOME[outcome][1].toLowerCase()}`)
    .join(", ");
});
// The reason is given once, in the banner; the row that failed carries it only if it differs.
const reasonOf = (op: BatchChange) =>
  op.message && op.message !== batch.value?.stopped ? within(op.message) : undefined;
const when = (value: string) =>
  value ? new Date(value).toLocaleString() : "Unreadable record";
// The undo button stays where it was pressed and says how far the undo has got.
const undoLabel = computed(() => {
  const undoing = store.progress?.kind === "undo" ? store.progress : null;
  if (store.batch !== "undo") return "Undo";
  if (store.stopping) return "Stopping";
  return undoing ? `Putting back ${undoing.done} of ${undoing.total}` : "Putting back";
});
const undoable = computed(() => batch.value?.status === "complete" || batch.value?.status === "interrupted");
// Both actions on a batch ask once more, in their own place: an undo moves files, and a record
// that is removed cannot be brought back.
const asking = ref<"undo" | "remove" | null>(null);
watch(() => batch.value?.id, () => (asking.value = null));
async function keep() {
  const asked = asking.value;
  asking.value = null;
  await focusOn(`#batch-${asked}`);
}
async function undo(id: string) {
  asking.value = null;
  // The button stops responding, and is gone once the batch is undone: focus waits on the heading.
  void focusOn("main h1");
  await runBatch("undo", () => api.undo(id), async (result) => {
    await loadHistory();
    if (result) announce("Batch undone.");
  });
}
async function stopUndo() {
  await stop();
  await focusOn("main h1");
}
async function remove(id: string) {
  asking.value = null;
  if (!(await run(() => api.removeBatch(id)))) return focusOn("#batch-remove");
  await loadHistory();
  announce("Batch removed from History.");
  // The button pressed is gone: focus goes to the batch now selected, or the page.
  await focusOn(store.batches.length ? '.item[aria-current="true"]' : "#content");
}
</script>

<template>
  <div class="page">
    <SplitView v-if="!store.historyRead && store.busy" list="Batches" detail="Selected batch" aria-busy="true">
      <template #head>
        <ListHeader name="History"><ActionButton disabled>Refresh</ActionButton></ListHeader>
      </template>
      <template #side><ListItem v-for="n in UNKNOWN" :key="n" /></template>
      <template #item><ItemHeader>
        <div class="row title"><SkeletonBlock /><SkeletonBlock shape="pill">Complete</SkeletonBlock></div>
        <template #action><SkeletonBlock shape="button">Undo</SkeletonBlock></template>
        <template #more><SkeletonBlock width="long" /></template>
      </ItemHeader></template>
      <PaneSection kind="rows"><div class="scroll"><ChangeRow v-for="n in LOADING" :key="n" /></div></PaneSection>
    </SplitView>
    <PageArea v-else-if="!store.historyRead" label="History">
      <template #head><ItemHeader><h1 tabindex="-1">History could not be read</h1><template #action><ActionButton @click="refresh">Refresh</ActionButton></template></ItemHeader></template>
      <p>The batches you applied are kept in files of their own, and nothing in them has changed.</p>
    </PageArea>
    <PageArea v-else-if="!batch" label="History">
      <template #head><ItemHeader><h1 tabindex="-1">No batches yet</h1></ItemHeader></template>
      <p>Every batch you apply is recorded here, so it can be put back.</p>
    </PageArea>
    <SplitView v-else :current="batch.id" list="Batches" detail="Selected batch">
      <template #head>
        <ListHeader name="History"><ActionButton :loading="refreshing" :disabled="store.busy" @click="refresh">Refresh</ActionButton></ListHeader>
      </template>
      <template #side>
        <ListItem
          v-for="item in store.batches"
          :key="item.id"
          :current="item.id === batch.id"
          :tone="stateOf(item)[0]"
          :note="stateOf(item)[1]"
          :count="item.status === 'damaged' ? ' ' : item.count"
          :unit="item.status === 'damaged' ? undefined : 'change'"
          @click="showBatch(item.id)"
        >
          {{ when(item.createdAt) }}
        </ListItem>
      </template>
      <template #item><ItemHeader>
          <div class="row">
            <h2 class="title">{{ when(batch.createdAt) }}</h2>
            <StatusPill :tone="stateOf(batch)[0]">{{ stateOf(batch)[1] }}</StatusPill>
          </div>
          <template #action>
            <InlineAsk
              v-if="asking === 'remove'"
              question="Remove this record? The batch can no longer be undone."
              keep="Keep"
              act="Remove"
              removes
              :disabled="store.busy"
              @keep="keep"
              @act="remove(batch.id)"
            />
            <InlineAsk
              v-else-if="asking === 'undo'"
              question="Put every file back where it was?"
              keep="Keep"
              act="Undo"
              :disabled="store.busy"
              @keep="keep"
              @act="undo(batch.id)"
            />
            <template v-else>
              <ActionButton
                v-if="batch.status === 'complete' || batch.status === 'undone'"
                id="batch-remove"
                :variant="undoable ? 'quiet' : 'default'"
                removes
                aria-label="Remove this batch from History"
                :disabled="store.busy || !!store.batch"
                @click="asking = 'remove'"
                >Remove</ActionButton
              >
              <ActionButton
                v-if="undoable && store.batch === 'undo'"
                aria-label="Stop the undo"
                :disabled="store.stopping"
                @click="stopUndo"
                >Stop</ActionButton
              >
              <ActionButton
                v-if="undoable"
                id="batch-undo"
                variant="primary"
                :aria-label="store.batch === 'undo' ? undefined : 'Undo this batch'"
                :loading="store.batch === 'undo' && 'count'"
                :disabled="store.busy"
                @click="asking = 'undo'"
              >
                {{ undoLabel }}
              </ActionButton>
            </template>
          </template>
          <template #more>
            <p v-if="batch.status !== 'damaged'" class="supporting">
              {{ plural(batch.count, "change") }}<template v-if="root">
                in <span class="mono">{{ root }}</span></template
              >.
              <template v-if="batch.status === 'undone'">The original names were restored.</template>
              <template v-else-if="store.stopping">Stopping after the file in hand.</template>
              <template v-else
                >Undo stops without changing anything further if a file was edited or its old
                name is taken.</template
              >
            </p>
            <NoticeBanner v-if="batch.status === 'interrupted'" :tone="stateOf(batch)[0]"
              ><b v-if="batch.stopped">{{ sentence(within(batch.stopped)) }}</b>
              Of its changes: {{ tally }}. Undo puts back what was done.</NoticeBanner
            >
            <NoticeBanner v-if="batch.status === 'damaged'" tone="bad"
              >This record could not be read, so the batch cannot be undone from
              here.</NoticeBanner
            >
          </template></ItemHeader></template>
      <PaneSection v-if="batch.count" kind="rows">
        <h3 class="sr-only">What changed</h3>
        <div class="scroll" :tabindex="changes ? -1 : undefined" :aria-busy="!changes">
          <ChangeRow heading>
            <template #before>Old name</template>
            <template #after>New name</template>
            <span v-if="mixed" class="views" role="group" aria-label="Which changes to list">
              <ViewTab
                v-for="[id, label, note] in FILTERS"
                :key="id"
                v-tip="note"
                :pressed="filter === id"
                :count="id === 'all' ? batch.count : batch.count - (batch.outcomes.done ?? 0)"
                @click="filter = id"
                >{{ label }}</ViewTab
              >
            </span>
          </ChangeRow>
          <template v-if="!changes"><ChangeRow v-for="index in Math.min(batch.count, LOADING)" :key="index" :ends="mixed" /></template>
          <div v-else-if="listed.length" role="list" :aria-label="plural(listed.length, 'change')">
            <ChangeRow
              v-for="(op, index) in visible"
              :key="index"
              v-bind="namesOf(op)"
              :after-tip="op.target"
              :outcome="mixed ? OUTCOME[op.outcome] : undefined"
              :reason="reasonOf(op)"
              :reason-tone="op.outcome === 'failed' ? 'bad' : 'warn'"
            />
          </div>
          <p v-else class="supporting more">
            Every change in this batch went through.
          </p>
          <div v-if="listed.length > visible.length" class="more">
            <ActionButton @click="showMore">Show {{ step }} more</ActionButton>
            <span class="supporting"
              >{{ visible.length }} of {{ plural(listed.length, "change") }} shown</span
            >
          </div>
        </div>
      </PaneSection>
    </SplitView>
  </div>
</template>

<style scoped>
.views{display:flex;gap:0 var(--space-md)}
.more{display:flex;flex-wrap:wrap;gap:var(--space-nested);align-items:center;padding:var(--space-nested) var(--space-surface) var(--space-surface)}
.scroll:focus-visible{outline:2px solid var(--color-focus);outline-offset:-2px}
</style>

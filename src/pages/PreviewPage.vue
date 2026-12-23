<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { byPerson } from "../../core/batch.ts";
import { commonFolder, separatorOf } from "../../core/paths.ts";
import type { PreviewGroup, PreviewItem } from "../../core/types.ts";
import type { Tone } from "../tone.ts";
import ActionButton from "../components/ActionButton.vue";
import GroupHeading from "../components/GroupHeading.vue";
import InlineAsk from "../components/InlineAsk.vue";
import { BATCH_OPTIONS, type BatchOption } from "../../core/settings.ts";
import ItemHeader from "../components/ItemHeader.vue";
import PaneBar from "../components/PaneBar.vue";
import PaneSection from "../components/PaneSection.vue";
import ListItem from "../components/ListItem.vue";
import NavTab from "../components/NavTab.vue";
import NoticeBanner from "../components/NoticeBanner.vue";
import OptionsMenu from "../components/OptionsMenu.vue";
import PageArea from "../components/PageArea.vue";
import ProgressBar from "../components/ProgressBar.vue";
import SplitView from "../components/SplitView.vue";
import StatusText from "../components/StatusText.vue";
import StepFooter from "../components/StepFooter.vue";
import SummaryStats from "../components/SummaryStats.vue";
import ChangeRow from "../components/ChangeRow.vue";
import InFolder from "../components/InFolder.vue";
import NameRow from "../components/NameRow.vue";
import { focusOn } from "../focus.ts";
import { useHeld } from "../held.ts";
import { api, apply, confirmed, go, plural, run, saveSettings, sentence, stop, store } from "../store.ts";

const preview = computed(() => store.preview);
// A batch is being applied: from the press of Apply until it returns, the page follows it and
// offers nothing but Stop.
const applying = computed(() => store.batch === "apply");
// How far it has got, once the checks before the first change are done.
const progress = computed(() => (store.progress?.kind === "apply" ? store.progress : null));
// Apply stays where it was pressed and says how far the batch has got.
const applyLabel = computed(() => {
  if (!applying.value) return preview.value ? `Apply ${plural(preview.value.counts.operations, "change")}` : "Apply changes";
  if (store.stopping) return "Stopping";
  return progress.value ? `Applying ${progress.value.done} of ${progress.value.total}` : "Checking files";
});
/** Where a change stands while the batch runs: made, being made, or still to come. */
type Stage = "done" | "now" | "waiting";
function stageOf(item: PreviewItem): Stage | null {
  if (!applying.value || item.step === null) return null;
  const done = progress.value?.done ?? -1;
  return item.step < done ? "done" : item.step === done ? "now" : "waiting";
}
/** What the end of a change's row says while the batch runs; nothing for one still to come. */
function outcomeOf(item?: PreviewItem): [tone: Tone, label: string] | undefined {
  const stage = item && stageOf(item);
  return stage === "done" ? ["ok", "Done"] : stage === "now" ? ["off", "Working"] : undefined;
}
/** A group's changes: tags left as they are are said, but are not a change. */
const changesOf = (items: PreviewItem[]) => items.filter((item) => item.kind !== "tags" || item.note === null);
/** How many of a group's changes the batch has made. */
const madeIn = (items: PreviewItem[]) => items.filter((item) => stageOf(item) === "done").length;
// The page follows the batch: the group whose change is in hand is selected, and that change is
// scrolled into view. The person reads along; nothing on the page can be chosen until it ends.
watch(
  () => (applying.value ? progress.value?.done : undefined),
  async (done) => {
    if (done === undefined) return;
    const groups = preview.value?.groups ?? [];
    const now =
      groups.find((item) => item.items.some((change) => change.step === done)) ??
      groups.findLast((item) => item.items.some((change) => change.step !== null && change.step < done)) ??
      // The first changes are the folders, which belong to no one group.
      groups[0];
    if (now) store.previewSelected = now.key;
    await nextTick();
    for (const selector of ['.tree [data-stage="now"]', '[aria-current="true"]'])
      document.querySelector(selector)?.scrollIntoView({ block: "nearest" });
  },
);
// The outcome's buttons wait a moment before they respond: "Go to Matching" appears where
// Apply was, and a click meant for Apply must not leave the page.
const SETTLE_MS = 1000;
const settled = ref(true);
let settling: ReturnType<typeof setTimeout> | undefined;
watch(
  () => !!store.applied,
  (shown) => {
    clearTimeout(settling);
    settled.value = !shown;
    if (shown) settling = setTimeout(() => (settled.value = true), SETTLE_MS);
  },
  { immediate: true },
);
// Stop asks once more before it ends the batch, so a stray click or key press cannot end it.
const confirmingStop = ref(false);
async function keepApplying() {
  confirmingStop.value = false;
  await focusOn("#apply-stop");
}
async function stopNow() {
  confirmingStop.value = false;
  await stop();
  await focusOn("main h1");
}
watch(applying, (now) => {
  if (!now) confirmingStop.value = false;
});
// Apply, once pressed, stops responding, and focus goes to the heading rather than to Stop, so a
// second press of Enter or Space does nothing. When the batch ends the heading is replaced by the
// outcome's or the fresh preview's, and focus goes to that.
watch(
  () => applying.value && !store.applied,
  (now) => {
    const active = document.activeElement;
    const page = document.querySelector("main");
    if (now && active?.id === "apply-go") void focusOn("main h1");
    if (!now && (!page?.contains(active) || active?.tagName === "H1")) void focusOn("main h1");
  },
  { flush: "pre" },
);
// Until the first preview is back the page keeps its shape, with outlines where the names will be.
const loading = computed(() => !store.applied && !preview.value && store.previewLoading);
/** One outlined row for each group the preview is expected to list, up to a screenful. */
const expected = computed(() => Math.min(confirmed().length, 8));
const hasProblem = (key: string) => {
  const group = preview.value?.groups.find((item) => item.key === key);
  return !!group && (group.problems.length > 0 || group.items.some((item) => item.problem));
};
/** The selected group. With none, the pane shows the summary of them all. */
const group = computed(() => preview.value?.groups.find((item) => item.key === store.previewSelected));
const firstProblem = computed(() => preview.value?.groups.find((item) => hasProblem(item.key)));
async function showFirstProblem() {
  store.previewSelected = firstProblem.value?.key ?? null;
  await focusOn(".pane");
}
/** What the bar over the pane says of the changes as a whole. */
const working = useHeld(() => store.previewLoading);
const standing = computed(() => {
  if (working.value && !applying.value) return "Working out the new names";
  if (!preview.value) return "";
  if (!applying.value)
    return `${preview.value.counts.operations} in ${plural(preview.value.groups.length, "group")}`;
  if (store.stopping) return "Stopping after the file in hand. History can undo what was done.";
  if (!progress.value) return "Checking every file first. Nothing has moved yet.";
  return "Nothing here can be changed until they are made.";
});
/** Why Apply is off, said beside it, since the reason may be in a part not on screen. */
const heldUp = computed(() => {
  if (!preview.value?.blocked || applying.value) return "";
  return clashes.value ? `${plural(clashes.value, "file")} cannot be renamed` : "See the summary";
});
/** The same for the button's own note, with the one reason the banner gives in the page's place. */
const blocked = computed(() =>
  applying.value ? undefined : heldUp.value || (api.desktop ? undefined : "Only the desktop app can rename files"),
);
/** The selected group as queued, which is where its destination is chosen. */
const queued = computed(() =>
  store.queue.groups.find((item) => item.key === group.value?.key),
);
const resetDestination = (key: string) => run(() => api.resetDestination(key));
const chooseDestination = (key: string) => run(() => api.chooseDestination(key));
const leaveOut = (fileId: string) => run(() => api.exclude(fileId, true));
// The destination is named once: beside its Change button when it can be changed.
const shownAbove = computed(
  () => store.settings.organize && group.value?.destination === queued.value?.destination,
);
const clashes = computed(
  () =>
    preview.value?.groups.flatMap((item) => item.items).filter((item) => item.problem)
      .length ?? 0,
);

/** Where a group stands. Nothing is green until it has been done. */
function standOf(item: PreviewGroup): [tone: Tone, words: string] {
  if (hasProblem(item.key)) return ["bad", "Needs attention"];
  if (!applying.value) return ["off", "Ready"];
  const all = changesOf(item.items);
  const made = madeIn(all);
  if (all.length && made === all.length) return ["ok", "Done"];
  return ["off", made ? `${made} of ${all.length} made` : "Waiting"];
}

/** Each album's artist, as chosen in the queue. */
const artists = computed(
  () =>
    new Map(
      store.queue.groups.map((item) => [
        item.key,
        item.chosen === null ? undefined : item.candidates[item.chosen]?.album?.artist,
      ]),
    ),
);
/** How many of the group's tracks get album tags, said once over the list. */
const tagged = computed(
  () => (group.value?.items ?? []).filter((item) => item.kind === "tags" && item.note === null).length,
);
/** The folder every file of the group comes from, said once over the old names. */
const oldFolder = computed(() =>
  commonFolder((group.value?.items ?? []).flatMap((item) => (item.from && item.kind !== "tags" ? [item.from] : []))),
);

/** The folder the new names go in, unless the group's header names it already. */
const newFolder = computed(() => {
  const folder = (!shownAbove.value && group.value?.destination) || "";
  return !folder || /[\\/]$/.test(folder) ? folder : folder + separatorOf(folder);
});

interface Row {
  depth: number;
  name: string;
  isNew: boolean;
  /** The name an imported folder had before it took its title's. */
  was?: string;
  item?: PreviewItem;
  /** A track's tags, said on the track's own line rather than a line of their own. */
  tags?: PreviewItem;
}
/** What a row is, where nothing had a name before. */
const whatOf = ({ item, isNew }: Row) =>
  item ? (item.kind === "artwork" ? "downloaded artwork" : "new metadata file") : isNew ? "new folder" : "existing folder";
/** The selected group's changes as an indented folder tree, folders before their contents. */
const rows = computed<Row[]>(() => {
  const created = new Set(preview.value?.newFolders);
  // Looked up once per folder segment of every change, so it is a map, not a search.
  const renamed = new Map(
    preview.value?.renamedFolders.map((folder) => [folder.to, folder.from]),
  );
  const seen = new Set<string>();
  const out: Row[] = [];
  const all = group.value?.items ?? [];
  const tagsAt = new Map(all.filter((item) => item.kind === "tags").map((item) => [item.to, item]));
  const items = all.filter((item) => item.kind !== "tags").sort((a, b) => a.to.localeCompare(b.to));
  for (const item of items) {
    const parts = item.to.split("/");
    parts.slice(0, -1).forEach((name, depth) => {
      const folder = parts.slice(0, depth + 1).join("/");
      if (seen.has(folder)) return;
      seen.add(folder);
      out.push({
        depth,
        name: `${name}/`,
        isNew: created.has(folder),
        was: renamed.get(folder),
      });
    });
    out.push({ depth: parts.length - 1, name: parts.at(-1)!, isNew: false, item, tags: tagsAt.get(item.to) });
  }
  return out;
});
// Terser than Settings' wording for the same options, which this menu has no room for.
const WORDS: Record<BatchOption, [label: string, note: string]> = {
  organize: ["Organise into folders", "Off renames each file where it is"],
  subtitles: ["Rename subtitles", "Keeps language tags such as .en.forced"],
  sidecars: ["Move NFO and artwork", "Those named after a video, or describing its folder"],
  nfo: ["Write NFO files", "Read by Kodi and Jellyfin, ignored by Plex"],
  removeEmpty: ["Remove empty folders", "Only folders left with nothing in them"],
  artwork: ["Download artwork", "Posters and backdrops in each title's folder, album covers beside their tracks; needs organising into folders"],
  tags: ["Write album tags", "In place, in FLAC and MP3, and in Ogg, Opus and M4A if Settings allows; a file without room is left as it is"],
};
const menu = computed(() =>
  BATCH_OPTIONS.map((key) => ({
    key,
    label: WORDS[key][0],
    note: WORDS[key][1],
    checked: store.settings[key],
  })),
);
/** What the batch will do, as counts; a kind of change with none is left out. */
const stats = computed(() => {
  const counts = preview.value!.counts;
  const one = (count: number, single: string, many: string) => (count === 1 ? single : many);
  const all: [number, string, boolean?][] = [
    // A batch of only music says nothing of videos, and one of only video nothing of tracks.
    [counts.videos, `${one(counts.videos, "video", "videos")} moved`, !counts.audio],
    [counts.audio, `${one(counts.audio, "track", "tracks")} moved`],
    [counts.subtitles, one(counts.subtitles, "subtitle", "subtitles"), !counts.audio || !!counts.videos],
    [counts.folders, `${one(counts.folders, "folder", "folders")} created`, true],
    [counts.renamed, `${one(counts.renamed, "folder", "folders")} renamed`],
    [counts.removed, `empty ${one(counts.removed, "folder", "folders")} removed`],
    [counts.artwork, one(counts.artwork, "image", "images")],
    [counts.tags, `${one(counts.tags, "track", "tracks")} tagged`],
    [counts.untagged, "left untagged"],
    [counts.metadata, one(counts.metadata, "metadata file", "metadata files")],
    [counts.left, `left where ${one(counts.left, "it is", "they are")}`],
  ];
  return all
    .filter(([count, , always]) => always || count)
    .map(([count, label]) => [count, label] as const);
});
async function toggle(key: string, box: HTMLInputElement) {
  const name = key as BatchOption;
  // A change made while another is being saved is put back, so the tick never disagrees with the setting.
  if (store.busy || !(await saveSettings({ [name]: box.checked })))
    box.checked = store.settings[name];
}
</script>

<template>
  <div class="page" :aria-busy="loading">
    <template v-if="store.applied">
      <PageArea label="Result">
        <template #head><ItemHeader><h1 tabindex="-1">{{ !store.applied.stopped ? "Changes applied" : store.applied.completed ? "Stopped part-way" : "Nothing was changed" }}</h1></ItemHeader></template>
        <NoticeBanner v-if="store.applied.stopped" :tone="byPerson(store.applied.stopped) ? 'warn' : 'bad'"
          ><b>{{ sentence(store.applied.stopped) }}</b>
          {{
            store.applied.completed
              ? `${store.applied.completed} of ${plural(store.applied.total, "change")} made. History shows which, and can undo them.`
              : "It ended before the first change was made."
          }}</NoticeBanner
        >
        <NoticeBanner v-else tone="ok"
          >{{ plural(store.applied.completed, "change") }} made in
          <span v-if="store.applied.destinations.length === 1" class="mono">{{ store.applied.destinations[0] }}</span
          ><template v-else>{{ store.applied.destinations.length }} folders</template>. History can undo them.</NoticeBanner
        >
        <NoticeBanner v-if="store.applied.warnings.length" tone="warn"
          ><b>{{ plural(store.applied.warnings.length, "change") }} could not be made.</b
          ><template v-if="!store.applied.stopped"> Everything else went through.</template></NoticeBanner
        >
        <div v-if="store.applied.warnings.length" role="list" :aria-label="plural(store.applied.warnings.length, 'change')">
          <NameRow v-for="({ name, reason }, index) in store.applied.warnings" :key="index" :name="name" :reason="reason" tone="warn" />
        </div>
        <p v-if="store.queue.groups.length">
          {{ plural(store.queue.groups.length, "group") }} with files that were
          not renamed
          {{ store.queue.groups.length === 1 ? "is" : "are" }} still in the queue.
        </p>
        <p v-else>The queue is empty.</p>
      </PageArea>
      <StepFooter>
        <template #back>
          <ActionButton :disabled="!settled" @click="go('history')">Go to History</ActionButton>
        </template>
        <ActionButton variant="primary" :disabled="!settled" @click="go('review')"
          >Go to Matching</ActionButton
        >
      </StepFooter>
    </template>

    <template v-else-if="!preview && !loading">
      <PageArea label="Changes">
        <template #head><ItemHeader><h1 tabindex="-1">Nothing to preview yet</h1></ItemHeader></template>
        <p>
          Confirm at least one group in Matching that has a matched file to see its
          new names here.
        </p>
      </PageArea>
      <StepFooter>
        <ActionButton variant="primary" @click="go('review')">Go to Matching</ActionButton>
      </StepFooter>
    </template>

    <template v-else>
      <SplitView
        :current="group?.key ?? 'summary'"
        list="Confirmed groups"
        :detail="group ? 'Changes for the selected group' : 'Summary'"
      >
        <template #bar>
          <PaneBar :name="applying ? 'Applying changes' : 'Changes'" :note="standing">
            <NavTab :current="!group && 'view'" :disabled="applying" @click="store.previewSelected = null">
              Summary
            </NavTab>
            <OptionsMenu
              id="preview-options"
              label="Options"
              :options="menu"
              :disabled="applying"
              @toggle="toggle"
            />
            <!-- An applying batch fills the bar's rule, so nothing moves to make room. -->
            <template #progress><ProgressBar
              v-if="progress"
              under
              label="Changes applied"
              :value="progress.done"
              :max="progress.total"
            /></template>
          </PaneBar>
        </template>
        <template #side>
          <template v-if="loading"><ListItem v-for="n in expected" :key="n" /></template>
          <ListItem
            v-for="(item, index) in preview?.groups"
            :key="item.key"
            :current="item.key === group?.key"
            :entry="!group && !index"
            :disabled="applying"
            :tone="standOf(item)[0]"
            :by="artists.get(item.key)"
            :note="standOf(item)[1]"
            :count="changesOf(item.items).length"
            unit="change"
            @click="store.previewSelected = item.key"
          >
            {{ item.title }} <span class="supporting">({{ item.year ?? "year unknown" }})</span>
          </ListItem>
        </template>
        <template #item>
          <ItemHeader v-if="!group"><h2 class="title">Summary</h2></ItemHeader>
          <ItemHeader v-else>
            <GroupHeading
              :kind="group.kind"
              :tone="standOf(group)[0]"
              :status="standOf(group)[1]"
            >
              {{ group.title }}
              <span class="supporting">{{ artists.get(group.key) ? `by ${artists.get(group.key)} ` : "" }}({{ group.year ?? "year unknown" }})</span>
            </GroupHeading>
            <template v-if="store.settings.organize && queued" #action>
              <span class="fieldname">Organise inside</span>
              <span class="mono">{{ queued.destination }}</span>
              <template v-if="!applying">
                <ActionButton
                  v-if="queued.destinationChanged"
                  :disabled="store.busy"
                  @click="resetDestination(queued!.key)"
                >
                  Use the added folder
                </ActionButton>
                <ActionButton
                  aria-label="Change the folder"
                  :disabled="store.busy"
                  @click="chooseDestination(queued!.key)"
                >
                  Change
                </ActionButton>
              </template>
            </template>
            <template v-if="tagged || group.problems.length" #more>
              <StatusText v-if="tagged" as="p" tone="off">Album tags are written in {{ plural(tagged, "track") }}.</StatusText>
              <StatusText v-for="problem in group.problems" :key="problem" as="p" tone="bad">
                {{ problem }}
              </StatusText>
            </template>
          </ItemHeader>
        </template>
        <template v-if="!group">
          <PaneSection>
            <p>
              Nothing has moved yet.
              {{
                preview?.blocked
                  ? "Resolve the problems below to continue."
                  : "Existing files are never overwritten."
              }}
            </p>
            <NoticeBanner v-if="clashes" tone="bad"
              ><b>{{ plural(clashes, "file") }} cannot be renamed as planned.</b>
              Leave the affected files out, or change the match in Matching.
              <template v-if="firstProblem" #action>
                <ActionButton aria-label="Show the first group with a problem" @click="showFirstProblem">Show the first</ActionButton>
              </template></NoticeBanner
            >
            <NoticeBanner v-if="preview?.errors.length" tone="bad"
              ><span v-for="error in preview.errors" :key="error" class="block">{{ error }}</span></NoticeBanner
            >
            <SummaryStats :stats="preview ? stats : undefined" />
          </PaneSection>
          <PaneSection v-if="preview?.removedFolders.length" kind="rows" :heading="`${plural(preview.removedFolders.length, 'folder')} left empty will be removed`">
            <template #note>A folder that still holds anything, such as samples, artwork or notes,
              is kept. Undo puts removed folders back.</template>
            <div class="names scroll" role="list" :aria-label="plural(preview.removedFolders.length, 'folder')">
              <NameRow v-for="folder in preview.removedFolders" :key="folder" :name="`${folder}/`" />
            </div>
          </PaneSection>
        </template>
        <template v-else>
          <PaneSection kind="rows">
            <h3 class="sr-only">Changes in this group</h3>
            <div class="tree scroll">
              <ChangeRow v-if="rows.length" heading>
                <template #before>Current name <InFolder whole :folder="oldFolder" /></template>
                <template #after>New name <InFolder whole :folder="newFolder" /></template>
              </ChangeRow>
              <p v-else class="supporting none">Nothing from this group will change.</p>
              <div role="list" :aria-label="plural(changesOf(group.items).length, 'change')">
                <ChangeRow
                  v-for="(row, index) in rows"
                  :key="index"
                  :depth="row.depth"
                  :folder="!row.item"
                  :before="row.item ? row.item.from?.slice(oldFolder.length) : row.was && `${row.was}/`"
                  :before-tip="row.item?.from ?? undefined"
                  :what="whatOf(row)"
                  :after="row.name"
                  :outcome="outcomeOf(row.item)"
                  :reason="row.item?.problem ?? row.item?.note ?? row.tags?.note ?? undefined"
                  :reason-tone="row.item?.problem ? 'bad' : 'off'"
                  :class="row.item ? stageOf(row.item) : null"
                  :data-stage="row.item ? stageOf(row.item) : null"
                >
                  <template v-if="row.item && !applying && (row.item.problem || row.item.note)" #default>
                    <ActionButton
                      size="small"
                      :disabled="store.busy"
                      :aria-label="`Leave out ${row.item.from ?? row.name}`"
                      @click="leaveOut(row.item!.fileId)"
                    >
                      Leave out
                    </ActionButton>
                  </template>
                </ChangeRow>
              </div>
            </div>
          </PaneSection>
          <PaneSection v-if="group.left.length" kind="rows" :heading="`Left where ${group.left.length === 1 ? 'it is' : 'they are'}`">
            <div class="names scroll" role="list" :aria-label="plural(group.left.length, 'file')">
              <NameRow v-for="name in group.left" :key="name" :name="name" />
            </div>
          </PaneSection>
        </template>
      </SplitView>

      <!-- While the batch runs, Apply turns and counts where it was pressed, and Stop takes the way
           back's place on the far side, away from it. Stop asks once more before it ends the batch. -->
      <StepFooter>
        <template #back>
          <ActionButton v-if="!applying" @click="go('review')">Go to Matching</ActionButton>
          <span v-else-if="store.stopping" class="supporting">Stopping after the file in hand</span>
          <InlineAsk
            v-else-if="confirmingStop"
            question="Stop after the file in hand?"
            keep="Keep applying"
            act="Stop"
            @keep="keepApplying"
            @act="stopNow"
          />
          <ActionButton v-else id="apply-stop" aria-label="Stop applying" @click="confirmingStop = true">Stop</ActionButton>
        </template>
        <span v-if="heldUp" class="supporting">{{ heldUp }}</span>
        <ActionButton
          id="apply-go"
          variant="primary"
          :loading="applying && 'count'"
          :blocked="blocked"
          :disabled="store.busy || store.previewLoading || !preview"
          @click="apply"
        >
          {{ applyLabel }}
        </ActionButton>
      </StepFooter>
    </template>
  </div>
</template>

<style scoped>
.none{padding:var(--space-nested) var(--space-surface)}
.names{display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;align-content:start;padding-bottom:var(--space-nested)}
.names>*{padding-inline:var(--space-surface)}
</style>

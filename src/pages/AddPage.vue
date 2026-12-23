<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ActionButton from "../components/ActionButton.vue";
import DropZone from "../components/DropZone.vue";
import NoticeBanner from "../components/NoticeBanner.vue";
import PageArea from "../components/PageArea.vue";
import { focusOn } from "../focus.ts";
import { useHeld } from "../held.ts";
import { api, plural, restoreQueue, run, stopReading, store } from "../store.ts";

const fileCount = computed(() =>
  store.queue.groups.reduce((total, item) => total + item.files.length, 0),
);
/** The queue the last run saved, offered while nothing has been added in its place. */
const saved = computed(() =>
  store.queue.groups.length || store.queue.skipped.length ? null : store.saved,
);
const savedAt = computed(() =>
  saved.value
    ? new Date(saved.value.savedAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "",
);
const restoring = ref(false);
async function restore() {
  restoring.value = true;
  await restoreQueue();
  restoring.value = false;
}
/** Files are being read, for long enough to say so. The button pressed has gone: focus waits on the heading. */
const reading = useHeld(() => !!store.reading && !restoring.value);
watch(reading, () => void focusOn("main h1"));
</script>

<template>
  <div class="page">
    <PageArea label="Add files" fill>
      <NoticeBanner v-if="saved" tone="off"
        >Your last queue, from {{ savedAt }}, holds {{ plural(saved.files, "file") }} in
        {{ plural(saved.groups, "group") }}, {{ saved.confirmed }} confirmed; adding files
        instead starts a new one.<template #action>
          <ActionButton :loading="restoring && 'count'" :disabled="store.busy" :aria-label="restoring ? undefined : 'Restore the last queue'" @click="restore">{{ restoring ? `Restoring ${store.reading?.files ?? 0} of ${saved.files}` : "Restore" }}</ActionButton>
        </template>
      </NoticeBanner>
      <DropZone :over="store.dropping" :still="reading">
        <h1 tabindex="-1">{{ reading ? "Reading files" : store.dropping ? "Drop to add" : "Drop a folder or files here" }}</h1>
        <p v-if="reading" class="supporting count">{{ plural(store.reading?.files ?? 0, "file") }} found so far</p>
        <p v-else class="supporting">
          Video and music files are grouped by show, film or album and matched for you to confirm.
        </p>
        <ActionButton v-if="reading" aria-label="Stop reading files" @click="stopReading">Stop</ActionButton>
        <div v-else class="row">
          <ActionButton variant="primary" :disabled="store.busy" @click="run(api.addFolder)">
            Add folder
          </ActionButton>
          <ActionButton :disabled="store.busy" @click="run(api.addFiles)">Add files</ActionButton>
        </div>
        <p v-if="store.queue.groups.length" class="supporting">
          {{ plural(fileCount, "file") }} in
          {{ plural(store.queue.groups.length, "group") }} already in the queue
        </p>
      </DropZone>
    </PageArea>
  </div>
</template>

<style scoped>
.count{font-variant-numeric:tabular-nums}
</style>

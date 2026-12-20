<script setup lang="ts">
import { computed } from "vue";
import ActionButton from "../components/ActionButton.vue";
import DropZone from "../components/DropZone.vue";
import NoticeBanner from "../components/NoticeBanner.vue";
import PageHeading from "../components/PageHeading.vue";
import { api, go, plural, restoreQueue, run, store } from "../store.ts";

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
// Matching opens on this page again if nothing was added.
async function add(action: () => Promise<unknown>) {
  await run(action);
  await go("review");
}
</script>

<template>
  <div class="page">
    <div class="above">
      <PageHeading title="Add files">
        <template v-if="store.queue.groups.length">
          {{ plural(fileCount, "file") }} in
          {{ plural(store.queue.groups.length, "group") }} already in the queue.
        </template>
        <template v-else>Nothing in the queue.</template>
      </PageHeading>
      <NoticeBanner v-if="saved" tone="ask"
        >Your last queue, from {{ savedAt }}, holds {{ plural(saved.files, "file") }} in
        {{ plural(saved.groups, "group") }}, {{ saved.confirmed }} confirmed; adding files
        instead starts a new one.<template #action>
          <ActionButton :disabled="store.busy" @click="restoreQueue">Restore queue</ActionButton>
        </template>
      </NoticeBanner>
    </div>
    <DropZone>
      <h2>Drop a folder or files here</h2>
      <p class="muted">
        Video and music files are grouped by show, film or album and matched for you to confirm.
      </p>
      <div class="row">
        <ActionButton variant="primary" :disabled="store.busy" @click="add(api.addFolder)">
          Add folder
        </ActionButton>
        <ActionButton :disabled="store.busy" @click="add(api.addFiles)">Add files</ActionButton>
      </div>
    </DropZone>
  </div>
</template>

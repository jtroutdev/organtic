<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { QueueCandidate } from "../../core/types.ts";
import ActionButton from "./ActionButton.vue";
import AppDialog from "./AppDialog.vue";
import PosterImage from "./PosterImage.vue";
import WebLink from "./WebLink.vue";
import { api, idOf } from "../store.ts";

/** Everything known about one match, shown only when two results have to be told apart. */
const props = defineProps<{
  candidates: readonly QueueCandidate[];
  /** Which of them the group is set to, so the one on screen is not offered again. */
  chosen: number | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ choose: [index: number] }>();

const SOURCES = { tmdb: "TMDB", tvmaze: "TVmaze", kitsu: "Kitsu", musicbrainz: "MusicBrainz" };

const dialog = ref<InstanceType<typeof AppDialog>>();
const shown = ref<string | null>(null);
const at = computed(() =>
  props.candidates.findIndex((item) => idOf(item) === shown.value),
);
const detail = computed(() => props.candidates[at.value]);
const facts = computed<[string, string | number | null | undefined][]>(() => {
  const item = detail.value;
  if (!item) return [];
  const source = SOURCES[item.provider];
  const rows: [string, string | number | null | undefined][] = [
    ["Source", source],
    ["Type", item.kind === "tv" ? "TV show" : item.kind === "music" ? "Album" : "Film"],
    ["Artist", item.album?.artist],
    ["Year", item.year ?? "Unknown"],
    ["Released", item.album?.date],
    ["Country", item.album?.country],
    ["Format", item.album?.format],
    ["Tracks", item.album?.trackCount],
    ["Edition", item.album?.disambiguation],
    ["Fit", item.fit],
    ["Language", item.language],
    [`${source} ID`, item.id],
    ["TMDB ID", item.provider === "tmdb" ? null : item.tmdbId],
    ["TVDB ID", item.tvdbId],
    ["TVDB season", item.tvdbSeason],
    ["IMDb ID", item.imdbId],
    ["Page", item.sourceUrl],
  ];
  return rows.filter(([, value]) => value != null && value !== "");
});

async function open(id: string) {
  shown.value = id;
  await nextTick();
  dialog.value?.open();
}
function use() {
  const index = at.value;
  dialog.value?.close();
  if (index >= 0) emit("choose", index);
}
defineExpose({ open });
</script>

<template>
  <AppDialog ref="dialog" wide labelledby="details-title" @close="shown = null">
    <template v-if="detail">
      <div class="about">
        <PosterImage
          large
          :square="detail.kind === 'music'"
          :src="detail.posterUrl"
          :thumb="detail.posterThumbUrl"
        />
        <div>
          <h2 id="details-title" class="title">
            {{ detail.title }}
            <span class="muted">({{ detail.year ?? "year unknown" }})</span>
          </h2>
          <p v-if="!detail.album">{{ detail.overview || "No description available." }}</p>
        </div>
      </div>
      <dl>
        <template v-for="[name, value] in facts" :key="name">
          <dt class="label">{{ name }}</dt>
          <dd v-if="name === 'Page'">
            <WebLink @click="api.openSourcePage(String(value))">
              {{ String(value).replace(/^https:\/\/(www\.)?/, "") }}
            </WebLink>
          </dd>
          <dd v-else :class="{ mono: name.endsWith('ID') }">{{ value }}</dd>
        </template>
      </dl>
      <form class="row" method="dialog">
        <ActionButton
          v-if="chosen !== at"
          variant="primary"
          :disabled="disabled"
          @click="use"
        >
          Use this
        </ActionButton>
        <ActionButton type="submit">Close</ActionButton>
      </form>
    </template>
  </AppDialog>
</template>

<style scoped>
/* The poster beside the title and description. */
.about{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-surface);align-items:start}
.about>div{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-nested)}
.about p{color:var(--color-on-surface-muted)}
</style>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { QueueCandidate } from "../../core/types.ts";
import ActionButton from "./ActionButton.vue";
import AppDialog from "./AppDialog.vue";
import PosterImage from "./PosterImage.vue";
import WebLink from "./WebLink.vue";
import { api, idOf } from "../store.ts";
import { vTip } from "../tip.ts";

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
// A new search can take the match away while it is being read.
watch(at, (index) => index < 0 && dialog.value?.close());
const source = computed(() => (detail.value ? SOURCES[detail.value.provider] : ""));
/** Where the link goes, shown before it is followed. */
const page = computed(() => detail.value?.sourceUrl?.replace(/^https:\/\/(www\.)?/, ""));
const facts = computed<[string, string | number | null | undefined][]>(() => {
  const item = detail.value;
  if (!item) return [];
  const rows: [string, string | number | null | undefined][] = [
    ["Type", item.kind === "tv" ? "TV show" : item.kind === "music" ? "Album" : "Film"],
    ["Artist", item.album?.artist],
    ["Released", item.album?.date],
    ["Country", item.album?.country],
    ["Format", item.album?.format],
    ["Tracks", item.album?.trackCount],
    ["Edition", item.album?.disambiguation],
    ["Fit", item.fit],
    ["Language", item.language],
    [`${source.value} ID`, item.id],
    ["TMDB ID", item.provider === "tmdb" ? null : item.tmdbId],
    ["TVDB ID", item.tvdbId],
    ["TVDB season", item.tvdbSeason],
    ["IMDb ID", item.imdbId],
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
  <AppDialog ref="dialog" reading @close="shown = null">
    <template #title>
      <template v-if="detail">{{ detail.title }} <span class="supporting">({{ detail.year ?? "year unknown" }})</span></template>
    </template>
    <div v-if="detail" class="about">
      <PosterImage
        large
        :square="detail.kind === 'music'"
        :src="detail.posterUrl"
        :thumb="detail.posterThumbUrl"
      />
      <div>
        <p v-if="!detail.album">{{ detail.overview || "No description available." }}</p>
        <dl>
          <dt class="fieldname">Source</dt>
          <dd>
            <WebLink v-if="detail.sourceUrl" v-tip="page" @click="api.openSourcePage(detail.sourceUrl)">{{ source }}</WebLink>
            <template v-else>{{ source }}</template>
          </dd>
          <template v-for="[name, value] in facts" :key="name">
            <dt class="fieldname">{{ name }}</dt>
            <dd :class="{ mono: name.endsWith('ID') }">{{ value }}</dd>
          </template>
        </dl>
      </div>
    </div>
    <template #actions>
      <span v-if="chosen === at" class="inuse">In use</span>
      <ActionButton :variant="chosen === at ? 'default' : 'quiet'" type="submit">Close</ActionButton>
      <ActionButton v-if="chosen !== at" variant="primary" :disabled="disabled" @click="use">Use this</ActionButton>
    </template>
  </AppDialog>
</template>

<style scoped>
/* The poster beside everything there is to read. With no poster the words take the whole width. */
.about{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-surface);align-items:start}
.about:not(:has(>.poster)){grid-template-columns:minmax(0,1fr)}
.about>div{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-surface)}
.about p{color:var(--color-text-supporting)}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-nested) var(--space-surface);align-items:baseline}
dt{white-space:nowrap}
dd{overflow-wrap:anywhere}
.inuse{flex:1;font:var(--font-label)}
/* Too narrow for two columns: the poster goes above the words, and small where it is short as well. */
@media (max-width:600px){
  .about{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:600px) and (max-height:600px){
  .about>.poster{max-width:var(--size-poster)}
}
</style>

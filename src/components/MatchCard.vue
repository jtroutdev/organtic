<script setup lang="ts">
import { computed } from "vue";
import type { QueueCandidate } from "../../core/types.ts";
import { vTip } from "../tip.ts";
import ActionButton from "./ActionButton.vue";
import PosterImage from "./PosterImage.vue";
import SkeletonBlock from "./SkeletonBlock.vue";

const props = defineProps<{
  /** The match, or null while it is being looked up: the card then holds its place, outlined. */
  candidate: QueueCandidate | null;
  /** It is an album, whose cover is square. */
  album?: boolean;
  /** Where the match came from, e.g. "TMDB". */
  source?: string;
  /** This is the group's match; it takes the edge and tint of where you are. */
  chosen?: boolean;
  disabled?: boolean;
  /** It was picked, and what its files will be called is on its way. */
  loading?: boolean;
}>();
defineEmits<{ use: []; details: [] }>();

/** What its buttons are called for. Two editions can share a title and a year, so an album's says which. */
const named = computed(() => {
  const { title, year, album: issue } = props.candidate ?? {};
  return [`${title} (${year ?? "year unknown"})`, issue?.disambiguation, issue?.format, issue?.country].filter(Boolean).join(", ");
});
/** Whose album it is and which edition: editions of one album share a title. */
const edition = computed(() => {
  const { artist, disambiguation } = props.candidate?.album ?? {};
  return [artist, disambiguation].filter(Boolean).join(" · ");
});
/** What follows the year: where a film or show was found, or how an album was issued. */
const facts = computed(() => {
  const issue = props.candidate?.album;
  return (issue ? [issue.format, issue.country] : [props.source]).filter(Boolean).map((fact) => ` · ${fact}`).join("");
});
</script>

<template>
  <li v-if="!candidate" class="cand coming" :class="{ album }" aria-hidden="true">
    <SkeletonBlock shape="image" />
    <div class="about">
      <div class="lines">
        <strong><SkeletonBlock /></strong>
        <SkeletonBlock v-if="album" />
        <SkeletonBlock width="short" />
        <SkeletonBlock />
      </div>
      <div class="row">
        <SkeletonBlock shape="button">Use this</SkeletonBlock>
        <SkeletonBlock shape="button" quiet>Details</SkeletonBlock>
      </div>
    </div>
  </li>
  <li v-else class="cand" :class="{ on: chosen, album }" :aria-current="chosen || undefined">
    <PosterImage
      :src="candidate.posterUrl"
      :thumb="candidate.posterThumbUrl"
      :placeholder="{ tv: 'TV', movie: 'FILM', music: 'MUSIC' }[candidate.kind]"
      :square="album"
      lazy
    />
    <div class="about">
      <div class="lines">
        <strong v-tip.clipped="candidate.title">{{ candidate.title }}</strong>
        <span v-if="edition">{{ edition }}</span>
        <span><span class="year">{{ candidate.year ?? "Year unknown" }}</span>{{ facts }}</span>
        <span :class="{ low: candidate.weak }">{{ candidate.fit }}</span>
      </div>
      <div class="row">
        <span v-if="chosen" class="inuse">In use</span>
        <ActionButton v-else :disabled="disabled" :loading="loading" :aria-label="`Use this: ${named}`" @click="$emit('use')">
          Use this
        </ActionButton>
        <ActionButton variant="quiet" aria-haspopup="dialog" :aria-label="`Details of ${named}`" @click="$emit('details')">
          Details
        </ActionButton>
      </div>
    </div>
  </li>
</template>

<style scoped>
/* The poster fills the card's left end from edge to edge, and the card is as tall as its poster
   unless the words need more. A match is something you act on, so it takes the stronger outline. */
.cand{display:grid;grid-template-columns:var(--size-poster) minmax(0,1fr);min-height:calc(1.5 * var(--size-poster) + 2px);overflow:hidden;border:1px solid var(--color-outline-control);border-radius:var(--radius-md);background:var(--color-surface-control)}
/* A cover is as tall as a poster, and square. */
.cand.album{grid-template-columns:calc(1.5 * var(--size-poster)) minmax(0,1fr)}
.cand.on{border-color:var(--color-here-edge);background:var(--color-here)}
/* The poster follows the card's height and never sets it. */
.cand>.poster{width:100%;height:0;min-height:100%;aspect-ratio:auto;border-radius:0}
.about{display:grid;grid-template-columns:minmax(0,1fr);align-content:space-between;gap:var(--space-nested);padding:var(--space-nested) var(--space-nested) var(--space-nested) var(--space-md)}
.lines{display:grid;grid-template-columns:minmax(0,1fr);font:var(--font-detail);color:var(--color-text-supporting)}
.lines strong{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;color:var(--color-text-main)}
.year{color:var(--color-text-main)}
.low{color:var(--color-text-warning)}
.inuse{display:grid;align-items:center;min-height:var(--size-control);padding-inline-end:var(--space-nested);font:var(--font-label)}
/* Nothing to act on yet, so only the area outline. It is held back with what is in it. */
.coming{border-color:var(--color-outline-area);animation:appear var(--duration-fast) var(--duration-fast) backwards}
@keyframes appear{from{opacity:0}}
@media (prefers-reduced-motion:reduce){
  .coming{animation:none}
}
@media (forced-colors:active){
  .cand.on{outline:2px solid Highlight;outline-offset:-2px}
}
</style>

<script setup lang="ts">
import type { Tone } from "../tone.ts";
import SkeletonBlock from "./SkeletonBlock.vue";
import StatusText from "./StatusText.vue";

defineProps<{
  current?: boolean;
  /** The colour under the count. */
  tone?: Tone;
  /** Something is on its way for the item: its count pulses. */
  busy?: boolean;
  /** Where it stands. Without it the item is still loading. */
  note?: string;
  /** Whose it is, before the note, e.g. an album's artist. It gives way first when space is short. */
  by?: string;
  count?: number | string;
  /** What `count` counts, for screen readers, e.g. "file". */
  unit?: string;
  /** Something wrong inside the item, shown after the note, e.g. "3 problems". */
  alert?: string;
  /** Sits beside a tick box in a row that draws the rule, background and selected edge itself. */
  plain?: boolean;
  /** Takes the list's tab stop when nothing in the list is selected. */
  entry?: boolean;
}>();
</script>

<template>
  <div v-if="note === undefined" class="item" aria-hidden="true">
    <span class="text">
      <strong><SkeletonBlock /></strong>
      <small><SkeletonBlock width="short" /></small>
    </span>
    <SkeletonBlock shape="block" class="coming" />
  </div>
  <button
    v-else
    class="item"
    :class="{ plain }"
    type="button"
    :aria-current="current"
    :tabindex="current || entry ? 0 : -1"
  >
    <span class="text">
      <strong><slot /></strong>
      <small
        ><span v-if="by" class="by">{{ by }}</span><span v-if="by" class="dot"> · </span><span>{{ note }}<template v-if="alert"> · <StatusText tone="warn">{{ alert }}</StatusText></template></span></small
      >
    </span>
    <!-- The count, on the item's status colour. -->
    <span v-if="count !== undefined && count !== ''" class="tally toned" :class="[tone, { busy }]"
      ><span>{{ count }}<span v-if="unit" class="sr-only"> {{ count === 1 ? unit : `${unit}s` }}</span></span></span
    >
  </button>
</template>

<style scoped>
/* Items out of sight are not drawn; until one has been, it takes a list item's height. */
.item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:stretch;text-align:left;background:none;border:0;border-bottom:1px solid var(--color-outline-area);padding:0;content-visibility:auto;contain-intrinsic-size:auto var(--size-list-item)}
.text{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-dense);align-content:center;padding:var(--space-nested) var(--space-surface)}
.item:hover:enabled{background-image:linear-gradient(var(--color-hover) 0 0)}
/* The selected item: the tint, and an edge drawn above its contents so that it runs
   unbroken across the tally. */
.item[aria-current="true"]{background-color:var(--color-here);outline:1px solid var(--color-here-edge);outline-offset:-1px}
.item:focus-visible{outline:2px solid var(--color-focus);outline-offset:-2px}
.by{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.by~*{flex:none;white-space:pre}
.item strong{overflow-wrap:anywhere}
.item small{display:flex;color:var(--color-text-supporting);font:var(--font-detail)}
/* The item's count on its status colour, the height of the item and flush with its right edge. */
.tally{display:grid;place-items:center;min-width:var(--space-3xl);padding:var(--space-nested) var(--space-dense);font:var(--font-code);line-height:1}
.coming{border-radius:0;min-width:var(--space-3xl)}
.tally.busy>span{animation:pulse var(--duration-pulse) ease-in-out infinite}
@keyframes pulse{50%{opacity:.25}}
.item.plain{border:0;background:none;outline:0}
.item.plain:focus-visible{outline:2px solid var(--color-focus);outline-offset:-2px}
.item.plain .text{padding-left:var(--space-nested)}
@media (prefers-reduced-motion:reduce){
  .tally.busy>span{animation:none}
}
@media (forced-colors:active){
  .item[aria-current="true"]{outline:2px solid Highlight;outline-offset:-2px}
  .tally{forced-color-adjust:none}
}
</style>

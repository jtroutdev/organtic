<script setup lang="ts">
import { vTip } from "../tip.ts";
import SkeletonBlock from "./SkeletonBlock.vue";
import StatusPill from "./StatusPill.vue";
import StatusText from "./StatusText.vue";
import type { Tone } from "../tone.ts";

defineProps<{
  /** The column headings, which stay put above the rows: `before` and `after` are slots. */
  heading?: boolean;
  /** The old name of `after`. */
  before?: string;
  beforeTip?: string;
  /** What kind of change it is, where nothing had a name before: "new folder". */
  what?: string;
  /** The new name. Without it, or `gone`, the row is still loading. */
  after?: string;
  /** `before` has no new name, and this is what happens to it: "removed empty folder". */
  gone?: string;
  afterTip?: string;
  /** How many folders deep the new name sits, in a list drawn as a tree. */
  depth?: number;
  folder?: boolean;
  /** What became of the change, when it is not simply done: [tone, words]. */
  outcome?: [tone: Tone, label: string];
  /** Still loading, and it will have an outcome. */
  ends?: boolean;
  /** Why it failed, was skipped or cannot be made. */
  reason?: string;
  reasonTone?: Tone;
}>();
</script>

<!-- One change: what it is called now on the left, what it will be or became on the right. -->
<template>
  <div v-if="heading" class="change cols">
    <span class="cell"><slot name="before" /></span>
    <span class="cell"><slot name="after" /></span>
    <span class="end"><slot /></span>
  </div>
  <div v-else-if="after === undefined && !gone" class="change">
    <SkeletonBlock width="long" class="old" /><SkeletonBlock width="long" class="new" />
    <span v-if="ends" class="end"><SkeletonBlock shape="pill">Done</SkeletonBlock></span>
  </div>
  <div v-else class="change" role="listitem" :data-depth="depth">
    <span v-if="before !== undefined" v-tip="beforeTip" class="mono supporting old">{{ before }}</span>
    <span v-else class="what">{{ what }}</span>
    <span v-if="gone" class="what new"><span class="sr-only">, </span>{{ gone }}</span>
    <span v-else v-tip="afterTip" class="mono new" :class="{ supporting: folder, bad: reasonTone === 'bad' }"
      ><span class="sr-only">{{ before === undefined ? ": " : " becomes " }}</span>{{ after }}</span
    >
    <span v-if="outcome || $slots.default" class="end"
      ><StatusPill v-if="outcome" :tone="outcome[0]">{{ outcome[1] }}</StatusPill><slot
    /></span>
    <StatusText v-if="reason" class="why" :tone="reasonTone ?? 'warn'">{{ reason }}</StatusText>
  </div>
</template>

<style scoped>
/* A batch can run to thousands of changes; rows out of sight are not drawn, and until one has
   been it takes a single line's height. The last column is one width, so names line up. */
.change{--step:calc(attr(data-depth type(<number>), 0) * var(--space-surface));content-visibility:auto;contain-intrinsic-size:auto var(--size-row);display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr) calc(var(--size-control)*2.75);gap:var(--space-dense) var(--space-surface);align-items:center;min-height:var(--size-row);padding:var(--space-2xs) var(--space-surface)}
.change:not(.cols){border-bottom:1px solid var(--color-outline-area)}
.what{font:var(--font-detail);color:var(--color-text-quiet)}
.new{padding-left:var(--step)}
.change.waiting>.new{color:var(--color-text-quiet)}
.new.bad{color:var(--color-text-error)}
.end{display:flex;justify-content:flex-end}
.why{grid-column:2/-1;padding-left:var(--step);padding-bottom:var(--space-dense)}
.cols{position:sticky;top:0;z-index:var(--z-sticky);content-visibility:visible;background:var(--color-surface-item);border-bottom:1px solid var(--color-outline-area);font:var(--font-small);color:var(--color-text-quiet)}
.cols .cell{display:flex;gap:var(--space-dense);align-items:baseline;min-width:0;white-space:nowrap}
.cols:has(.view){padding-block:0}
.cols>.cell{grid-row:1}
.cols>.cell:nth-child(2){grid-column:2}
/* Views take the room that the new name's heading leaves. */
.cols>.end{grid-area:1/2/auto/-1;pointer-events:none}
.cols>.end>:slotted(*){pointer-events:auto}
@media (min-width:761px){
  /* With nothing at the end of the row the new name runs on into its room, but not while a batch
     runs, when the end is about to say what became of it. */
  .change:not(.waiting)>.new:not(:has(~.end)){grid-column:2/-1}
}
@media (max-width:760px){
  /* The new name first, its old one under it, and what it is or came to on the right. */
  .change:not(.cols){grid-template-columns:minmax(0,1fr) auto;row-gap:0}
  .change>.new:not(.what){grid-area:1/1}
  .old{grid-area:2/1/auto/-1;padding-left:var(--step)}
  .what:not(.new){grid-area:1/2}
  .what.new{grid-area:2/1;padding-left:0}
  .what.new~.end{grid-area:1/2}
  .old:has(~.what.new){grid-area:1/1}
  /* The headings follow each other, each whole on a line it fits, with the views at the right. */
  .change.cols{display:flex;flex-wrap:wrap}
  .cols>.end{flex:1 1 auto}
  .what~.end{grid-area:2/2}
  .old~.end{grid-area:1/2}
  .why{grid-column:1/-1}
}
</style>

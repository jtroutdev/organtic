<script setup lang="ts">
defineProps<{
  /** Something is wrong with the file. */
  problem?: boolean;
  /** The problem being worked on, tinted from edge to edge. */
  current?: boolean;
  /** The column headings, which stay put above the rows. */
  heading?: boolean;
}>();
</script>

<!-- A row of the `.files` grid: what the file is, its name now, and its new name. -->
<template>
  <div class="file" :class="{ cols: heading, problem, at: current }" :role="heading ? undefined : 'listitem'"><slot /></div>
</template>

<style scoped>
/* Rows run the width of the pane, so the problem being worked on can be tinted edge to edge. */
.file{display:grid;grid-template-columns:subgrid;grid-column:1/-1;row-gap:var(--space-dense);align-items:center;min-height:var(--size-row);padding:var(--space-2xs) var(--space-surface) var(--space-2xs) 0}
/* The first cell holds the row's left padding, so a tick box is pressed anywhere from the edge to
   the code, in the whole height of the row. */
.file>:slotted(:first-child){align-self:stretch;align-content:center;padding-left:var(--space-surface)}
.file:not(.cols){border-top:1px solid var(--color-outline-area)}
/* On the fill a control takes the stronger edge, and a button the fill's own light amber under the
   pointer and in focus, so it still stands out from what it sits on. */
.file.at{padding-block:var(--space-dense);--color-outline-control:var(--color-outline-control-strong);--color-outline-action:var(--color-on-warning);--color-tint-action:var(--color-tint-on-warning);--color-tint-action-pressed:var(--color-tint-on-warning-pressed);--color-focus:var(--color-on-warning);--color-text-warning:var(--color-text-main);background:var(--color-warning)}
.file.at :slotted(.says){color:var(--color-on-warning)}
.cols{position:sticky;top:0;z-index:var(--z-sticky);background:var(--color-surface-item);padding-block:0 var(--space-dense)}
/* List views in the heading rest on its rule. */
.cols:has(.view){padding-bottom:0}
@media (max-width:760px){
  /* The new name under the old one, both beside the code; the headings run on one line. */
  .file:not(.cols)>:slotted(*){grid-column:2}
  .file:not(.cols)>:slotted(:first-child){grid-area:1/1/span 2/auto;align-self:start}
  .file.cols>:slotted(:first-child){padding-left:0}
  .file.cols{padding-left:var(--space-surface);display:flex;flex-wrap:wrap;gap:0 var(--space-surface)}
}
</style>

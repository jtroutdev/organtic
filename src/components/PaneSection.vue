<script setup lang="ts">
defineProps<{
  heading?: string;
  /** `tools` acts on what is under it; `rows` is a list from edge to edge. Otherwise it is read or filled in. */
  kind?: "tools" | "rows";
}>();
</script>

<!-- One part of what a pane shows, under a rule of its own unless it is the first. -->
<template>
  <section class="part" :class="[kind && `part-${kind}`, { topped: heading }]">
    <div v-if="heading" class="top">
      <div class="row">
        <h3>{{ heading }}</h3>
        <slot name="beside" />
      </div>
      <p v-if="$slots.note" class="supporting"><slot name="note" /></p>
    </div>
    <slot />
  </section>
</template>

<style scoped>
.part{display:grid;grid-template-columns:minmax(0,var(--size-measure));gap:var(--space-surface);padding:var(--space-surface)}
.part+.part{border-top:1px solid var(--color-outline-area)}
.part-tools{grid-template-columns:minmax(0,1fr);gap:var(--space-nested);padding-block:var(--space-nested)}
/* A list runs to the edges and starts on the rule above it. Once it is long enough to be worth
   scrolling it may shrink to a floor, and takes only the height the pane has left. */
.part-rows{grid-template:minmax(0,1fr)/minmax(0,1fr);gap:0;padding:0}
.part-rows.topped{grid-template-rows:auto minmax(0,1fr)}
.part-rows>.top{padding:var(--space-surface) var(--space-surface) var(--space-nested)}
.part-rows:has(:is(.scroll,[role="list"])>:nth-child(4)){min-height:112px;overflow:hidden}
</style>

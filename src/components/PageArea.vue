<script setup lang="ts">
defineProps<{
  /** What the area holds, for screen readers. */
  label: string;
  /** Its last block takes the height left over, e.g. a drop zone. */
  fill?: boolean;
}>();
</script>

<!-- A page that is one area rather than a list beside an item, edge to edge between the top bar
     and the footer. It scrolls when it is too short for what it holds. -->
<template>
  <section class="area" :class="{ filled: fill }" :aria-label="label">
    <div v-if="$slots.head" class="head"><slot name="head" /></div>
    <div class="body"><slot /></div>
  </section>
</template>

<style scoped>
.area{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);min-height:0;background:var(--color-surface-item)}
.head{border-bottom:1px solid var(--color-outline-area)}
.area:has(>:nth-child(2)){grid-template-rows:auto minmax(0,1fr)}
.body{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:var(--space-surface);padding:var(--space-surface);overflow-y:auto;position:relative}
.filled>.body{align-content:stretch;grid-template-rows:minmax(min-content,1fr)}
.filled>.body:has(>:nth-child(2)){grid-template-rows:auto minmax(min-content,1fr)}
</style>

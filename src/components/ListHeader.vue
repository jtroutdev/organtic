<script setup lang="ts">
withDefaults(
  defineProps<{
    name: string;
    /** The page's own heading, unless the page has another. */
    as?: "h1" | "h2";
  }>(),
  { as: "h1" },
);
</script>

<!-- The top of a list: its name, what acts on it, and in `views` the ways to list it. -->
<template>
  <div class="listhead" :class="{ viewed: $slots.views }">
    <component :is="as" class="heading" :tabindex="as === 'h1' ? -1 : undefined">{{ name }}</component>
    <div v-if="$slots.default" class="row"><slot /></div>
    <div v-if="$slots.views" class="views"><slot name="views" /></div>
  </div>
</template>

<style scoped>
/* A bar: a line of controls with the nested step above and below. Views rest on its rule. */
.listhead{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--space-nested);align-items:center;padding:var(--space-nested) var(--space-surface);border-bottom:1px solid var(--color-outline-area)}
.listhead.viewed{padding-bottom:0}
.heading{display:grid;align-items:center;min-height:var(--size-control)}
.views{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:0 var(--space-md);align-items:center}
</style>

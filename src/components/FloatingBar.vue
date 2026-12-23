<script setup lang="ts">
defineProps<{
  label: string;
  /** With a field in it, `form`, so that Enter in the field does it. */
  as?: "form";
}>();
</script>

<!-- The one thing to do now with a whole list, floating over the bottom of it: a few words, then
     the actions in the `action` slot. -->
<template>
  <component :is="as ?? 'div'" class="floating" role="group" :aria-label="label">
    <div class="words"><slot /></div>
    <div class="row"><slot name="action" /></div>
  </component>
</template>

<style scoped>
.floating{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:var(--space-nested);padding:var(--space-nested);background:var(--color-surface-popup);border:1px solid var(--color-outline-control);border-radius:var(--radius-md);box-shadow:var(--shadow-overlay)}
/* The words start on the same line as the list's own text; the bar itself is inset by a step. */
.words{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-dense);padding-left:var(--space-nested);font:var(--font-detail);color:var(--color-text-supporting)}
/* Where the split stacks it is a bar like the others, from edge to edge. */
@media (max-width:760px){
  .floating{padding-inline:var(--space-surface);border-width:1px 0 0;border-color:var(--color-outline-area);border-radius:0;box-shadow:none}
  .words{padding-left:0}
}
</style>

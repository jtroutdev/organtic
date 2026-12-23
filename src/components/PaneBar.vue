<script setup lang="ts">
defineProps<{ name: string; note?: string }>();
</script>

<!-- What concerns every item of the list at once, over the pane that shows one of them. -->
<template>
  <div class="panebar">
    <div class="row">
      <h1 class="heading" tabindex="-1">{{ name }}</h1>
      <span v-if="note" class="supporting">{{ note }}</span>
    </div>
    <div class="row"><slot /></div>
    <slot name="progress" />
  </div>
</template>

<style scoped>
.panebar{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--space-surface);align-items:center;padding:var(--space-nested) var(--space-surface);background:var(--color-surface-collection);border-bottom:1px solid var(--color-outline-area)}
</style>

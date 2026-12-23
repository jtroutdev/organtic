<script setup lang="ts">
defineProps<{
  /** Files are held over the window: the zone lights up, and letting go adds them. */
  over?: boolean;
  /** Files are being read: it is not somewhere to act until they are. */
  still?: boolean;
}>();
</script>

<!-- Where files are dropped or picked; the dashed edge marks it as somewhere to act. -->
<template>
  <div class="drop" :class="{ over, still }"><slot /></div>
</template>

<style scoped>
.drop{border:1px dashed var(--color-outline-control);border-radius:var(--radius-md);padding:var(--space-xl);text-align:center;display:grid;gap:var(--space-surface);justify-items:center;align-content:center;background-color:var(--color-surface-control)}
.over{border:1px solid var(--color-outline-action);background-image:linear-gradient(var(--color-tint-action) 0 0)}
.still{border:1px solid var(--color-outline-area)}
</style>

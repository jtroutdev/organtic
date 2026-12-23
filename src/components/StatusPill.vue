<script setup lang="ts">
import type { Tone } from "../tone.ts";

defineProps<{ tone: Tone }>();
</script>

<!-- Words only: no dot or icon. -->
<template>
  <span class="pill toned" :class="tone"><slot /></span>
</template>

<style scoped>
.pill{display:inline-flex;align-items:center;border-radius:var(--radius-full);padding:var(--space-2xs) var(--space-sm);font:var(--font-small);white-space:nowrap}
</style>

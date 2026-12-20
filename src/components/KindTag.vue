<script setup lang="ts">
import type { MediaKind } from "../../core/types.ts";

defineProps<{ kind: MediaKind }>();
const LABELS: Record<MediaKind, string> = { tv: "TV", movie: "FILM", music: "MUSIC" };
</script>

<template>
  <span class="kind">{{ LABELS[kind] }}</span>
</template>

<style scoped>
.kind{font:var(--font-code-sm);letter-spacing:var(--tracking-code);color:var(--color-on-surface-muted);border:1px solid var(--color-outline-subtle);border-radius:var(--radius-sm);padding:var(--space-xs);white-space:nowrap}
</style>

<script setup lang="ts">
import { vTip } from "../tip.ts";

defineProps<{
  folder: string;
  /** Never cut: it wraps instead. */
  whole?: boolean;
}>();
</script>

<!-- After a column's heading: the folder every path in the column is in, said once. -->
<template>
  <span v-if="folder" class="within" :class="{ whole }"
    >in <span v-tip.clipped="folder" class="folder">{{ folder }}</span></span
  >
</template>

<style scoped>
.within{display:flex;flex:0 1 auto;gap:var(--space-dense);align-items:baseline;min-width:0;font:var(--font-small);color:var(--color-text-quiet)}
.folder{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--font-code);line-height:inherit;color:var(--color-text-supporting)}
.whole .folder{white-space:normal;overflow-wrap:anywhere}
</style>

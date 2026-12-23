<script setup lang="ts">
import ActionButton from "./ActionButton.vue";

defineProps<{
  /** A small button that opens the season and episode form; plain text otherwise. */
  editable?: boolean;
  /** Something is wrong with the file the code belongs to. */
  problem?: boolean;
}>();
</script>

<template>
  <ActionButton v-if="editable" class="ep" size="small"><span class="code" :class="{ problem }"><slot /></span></ActionButton>
  <span v-else class="code plain" :class="{ problem }"><slot /></span>
</template>

<style scoped>
.code{font:var(--font-code);white-space:nowrap}
.plain{color:var(--color-text-supporting)}
.code.problem{color:var(--color-text-warning)}
</style>

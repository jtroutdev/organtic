<!-- Files being read into a queue that has some already, floating over the bottom of its list. -->
<script setup lang="ts">
import type { Reading } from "../../core/types.ts";
import ActionButton from "./ActionButton.vue";
import FloatingBar from "./FloatingBar.vue";

defineProps<{ reading: Reading }>();
defineEmits<{ stop: [] }>();
</script>

<template>
  <FloatingBar label="Reading files">
    <span class="count">Reading files, {{ reading.files }} found</span>
    <template #action>
      <ActionButton aria-label="Stop reading files" @click="$emit('stop')">Stop</ActionButton>
    </template>
  </FloatingBar>
</template>

<style scoped>
.count{font-variant-numeric:tabular-nums}
</style>

<script setup lang="ts">
import type { Tone } from "../tone.ts";

withDefaults(defineProps<{ tone: Tone; as?: "span" | "p" }>(), { as: "span" });
</script>

<!-- A line under or beside the thing it is about. It is coloured only when something is wrong. -->
<template>
  <component :is="as" class="says" :class="tone"><slot /></component>
</template>

<style scoped>
.says{font:var(--font-detail);overflow-wrap:anywhere}
</style>

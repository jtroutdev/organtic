<script setup lang="ts">
import SkeletonBlock from "./SkeletonBlock.vue";

defineProps<{
  /** Left out while they are being counted: outlines stand in for them. */
  stats?: readonly (readonly [count: number, label: string])[];
}>();
</script>

<!-- Counts in columns, each over what it counts. -->
<template>
  <div class="stats">
    <template v-if="stats">
      <span v-for="[count, label] in stats" :key="label"
        ><b>{{ count }}</b
        ><span class="supporting">{{ label }}</span></span
      >
    </template>
    <template v-else>
      <span v-for="n in 4" :key="n"><b><SkeletonBlock width="number" /></b><SkeletonBlock width="short" /></span>
    </template>
  </div>
</template>

<style scoped>
.stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(calc(4 * var(--space-3xl)),1fr));gap:var(--space-surface);font-variant-numeric:tabular-nums}
.stats>span{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-dense)}
.stats b{font:var(--font-title)}
</style>

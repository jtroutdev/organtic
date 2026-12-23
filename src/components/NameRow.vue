<script setup lang="ts">
import type { Tone } from "../tone.ts";
import StatusText from "./StatusText.vue";

defineProps<{
  name: string;
  /** Why it is in the list. */
  reason?: string;
  tone?: Tone;
}>();
</script>

<!-- A file or folder the batch leaves alone, with why and, in the slot, the one thing to do about it. -->
<template>
  <div class="namerow" :class="{ told: reason }" role="listitem">
    <span class="mono" :class="{ supporting: !reason }">{{ name }}</span>
    <StatusText v-if="reason" :tone="tone ?? 'off'">{{ reason }}</StatusText>
    <span v-if="$slots.default" class="act"><slot /></span>
  </div>
</template>

<style scoped>
.namerow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 var(--space-nested);align-content:center;align-items:center;min-height:var(--size-row);padding-block:var(--space-dense);border-top:1px solid var(--color-outline-area)}
.namerow:first-child{border-top:0}
/* Under a name with a reason, the action shares the reason's line, so the name keeps the width. */
.told>.mono{grid-column:1/-1}
.told{row-gap:var(--space-2xs)}
</style>

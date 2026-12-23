<script setup lang="ts">
import type { Tone } from "../tone.ts";

defineProps<{ label: string; tone?: Tone }>();
</script>

<!-- A short list under a longer one, closed until asked for. Those side by side open one at a time. -->
<template>
  <details name="aside">
    <summary :class="tone">
      <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4" /></svg>
      {{ label }}
    </summary>
    <div class="scroll capped" role="list" :aria-label="label"><slot /></div>
  </details>
</template>

<style scoped>
summary{display:flex;gap:var(--space-dense);align-items:center;min-height:var(--size-control-sm);list-style:none}
summary:hover{color:var(--color-text-main)}
summary.warn:hover{color:var(--color-text-warning);text-decoration:underline}
details[open] svg{rotate:90deg}
.scroll.capped{padding-top:0}
/* Side by side while closed; the open one takes the width. */
@media (max-width:760px){details[open]{flex:1 1 100%}}
</style>

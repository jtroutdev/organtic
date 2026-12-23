<script setup lang="ts">
import type { Tone } from "../tone.ts";

defineProps<{ tone: Tone }>();
</script>

<!-- One sentence and at most one default button. -->
<template>
  <div class="banner toned" :class="tone">
    <span><slot /></span>
    <slot name="action" />
  </div>
</template>

<style scoped>
.banner{border-radius:var(--radius-md);padding:var(--space-nested) var(--space-surface);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--space-surface);align-items:center}
/* On a fill a button takes the stronger edge, and on the warning or error fill that fill's own
   light colour under the pointer and in focus. */
.banner{--color-outline-control:var(--color-outline-control-strong)}
/* The violet edge is too close to the grey fill, so it takes the focus ring's step. */
.banner.off{--color-outline-action:var(--color-focus)}
.banner.warn{--color-outline-action:var(--color-on-warning);--color-tint-action:var(--color-tint-on-warning);--color-tint-action-pressed:var(--color-tint-on-warning-pressed);--color-focus:var(--color-on-warning)}
.banner.bad{--color-outline-action:var(--color-on-error);--color-tint-action:var(--color-tint-on-error);--color-tint-action-pressed:var(--color-tint-on-error-pressed);--color-focus:var(--color-on-error)}
</style>

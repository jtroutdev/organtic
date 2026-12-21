<!-- Lookups in progress, floating over the bottom of the list they fill: how far they have got,
     or what they are waiting for, the bar, and the way to stop them. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { QueueState } from "../../core/types.ts";
import ActionButton from "./ActionButton.vue";
import ProgressBar from "./ProgressBar.vue";

const props = defineProps<{ lookups: NonNullable<QueueState["lookups"]> }>();
defineEmits<{ cancel: [] }>();

// A source that said it was busy makes every lookup wait; the count down to its next try shows
// a long wait is not the app having stopped.
const clock = ref(Date.now());
let ticking: ReturnType<typeof setInterval> | undefined;
watch(
  () => props.lookups.waiting,
  (waiting) => {
    clearInterval(ticking);
    clock.value = Date.now();
    if (waiting) ticking = setInterval(() => (clock.value = Date.now()), 1000);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearInterval(ticking));

const words = computed(() => {
  const { done, total, waiting } = props.lookups;
  if (!waiting) return `${done} of ${total} ${total === 1 ? "group" : "groups"} done`;
  const seconds = Math.ceil((waiting.until - clock.value) / 1000);
  return seconds > 0 ? `${waiting.source} is busy, next try in\u00a0${seconds}\u00a0s` : `${waiting.source} is busy, trying again`;
});
</script>

<template>
  <div class="lookups" role="group" aria-label="Lookups">
    <span class="words">{{ words }}</span>
    <ProgressBar label="Lookups done" :value="lookups.done" :max="lookups.total" />
    <ActionButton aria-label="Cancel lookups" @click="$emit('cancel')">Cancel</ActionButton>
  </div>
</template>

<style scoped>
.lookups{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:var(--space-nested);row-gap:var(--space-dense);padding:var(--space-nested) var(--space-nested) var(--space-nested) var(--space-surface);background:var(--color-surface-raised);border:1px solid var(--color-outline);border-radius:var(--radius-md);box-shadow:var(--shadow-overlay)}
.words{font:var(--font-body-sm);color:var(--color-on-surface-muted)}
.lookups>:deep(.progress){grid-row:2}
.lookups>:last-child{grid-column:2;grid-row:1/3}
</style>

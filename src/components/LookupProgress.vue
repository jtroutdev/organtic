<!-- Lookups in progress, floating over the bottom of the list they fill: how far they have got,
     or what they are waiting for, the bar, and the way to stop them. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { QueueState } from "../../core/types.ts";
import ActionButton from "./ActionButton.vue";
import FloatingBar from "./FloatingBar.vue";
import ProgressBar from "./ProgressBar.vue";

const props = defineProps<{ lookups: NonNullable<QueueState["lookups"]> }>();
defineEmits<{ stop: [] }>();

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
  return seconds > 0 ? `Waiting for ${waiting.source}, ${seconds}\u00a0s` : `Trying ${waiting.source} again`;
});
</script>

<template>
  <FloatingBar label="Lookups">
    <span>{{ words }}</span>
    <ProgressBar label="Lookups done" :value="lookups.done" :max="lookups.total" />
    <template #action>
      <ActionButton aria-label="Stop lookups" @click="$emit('stop')">Stop</ActionButton>
    </template>
  </FloatingBar>
</template>

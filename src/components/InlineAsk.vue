<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from "vue";
import ActionButton from "./ActionButton.vue";

defineProps<{
  /** One short question, e.g. "Clear all 7 groups?". */
  question: string;
  /** The answer that changes nothing. */
  keep: string;
  /** The answer that goes ahead: the word on the button that asked. */
  act: string;
  /** Going ahead takes something away. */
  removes?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ keep: []; act: [] }>();
const id = useId();
// The button that asked is gone, so the keyboard goes to the answer that changes nothing.
const group = ref<HTMLElement>();
onMounted(() => group.value?.querySelector("button")?.focus());
// The answer that goes ahead can sit right where the asking button was, so for as long as a
// double click takes it does not respond.
const SETTLE_MS = 500;
const settled = ref(false);
const settling = setTimeout(() => (settled.value = true), SETTLE_MS);
onBeforeUnmount(() => clearTimeout(settling));
</script>

<!-- An action asks once more, in the place of the buttons it was one of. Escape keeps. -->
<template>
  <div ref="group" class="row" role="group" :aria-labelledby="id" @keydown.esc="emit('keep')">
    <span :id="id">{{ question }}</span>
    <ActionButton @click="emit('keep')">{{ keep }}</ActionButton>
    <ActionButton :removes="removes" :disabled="disabled || !settled" @click="emit('act')">{{ act }}</ActionButton>
  </div>
</template>

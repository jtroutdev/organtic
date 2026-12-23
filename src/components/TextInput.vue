<script setup lang="ts">
import { computed } from "vue";
import { unreadable } from "../typed.ts";

/** For a number: what was typed, "" when the field is empty, and NaN when it is not a number. */
const model = defineModel<string | number>();
defineProps<{
  invalid?: boolean;
  /** For a value that is a path, a template or a code. */
  mono?: boolean;
  /** Small is for the form a row opens. */
  size?: "small";
}>();
/** NaN is never written back, so what was typed stays there to be corrected. */
const shown = computed(() => (Number.isNaN(model.value) ? "" : model.value));
// Not v-model on the input: with a number, that empties the field on Enter or on leaving it when it
// holds something that is not one.
function take(event: Event) {
  const field = event.target as HTMLInputElement;
  model.value = unreadable(field) ? Number.NaN : field.value;
}
</script>

<!-- Titles, numbers, templates and keys are typed here, never prose, so nothing is spell-checked. -->
<template>
  <input
    :value="shown"
    class="input"
    :class="{ mono, sm: size === 'small' }"
    spellcheck="false"
    :aria-invalid="invalid ? 'true' : undefined"
    @input="take"
  />
</template>

<style scoped src="./input.css"></style>

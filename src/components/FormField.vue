<script setup lang="ts">
import { computed, useId } from "vue";
import StatusText from "./StatusText.vue";

const props = defineProps<{
  label: string;
  /** Why what was typed cannot be used. It takes the place of the note. */
  error?: string;
  /** For a field that something else has to find. */
  id?: string;
}>();
const slots = defineSlots<{
  /** The control: bind what the slot gives to it. */
  default(field: { id: string; "aria-describedby": string | undefined }): unknown;
  /** One line under the control, e.g. an example of what it makes. */
  note?(): unknown;
}>();
const own = useId();
const at = computed(() => props.id ?? own);
/** One object, since Vue renames a dashed attribute given to a slot by itself. */
const given = () => ({
  id: at.value,
  "aria-describedby": props.error || slots.note ? `${at.value}-note` : undefined,
});
</script>

<!-- A name above its control, and under it one line: a note, or what is wrong. -->
<template>
  <div class="field">
    <label class="fieldname" :for="at">{{ label }}</label>
    <slot v-bind="given()" />
    <div v-if="error || $slots.note" :id="`${at}-note`" class="under" :aria-live="$slots.note ? 'polite' : undefined">
      <StatusText v-if="error" tone="bad" :role="$slots.note ? undefined : 'alert'">{{ error }}</StatusText>
      <slot v-else name="note" />
    </div>
  </div>
</template>

<style scoped>
.field{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-dense)}
.under{font:var(--font-detail);color:var(--color-text-supporting);overflow-wrap:anywhere}
</style>

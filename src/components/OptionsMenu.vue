<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { vTip } from "../tip.ts";
import ActionButton from "./ActionButton.vue";
import TickBox from "./TickBox.vue";

const props = defineProps<{
  /** Names the list of options and links it to its button. */
  id: string;
  label: string;
  options: readonly { key: string; label: string; note: string; checked: boolean }[];
  /** Stops responding and closes, e.g. while the batch these options shape is applied. */
  disabled?: boolean;
}>();
defineEmits<{ toggle: [key: string, box: HTMLInputElement] }>();
const on = computed(() => props.options.filter((option) => option.checked).length);

// It stays open while options are ticked. Escape, a press outside it, its button or moving on with
// the keyboard closes it.
const pop = ref<HTMLElement>();
function left(event: FocusEvent) {
  const to = event.relatedTarget as HTMLElement | null;
  if (to && !pop.value?.contains(to) && to.getAttribute("popovertarget") !== props.id) pop.value?.hidePopover();
}
watch(
  () => props.disabled,
  (disabled) => disabled && pop.value?.hidePopover(),
);
</script>

<!-- A button that opens a list of tick boxes beneath it. -->
<template>
  <ActionButton :popovertarget="id" :disabled="disabled">
    {{ label }}<span class="n">{{ on }}<span class="sr-only"> turned on</span></span>
  </ActionButton>
  <div :id="id" ref="pop" popover class="pop" role="group" :aria-label="label" @focusout="left">
    <label v-for="option in options" :key="option.key" v-tip="option.note" class="opt">
      <TickBox
        :checked="option.checked"
        @change="$emit('toggle', option.key, $event.target as HTMLInputElement)"
      />
      {{ option.label }}<span class="sr-only">. {{ option.note }}</span>
    </label>
  </div>
</template>

<style scoped>
.n{padding-left:var(--space-nested);font:var(--font-code);color:var(--color-text-supporting)}
/* Under its button and in line with its right edge, or above it where there is no room. */
.pop{position-area:block-end span-inline-start;position-try-fallbacks:flip-block;margin:var(--space-dense) 0;max-width:calc(100vw - 2*var(--space-surface));max-height:calc(100dvh - 2*var(--space-surface));padding:var(--space-dense);overflow-y:auto;background:var(--color-surface-popup);color:var(--color-text-main);border:1px solid var(--color-outline-control);border-radius:var(--radius-md);box-shadow:var(--shadow-overlay)}
.opt{display:flex;align-items:center;gap:var(--space-nested);min-height:var(--size-control);padding:0 var(--space-nested);border-radius:var(--radius-sm);cursor:pointer}
.opt:hover{background-image:linear-gradient(var(--color-tint-choice) 0 0)}
</style>

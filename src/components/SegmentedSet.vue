<script setup lang="ts" generic="T extends string">
import { ref } from "vue";
import { vTip } from "../tip.ts";

const props = defineProps<{
  /** What the set chooses, for screen readers. */
  label: string;
  options: readonly (readonly [value: T, label: string, tip?: string])[];
  modelValue: T;
  /** Held for a moment, e.g. while another action runs: no response, and its look and focus are kept. */
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: T] }>();

const set = ref<HTMLElement>();
function pick(value: T) {
  if (!props.disabled && value !== props.modelValue) emit("update:modelValue", value);
}
/** The arrows pick the option beside, going round at the ends, as in any set of radio buttons. */
function step(by: number) {
  if (props.disabled) return;
  const at = props.options.findIndex(([value]) => value === props.modelValue);
  const next = (at + by + props.options.length) % props.options.length;
  pick(props.options[next]![0]);
  set.value?.querySelectorAll("button")[next]?.focus();
}
</script>

<!-- One Tab stop, at the option that is on. -->
<template>
  <div
    ref="set"
    class="seg"
    role="radiogroup"
    :aria-label="label"
    :aria-disabled="disabled || undefined"
    @keydown.right.prevent="step(1)"
    @keydown.down.prevent="step(1)"
    @keydown.left.prevent="step(-1)"
    @keydown.up.prevent="step(-1)"
  >
    <button
      v-for="[value, name, tip] in options"
      :key="value"
      v-tip="tip"
      type="button"
      role="radio"
      :aria-checked="modelValue === value"
      :tabindex="modelValue === value ? 0 : -1"
      @click="pick(value)"
    >
      {{ name }}
    </button>
  </div>
</template>

<style scoped>
/* The option that is on takes the tint and edge of the place you are in, drawn over the set's own
   edge so that there is one line and not two. */
.seg{display:inline-flex;height:var(--size-control);border:1px solid var(--color-outline-control);border-radius:var(--radius-md)}
.seg button{border:0;border-radius:calc(var(--radius-md) - 1px);background:none;padding:0 var(--space-md);white-space:nowrap;color:var(--color-text-supporting);font:var(--font-label)}
.seg button[aria-checked="true"]{background-color:var(--color-here);box-shadow:0 0 0 1px var(--color-here-edge);color:var(--color-text-main)}
.seg:not([aria-disabled]) button[aria-checked="false"]:hover{color:var(--color-text-main);background-image:linear-gradient(var(--color-tint-choice) 0 0)}
.seg:not([aria-disabled]) button[aria-checked="false"]:active{background-image:linear-gradient(var(--color-tint-action) 0 0)}
.seg[aria-disabled] button{cursor:progress}
@media (forced-colors:active){
  .seg button[aria-checked="true"]{outline:2px solid Highlight;outline-offset:-2px}
}
</style>

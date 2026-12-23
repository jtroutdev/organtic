<script setup lang="ts">
import { onUpdated, ref } from "vue";

const props = defineProps<{
  checked?: boolean;
  /** Some, but not all, of what it stands for is ticked. */
  indeterminate?: boolean;
  /** Held for a moment, e.g. while another action runs: no response, and its look and focus are kept. */
  disabled?: boolean;
  /** Cannot be used until something else is done. It dims; the words beside it say why. */
  blocked?: boolean;
}>();
const box = ref<HTMLInputElement>();
// A change that could not be carried out puts the box back to what still holds.
onUpdated(() => {
  if (box.value && !props.disabled) box.value.checked = !!props.checked;
});
</script>

<template>
  <input
    ref="box"
    type="checkbox"
    :checked="checked"
    :indeterminate="indeterminate"
    :class="{ held: disabled, blocked }"
    :aria-disabled="disabled || blocked || undefined"
    @click="(disabled || blocked) && $event.preventDefault()"
  />
</template>

<style scoped>
/* Drawn here rather than by the browser, whose mixed state is a filled box with no dash. */
input{appearance:none;position:relative;flex:none;width:var(--size-tick);height:var(--size-tick);margin:0;border:1px solid var(--color-outline-control);border-radius:var(--radius-sm);background:var(--color-surface-control) center no-repeat;cursor:pointer}
/* It takes a press a little outside its edge, so it is as easy to hit as a small button. */
input::after{content:"";position:absolute;inset:calc(-1 * var(--space-xs) - 1px)}
/* Its edge is what sets it apart from a dark row, as on an option that is on. */
input:is(:checked,:indeterminate){background-color:var(--color-action);border-color:var(--color-here-edge)}
input:checked{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='oklch(100%25 0 0)' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.5l3 3 6-7'/%3E%3C/svg%3E")}
input:indeterminate{background-image:linear-gradient(var(--color-on-action) 0 0);background-size:var(--space-sm) var(--space-2xs)}
/* Under the pointer, or with the pointer on its words. */
:is(input:hover,label:hover input):not([aria-disabled],:checked,:indeterminate){border-color:var(--color-outline-action);background-image:linear-gradient(var(--color-tint-action) 0 0)}
:is(input:hover,label:hover input):not([aria-disabled]):is(:checked,:indeterminate){background-color:var(--color-action-hover)}
input.held{cursor:progress}
input.blocked{opacity:var(--opacity-disabled);cursor:not-allowed}
@media (forced-colors:active){
  input{appearance:auto}
}
</style>

<script setup lang="ts">
const model = defineModel<string>();
const props = defineProps<{
  /** Held for a moment, e.g. while another action runs: no response, and its look and focus are kept. */
  disabled?: boolean;
}>();
/** Keeps the list shut while held. Tab still leaves. */
function hold(event: Event) {
  if (props.disabled && (event as KeyboardEvent).key !== "Tab") event.preventDefault();
}
/** A key pressed in the open list is the list's alone: Escape shuts it, not what it sits in. */
function keyed(event: KeyboardEvent) {
  if (event.target !== event.currentTarget) event.stopPropagation();
  hold(event);
}
</script>

<template>
  <select v-model="model" class="input select" :aria-disabled="disabled || undefined" @mousedown="hold" @keydown="keyed">
    <slot />
  </select>
</template>

<style scoped src="./input.css"></style>
<style scoped>
/* The app draws the list as well as the field: the same pop-up and rows as a menu's. */
.select,.select::picker(select){appearance:base-select}
.select{display:inline-flex;align-items:center;gap:var(--space-nested);max-width:var(--size-field);overflow:hidden;white-space:nowrap;cursor:pointer}
.select[aria-disabled]{cursor:progress}
.select::picker-icon{content:"";flex:none;width:12px;height:12px;background:currentColor;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E") center/contain no-repeat}
.select::picker(select){min-width:anchor-size(self-inline);max-width:calc(100vw - 2*var(--space-surface));max-height:calc(10*var(--size-control) + 2*var(--space-dense));margin-block:var(--space-dense);padding:var(--space-dense);background:var(--color-surface-popup);border:1px solid var(--color-outline-control);border-radius:var(--radius-md);box-shadow:var(--shadow-overlay)}
.select :slotted(option){display:flex;align-items:center;min-height:var(--size-control);padding:0 var(--space-nested);border-radius:var(--radius-sm);color:var(--color-text-main);font:var(--font-body);cursor:pointer}
/* Words that stand in the field until something is chosen, and are no choice themselves. */
.select :slotted(option[hidden]){display:none}
.select :slotted(option:hover){background-image:linear-gradient(var(--color-tint-choice) 0 0)}
.select :slotted(option:checked){background:var(--color-here);box-shadow:inset 0 0 0 1px var(--color-here-edge)}
.select :slotted(option:focus-visible){outline:2px solid var(--color-focus);outline-offset:-2px}
.select :slotted(option)::checkmark{display:none}
@media (forced-colors:active){
  .select::picker-icon{background:FieldText}
  .select :slotted(option:checked){outline:2px solid Highlight;outline-offset:-2px}
}
</style>

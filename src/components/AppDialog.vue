<script setup lang="ts">
import { nextTick, ref, useId } from "vue";

defineProps<{
  /** Something to read, with room for a poster; without it, one choice an action needs. */
  reading?: boolean;
}>();
defineSlots<{
  /** Its name, in a few words. */
  title(): unknown;
  default(): unknown;
  /** Its buttons: the one that closes it, then the primary if it has one. */
  actions(): unknown;
}>();
const id = useId();
const dialog = ref<HTMLDialogElement>();
// What there is to read takes focus as it opens, so it starts at its top and the arrow keys scroll
// it. After that it is a stop for the keyboard only where the browser makes it one, to scroll it.
const opening = ref(false);
async function open() {
  opening.value = true;
  await nextTick();
  dialog.value?.showModal();
}
defineExpose({
  open,
  close: () => dialog.value?.close(),
});
</script>

<!-- Over the page: something a person asked to read, or one choice. Escape or a press outside closes it. -->
<template>
  <dialog ref="dialog" class="dialog" :class="{ reading }" :aria-labelledby="id" closedby="any">
    <h2 :id="id" class="name"><span><slot name="title" /></span></h2>
    <div
      class="body"
      :tabindex="reading && opening ? -1 : undefined"
      :autofocus="reading || undefined"
      @blur="opening = false"
    >
      <slot />
    </div>
    <form class="row" method="dialog"><slot name="actions" /></form>
  </dialog>
</template>

<style scoped>
/* It sits on the scrim, with no shadow. A field in it is as wide as the dialog. */
.dialog{--size-field:100%;width:min(var(--size-dialog),calc(100vw - 2 * var(--space-surface)));max-width:none;max-height:calc(100dvh - 2 * var(--space-surface));padding:0;overflow:hidden;background:var(--color-surface-popup);color:var(--color-text-main);border:1px solid var(--color-outline-control);border-radius:var(--radius-md)}
.dialog[open]{display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr)}
.dialog::backdrop{background:var(--color-scrim)}
.name{padding:var(--space-surface) var(--space-surface) 0;font:var(--font-heading)}
.body{padding:var(--space-surface);overflow-y:auto}
.body:focus{outline-offset:-2px}
.body[tabindex]:focus{outline:none}
.row{justify-content:flex-end;padding:0 var(--space-surface) var(--space-surface)}
/* To read: its name and its buttons are bars, and the words scroll between their rules. */
.reading{width:min(var(--size-dialog-reading),calc(100vw - 2 * var(--space-surface)))}
.reading>.name{display:grid;align-items:center;min-height:calc(var(--size-control) + 2 * var(--space-nested));padding-block:var(--space-nested);border-bottom:1px solid var(--color-outline-area);font:var(--font-title)}
.reading>.row{padding-block:var(--space-nested);border-top:1px solid var(--color-outline-area)}
</style>

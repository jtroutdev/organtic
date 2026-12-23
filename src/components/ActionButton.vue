<script setup lang="ts">
import { vTip } from "../tip.ts";

const props = withDefaults(
  defineProps<{
    /** Its rank among the buttons beside it. */
    variant?: "default" | "primary" | "quiet";
    /** Small is for a row of a list or table and the form a row opens. */
    size?: "regular" | "small";
    /** It takes something away: red words, and a red edge if its rank has one. */
    removes?: boolean;
    type?: "button" | "submit";
    /** A plus sign that stands for the word Add, in a list's header. */
    icon?: "plus";
    /** Held for a moment, e.g. while another action runs: no response, and its look is kept. */
    disabled?: boolean;
    /** Why it cannot be used yet. It dims, can still be reached, and shows this as a note. */
    blocked?: string;
    /**
     * Its work is running or is held up: no response and, after a moment, a turning mark in
     * place of the label. With "count" the mark stands before a label that says how far it is.
     */
    loading?: boolean | "count";
  }>(),
  { variant: "default", size: "regular", type: "button" },
);
/** A blocked button can be pressed, so the press ends here, before the page's own handler. */
function refuse(event: MouseEvent) {
  if (!props.blocked) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}
</script>

<template>
  <button
    v-tip="blocked"
    class="btn"
    :class="[variant, { sm: size === 'small', removes, counting: loading === 'count', waiting: loading === true }]"
    :type="type"
    :disabled="disabled || !!loading"
    :aria-disabled="blocked ? 'true' : undefined"
    :aria-busy="!!loading || undefined"
    @click="refuse"
  >
    <svg
      v-if="loading"
      class="spin"
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    >
      <path d="M8 2a6 6 0 1 1-6 6" /></svg
    >
    <svg
      v-if="icon === 'plus'"
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    >
      <path d="M8 3v10M3 8h10" /></svg
    ><span class="text"><slot /></span>
  </button>
</template>

<style scoped>
.btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--space-nested);height:var(--size-control);border:1px solid var(--color-outline-control);background-color:transparent;border-radius:var(--radius-md);padding:0 var(--space-md);color:var(--color-text-main);font:var(--font-label);white-space:nowrap}
.btn.primary{background-color:var(--color-action);border-color:transparent;color:var(--color-on-action)}
.btn.quiet{border-color:transparent;color:var(--color-text-supporting);padding-inline:var(--space-sm)}
.btn.sm{height:var(--size-control-sm);border-radius:var(--radius-sm);padding-inline:var(--space-sm);font:var(--font-detail)}
/* Red in place of violet: the same roles, pointed at the ones for removing. */
.btn.removes{--color-outline-control:var(--color-outline-remove);--color-outline-action:var(--color-outline-remove-strong);--color-tint-action:var(--color-tint-remove);--color-tint-action-pressed:var(--color-tint-remove-pressed);--color-focus:var(--color-outline-remove-strong);color:var(--color-text-error)}
/* Hover and pressed lay a tint in the button's own hue over whatever it sits on. The primary
   button has fills of its own for them. */
.btn:hover:enabled:not([aria-disabled]){border-color:var(--color-outline-action);background-image:linear-gradient(var(--color-tint-action) 0 0)}
.btn:active:enabled:not([aria-disabled]){background-image:linear-gradient(var(--color-tint-action-pressed) 0 0)}
.btn.quiet:hover:enabled:not([aria-disabled]){border-color:transparent}
.btn.quiet:hover:enabled:not([aria-disabled],.removes){color:var(--color-text-main)}
.btn.primary:hover:enabled:not([aria-disabled]){border-color:transparent;background-image:none;background-color:var(--color-action-hover)}
.btn.primary:active:enabled:not([aria-disabled]){background-image:none;background-color:var(--color-action-pressed)}
/* Not ready: the one state that dims. */
.btn[aria-disabled]{opacity:var(--opacity-disabled);cursor:not-allowed}
.btn:disabled{cursor:progress}
/* A label that counts: its figures keep their width. */
.btn.counting{font-variant-numeric:tabular-nums}
.spin{animation:spin var(--duration-pulse) linear infinite}
/* After a moment, so a wait too short to notice shows nothing, the label and any icon give way to
   the turning mark, which sits where the label was. The label stays in the page, so the button
   keeps its name and its width. */
.btn.waiting{position:relative}
.btn.waiting>:not(.spin){animation:give-way var(--duration-fast) var(--duration-fast) forwards}
.btn.waiting>.spin{position:absolute;animation:appear var(--duration-fast) var(--duration-fast) backwards,spin var(--duration-pulse) linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
@keyframes appear{from{opacity:0}}
@keyframes give-way{to{opacity:0}}
@media (forced-colors:active){
  .btn[aria-disabled]{border-color:GrayText;color:GrayText;opacity:1}
}
@media (prefers-reduced-motion:reduce){
  .spin{animation:none}
  /* Still held back, but the mark stands still and nothing fades. */
  .btn.waiting>:not(.spin){animation:give-way 0s var(--duration-fast) forwards}
  .btn.waiting>.spin{animation:appear 0s var(--duration-fast) backwards}
}
</style>

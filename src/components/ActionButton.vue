<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: "default" | "primary" | "quiet";
    type?: "button" | "submit";
    /** A plus sign before the label, for a button that adds something. */
    icon?: "plus";
    /** Stops responding but keeps its look, e.g. while an action runs. */
    disabled?: boolean;
    /** Off for a reason of its own: dimmed, and stays dimmed while an action runs. */
    unavailable?: boolean;
    /** The action it started is running: a turning mark before the label, and no response. */
    loading?: boolean;
    /**
     * Held up by work running elsewhere: no response and, after a moment, a turning mark in
     * place of the label, at the same width.
     */
    busy?: boolean;
  }>(),
  { variant: "default", type: "button" },
);
</script>

<template>
  <button
    class="btn"
    :class="[variant === 'default' ? '' : variant, { off: unavailable, loading, waiting: busy && !loading }]"
    :type="type"
    :disabled="disabled || unavailable || loading || busy"
    :aria-busy="loading || busy || undefined"
  >
    <svg
      v-if="loading || busy"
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
    ><span v-if="$slots.default" class="text"><slot /></span>
  </button>
</template>

<style scoped>
/* Every control shares one height. Hover and pressed lay a state layer over the control, so it
   lifts whatever it sits on; only the primary button has fills of its own for them. */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--space-nested);height:var(--size-control);border:1px solid var(--color-outline);background:var(--color-surface-raised);border-radius:var(--radius-md);padding:0 var(--space-md);font:var(--font-label-lg);white-space:nowrap}
.btn:hover:enabled{border-color:var(--color-on-surface-muted);background-image:linear-gradient(var(--color-hover) 0 0)}
.btn:active:enabled{background-image:linear-gradient(var(--color-pressed) 0 0)}
.btn.primary{background:var(--color-primary);border-color:var(--color-primary);color:var(--color-on-primary)}
.btn.primary:hover:enabled{background:var(--color-primary-hover);border-color:var(--color-primary-hover)}
.btn.primary:active:enabled{background:var(--color-primary-pressed);border-color:var(--color-primary-pressed)}
.btn.quiet{border-color:transparent;background-color:transparent;color:var(--color-on-surface-muted);padding-inline:var(--space-sm)}
.btn.quiet:hover:enabled{border-color:transparent;color:var(--color-on-surface)}
.btn.quiet:active:enabled{color:var(--color-on-surface)}
/* The stylesheet's rule for a running action puts this back while one runs, unless the button is `.off`. */
.btn:disabled{opacity:var(--opacity-disabled);cursor:not-allowed}
/* A loading button keeps its resting look, like any control while its action runs, and its
   figures keep their width as they count. */
.btn.loading{opacity:1;cursor:progress;font-variant-numeric:tabular-nums}
.spin{animation:spin var(--duration-pulse) linear infinite}
/* A button held up by work elsewhere keeps its resting look and its width. After a moment, so a
   wait too short to notice shows nothing, the label and any icon give way to the turning mark,
   which sits where the label was. The label stays in the page, so the button keeps its name. */
.btn.waiting{position:relative;opacity:1;cursor:progress}
.btn.waiting>:not(.spin){animation:give-way var(--duration-fast) var(--duration-fast) forwards}
.btn.waiting>.spin{position:absolute;animation:appear var(--duration-fast) var(--duration-fast) backwards,spin var(--duration-pulse) linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
@keyframes appear{from{opacity:0}}
@keyframes give-way{to{opacity:0}}
@media (prefers-reduced-motion:reduce){
  .spin{animation:none}
  /* Still held back, but the mark stands still and nothing fades. */
  .btn.waiting>:not(.spin){animation:give-way 0s var(--duration-fast) forwards}
  .btn.waiting>.spin{animation:appear 0s var(--duration-fast) backwards}
}
</style>

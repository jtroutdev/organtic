<script setup lang="ts">
defineProps<{
  /** What it opens is on screen: a page, or a view of the page it is on. */
  current?: boolean | "view";
  /** Stops responding, e.g. while a batch holds the window on its page. */
  disabled?: boolean;
}>();
</script>

<template>
  <button class="tab" type="button" :disabled="disabled" :aria-current="current === 'view' ? 'true' : current ? 'page' : undefined"><slot /></button>
</template>

<style scoped>
.tab{height:var(--size-control);background:none;border:0;border-radius:var(--radius-md);padding:0 var(--space-sm);color:var(--color-text-supporting);font:var(--font-label)}
.tab:hover:enabled:not([aria-current]){color:var(--color-text-main);background-image:linear-gradient(var(--color-tint-choice) 0 0)}
.tab:active:enabled:not([aria-current]){background-image:linear-gradient(var(--color-tint-action) 0 0)}
/* Held only while something runs, so it keeps its look. */
.tab:disabled{cursor:progress}
/* Where you are: the violet tint with its edge inside it. */
.tab[aria-current]{background-color:var(--color-here);box-shadow:inset 0 0 0 1px var(--color-here-edge);color:var(--color-text-main)}
@media (forced-colors:active){
  .tab[aria-current]{outline:2px solid Highlight;outline-offset:-2px}
}
</style>

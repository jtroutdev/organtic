<script setup lang="ts">
defineProps<{ pressed: boolean; count: number }>();
</script>

<!-- One view of a list, with how many items it holds. -->
<template>
  <button class="view" type="button" :aria-pressed="pressed">
    <slot /><span class="count">{{ count }}</span>
  </button>
</template>

<style scoped>
.view{display:inline-flex;align-items:center;gap:var(--space-dense);height:var(--size-control);padding:0;border:0;border-bottom:2px solid transparent;background:none;color:var(--color-text-supporting);font:var(--font-label);white-space:nowrap}
.view:hover{border-color:var(--color-outline-control);color:var(--color-text-main)}
.view[aria-pressed="true"]{border-color:var(--color-here-edge);color:var(--color-text-main)}
.count{font:var(--font-code)}
@media (forced-colors:active){
  .view[aria-pressed="false"]{border-color:Canvas}
  .view[aria-pressed="true"]{border-color:Highlight}
}
</style>

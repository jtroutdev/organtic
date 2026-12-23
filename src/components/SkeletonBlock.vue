<script setup lang="ts">
withDefaults(
  defineProps<{
    /** What is on its way: a line of text, a picture, a block of colour, or a button or a pill, whose words go in the slot. */
    shape?: "line" | "image" | "block" | "button" | "pill";
    /** How long a line of text is likely to be. */
    width?: "number" | "short" | "medium" | "long";
    /** The button on its way is a quiet one, so it has no edge. */
    quiet?: boolean;
  }>(),
  { shape: "line", width: "medium" },
);
</script>

<!-- Stands in for something that is still loading. A line is as tall as a line of the text around
     it, a picture fills the place it is given, and a button is as wide as its words make it, so
     what loads takes its place without anything moving. -->
<template>
  <span v-if="shape === 'line'" class="line" :class="width" aria-hidden="true"><i class="bone"></i></span>
  <span v-else-if="shape === 'image'" class="image bone" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 18 5-4 3 2 4-5 5 5" />
    </svg>
  </span>
  <span v-else-if="shape === 'block'" class="bone" aria-hidden="true"></span>
  <span v-else-if="shape === 'pill'" class="pill bone" aria-hidden="true"><span class="words"><slot /></span></span>
  <span v-else class="button" :class="{ quiet }" aria-hidden="true"><span class="words"><slot /><i class="bone"></i></span></span>
</template>

<style scoped>
.bone{border-radius:var(--radius-sm);background:var(--color-outline-area);animation:appear var(--duration-fast) var(--duration-fast) backwards,pulse var(--duration-pulse) ease-in-out var(--duration-fast) infinite alternate}
.line{display:grid;align-items:center;height:1lh;max-width:100%}
.line .bone{height:.6lh}
.number{width:3ch}
.short{width:10ch}
.pill{display:inline-grid;align-items:center;padding:var(--space-2xs) var(--space-sm);border-radius:var(--radius-full);font:var(--font-small);white-space:nowrap}
.medium{width:22ch}
.long{width:38ch}
/* The picture's sign is cut out of the block, in the colour of a card. */
.image{display:grid;place-items:center;width:100%;height:100%;border-radius:0;color:var(--color-surface-control)}
/* A button's size and edge, with a bar where its words will be. The words are there to give it
   their width, and are not drawn. */
.button{display:inline-grid;align-items:center;height:var(--size-control);padding:0 var(--space-md);border:1px solid var(--color-outline-area);border-radius:var(--radius-md);font:var(--font-label);white-space:nowrap}
.button.quiet{border-color:transparent;padding-inline:var(--space-sm)}
.words{position:relative;visibility:hidden}
.words .bone{position:absolute;inset:.2lh 0;visibility:visible}
/* Held back for a moment, so a wait too short to notice shows nothing at all. */
@keyframes appear{from{opacity:0}}
@keyframes pulse{to{opacity:.5}}
@media (prefers-reduced-motion:reduce){
  .bone{animation:none}
}
@media (forced-colors:active){
  .bone{background:GrayText}
  .image{color:Canvas}
  .button.quiet{border-color:Canvas}
}
</style>

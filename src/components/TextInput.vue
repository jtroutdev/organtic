<script setup lang="ts">
const model = defineModel<string | number>();
defineProps<{
  invalid?: boolean;
  /** For a value that is a path, a template or a code. */
  mono?: boolean;
  /** Small is for the form a row opens. */
  size?: "small";
}>();
</script>

<!-- Titles, numbers, templates and keys are typed here, never prose, so nothing is spell-checked. -->
<template>
  <input
    v-model="model"
    class="input"
    :class="{ mono, sm: size === 'small' }"
    spellcheck="false"
    :aria-invalid="invalid ? 'true' : undefined"
  />
</template>

<style scoped src="./input.css"></style>

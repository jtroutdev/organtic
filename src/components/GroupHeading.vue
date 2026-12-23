<script setup lang="ts">
import type { MediaKind } from "../../core/types.ts";
import type { Tone } from "../tone.ts";
import KindTag from "./KindTag.vue";
import StatusPill from "./StatusPill.vue";

defineProps<{
  kind: MediaKind;
  tone: Tone;
  status: string;
}>();
</script>

<!-- What the selected group is and where it stands; the slot is its title. -->
<template>
  <div class="row grouphead">
    <KindTag :kind="kind" />
    <h2 class="title"><slot /></h2>
    <StatusPill :tone="tone">{{ status }}</StatusPill>
  </div>
</template>

<style scoped>
.grouphead{gap:var(--space-dense) var(--space-nested);min-width:0}
</style>

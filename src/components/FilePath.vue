<script setup lang="ts">
import { computed } from "vue";
import { pathParts } from "../../core/paths.ts";
import { vTip } from "../tip.ts";

const props = defineProps<{
  path: string;
  /** The full path, when `path` is only the end of it. */
  tip?: string;
  /** A folder said above the list, left out here. */
  within?: string;
  /** The whole path is supporting text, not only its folder. */
  supporting?: boolean;
}>();
// The folder gives way first when space is short, then the name. The ending never does.
const parts = computed(() =>
  pathParts(props.within && props.path.startsWith(props.within) ? props.path.slice(props.within.length) : props.path),
);
</script>

<template>
  <span v-tip="tip ?? path" class="path" :class="{ supporting }"
    ><span v-if="parts[0]" class="dir" :class="{ supporting: !supporting }">{{ parts[0] }}</span
    ><span class="base">{{ parts[1] }}</span
    ><span class="end">{{ parts[2] }}</span></span
  >
</template>

<style scoped>
.path{display:flex;min-width:0;font:var(--font-code);white-space:nowrap}
.path span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.dir{flex:0 1000 auto}
.base{flex:0 1 auto}
.path .end{flex:none}
</style>

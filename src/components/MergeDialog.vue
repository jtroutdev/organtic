<script setup lang="ts">
import { computed, ref } from "vue";
import type { QueueGroup } from "../../core/types.ts";
import { nameOf } from "../store.ts";
import ActionButton from "./ActionButton.vue";
import AppDialog from "./AppDialog.vue";
import FormField from "./FormField.vue";
import SelectInput from "./SelectInput.vue";

const props = defineProps<{
  /** What is being merged, e.g. "Merge 3 groups". */
  title: string;
  /** The groups it can go into. */
  options: readonly QueueGroup[];
  busy?: boolean;
}>();
const emit = defineEmits<{ merge: [] }>();
/** The key of the group that is kept. */
const into = defineModel<string>({ required: true });
const picked = computed(() => props.options.some((item) => item.key === into.value));
const dialog = ref<InstanceType<typeof AppDialog>>();
function merge() {
  dialog.value?.close();
  emit("merge");
}
defineExpose({ open: () => dialog.value?.open() });
</script>

<!-- Which group a merge keeps. -->
<template>
  <AppDialog ref="dialog">
    <template #title>{{ title }}</template>
    <FormField label="Merge into">
      <template #default="field"><SelectInput v-bind="field" v-model="into">
        <option v-if="!picked" value="" hidden>Choose a group</option>
        <option v-for="item in options" :key="item.key" :value="item.key">{{ nameOf(item) }}</option>
      </SelectInput></template>
      <template #note>The files take on that group's match and type.</template>
    </FormField>
    <template #actions>
      <ActionButton variant="quiet" type="submit">Cancel</ActionButton>
      <ActionButton variant="primary" :blocked="picked ? undefined : 'Choose a group first'" :loading="busy" @click="merge">Merge</ActionButton>
    </template>
  </AppDialog>
</template>

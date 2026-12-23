<script setup lang="ts" generic="T extends string">
import { vTip } from "../tip.ts";

const props = defineProps<{
  /** A step that is `open` can be gone to; `count` is shown after its label. */
  steps: readonly {
    id: T | null;
    label: string;
    open: boolean;
    count: number | null;
    /** What `count` counts, for screen readers, e.g. " groups in the queue". */
    unit: string;
  }[];
  /** The step the wizard is on, counting from 1. */
  at: number;
  /** Another page is on screen, so the step the wizard is on can be gone back to. */
  away?: boolean;
  /** Something running holds the window where it is, so no step can be gone to. */
  held?: boolean;
}>();
defineEmits<{ go: [id: T] }>();
/** Whether a step can be gone to now: the one on screen only from another page. */
const opens = (step: { id: T | null; open: boolean }, index: number): step is { id: T; open: boolean } =>
  !props.held && !!step.id && (index + 1 === props.at ? !!props.away : step.open);
</script>

<!-- A finished or reachable step is a button; the rest are plain text, as is the step on screen.
     From another page, the step the wizard is on is the way back to it. -->
<template>
  <nav class="steps" aria-label="Progress">
    <ol>
      <template v-for="(step, index) in steps" :key="step.label">
        <li v-if="index" class="join" aria-hidden="true"></li>
        <li>
          <component
            :is="opens(step, index) ? 'button' : 'span'"
            v-tip.clipped="step.label"
            class="step"
            :class="{ done: index + 1 < at, at: index + 1 === at, back: away && index + 1 === at && !held }"
            :type="opens(step, index) ? 'button' : undefined"
            :aria-current="index + 1 === at && !away ? 'step' : undefined"
            @click="opens(step, index) && $emit('go', step.id)"
          >
            <span class="badge">
              <svg
                v-if="index + 1 < at"
                aria-hidden="true"
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
              <template v-else>{{ index + 1 }}</template>
            </span>
            <span class="sr-only">{{ index + 1 < at ? "Finished: " : away && index + 1 === at ? "Back to " : "" }}</span
            ><span class="word">{{ step.label }}</span
            ><span v-if="step.count !== null" class="n"
              >{{ step.count }}<span class="sr-only">{{ step.unit }}</span></span
            >
          </component>
        </li>
      </template>
    </ol>
  </nav>
</template>

<style scoped>
.steps ol{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-dense);list-style:none;padding:0}
.join{width:var(--size-badge);height:1px;background:var(--color-outline-control)}
.step{display:inline-flex;align-items:center;gap:var(--space-nested);height:var(--size-control);padding:0 var(--space-sm);border:0;border-radius:var(--radius-md);background:none;color:var(--color-text-quiet);font:var(--font-label);white-space:nowrap}
button.step:hover{color:var(--color-text-main);background-image:linear-gradient(var(--color-tint-choice) 0 0)}
button.step:active{background-image:linear-gradient(var(--color-tint-action) 0 0)}
.step.done,.step.at{color:var(--color-text-main)}
/* Seen from History or Settings, the step the wizard is on is the way back, and looks like the
   button it is. The edge is drawn inside, so the steps keep their places. */
.step.back{box-shadow:inset 0 0 0 1px var(--color-outline-control)}
.step.back:hover{box-shadow:inset 0 0 0 1px var(--color-outline-action)}
.badge{display:inline-grid;place-items:center;flex:none;width:var(--size-badge);height:var(--size-badge);border:1px solid var(--color-outline-control);border-radius:var(--radius-full);font:var(--font-code)}
.step.done .badge{background:var(--color-success);border-color:transparent;color:var(--color-on-success)}
.step.at .badge{background:var(--color-action);border-color:var(--color-action);color:var(--color-on-action)}
.n{font:var(--font-code)}
/* Too narrow for four names: the step the wizard is on keeps its name, and the others are their
   badges, with the name for a screen reader and in a note. */
@media (max-width:600px){
  .step:not(.at){padding:0 var(--space-xs)}
  .step:not(.at) .n{display:none}
  .step:not(.at) .word{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
}
@media (forced-colors:active){
  .step[aria-current]{outline:2px solid Highlight;outline-offset:-2px}
}
</style>

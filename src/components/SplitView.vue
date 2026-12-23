<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

const props = defineProps<{
  /** What the list on the left holds, e.g. "Groups". */
  list: string;
  /** What the right side shows, e.g. "Selected group". */
  detail: string;
  /** Key of the selected item. */
  current?: string;
}>();

// A new selection starts with its lists at the top, and stays in view in the side list.
const side = ref<HTMLElement>();
const pane = ref<HTMLElement>();
watch(
  () => props.current,
  async () => {
    await nextTick();
    for (const el of [pane.value, ...(pane.value?.querySelectorAll(".detail,.scroll,.strip") ?? [])])
      el?.scrollTo(0, 0);
    showCurrent();
  },
);
/** Also when a list opens under this one, which can leave it shorter. */
function showCurrent() {
  side.value?.querySelector('.item[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

// The list is one tab stop; arrow keys move through it and select as they go.
function move(event: KeyboardEvent) {
  const items = [
    ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".item"),
  ];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to = {
    ArrowDown: Math.min(at + 1, items.length - 1),
    ArrowUp: Math.max(at - 1, 0),
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  items[to]?.focus();
  items[to]?.click();
}
</script>

<template>
  <div class="split" :class="{ barred: $slots.bar }">
    <div class="side">
      <div class="sidehead"><slot name="head" /></div>
      <div ref="side" class="list" :class="{ floated: $slots.float }" role="group" :aria-label="list" @keydown="move">
        <slot name="side" />
      </div>
      <!-- Floats over the bottom of the list, which leaves room below its last row to scroll it clear. -->
      <div v-if="$slots.float" class="float"><slot name="float" /></div>
      <div class="sidefoot" @toggle.capture="showCurrent"><slot name="foot" /></div>
    </div>
    <!-- What concerns the whole list, over the pane that shows one item of it. -->
    <div v-if="$slots.bar" class="bar"><slot name="bar" /></div>
    <!-- The item's header keeps its place, and what is under it scrolls. -->
    <section ref="pane" class="pane" tabindex="-1" :aria-label="detail">
      <div class="panehead"><slot name="item" /></div>
      <div class="detail" :class="{ floated: $slots.over }"><slot /></div>
      <div v-if="$slots.over" class="float over"><slot name="over" /></div>
    </section>
  </div>
</template>

<style scoped>
/* Areas run edge to edge: the lines between them are the only edges. */
.split{background:var(--color-surface-collection);display:grid;grid-template:minmax(0,1fr)/300px minmax(0,1fr)}
.split.barred{grid-template-rows:auto minmax(0,1fr)}
.barred>.side{grid-row:1/-1}
/* The list keeps the height of three items whatever opens under it, and the foot scrolls instead. */
.side{border-right:1px solid var(--color-outline-area);display:grid;grid-template:"head" auto "list" minmax(calc(3*var(--size-list-item)),1fr) "foot" minmax(0,auto)/minmax(0,1fr);min-height:0}
.sidehead{grid-area:head}
.list{grid-area:list}
.sidefoot{grid-area:foot;min-height:0;overflow-y:auto}
.sidefoot:not(:empty){padding:var(--space-nested) var(--space-surface);border-top:1px solid var(--color-outline-area)}
.list{display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;align-content:start;overflow-y:auto}
.list.floated{padding-bottom:calc(var(--size-control) + 2 * var(--space-nested) + var(--space-surface) + 2lh)}
.float{grid-area:list;align-self:end;z-index:var(--z-overlay);padding:var(--space-nested);pointer-events:none}
.float>*{pointer-events:auto}
/* A header with a long message in it scrolls before it takes more than half of the pane. */
.pane{display:grid;grid-template:fit-content(50%) minmax(0,1fr)/minmax(0,1fr);min-width:0;min-height:0;background:var(--color-surface-item)}
.panehead{overflow-y:auto;border-bottom:1px solid var(--color-outline-area)}
.detail{grid-area:2/1;display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:auto;align-content:start;min-width:0;overflow-y:auto}
.pane>.over{grid-area:2/1}
/* What is ticked is dealt with in the bar, so the list ends above it. */
.detail.floated{padding-bottom:calc(var(--size-control) + 4 * var(--space-nested) + 2px)}
.pane:focus{outline:none}
/* Keeps visually hidden labels inside the box that scrolls them. */
.list,.panehead,.detail{position:relative}
@media (max-width:760px){
  .split{grid-template:fit-content(55%) minmax(0,1fr)/minmax(0,1fr)}
  .split.barred{grid-template-rows:fit-content(50%) auto minmax(0,1fr)}
  /* What opens under the list takes its room from the pane, not from the list. */
  .split:has(.sidefoot details[open]){grid-template-rows:fit-content(75%) minmax(0,1fr)}
  .barred>.side{grid-row:auto}
  .side{--floor:0px;border-right:0;border-bottom:1px solid var(--color-outline-area);grid-template-rows:auto minmax(var(--floor),1fr) minmax(0,auto)}
  .side:has(>.list>:nth-child(2)){--floor:calc(2*var(--size-list-item))}
  /* Stacked, the list is too short to float anything over: the bar takes a line of its own under it. */
  .side:has(>.float){grid-template:"head" auto "list" minmax(var(--floor),1fr) "float" auto "foot" minmax(0,auto)/minmax(0,1fr)}
  .side>.float{grid-area:float}
  .float{padding:0}
  .list.floated,.detail.floated{padding-bottom:0}
  .sidefoot:not(:empty){display:flex;flex-wrap:wrap;gap:0 var(--space-surface)}
  /* The pane is too short to give a header of several lines a place of its own: it scrolls away. */
  .pane{display:block;overflow-y:auto}
  .detail,.panehead{overflow:visible}
  .panehead:not(:has(.more)){position:sticky;top:0;z-index:var(--z-sticky)}
  .over{position:sticky;bottom:0}
}
</style>

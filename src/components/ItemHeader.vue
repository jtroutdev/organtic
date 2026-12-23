<!-- The top of the item pane: what is open and, at the right, what can be done with it. Under
     them, in `more`, a line on it or a message about it. -->
<template>
  <div class="itemhead">
    <div class="name"><slot /></div>
    <div v-if="$slots.action" class="row actions"><slot name="action" /></div>
    <div v-if="$slots.more" class="more"><slot name="more" /></div>
  </div>
</template>

<style scoped>
/* A bar, as the list's header beside it is, so that their rules meet. The name wraps in its own
   column and the actions stay at the top right. */
.itemhead{display:grid;grid-template-columns:minmax(0,1fr) fit-content(65%);gap:var(--space-dense) var(--space-surface);align-items:start;padding:var(--space-nested) var(--space-surface);background:var(--color-surface-item)}
.name{display:grid;align-items:center;min-height:var(--size-control)}
.actions{justify-content:flex-end;min-height:var(--size-control)}
.more{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-nested);align-content:center;min-height:calc(var(--size-control) - var(--space-dense))}
/* In a narrow window the actions take a row of their own only when they no longer fit beside the name. */
@media (max-width:760px){
  .itemhead{display:flex;flex-wrap:wrap}
  .actions{flex:1 1 auto}
  .more{flex:1 1 100%}
}
</style>

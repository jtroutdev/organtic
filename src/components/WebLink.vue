<!-- Only for something that opens a web page. -->
<template>
  <button class="link" type="button"><slot /></button>
</template>

<style scoped>
.link{background:none;border:0;padding:var(--space-xs) 0;min-height:var(--size-control-sm);color:var(--color-text-link);font:var(--font-detail);text-decoration:underline;text-underline-offset:3px;text-align:start;overflow-wrap:anywhere}
.link:hover{text-decoration-thickness:2px}
</style>

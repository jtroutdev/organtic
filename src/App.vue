<script setup lang="ts">
import { byPerson } from "../core/batch.ts";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { focusOn } from "./focus.ts";
import { useHeld } from "./held.ts";
import {
  announce,
  api,
  apply,
  canPreview,
  confirmAndNext,
  confirmed,
  go,
  init,
  plural,
  run,
  store,
} from "./store.ts";
import type { Page } from "./store.ts";
import ActionButton from "./components/ActionButton.vue";
import AppDialog from "./components/AppDialog.vue";
import DropZone from "./components/DropZone.vue";
import NavTab from "./components/NavTab.vue";
import NoticeBanner from "./components/NoticeBanner.vue";
import WizardSteps from "./components/WizardSteps.vue";
import AddPage from "./pages/AddPage.vue";
import ReviewPage from "./pages/ReviewPage.vue";
import PreviewPage from "./pages/PreviewPage.vue";
import HistoryPage from "./pages/HistoryPage.vue";
import SettingsPage from "./pages/SettingsPage.vue";

const pages = {
  add: AddPage,
  review: ReviewPage,
  preview: PreviewPage,
  history: HistoryPage,
  settings: SettingsPage,
};
const LABELS: Record<Page, string> = {
  add: "Add files",
  review: "Matching",
  preview: "Preview",
  history: "History",
  settings: "Settings",
};
const KEYS: Page[] = ["review", "preview", "history", "settings"];
const tabs: Page[] = ["history", "settings"];
const empty = computed(
  () =>
    !store.queue.groups.length &&
    !store.queue.skipped.length &&
    !store.queue.unread.length,
);
// Matching has nothing to show for an empty queue, so it opens on adding files.
const view = computed<Page>(() =>
  store.page === "review" && empty.value ? "add" : store.page,
);
/** Where the wizard is, from 1 (adding files) to 4 (a batch applied). */
const at = computed(() => {
  const page =
    store.page === "history" || store.page === "settings" ? store.wizard : store.page;
  if (page === "preview") return store.applied ? 4 : 3;
  return page === "review" && !empty.value ? 2 : 1;
});
// A step can be opened from the stepper once the queue has what it needs.
const steps = computed<
  { id: Page | null; label: string; open: boolean; count: number | null; unit: string }[]
>(() => [
  { id: "add", label: "Add files", open: true, count: null, unit: "" },
  {
    id: "review",
    label: "Matching",
    open: !empty.value,
    count: store.queue.groups.length || null,
    unit: " groups in the queue",
  },
  {
    id: "preview",
    label: "Preview",
    open: canPreview() && !store.applied,
    count: confirmed().length || null,
    unit: " groups confirmed",
  },
  { id: null, label: "Done", open: false, count: null, unit: "" },
]);
const mac = navigator.platform.toLowerCase().includes("mac");
const mod = mac ? "⌘" : "Ctrl";
const SHORTCUTS: [keys: string[], action: string][] = [
  [[`${mod}+1`, "…", `${mod}+4`], "Open Matching, Preview, History or Settings"],
  [["↑", "↓"], "Move through a list when it has focus"],
  [["Alt+↑", "Alt+↓"], "Previous or next item in the list, from anywhere"],
  [[`${mod}+Enter`], "Confirm and next on Matching; Apply on Preview"],
  [["F8", "Shift+F8"], "Next or previous problem in the group's files on Matching"],
  [["/"], "Jump to the title search on Matching"],
  [[`${mod}+O`], "Add files"],
  [[`${mod}+Shift+O`], "Add folder"],
  [["Esc"], "Close what is open, or clear the selection"],
  [[`${mod}+Plus`, `${mod}+Minus`], `Make the interface larger or smaller; so does the scroll wheel with ${mod} held`],
  [[`${mod}+0`], "Put the interface back to its default size"],
  [["?"], "Show this list"],
];

/** The note on what the browser preview is, until it is dismissed. */
const example = ref(true);
/** Takes a message away. The button goes with it, so focus goes to the page's heading. */
function dismiss(clear: () => void) {
  clear();
  const heading = document.querySelector<HTMLElement>("main h1");
  heading?.setAttribute("tabindex", "-1");
  void focusOn("main h1");
}

// Said once for a wait long enough to notice, whichever page shows it.
watch(
  useHeld(() => !!store.reading),
  (now) => now && announce(store.reading?.total === undefined ? "Reading files." : "Restoring the last queue."),
);
/** Files held over the window. While a batch runs they are not taken, and the pointer says so. */
function hold(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  store.dropping = !store.batch && !store.reading;
  event.dataTransfer.dropEffect = store.dropping ? "copy" : "none";
}
/** Moving from one part of the window to another leaves nothing. */
function letGo(event: DragEvent) {
  if (!event.relatedTarget) store.dropping = false;
}
async function drop(event: DragEvent) {
  store.dropping = false;
  const files = [...(event.dataTransfer?.files ?? [])];
  // Files dropped while a batch runs are not taken: adding them would leave the batch's page.
  if (!files.length || store.batch || store.reading) return;
  await go("review");
  await run(() => api.addDropped(files));
}

const help = ref<InstanceType<typeof AppDialog>>();
/** Steps the selection in the current page's list without moving focus. */
function step(by: number) {
  const items = [...document.querySelectorAll<HTMLElement>(".side .item")];
  const at = items.findIndex((item) => item.getAttribute("aria-current") === "true");
  items[Math.min(Math.max(at + by, 0), items.length - 1)]?.click();
}
async function add(folder: boolean) {
  if (store.batch || store.reading) return;
  await go("review");
  await run(folder ? api.addFolder : api.addFiles);
}
function shortcut(event: KeyboardEvent) {
  // An open dialog keeps the keyboard to itself.
  if (document.querySelector("dialog[open]")) return;
  const target = event.target as HTMLElement;
  const typing =
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  let handled = true;
  if (command && ["1", "2", "3", "4"].includes(key)) {
    const page = KEYS[Number(key) - 1]!;
    if (page !== "preview" || canPreview()) void go(page);
  } else if (key === "f8")
    // The buttons live on Matching, so this does nothing elsewhere.
    document
      .querySelector<HTMLElement>(`.problems [data-step="${event.shiftKey ? -1 : 1}"]`)
      ?.click();
  else if (command && key === "o") void add(event.shiftKey);
  else if (command && key === "enter") {
    if (store.page === "review") void confirmAndNext();
    else if (store.page === "preview" && api.desktop && !store.preview?.blocked)
      void apply();
  } else if (event.altKey && key === "arrowdown") step(1);
  else if (event.altKey && key === "arrowup") step(-1);
  else if (!typing && !command && !event.altKey && key === "/")
    void focusOn("#search-title");
  else if (!typing && !command && !event.altKey && event.key === "?")
    help.value?.open();
  else handled = false;
  if (handled) event.preventDefault();
}
onMounted(() => {
  window.addEventListener("keydown", shortcut);
  void init();
});
onUnmounted(() => window.removeEventListener("keydown", shortcut));

// A new page is announced by its heading taking focus, as a page load would. That includes the one
// an emptied or a filled queue brings up by itself, where the control that had focus is gone.
watch(
  [() => store.visits, view],
  async () => {
    document.title = `${LABELS[view.value]} · Organtic`;
    await nextTick();
    const heading = document.querySelector<HTMLElement>("main h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus();
  },
);
</script>

<template>
  <a class="skip" href="#content" @click.prevent="focusOn('#content')"
    >Skip to content</a
  >
  <div
    class="wrap"
    :class="{ working: store.busy }"
    @dragover="hold"
    @dragleave="letGo"
    @drop.prevent="drop"
  >
    <header class="top">
      <div class="brand">
        Organtic<small v-if="!api.desktop">Example mode</small>
      </div>
      <WizardSteps
        :steps="steps"
        :at="at"
        :away="store.page !== store.wizard"
        :held="!!store.batch"
        @go="go"
      />
      <nav class="tabs" aria-label="Main">
        <NavTab
          v-for="(id, index) in tabs"
          :key="id"
          :current="store.page === id"
          :disabled="!!store.batch"
          :aria-keyshortcuts="`Control+${index + 3}`"
          @click="go(id)"
        >
          {{ LABELS[id] }}
        </NavTab>
        <ActionButton variant="quiet" aria-haspopup="dialog" @click="help?.open()">Shortcuts</ActionButton>
      </nav>
    </header>
    <main id="content" tabindex="-1">
      <div class="notices">
        <NoticeBanner v-if="!api.desktop && example" tone="off"
          >This browser preview uses example files and a canned catalogue. Open
          the desktop app to work with your own files.<template #action>
            <ActionButton aria-label="Dismiss the note on example files" @click="dismiss(() => (example = false))">Dismiss</ActionButton>
          </template>
        </NoticeBanner>
        <NoticeBanner v-if="store.startNotice" tone="warn" role="alert"
          >{{ store.startNotice
          }}<template #action>
            <ActionButton @click="dismiss(() => (store.startNotice = ''))">Dismiss</ActionButton>
          </template>
        </NoticeBanner>
        <NoticeBanner v-if="store.nothing" tone="warn" role="alert"
          >{{ store.nothing
          }}<template #action>
            <ActionButton @click="dismiss(() => (store.nothing = ''))">Dismiss</ActionButton>
          </template>
        </NoticeBanner>
        <NoticeBanner v-if="store.error" :key="store.failures" :tone="byPerson(store.error) ? 'warn' : 'bad'" role="alert"
          >{{ store.error
          }}<template #action>
            <ActionButton @click="dismiss(() => (store.error = ''))">Dismiss</ActionButton>
          </template>
        </NoticeBanner>
      </div>
      <component :is="pages[view]" />
      <!-- On any page but Add files, whose own zone lights up. -->
      <div v-if="store.dropping && view !== 'add'" class="landing">
        <DropZone over>
          <p class="title">Drop to add</p>
          <p v-if="store.queue.groups.length" class="supporting">They join the {{ plural(store.queue.groups.length, "group") }} in the queue.</p>
          <p v-else class="supporting">They are grouped and matched for you to confirm.</p>
        </DropZone>
      </div>
    </main>
  </div>
  <p class="sr-only" role="status" aria-live="polite">{{ store.notice }}</p>
  <AppDialog ref="help" reading>
    <template #title>Keyboard shortcuts</template>
    <dl class="keys">
      <template v-for="[keys, action] in SHORTCUTS" :key="action">
        <dt>
          <template v-for="key in keys" :key="key"
            ><kbd v-if="key !== '…'">{{ key }}</kbd
            ><span v-else aria-hidden="true"> … </span></template
          >
        </dt>
        <dd>{{ action }}</dd>
      </template>
    </dl>
    <template #actions><ActionButton type="submit">Close</ActionButton></template>
  </AppDialog>
</template>

<style scoped>
/* The header, then the page. The window never scrolls: grid rows pin everything in place. */
.wrap{height:100dvh;display:grid;grid-template:auto minmax(0,1fr)/minmax(0,1fr)}
.top{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:var(--space-nested) var(--space-surface);align-items:center;background:var(--color-surface-app);border-bottom:1px solid var(--color-outline-area);padding:var(--space-nested) var(--space-surface)}
.brand{display:flex;align-items:baseline;gap:var(--space-nested);font:var(--font-wordmark)}
.brand small{font:var(--font-small);color:var(--color-text-quiet)}
.steps{justify-self:center}
.tabs{display:flex;flex-wrap:wrap;gap:var(--space-dense)}
/* Notices, each a strip of the frame, then the page. Areas run edge to edge. */
main{position:relative;display:grid;grid-template:auto minmax(0,1fr)/minmax(0,1fr);overflow:hidden;min-width:0}
main:focus{outline:none}
/* With no notice to show, the page is the only row. */
main:has(>.notices:empty){grid-template-rows:minmax(0,1fr)}
.notices{display:grid;grid-template-columns:minmax(0,1fr)}
.notices .banner{border-bottom:1px solid var(--color-outline-area);border-radius:0}
.notices:empty{display:none}
.landing{position:absolute;inset:0;z-index:var(--z-overlay);display:grid;padding:var(--space-surface);background:var(--color-surface-item);pointer-events:none}
.skip{position:absolute;left:var(--space-surface);top:calc(-2 * var(--size-control));background:var(--color-action);color:var(--color-on-action);padding:var(--space-sm) var(--space-md);border-radius:var(--radius-md);font:var(--font-label);z-index:var(--z-skip)}
.skip:focus{top:var(--space-nested)}
.keys{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-nested) var(--space-surface);align-items:center}
.keys dt{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-dense)}
/* Too narrow for one line: the steps take a line of their own under the name and the tabs. */
@media (max-width:1040px){
  .top{grid-template-columns:minmax(0,1fr) auto}
  .steps{grid-area:2/1/auto/-1;justify-self:start}
}
</style>

import type { Directive } from "vue";

/**
 * `v-tip`: a short note about a control, shown for the pointer and for keyboard focus alike.
 * `v-tip.clipped` shows it only while the element's own text is cut short.
 *
 * One tooltip serves the whole app. It is a popover, so it sits above an open dialog. The page
 * listens once for all of them rather than each element listening for itself: a group of a
 * thousand files would otherwise mount thousands of listeners.
 */
interface Tip {
  text: string;
  clipped: boolean;
  described: string | null;
}

// Long enough that passing over a control on the way elsewhere shows nothing.
const HOVER_DELAY = 500;
// Less room than this beside a menu, and a note there would be a column of single words.
const ASIDE_LEAST = 160;
const tips = new WeakMap<HTMLElement, Tip>();
let box: HTMLElement | undefined;
let owner: HTMLElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

const isClipped = (element: HTMLElement) =>
  [element, ...element.querySelectorAll<HTMLElement>(":not(.sr-only,.sr-only *)")].some(
    (node) =>
      node.scrollWidth > node.clientWidth ||
      // Text held to a number of lines is cut at the bottom, not at the side.
      (node.scrollHeight > node.clientHeight && getComputedStyle(node).webkitLineClamp !== "none"),
  );

function hide() {
  clearTimeout(timer);
  if (!owner) return;
  const tip = tips.get(owner);
  if (tip?.described) owner.setAttribute("aria-describedby", tip.described);
  else owner.removeAttribute("aria-describedby");
  owner = undefined;
  box?.hidePopover();
}

function show(element: HTMLElement) {
  const tip = tips.get(element);
  if (!tip?.text || owner === element || !element.isConnected) return;
  if (tip.clipped && !isClipped(element)) return;
  hide();
  if (!box) {
    box = document.createElement("div");
    box.id = "tip";
    box.className = "tip";
    box.setAttribute("role", "tooltip");
    box.popover = "manual";
  }
  // Inside the dialog when there is one, so it is not made inert along with the page.
  (element.closest("dialog") ?? document.body).append(box);
  box.textContent = tip.text;
  // On a row of an open menu it goes beside the menu, so the rows under it stay in view.
  const menu = element.closest("[popover]")?.getBoundingClientRect();
  box.style.maxWidth = "";
  box.showPopover();
  owner = element;
  tip.described = element.getAttribute("aria-describedby");
  element.setAttribute("aria-describedby", tip.described ? `${tip.described} tip` : "tip");

  // Under the control, or above it when there is no room; never off the window's edge.
  const gap = parseFloat(getComputedStyle(box).getPropertyValue("--space-xs")) || 0;
  const at = element.getBoundingClientRect();
  const room = (menu?.left ?? 0) - 2 * gap;
  const aside = room >= ASIDE_LEAST;
  if (aside && box.offsetWidth > room) box.style.maxWidth = `${room}px`;
  const size = box.getBoundingClientRect();
  const below = at.bottom + gap;
  const top = below + size.height + gap > innerHeight ? at.top - size.height - gap : below;
  const left = Math.min(Math.max(at.left, gap), innerWidth - size.width - gap);
  box.style.top = `${Math.max(aside ? Math.min(at.top, innerHeight - size.height - gap) : top, gap)}px`;
  box.style.left = `${aside ? menu!.left - size.width - gap : Math.max(left, gap)}px`;
}

/** The element the event is on or inside that has a tip, if there is one. */
const tipped = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest<HTMLElement>("[data-tip]") ?? undefined)
    : undefined;

addEventListener("keydown", (event) => event.key === "Escape" && hide());
addEventListener("scroll", hide, true);
addEventListener("resize", hide);
addEventListener("pointerover", (event) => {
  const element = tipped(event.target);
  if (element === owner) return;
  // Leaving a tipped control, or arriving at another, takes the tooltip away at once.
  hide();
  if (element) timer = setTimeout(() => show(element), HOVER_DELAY);
});
addEventListener("pointerdown", hide);
// Only for focus that arrived by keyboard: a click has the pointer's own tooltip.
addEventListener("focusin", (event) => {
  const element = tipped(event.target);
  if (element && (event.target as Element).matches(":focus-visible")) show(element);
});
addEventListener("focusout", hide);

export const vTip: Directive<HTMLElement, string | undefined> = {
  mounted(element, binding) {
    tips.set(element, {
      text: binding.value ?? "",
      clipped: !!binding.modifiers.clipped,
      described: null,
    });
    // How the page's own listeners find it again.
    element.dataset.tip = "";
  },
  updated(element, binding) {
    const tip = tips.get(element);
    if (!tip) return;
    tip.text = binding.value ?? "";
    if (owner === element && box) box.textContent = tip.text;
  },
  beforeUnmount(element) {
    if (owner === element) hide();
  },
};

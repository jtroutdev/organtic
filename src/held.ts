import { onScopeDispose, ref, watch } from "vue";
import type { WatchSource } from "vue";

/** How long a wait lasts before it is said, as `--duration-fast` holds back a skeleton. */
const HOLD_MS = 200;
/** True once `waiting` has been true for a moment, so a wait too short to notice says nothing. */
export function useHeld(waiting: WatchSource<boolean>) {
  const held = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    waiting,
    (now) => {
      clearTimeout(timer);
      if (now) timer = setTimeout(() => (held.value = true), HOLD_MS);
      else held.value = false;
    },
    { immediate: true },
  );
  onScopeDispose(() => clearTimeout(timer));
  return held;
}

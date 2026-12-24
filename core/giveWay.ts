/**
 * Lets other work run: timers, the window's requests. A loop over every file of a large
 * library calls it every `YIELD_EVERY` files, so it never holds up the main process for long.
 */
export const giveWay = () =>
  new Promise<void>((resolve) => {
    // setImmediate where there is one, which is Node; the browser has only a timer.
    const soon = (globalThis as { setImmediate?: (run: () => void) => unknown }).setImmediate;
    if (soon) soon(resolve);
    else setTimeout(resolve, 0);
  });

/** How many files a loop over a library handles between calls to `giveWay`. */
export const YIELD_EVERY = 500;

/**
 * For work whose steps differ much in length: call what this returns between steps, and it gives
 * way once `ms` milliseconds of work have gone by since the last time.
 */
export function givingWay(ms = 15) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < ms) return;
    await giveWay();
    since = performance.now();
  };
}

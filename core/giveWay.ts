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

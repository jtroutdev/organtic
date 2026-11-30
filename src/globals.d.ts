// Globals that are not the browser's: declared apart from env.d.ts so the tests, which run
// under Node with no DOM, can read them without pulling in the window's own types.
declare global {
  /** The version in package.json, set by Vite. */
  const __APP_VERSION__: string;
}
export {};

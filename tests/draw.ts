import { after } from "node:test";
import { join } from "node:path";
import vue from "@vitejs/plugin-vue";
import { createServer } from "vite";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";

/** Draws the interface's components to markup without a browser, for tests that read it. */
// The tooltip listens to the page as it loads, and here there is no page.
Object.assign(globalThis, { addEventListener: globalThis.addEventListener ?? (() => {}) });
const vite = await createServer({
  configFile: false,
  root: join(import.meta.dirname, ".."),
  plugins: [vue()],
  server: { middlewareMode: true, ws: false, watch: null },
  // The components and the tests use one Vue, the installed one.
  ssr: { external: ["vue"] },
  optimizeDeps: { noDiscovery: true },
  appType: "custom",
  logLevel: "error",
});
after(() => vite.close());

/** Loads a component by its file's name and returns what draws it, with a few words in its slot, or its slots by name. */
export async function drawn(name: string) {
  const { default: component } = await vite.ssrLoadModule(`/src/components/${name}.vue`);
  return async (props: Record<string, unknown>, slot?: string | Record<string, (given: never) => unknown>): Promise<string> =>
    (await renderToString(createSSRApp({ render: () => h(component, props, typeof slot === "string" ? () => slot : slot) })))
      .replace(/<!--.*?-->/g, "")
      .replace(/ data-v-[\w-]+(="")?/g, "");
}
/** The words on it, as they are read. */
export const words = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\s*\|[\s|]*/g, "|");

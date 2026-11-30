import * as fs from "node:fs/promises";
import path from "node:path";
import { isInside } from "../core/paths.ts";

/**
 * The window's own scheme. The page used to be a `file:` URL, which needs Electron's
 * `grantFileProtocolExtraPrivileges` fuse to behave like an ordinary origin and gives the page
 * the whole disk as its scheme. `app://organtic/…` is a real origin of its own, serving the
 * built interface and nothing else: a path that leaves it is refused rather than read.
 */
export const APP_SCHEME = "app";
export const APP_HOST = "organtic";
export const APP_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;

/** Only what `vite build` writes. Anything else is not part of the interface. */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/vnd.microsoft.icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/**
 * Answers one request for the built interface. `dist` is the only folder it ever reads, and a
 * file type it does not know is refused: the page is a fixed set of files, not a file browser.
 */
export async function serveApp(url: string, dist: string): Promise<Response> {
  const refused = (status: number) => new Response("", { status });
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refused(400);
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return refused(404);
  const wanted = path.join(dist, decodeURIComponent(parsed.pathname));
  // The join above already resolves "..", so this catches a path that climbed out of dist.
  if (!isInside(wanted, dist) || wanted === dist) return refused(404);
  const type = TYPES[path.extname(wanted).toLowerCase()];
  if (!type) return refused(404);
  let body: Buffer;
  try {
    body = await fs.readFile(wanted);
  } catch {
    return refused(404);
  }
  return new Response(new Uint8Array(body), { headers: { "content-type": type } });
}

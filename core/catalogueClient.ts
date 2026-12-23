import { readJsonLimited, ReplyTooLarge } from "./http.ts";
import { Throttle } from "./throttle.ts";
import type { Limit } from "./throttle.ts";
import type { VideoProvider } from "./types.ts";

export type Fetcher = (url: URL, init: RequestInit) => Promise<Response>;
type Params = Record<string, string | number | boolean | null | undefined>;

/**
 * How fast each source may be asked. TVmaze publishes 20 calls in 10 seconds, and TMDB says to
 * stay around 40 a second. Kitsu and TVDB publish no limit, so they are held to TVmaze's.
 * MusicBrainz allows one a second on average from each address.
 */
export const LIMITS: Record<string, Limit> = {
  "api.themoviedb.org": { calls: 40, per: 1000 },
  "api.tvmaze.com": { calls: 20, per: 10000 },
  "kitsu.io": { calls: 20, per: 10000 },
  "api4.thetvdb.com": { calls: 20, per: 10000 },
  "musicbrainz.org": { calls: 1, per: 1000 },
};

/**
 * An identifier a source sent, which is only typed as a number: at runtime it is whatever
 * arrived, and it goes into an address. Anything but a whole positive number is refused.
 */
export const identifier = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * Whether a request failed because the server redirected it. Requests refuse redirects, so a
 * source that moves its API shows up here, and is reported as that rather than as being offline.
 */
export function refusedRedirect(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && /redirect/i.test(cause.message);
}

const SOURCE_HOSTS = new Set(["www.themoviedb.org", "www.tvmaze.com", "kitsu.app", "kitsu.io", "musicbrainz.org"]);
/** The address to open for a match's page, or undefined when it is not one of the sources'. */
export function sourcePage(address: unknown): string | undefined {
  if (typeof address !== "string" || !URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
  return SOURCE_HOSTS.has(url.hostname) ? url.href : undefined;
}

/** How many times a request answered with 429 is tried before the source is called busy. */
const ATTEMPTS = 5;
const CACHE_AGE = 3600000;
const CACHE_SIZE = 500;

/**
 * What every source is asked through: the rate limits, the answer cache, the token, and one
 * request in flight per address however many callers want it. It knows no source's shape —
 * each source's own module turns the answers into candidates and episodes.
 */
export class CatalogueClient {
  private fetcher: Fetcher;
  private throttle: Throttle;
  private cache = new Map<string, { at: number; data: unknown }>();
  /** Requests on their way, by address, so callers asking for the same one share it. */
  private inflight = new Map<string, Promise<unknown>>();
  private token = "";
  private controller = new AbortController();
  private now: () => number;
  private pauseListeners = new Set<(host: string, until: number) => void>();

  constructor({
    fetcher = fetch as Fetcher,
    sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    limits = LIMITS,
  }: {
    fetcher?: Fetcher;
    sleep?: (ms: number) => Promise<unknown>;
    now?: () => number;
    limits?: Record<string, Limit>;
  } = {}) {
    this.fetcher = fetcher;
    this.now = now;
    this.throttle = new Throttle({
      limits,
      now,
      sleep,
      onPause: (host, until) => {
        for (const listener of this.pauseListeners) listener(host, until);
      },
    });
  }

  /**
   * Calls `listener` whenever a host's pause begins or grows, after it answered 503 or 429,
   * with the time the pause ends by this client's clock. Returns a function that stops it.
   */
  onPause(listener: (host: string, until: number) => void): () => void {
    this.pauseListeners.add(listener);
    return () => this.pauseListeners.delete(listener);
  }

  /** An answer kept for this address, if one was kept and it is still fresh. */
  cached<T>(key: string): T | undefined {
    const held = this.cache.get(key);
    return held && this.now() - held.at < CACHE_AGE ? (held.data as T) : undefined;
  }
  /** Keeps an answer, dropping the oldest once the cache is full. */
  remember(key: string, data: unknown) {
    if (!this.cache.has(key) && this.cache.size >= CACHE_SIZE) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { at: this.now(), data });
  }
  /** Forgets every answer from one host, for when the key it was fetched with changes. */
  forgetHost(host: string) {
    // Deleting the entry in hand is safe: a Map's iterator carries on from where it is.
    for (const key of this.cache.keys())
      if (new URL(key).hostname === host) this.cache.delete(key);
  }

  setToken(token: unknown) {
    if (typeof token !== "string" || token.length > 4096)
      throw new Error("Invalid TMDB token.");
    this.token = token.trim();
    this.cache.clear();
    this.inflight.clear();
  }
  get hasToken() {
    return this.token !== "";
  }
  /** Abandons every request in flight; their callers see a connection error. */
  cancel() {
    this.controller.abort();
    this.controller = new AbortController();
    // One asked for again at once is a new request, not a share in the abandoned one.
    this.inflight.clear();
  }
  /** The signal every request is made with, so cancelling abandons them together. */
  get signal() {
    return this.controller.signal;
  }
  /** Waits for this host's turn under its rate limit. */
  async wait(host: string) {
    const turn = this.throttle.take(host, this.controller.signal);
    if (turn) await turn;
  }
  /** Holds back every request to a host for a while, for a source that said it is busy. */
  pause(host: string, ms: number) {
    this.throttle.pause(host, ms);
  }
  /** One request, past the rate limit, for a source that does not answer in this shape. */
  send(url: URL, init: RequestInit) {
    return this.fetcher(url, init);
  }

  async request<T>(
    provider: VideoProvider,
    route: string,
    params: Params = {},
  ): Promise<T> {
    if (!["tmdb", "tvmaze", "kitsu"].includes(provider))
      throw new Error("Unknown provider.");
    if (provider === "tmdb" && !this.token)
      throw new Error("Add a TMDB API read access token in Sources first.");
    const base = {
      tmdb: "https://api.themoviedb.org/3/",
      tvmaze: "https://api.tvmaze.com/",
      kitsu: "https://kitsu.io/api/edge/",
    }[provider];
    const url = new URL(route, base);
    // The route is built from values a source sent, so a ".." in one could walk out of the
    // source's own path while still carrying its token. The address must stay where it started.
    const within = new URL(base);
    if (url.origin !== within.origin || !url.pathname.startsWith(within.pathname))
      throw new Error("That address is not part of the metadata source.");
    Object.entries(params).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== "")
        url.searchParams.set(k, String(v));
    });
    const key = url.href;
    const cached = this.cached<T>(key);
    if (cached !== undefined) return structuredClone(cached) as T;
    // Everyone asking for the same address while it is on its way gets the one answer.
    let shared = this.inflight.get(key);
    if (!shared) {
      shared = this.fetchJson(provider, url).finally(() => {
        if (this.inflight.get(key) === shared) this.inflight.delete(key);
      });
      this.inflight.set(key, shared);
    }
    return structuredClone(await shared) as T;
  }

  /** Asks a source once it is this request's turn, waiting out a 429 a few times. */
  private async fetchJson(provider: VideoProvider, url: URL): Promise<unknown> {
    const signal = this.controller.signal;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      let response: Response;
      try {
        await this.wait(url.hostname);
        response = await this.fetcher(url, {
          headers: {
            // Kitsu refuses anything but the JSON:API media type.
            Accept:
              provider === "kitsu"
                ? "application/vnd.api+json"
                : "application/json",
            "User-Agent": "Organtic/0.1",
            ...(provider === "tmdb"
              ? { Authorization: `Bearer ${this.token}` }
              : {}),
          },
          signal: AbortSignal.any([AbortSignal.timeout(15000), signal]),
          redirect: "error",
        });
      } catch (error) {
        throw new Error(
          refusedRedirect(error)
            ? `${url.hostname} answered with a move to another address, which Organtic does not follow. The source may have changed its address; an update to Organtic is needed.`
            : "Could not reach the metadata source. Check your connection and try again.",
        );
      }
      if (response.status === 429 && attempt < ATTEMPTS - 1) {
        await response.body?.cancel();
        // Every request to this source waits, not only this one; the wait grows each time.
        const seconds = Number(response.headers.get("retry-after"));
        this.throttle.pause(
          url.hostname,
          Math.min(
            10000,
            Math.max(1000, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 2000 * 2 ** attempt),
          ),
        );
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(
          response.status === 401
            ? "The TMDB token was rejected."
            : response.status === 404
              ? "This episode was not found. Check its season and episode numbers."
              : response.status === 429
                ? "The source is busy. Wait a moment and try again."
                : `Metadata source returned HTTP ${response.status}. Try again later.`,
        );
      }
      let data: unknown;
      try {
        data = await readJsonLimited(response, url.hostname);
      } catch (error) {
        if (error instanceof ReplyTooLarge) throw error;
        throw new Error("The source returned invalid data.");
      }
      if (!data || typeof data !== "object")
        throw new Error("The source returned invalid data.");
      this.remember(url.href, data);
      return data;
    }
    throw new Error("The source is busy. Wait a moment and try again.");
  }
}

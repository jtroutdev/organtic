import { CatalogueClient, identifier } from "./catalogueClient.ts";
import { readJsonLimited } from "./http.ts";
import type { Candidate, Episode } from "./types.ts";

/** TVDB turned the key down. Any other sign-in failure says nothing about the key. */
export class TvdbKeyRefused extends Error {}

export const TVDB_HOST = "api4.thetvdb.com";
/** Pages of a TVDB listing to follow before giving up on an episode that is not in them. */
const TVDB_PAGES = 10;

// Only the fields this app reads from TVDB's response.
interface TvdbEpisode {
  id?: number;
  name?: string | null;
  seasonNumber?: number;
  number?: number;
  aired?: string | null;
  overview?: string | null;
}

const LANGUAGES: Record<string, string> = {
  en: "eng", de: "deu", es: "spa", fr: "fra", it: "ita",
  pt: "por", ja: "jpn", ko: "kor", zh: "zho",
};

/**
 * TheTVDB, which is never searched: with a key set it gives the titles of episodes that are
 * already numbered as TVDB lists them, which is where TMDB often has none.
 */
export class TvdbSource {
  private client: CatalogueClient;
  private key = "";
  private pin = "";
  private session: Promise<string> | null = null;

  constructor(client: CatalogueClient) {
    this.client = client;
  }

  /** A TVDB v4 API key, with the subscriber PIN some keys need. Empty removes it. */
  setKey(key: unknown, pin: unknown = "") {
    if (
      typeof key !== "string" ||
      typeof pin !== "string" ||
      key.length > 200 ||
      pin.length > 200
    )
      throw new Error("Invalid TVDB key.");
    this.key = key.trim();
    this.pin = this.key ? pin.trim() : "";
    this.session = null;
    // Listings fetched with the old key are not answers for the new one.
    this.client.forgetHost(TVDB_HOST);
  }
  get hasKey() {
    return this.key !== "";
  }
  /** Signs in with the key, which is how a wrong one is found out. */
  async check(): Promise<void> {
    await this.signIn();
  }

  private signIn(): Promise<string> {
    if (!this.key) return Promise.reject(new Error("No TVDB key is set."));
    this.session ??= (async () => {
      let response: Response;
      try {
        response = await this.client.send(new URL(`https://${TVDB_HOST}/v4/login`), {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Organtic/0.1",
          },
          body: JSON.stringify({
            apikey: this.key,
            ...(this.pin ? { pin: this.pin } : {}),
          }),
          signal: AbortSignal.timeout(15000),
          redirect: "error",
        });
      } catch {
        throw new Error("Could not reach TVDB. Check your connection and try again.");
      }
      const data = (await readJsonLimited(response, TVDB_HOST).catch(() => null)) as {
        data?: { token?: unknown };
      } | null;
      const token = data?.data?.token;
      if (response.status === 401)
        throw new TvdbKeyRefused(
          "TVDB rejected that key. Check the key and, if it needs one, the PIN.",
        );
      if (!response.ok || typeof token !== "string" || !token)
        throw new Error(`TVDB returned HTTP ${response.status} when signing in.`);
      return token;
    })();
    // A failed sign-in is not remembered, so a corrected key or a retry can work.
    this.session.catch(() => (this.session = null));
    return this.session;
  }

  /**
   * TVDB's own record of the given episodes of a match numbered as TVDB lists it. Empty
   * unless a key is set and every episode is listed with a name in the wanted language.
   */
  async episodes(
    candidate: Candidate,
    season: number,
    numbers: number[],
    language: string,
  ): Promise<Episode[]> {
    // A TMDB ID on the match means its numbers are TMDB's, which TVDB cannot title.
    if (!candidate.tvdbId || candidate.tmdbId || !this.key) return [];
    const code = LANGUAGES[language.slice(0, 2)] ?? "eng";
    // The id reached us through TVmaze's externals, so it is checked before it goes in an address.
    const series = identifier(candidate.tvdbId);
    if (!series) return [];
    try {
      const address = (page: number) => {
        const url = new URL(`https://${TVDB_HOST}/v4/series/${series}/episodes/default/${code}`);
        url.searchParams.set("season", String(season));
        url.searchParams.set("page", String(page));
        return url;
      };
      // One season's listing is kept under one address, whatever it took to collect.
      const key = address(0).href;
      let listed = this.client.cached<TvdbEpisode[]>(key);
      if (!listed) {
        const collected: TvdbEpisode[] = [];
        const missing = () =>
          numbers.some(
            (number) =>
              !collected.some(
                (episode) => episode.seasonNumber === season && episode.number === number,
              ),
          );
        // TVDB's paging fields are written from memory of its API, so they are not relied on:
        // another page is asked for only while an episode that was asked for is still missing.
        // A season that fits one page costs one request, and a longer one is still found.
        for (let page = 0; page < TVDB_PAGES; page++) {
          const url = address(page);
          await this.client.wait(url.hostname);
          const response = await this.client.send(url, {
            headers: {
              Accept: "application/json",
              "User-Agent": "Organtic/0.1",
              Authorization: `Bearer ${await this.signIn()}`,
            },
            signal: AbortSignal.any([AbortSignal.timeout(15000), this.client.signal]),
            redirect: "error",
          });
          // An expired sign-in is renewed the next time it is needed.
          if (response.status === 401) this.session = null;
          if (!response.ok) return [];
          const data = (await readJsonLimited(response, url.hostname)) as {
            data?: { episodes?: TvdbEpisode[] };
          };
          const episodes = Array.isArray(data.data?.episodes) ? data.data.episodes : [];
          collected.push(...episodes);
          if (!episodes.length || !missing()) break;
        }
        listed = collected;
        this.client.remember(key, listed);
      }
      const found = numbers.map((number) => {
        const item = listed.find(
          (episode) => episode.seasonNumber === season && episode.number === number,
        );
        return item?.id && item.name
          ? {
              season,
              number,
              title: item.name,
              id: item.id,
              aired: item.aired ?? undefined,
              overview: item.overview ?? "",
            }
          : undefined;
      });
      return found.every((item) => item !== undefined) ? found : [];
    } catch {
      return [];
    }
  }
}

import { CatalogueClient, refusedRedirect } from "./catalogueClient.ts";
import { readJsonLimited, ReplyTooLarge } from "./http.ts";
import type { AnswerStore } from "./types.ts";
import type { Release, ReleaseCandidate, ReleaseTrack } from "./music.ts";

export const MUSICBRAINZ_HOST = "musicbrainz.org";
const BASE = `https://${MUSICBRAINZ_HOST}/ws/2/`;
/**
 * MusicBrainz asks every application to name itself, its version and a way to reach its
 * maintainers, and slows down requests that do not.
 */
const USER_AGENT = "Organtic/0.1 ( https://github.com/jtroutdev/organtic )";
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * How many times a request answered with 503 is tried. MusicBrainz says 503 both to a client
 * going too fast and, in bursts, to everyone when it is overloaded, so the waits between tries
 * grow to about a minute in all before an album is left unmatched.
 */
const ATTEMPTS = 6;
/** The longest single wait between tries. */
const LONGEST_WAIT = 30000;
const DAY = 24 * 3600 * 1000;
/**
 * How long an answer kept between runs is used. A release's track list seldom changes; a
 * search's results change as releases are added, so it is asked again sooner, and a search
 * that found nothing sooner still, so a release added since is found the next day.
 */
const KEEP_SEARCH = 7 * DAY;
const KEEP_EMPTY_SEARCH = DAY;
const KEEP_RELEASE = 30 * DAY;

/** A MusicBrainz ID, checked before it goes into an address; undefined if it is not one. */
export const releaseId = (value: unknown): string | undefined =>
  typeof value === "string" && MBID.test(value) ? value : undefined;

// Only the fields this app reads from MusicBrainz's responses.
interface ArtistCredit {
  name?: string;
  joinphrase?: string;
}
interface MbMedium {
  position?: number;
  format?: string | null;
  "track-count"?: number;
  tracks?: MbTrack[];
}
interface MbTrack {
  id?: string;
  position?: number;
  title?: string;
  length?: number | null;
  "artist-credit"?: ArtistCredit[];
  recording?: { id?: string; length?: number | null };
}
interface MbRelease {
  id?: string;
  title?: string;
  date?: string;
  country?: string | null;
  disambiguation?: string;
  "track-count"?: number;
  "artist-credit"?: ArtistCredit[];
  media?: MbMedium[];
  "cover-art-archive"?: { front?: boolean };
  "release-group"?: { id?: string };
}

/** The Cover Art Archive's 500-pixel front image, always a JPEG, which redirects to archive.org. */
export const coverUrlOf = (id: string) => `https://coverartarchive.org/release/${id}/front-500`;

/**
 * Where the window shows an album's cover: the release's own 250-pixel front image, and the
 * release group's when the release has none, so an edition nobody scanned still shows its
 * album's cover. A search does not say whether a release has a front image; one that is not
 * there fails to load and the next is tried.
 */
export function coverArtOf(release: { id: string; releaseGroupId?: string }): { posterThumbUrl: string; posterUrl: string } {
  const own = `https://coverartarchive.org/release/${release.id}/front-250`;
  const group = releaseId(release.releaseGroupId);
  return { posterThumbUrl: own, posterUrl: group ? `https://coverartarchive.org/release-group/${group}/front-250` : own };
}

/** The longest title, name or credit kept. */
const LONGEST = 500;
/** Text without what does not show: control characters, a zero byte among them, and marks that turn its direction. */
const shown = (value: unknown) =>
  typeof value === "string" ? value.replace(/ ?\p{Cc}+ ?/gu, " ").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "") : "";
const text = (value: unknown) => shown(value).trim().slice(0, LONGEST).trim();
const whole = (value: unknown, max: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max ? value : undefined;

/** An artist credit as it reads: "Artist A feat. Artist B". */
const creditOf = (credits: ArtistCredit[] | undefined) =>
  Array.isArray(credits) ? text(credits.map((credit) => `${text(credit.name)}${shown(credit.joinphrase)}`).join("")) : "";

/** "CD", "2×CD", "CD + DVD"; formats MusicBrainz does not know are "Unknown medium". */
function formatOf(media: MbMedium[] | undefined): string {
  const counts = new Map<string, number>();
  for (const medium of Array.isArray(media) ? media : []) {
    const format = text(medium.format) || "Unknown medium";
    counts.set(format, (counts.get(format) ?? 0) + 1);
  }
  return text([...counts].map(([format, count]) => (count > 1 ? `${count}×${format}` : format)).join(" + "));
}

/** A value Lucene reads as one quoted phrase, whatever it holds. */
const phrase = (value: string) => `"${value.replace(/[\\"]/g, "\\$&")}"`;
/**
 * A value Lucene reads as loose words, any of which may match, with its operators escaped and
 * in lower case, so a title with "AND" or "NOT" in it is not read as an operator. Text in
 * brackets, such as "(Remastered)" or "[Original Soundtrack]", is left out unless it is all
 * there is.
 */
function words(value: string): string {
  const bare = value.replace(/\s*[([{][^)\]}]*[)\]}]/g, " ").trim() || value;
  const escaped = bare.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, "\\$&").replace(/\s+/g, " ").trim();
  return `(${escaped.toLowerCase()})`;
}

function candidateOf(release: MbRelease): ReleaseCandidate | undefined {
  const id = releaseId(release.id);
  const title = text(release.title);
  if (!id || !title) return undefined;
  const date = /^\d{4}(?:-\d{2}){0,2}$/.test(release.date ?? "") ? release.date! : null;
  const media = Array.isArray(release.media) ? release.media : [];
  const trackCount =
    whole(release["track-count"], 9999) ??
    Math.min(9999, media.reduce((sum, medium) => sum + (whole(medium["track-count"], 999) ?? 0), 0));
  return {
    id,
    title,
    artist: creditOf(release["artist-credit"]),
    year: date ? Number(date.slice(0, 4)) : null,
    date,
    country: text(release.country) || null,
    format: formatOf(media),
    trackCount,
    disambiguation: text(release.disambiguation),
    sourceUrl: `https://${MUSICBRAINZ_HOST}/release/${id}`,
    ...(releaseId(release["release-group"]?.id) ? { releaseGroupId: release["release-group"]!.id! } : {}),
  };
}

/**
 * MusicBrainz: releases searched by album and artist, and a release looked up with its track
 * list. Requests go through the shared client's rate limit and answer cache.
 */
export class MusicBrainzSource {
  private client: CatalogueClient;
  private store: AnswerStore | undefined;

  /** With a `store`, answers are also kept between runs; without one, for the session only. */
  constructor(client: CatalogueClient, store?: AnswerStore) {
    this.client = client;
    this.store = store;
  }

  /**
   * One answer: from the session's cache, then from those kept between runs if younger than
   * `keepFor` says that answer may be, then from MusicBrainz. Only a whole answer is kept; a
   * busy or failed one is asked again.
   */
  private async request<T>(
    route: string,
    params: Record<string, string>,
    keepFor: (data: T) => number,
  ): Promise<T> {
    const url = new URL(route, BASE);
    if (url.origin !== new URL(BASE).origin || !url.pathname.startsWith(new URL(BASE).pathname))
      throw new Error("That address is not part of MusicBrainz.");
    for (const [key, value] of Object.entries({ ...params, fmt: "json" })) url.searchParams.set(key, value);
    const cached = this.client.cached<T>(url.href);
    if (cached !== undefined) return structuredClone(cached);
    const kept = await this.store?.get(url.href, (data) => keepFor(data as T));
    if (kept && typeof kept === "object") {
      this.client.remember(url.href, kept);
      return structuredClone(kept) as T;
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      let response: Response;
      try {
        await this.client.wait(url.hostname);
        response = await this.client.send(url, {
          headers: { Accept: "application/json", "User-Agent": USER_AGENT },
          signal: AbortSignal.any([AbortSignal.timeout(15000), this.client.signal]),
          redirect: "error",
        });
      } catch (error) {
        throw new Error(
          refusedRedirect(error)
            ? `${url.hostname} answered with a move to another address, which Organtic does not follow. An update to Organtic is needed.`
            : "Could not reach MusicBrainz. Check your connection and try again.",
        );
      }
      if ((response.status === 503 || response.status === 429) && attempt < ATTEMPTS - 1) {
        await response.body?.cancel();
        // Too fast or overloaded: every request to MusicBrainz waits, and longer each time.
        this.client.pause(url.hostname, Math.min(LONGEST_WAIT, 2000 * 2 ** attempt));
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(
          response.status === 404
            ? "MusicBrainz has no release with that ID."
            : response.status === 503 || response.status === 429
              ? "MusicBrainz is busy. Wait a moment and try again."
              : `MusicBrainz returned HTTP ${response.status}. Try again later.`,
        );
      }
      let data: unknown;
      try {
        data = await readJsonLimited(response, url.hostname);
      } catch (error) {
        if (error instanceof ReplyTooLarge) throw error;
        throw new Error("MusicBrainz returned invalid data.");
      }
      if (!data || typeof data !== "object") throw new Error("MusicBrainz returned invalid data.");
      this.client.remember(url.href, data);
      await this.store?.set(url.href, data);
      return structuredClone(data) as T;
    }
    throw new Error("MusicBrainz is busy. Wait a moment and try again.");
  }

  /**
   * Releases that could be the album, in MusicBrainz's order of relevance. The album and artist
   * are asked for as exact phrases first. When that finds nothing, they are asked for again as
   * loose words without any text in brackets, which finds "10 000 Hz Legend" for "10000 Hz
   * Legend" and "The Virgin Suicides" for "The Virgin Suicides [Original Soundtrack]"; the
   * ranking then weighs how well each fits.
   */
  async search(input: { album: string; artist?: string | null }): Promise<ReleaseCandidate[]> {
    const album = text(input.album);
    if (!album) return [];
    const artist = text(input.artist);
    const ask = async (query: string) => {
      const data = await this.request<{ releases?: MbRelease[] }>(
        "release/",
        { query, limit: "25" },
        (found) => (Array.isArray(found?.releases) && found.releases.length > 0 ? KEEP_SEARCH : KEEP_EMPTY_SEARCH),
      );
      const releases = Array.isArray(data.releases) ? data.releases : [];
      return releases.flatMap((release) => candidateOf(release) ?? []);
    };
    const exact = await ask(
      [`release:${phrase(album)}`, artist ? `artist:${phrase(artist)}` : ""].filter(Boolean).join(" AND "),
    );
    if (exact.length) return exact;
    return ask([`release:${words(album)}`, artist ? `artist:${words(artist)}` : ""].filter(Boolean).join(" AND "));
  }

  /** One release with every track of every medium, in order. */
  async release(id: string): Promise<Release> {
    const checked = releaseId(id);
    if (!checked) throw new Error("That is not a MusicBrainz release ID.");
    const data = await this.request<MbRelease>(`release/${checked}`, { inc: "recordings artist-credits" }, () => KEEP_RELEASE);
    const candidate = candidateOf(data);
    if (!candidate || candidate.id !== checked) throw new Error("MusicBrainz returned invalid data.");
    const media = (Array.isArray(data.media) ? data.media : []).filter((medium) => Array.isArray(medium.tracks));
    const tracks: ReleaseTrack[] = media.flatMap((medium, index) => {
      const disc = whole(medium.position, 99) ?? index + 1;
      return (medium.tracks ?? []).flatMap((track) => {
        const id = releaseId(track.id);
        const position = whole(track.position, 999);
        const title = text(track.title);
        if (!id || !position || !title) return [];
        return [
          {
            id,
            recordingId: releaseId(track.recording?.id) ?? "",
            disc,
            position,
            title,
            artist: creditOf(track["artist-credit"]) || candidate.artist,
            lengthMs: whole(track.length ?? track.recording?.length, 24 * 3600 * 1000) ?? null,
          },
        ];
      });
    });
    return {
      ...candidate,
      trackCount: tracks.length,
      discCount: new Set(tracks.map((track) => track.disc)).size,
      tracks,
      // Only a front image someone chose is fetched; asking for one that is not there would fail.
      coverUrl: data["cover-art-archive"]?.front === true ? coverUrlOf(checked) : null,
    };
  }
}

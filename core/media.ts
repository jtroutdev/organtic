import type { MediaLike } from "./types.ts";

export const VIDEO_EXTENSIONS = [
  "mkv",
  "mp4",
  "avi",
  "mov",
  "m4v",
  "wmv",
  "webm",
  "ts",
  "m2ts",
  "mpg",
  "mpeg",
];
export const SUBTITLE_EXTENSIONS = ["srt", "ass", "ssa", "vtt", "sub", "idx"];

const XML_ENTITIES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  '"': "&quot;",
};
// Only what XML requires is escaped, so a description reads as written: apostrophes and
// quotation marks are left alone in text, and a quotation mark is escaped in an attribute.
// XML 1.0 forbids these control characters even when escaped, so a reader would refuse the
// whole file; they carry nothing in a title or a description and are dropped.
const FORBIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g;
// Text and numbers only: anything else a source sends would read as "[object Object]".
const text = (value: unknown) =>
  (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(
    FORBIDDEN,
    "",
  );
const xml = (value: unknown) =>
  text(value).replace(/[<>&]/g, (c) => XML_ENTITIES[c] ?? c);
const attribute = (value: unknown) =>
  text(value).replace(/[<>&"]/g, (c) => XML_ENTITIES[c] ?? c);

const credits = (media: MediaLike) =>
  media.provider === "tvmaze"
    ? `TVmaze; source: ${media.sourceUrl || "https://www.tvmaze.com"}; data licensed CC BY-SA: https://creativecommons.org/licenses/by-sa/4.0/`
    : media.provider === "kitsu"
      ? `Kitsu; source: ${media.sourceUrl || "https://kitsu.app"}`
      : "TMDB; https://www.themoviedb.org";

const element = (tags: Record<string, unknown>) =>
  Object.entries(tags)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `  <${k}>${xml(v)}</${k}>`);

const uniqueid = (type: string, value: unknown, isDefault: boolean) =>
  `  <uniqueid type="${attribute(type)}"${isDefault ? ' default="true"' : ""}>${xml(value)}</uniqueid>`;

/**
 * Every catalogue ID a film or show is known by, so a media server can look it up in the
 * catalogue it uses. TMDB's is the default when known, as the scrapers Kodi and Jellyfin ship
 * with read it; otherwise the matched source's own.
 */
function titleIds(media: MediaLike): string[] {
  const ids: [string, unknown][] = [];
  if (media.provider && media.id) ids.push([media.provider, media.id]);
  if (media.provider !== "tmdb" && Number.isInteger(media.tmdbId)) ids.push(["tmdb", media.tmdbId]);
  if (Number.isInteger(media.tvdbId)) ids.push(["tvdb", media.tvdbId]);
  if (/^tt\d+$/.test(media.imdbId ?? "")) ids.push(["imdb", media.imdbId]);
  const preferred = ids.some(([type]) => type === "tmdb") ? "tmdb" : ids[0]?.[0];
  return ids.map(([type, value]) => uniqueid(type, value, type === preferred));
}

const HEADER = `<?xml version="1.0" encoding="UTF-8"?>\n`;

/**
 * A film's or an episode's NFO. A file that holds several episodes gets one
 * `<episodedetails>` for each, one after another, which is how Kodi and Jellyfin read them.
 * An episode carries only its own ID: a show's IDs are not an episode's, and go in tvshow.nfo.
 */
export function makeNfo(media: MediaLike): string {
  const source = `  <credits>${xml(credits(media))}</credits>`;
  if (media.kind !== "tv")
    return (
      HEADER +
      [
        "<movie>",
        ...element({ title: media.title, year: media.year, plot: media.overview }),
        ...titleIds(media),
        source,
        "</movie>",
      ].join("\n") +
      "\n"
    );
  const parts =
    media.parts && media.parts.length > 1
      ? media.parts
      : [
          {
            episode: media.episode,
            title: media.episodeTitle,
            overview: media.overview,
            aired: media.aired,
            id: media.episodeId,
          },
        ];
  return (
    HEADER +
    parts
      .map((part) =>
        [
          "<episodedetails>",
          ...element({
            title: part.title || media.title,
            year: media.year,
            plot: part.overview,
            showtitle: media.title,
            season: media.season,
            episode: part.episode,
            aired: part.aired,
          }),
          ...(part.id ? [uniqueid(media.provider ?? "", part.id, true)] : []),
          source,
          "</episodedetails>",
        ].join("\n"),
      )
      .join("\n") +
    "\n"
  );
}

/** A show's own NFO, tvshow.nfo, which Kodi needs before it will add a show from local files. */
export function makeShowNfo(media: MediaLike): string {
  return (
    HEADER +
    [
      "<tvshow>",
      ...element({ title: media.title, year: media.year }),
      ...titleIds(media),
      `  <credits>${xml(credits(media))}</credits>`,
      "</tvshow>",
    ].join("\n") +
    "\n"
  );
}

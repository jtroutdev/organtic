import type { Release, ReleaseTrack } from "./music.ts";
import type { MediaKind, MediaLike, NamingTemplates } from "./types.ts";

/**
 * Plex's recommended layout. Folders are separated by "/"; the last segment is the
 * filename without its extension. Placeholders that have no value are dropped together
 * with their empty brackets.
 *
 * Folders are named by title and year alone, which Plex matches on. Its optional
 * `{tmdb-…}` tag is left out because braces have to be percent-encoded wherever the path
 * becomes a URL; a custom template can add it back as `{{idsource}-{id}}`.
 *
 * `{idsource}` and `{id}` give the best ID the match has: TMDB, then TVDB, then IMDb.
 */
/**
 * The layout Navidrome, Plex and Jellyfin all read: an artist folder, an album folder, and the
 * track number in front of the title. `{disc}` is filled only on an album of more than one
 * disc, so "1-03 - Title" there and "03 - Title" on a single disc.
 */
export const MUSIC_TEMPLATE = "{albumartist}/{album} ({year})/{disc}-{track:00} - {title}";

export const PLEX_TEMPLATES: NamingTemplates = {
  movie: "{title} ({year})/{title} ({year})",
  episode:
    "{title} ({year})/Season {season:00}/{title} ({year}) - S{season:00}E{episode:00} - {episodeTitle}",
  // Plex's form for a show named by date, which it places by the date alone (see nameOf).
  dated: "{title} ({year})/{title} ({year}) - {airdate} - {episodeTitle}",
  music: MUSIC_TEMPLATE,
};

/**
 * Jellyfin's layout. A film's file carries the folder's ID tag as well: Jellyfin groups
 * copies of a film as versions only when every file name starts with the folder's name.
 */
export const JELLYFIN_TEMPLATES: NamingTemplates = {
  movie: "{title} ({year}) [{idsource}id-{id}]/{title} ({year}) [{idsource}id-{id}]",
  episode:
    "{title} ({year}) [{idsource}id-{id}]/Season {season:00}/{title} S{season:00}E{episode:00} {episodeTitle}",
  music: MUSIC_TEMPLATE,
};

export const PRESETS = { plex: PLEX_TEMPLATES, jellyfin: JELLYFIN_TEMPLATES };

export const PLACEHOLDERS = [
  "title",
  "year",
  "season",
  "episode",
  "episodeTitle",
  "airdate",
  "idsource",
  "id",
  "tmdbid",
  "tvdbid",
  "imdbid",
] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

const TOKEN = /\{([a-zA-Z]+)(?::(0+))?\}/g;

export function safeName(value: unknown): string {
  let name = String(value)
    .normalize("NFC")
    // Direction overrides and isolates can make a name display as something it is not.
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // A leading dot hides a file or folder on Linux and macOS, from media servers too;
    // Windows drops trailing dots and spaces.
    .replace(/^[. ]+|[. ]+$/g, "");
  if (!name) throw new Error("The filename is empty.");
  // Windows device names, which it also reserves with the superscript digits ¹ ² ³.
  if (/^(con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(name))
    name = `_${name}`;
  // Leave room for extensions and sidecars on filesystems with a 255-byte limit.
  if (new TextEncoder().encode(name).length > 180)
    throw new Error("The generated name is too long. Use a shorter title.");
  return name;
}

/**
 * What is wrong with a template's shape whatever it names: separators, depth, empty segments
 * and placeholders it does not know. Film, TV and music templates share these rules.
 */
export function templateShapeErrors(template: string, known: readonly string[]): string[] {
  const errors: string[] = [];
  if (template.includes("\\"))
    errors.push('Use "/" to separate folders, not a backslash.');
  const segments = template.split("/");
  if (segments.length > 5) errors.push("Use at most four folder levels.");
  if (segments.some((segment) => !segment.trim() || /^\.+$/.test(segment.trim())))
    errors.push("Folder and file names cannot be empty or made only of dots.");
  for (const [, name = ""] of template.matchAll(TOKEN))
    if (!known.includes(name)) errors.push(`Unknown placeholder {${name}}.`);
  return errors;
}

/**
 * One segment of a template with its placeholders filled in by `value`, made safe as a name.
 * Brackets, ID tags and separators that a missing value left empty are dropped with it.
 */
export function fillSegment(segment: string, value: (name: string, zeros?: string) => string): string {
  return safeName(
    segment
      .replace(TOKEN, (_whole, name: string, zeros?: string) => value(name, zeros))
      // Brackets and ID tags left empty by a missing value.
      .replace(/\(\s*\)|\[[a-z]*-?\s*\]|\{[a-z]*-?\s*\}/gi, "")
      .replace(/\s+/g, " ")
      // A missing value between two separators leaves " - - "; make it one.
      .replace(/(?: -)+ - /g, " - ")
      .replace(/^[\s-]+|[\s-]+$/g, ""),
  );
}

/** Problems that would make a template unsafe or ambiguous; empty when it is usable. */
export function validateTemplate(template: string, kind: MediaKind): string[] {
  if (typeof template !== "string" || !template.trim() || template.length > 500)
    return ["Enter a naming template."];
  const errors = templateShapeErrors(template, PLACEHOLDERS);
  const filename = template.split("/").at(-1) ?? "";
  const has = (name: Placeholder) =>
    new RegExp(`\\{${name}(?::0+)?\\}`).test(filename);
  // An episode is identified by its numbers or, for a show named by date, by the day it aired.
  const required: Placeholder[] =
    kind === "tv" && !has("airdate")
      ? ["title", "season", "episode"]
      : ["title"];
  for (const name of required)
    if (!has(name)) errors.push(`The filename must include {${name}}.`);
  return errors;
}

// What validateTemplate said about each template lately: a batch renders one or two templates
// for every file, and the answer for a template never changes.
const checked = new Map<string, string[]>();
function problemsWith(template: string, kind: MediaKind) {
  if (typeof template !== "string") return validateTemplate(template, kind);
  const id = `${kind}/${template}`;
  let errors = checked.get(id);
  if (!errors) {
    if (checked.size >= 16) checked.clear();
    checked.set(id, (errors = validateTemplate(template, kind)));
  }
  return errors;
}

/** Renders a template into safe path segments: zero or more folders, then the file stem. */
export function renderTemplate(template: string, media: MediaLike): string[] {
  if (!media?.title?.trim()) throw new Error("Choose a match first.");
  const errors = problemsWith(template, media.kind);
  if (errors.length) throw new Error(errors.join(" "));
  const { season, episode, episodeEnd } = media;
  if (
    media.kind === "tv" &&
    (season === undefined ||
      !Number.isInteger(season) ||
      season < 0 ||
      episode === undefined ||
      !Number.isInteger(episode) ||
      episode < 1)
  )
    throw new Error("A TV match requires a season and episode number.");
  const pad = (value: number | undefined, zeros = "") =>
    value === undefined ? "" : String(value).padStart(zeros.length, "0");
  // Provider data ends up in folder names, so IDs are only used in their expected shape.
  const ids = {
    tmdb:
      media.provider === "tmdb" && media.id
        ? String(media.id)
        : Number.isInteger(media.tmdbId)
          ? String(media.tmdbId)
          : "",
    tvdb: Number.isInteger(media.tvdbId) ? String(media.tvdbId) : "",
    imdb: /^tt\d+$/.test(media.imdbId ?? "") ? media.imdbId! : "",
  };
  const best = (["tmdb", "tvdb", "imdb"] as const).find((source) => ids[source]);
  const values: Record<Placeholder, (zeros?: string) => string> = {
    title: () => media.title,
    year: () => (media.year ? String(media.year) : ""),
    season: (zeros) => pad(season, zeros),
    // Plex's multi-episode form: S01E01-E02.
    episode: (zeros) =>
      pad(episode, zeros) +
      (episodeEnd && episode && episodeEnd > episode
        ? `-E${pad(episodeEnd, zeros)}`
        : ""),
    episodeTitle: () => media.episodeTitle ?? "",
    airdate: () =>
      /^\d{4}-\d{2}-\d{2}$/.test(media.aired ?? "") ? media.aired! : "",
    idsource: () => best ?? "",
    id: () => (best ? ids[best] : ""),
    tmdbid: () => ids.tmdb,
    tvdbid: () => ids.tvdb,
    imdbid: () => ids.imdb,
  };
  // Split before substituting so a "/" inside a title cannot create a folder.
  return template
    .split("/")
    .map((segment) => fillSegment(segment, (name, zeros) => values[name as Placeholder](zeros)));
}

/**
 * The name a file is given: its match rendered by the template for its kind. A file named by
 * its air date is named by it again where the layout has a template for that (the Plex
 * preset's): Plex places such an episode by its date, and the source's season and episode
 * numbers may not be the ones Plex's catalogue uses. A TVmaze match's year is left out there,
 * because TVmaze may list a long-running show once per era, and that era's year sends Plex to
 * another show.
 */
export function nameOf(
  templates: NamingTemplates,
  media: MediaLike,
  parsed?: { episode: number | null; airDate: string | null },
): string[] {
  if (media.kind === "music") {
    if (!media.release || !media.track) throw new Error("Choose a match first.");
    return renderTrack(templates.music ?? MUSIC_TEMPLATE, media.release, media.track);
  }
  if (media.kind !== "tv") return renderTemplate(templates.movie, media);
  const byDate =
    templates.dated &&
    parsed?.episode === null &&
    parsed.airDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(media.aired ?? "");
  if (!byDate) return renderTemplate(templates.episode, media);
  return renderTemplate(
    templates.dated!,
    media.provider === "tvmaze" ? { ...media, year: null } : media,
  );
}

// ---- Music ----

export const MUSIC_PLACEHOLDERS = [
  "albumartist",
  "artist",
  "album",
  "year",
  "disc",
  "track",
  "title",
] as const;
type MusicPlaceholder = (typeof MUSIC_PLACEHOLDERS)[number];

/** Problems that would make a music template unsafe or ambiguous; empty when it is usable. */
export function validateMusicTemplate(template: string): string[] {
  if (typeof template !== "string" || !template.trim() || template.length > 500)
    return ["Enter a naming template."];
  const errors = templateShapeErrors(template, MUSIC_PLACEHOLDERS);
  const filename = template.split("/").at(-1) ?? "";
  // Two tracks of one album can share a title, so the number is what keeps their names apart.
  for (const name of ["track", "title"])
    if (!new RegExp(`\\{${name}(?::0+)?\\}`).test(filename)) errors.push(`The filename must include {${name}}.`);
  return errors;
}

/** Renders a track's new name into safe path segments: zero or more folders, then the file stem. */
export function renderTrack(template: string, release: Release, track: ReleaseTrack): string[] {
  const errors = validateMusicTemplate(template);
  if (errors.length) throw new Error(errors.join(" "));
  const pad = (value: number, zeros = "") => String(value).padStart(zeros.length, "0");
  const values: Record<MusicPlaceholder, (zeros?: string) => string> = {
    albumartist: () => release.artist,
    artist: () => track.artist || release.artist,
    album: () => release.title,
    year: () => (release.year ? String(release.year) : ""),
    disc: (zeros) => (release.discCount > 1 ? pad(track.disc, zeros) : ""),
    track: (zeros) => pad(track.position, zeros),
    title: () => track.title,
  };
  // Split before substituting so a "/" inside a title cannot create a folder.
  return template
    .split("/")
    .map((segment) => fillSegment(segment, (name, zeros) => values[name as MusicPlaceholder](zeros)));
}

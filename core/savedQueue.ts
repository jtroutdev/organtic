import type { Candidate, Catalogue, EpisodeNumbers, MediaKind, TrackNumbers } from "./types.ts";

/**
 * The queue's choices as saved between runs: which files each group holds, the match a person
 * confirmed, the numbers they corrected, the files they left out. Not the queue itself: no
 * candidate lists, episode titles or descriptions, which are looked up again, and no file is
 * trusted to be where it was until it has been found again like a fresh import.
 */
export const SAVED_QUEUE_VERSION = 1;

/** One file as saved. `path` and `root` are as the queue held them, canonical when saved. */
export interface SavedFile {
  path: string;
  /** The folder it was added from, which organised folders are created inside. */
  root: string;
  /** Its size when saved, to tell that a file found again under the same name has changed. */
  size: number;
  /** Left out of the next batch. */
  excluded?: true;
  /** Set aside as a sample or extra, then moved into the queue by hand. */
  included?: true;
  /** Season and episode numbers corrected by hand. */
  numbers?: EpisodeNumbers;
  /** A track's disc and track number corrected by hand. */
  track?: TrackNumbers;
}

/** The match a person confirmed for a group, and how its numbers are read. */
export interface SavedMatch {
  candidate: Candidate;
  /** An episode order other than aired, by the source's own id for it. */
  ordering: string | null;
  keepNumbers: boolean;
}

export interface SavedGroup {
  key: string;
  kind: MediaKind;
  anime: boolean;
  parsedTitle: string;
  /** The title searched, which a person may have typed. */
  query: string;
  year: number | null;
  numbering: Catalogue;
  /** A folder chosen for this group's organised folders. */
  destination?: string;
  /** An album's artist, searched with its name. */
  artist?: string | null;
  files: SavedFile[];
  /** Present only for a group the person confirmed. */
  match?: SavedMatch;
}

export interface SavedQueue {
  version: typeof SAVED_QUEUE_VERSION;
  /** When it was written, as an ISO time. */
  savedAt: string;
  groups: SavedGroup[];
  /** Files set aside as samples or extras, in no group. */
  skipped: SavedFile[];
}

/** What the window is told about a saved queue before it is restored. */
export interface SavedQueueSummary {
  savedAt: string;
  groups: number;
  files: number;
  confirmed: number;
}

/** What became of a restore: what is back, and what could not be brought back as it was. */
export interface RestoreReport {
  groups: number;
  files: number;
  /** Files not found again where they were, each with why. */
  missing: { path: string; reason: string }[];
  /** Files found again with a different size; numbers corrected by hand for them were dropped. */
  changed: string[];
  /** Groups whose chosen folder could not be used again, by title. */
  destinations: string[];
}

/** The import's own limit; a saved queue cannot hold more than an import could. */
const MAX_FILES = 20000;
/** Longer than any path or title a filesystem or source gives. */
const MAX_TEXT = 4096;

export function summarise(saved: SavedQueue): SavedQueueSummary {
  return {
    savedAt: saved.savedAt,
    groups: saved.groups.length,
    files: saved.groups.reduce((total, group) => total + group.files.length, saved.skipped.length),
    confirmed: saved.groups.filter((group) => group.match).length,
  };
}

/**
 * Checks a saved queue read from disk and returns it in the shape the session expects. Anything
 * missing, of the wrong type or out of range is an error, so a damaged or foreign file is never
 * half applied. A file from a newer version of the app is refused with a message saying so.
 */
export function readSavedQueue(value: unknown): SavedQueue {
  const root = record(value, "The saved queue");
  if (root.version !== SAVED_QUEUE_VERSION)
    throw new Error(
      typeof root.version === "number" && root.version > SAVED_QUEUE_VERSION
        ? "The saved queue was written by a newer version of Organtic. Update the app to restore it."
        : "The saved queue is not in a format this version of Organtic reads.",
    );
  const savedAt = text(root.savedAt, "Its time");
  if (Number.isNaN(Date.parse(savedAt))) throw new Error("Its time could not be read.");
  const groups = list(root.groups, "Its groups").map(readGroup);
  const skipped = list(root.skipped, "Its set-aside files").map(readFile);
  const files = groups.reduce((total, group) => total + group.files.length, skipped.length);
  if (files > MAX_FILES) throw new Error("The saved queue holds more files than an import can.");
  const keys = new Set<string>();
  for (const group of groups) {
    if (keys.has(group.key)) throw new Error("The saved queue names a group twice.");
    keys.add(group.key);
  }
  return { version: SAVED_QUEUE_VERSION, savedAt, groups, skipped };
}

function readGroup(value: unknown): SavedGroup {
  const group = record(value, "A group");
  const kind = oneOf(group.kind, ["movie", "tv", "music"] as const, "A group's kind");
  const files = list(group.files, "A group's files").map(readFile);
  if (!files.length) throw new Error("A saved group has no files.");
  const saved: SavedGroup = {
    key: text(group.key, "A group's key"),
    kind,
    anime: flag(group.anime, "A group's anime setting"),
    parsedTitle: text(group.parsedTitle, "A group's title", true),
    query: text(group.query, "A group's search", true),
    year: year(group.year, "A group's year"),
    numbering: oneOf(group.numbering, ["tmdb", "tvdb"] as const, "A group's numbering"),
    files,
  };
  if (group.destination !== undefined) saved.destination = text(group.destination, "A group's folder");
  if (group.artist !== undefined)
    saved.artist = group.artist === null ? null : text(group.artist, "An album's artist");
  if (group.match !== undefined) {
    const match = record(group.match, "A group's match");
    const candidate = readCandidate(match.candidate);
    if (candidate.kind !== kind) throw new Error("A group's match is of another kind.");
    const ordering = match.ordering === null ? null : text(match.ordering, "A match's episode order");
    saved.match = {
      candidate,
      ordering,
      keepNumbers: ordering !== null && flag(match.keepNumbers, "A match's numbering"),
    };
  }
  return saved;
}

function readFile(value: unknown): SavedFile {
  const file = record(value, "A file");
  const size = file.size;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0)
    throw new Error("A file's size could not be read.");
  const saved: SavedFile = {
    path: text(file.path, "A file's path"),
    root: text(file.root, "A file's folder"),
    size,
  };
  if (file.excluded === true) saved.excluded = true;
  if (file.included === true) saved.included = true;
  if (file.numbers !== undefined) {
    const numbers = record(file.numbers, "A file's numbers");
    saved.numbers = {
      season: count(numbers.season, "A season", true),
      episode: count(numbers.episode, "An episode", true),
      episodeEnd: count(numbers.episodeEnd, "A last episode", true),
    };
  }
  if (file.track !== undefined) {
    const track = record(file.track, "A track's numbers");
    saved.track = {
      disc: count(track.disc, "A disc", true),
      track: count(track.track, "A track number", false) ?? 0,
    };
  }
  return saved;
}

/**
 * A saved match. Its ids go into the addresses the sources are asked at, so each is checked to
 * be a whole positive number, as an id a film or TV source sends is, or a UUID for a
 * MusicBrainz release; its links must be HTTPS, and are checked again against the source's own
 * hosts wherever they are used.
 */
function readCandidate(value: unknown): Candidate {
  const item = record(value, "A match");
  const provider = oneOf(item.provider, ["tmdb", "tvmaze", "kitsu", "musicbrainz"] as const, "A match's source");
  const kind = oneOf(item.kind, ["movie", "tv", "music"] as const, "A match's kind");
  if ((provider === "musicbrainz") !== (kind === "music")) throw new Error("A match's source could not be read.");
  const candidate: Candidate = {
    provider,
    kind,
    id: provider === "musicbrainz" ? uuid(item.id, "A match's id") : id(item.id, "A match's id"),
    title: text(item.title, "A match's title"),
    year: year(item.year, "A match's year"),
    overview: text(item.overview, "A match's overview", true),
  };
  for (const field of ["tvdbId", "tmdbId"] as const)
    if (item[field] !== undefined) candidate[field] = id(item[field], "A match's other id");
  if (item.tvdbSeason !== undefined)
    candidate.tvdbSeason = count(item.tvdbSeason, "A match's season", false) ?? 0;
  if (item.imdbId !== undefined) {
    const imdb = text(item.imdbId, "A match's IMDb id");
    if (!/^tt\d{1,12}$/.test(imdb)) throw new Error("A match's IMDb id could not be read.");
    candidate.imdbId = imdb;
  }
  if (item.language !== undefined) {
    const language = text(item.language, "A match's language");
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language))
      throw new Error("A match's language could not be read.");
    candidate.language = language;
  }
  if (item.album !== undefined) {
    const album = record(item.album, "A match's album");
    const trackCount = count(album.trackCount, "An album's track count", false) ?? 0;
    if (trackCount > 9999) throw new Error("An album's track count could not be read.");
    const date = album.date === null ? null : text(album.date, "An album's date");
    if (date !== null && !/^\d{4}(?:-\d{2}){0,2}$/.test(date)) throw new Error("An album's date could not be read.");
    candidate.album = {
      artist: text(album.artist, "An album's artist", true),
      format: text(album.format, "An album's format", true),
      country: album.country === null ? null : text(album.country, "An album's country"),
      trackCount,
      disambiguation: text(album.disambiguation, "An album's note", true),
      date,
    };
    if (album.releaseGroupId !== undefined)
      candidate.album.releaseGroupId = uuid(album.releaseGroupId, "An album's release group");
  }
  for (const field of ["sourceUrl", "posterUrl", "backdropUrl", "posterThumbUrl"] as const)
    if (item[field] !== undefined) {
      const address = text(item[field], "A match's link");
      if (!address.startsWith("https://")) throw new Error("A match's link could not be read.");
      candidate[field] = address;
    }
  return candidate;
}

type Fields = Record<string, unknown>;

function record(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${what} could not be read.`);
  return value as Fields;
}
function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_FILES) throw new Error(`${what} could not be read.`);
  return value;
}
function text(value: unknown, what: string, empty = false): string {
  if (typeof value !== "string" || value.length > MAX_TEXT || (!empty && !value))
    throw new Error(`${what} could not be read.`);
  return value;
}
function flag(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${what} could not be read.`);
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (!allowed.includes(value as T)) throw new Error(`${what} could not be read.`);
  return value as T;
}
function id(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new Error(`${what} could not be read.`);
  return value;
}
function uuid(value: unknown, what: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value))
    throw new Error(`${what} could not be read.`);
  return value;
}
function year(value: unknown, what: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 9999)
    throw new Error(`${what} could not be read.`);
  return value;
}
/** A whole number from 0, or null where `nullable`. Ranges a person may type are checked by the session. */
function count(value: unknown, what: string, nullable: boolean): number | null {
  if (value === null && nullable) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error(`${what} could not be read.`);
  return value;
}

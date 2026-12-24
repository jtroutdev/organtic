import type { Release, ReleaseTrack, TrackHints } from "./music.ts";

export type MediaKind = "movie" | "tv" | "music";
export type ProviderName = "tmdb" | "tvmaze" | "kitsu" | "musicbrainz";
/** The film and TV sources, asked through the shared client's JSON requests. */
export type VideoProvider = Exclude<ProviderName, "musicbrainz">;

export type SkipReason = "sample" | "trailer" | "extra";

export interface ParsedName {
  title: string;
  year: number | null;
  kind: MediaKind;
  /** Null with an episode set means the number is absolute (season-less), as in most anime releases. */
  season: number | null;
  episode: number | null;
  /** Last episode of a multi-episode file. */
  episodeEnd: number | null;
  /** The episode's name as the filename gives it, used when the numbers are missing or wrong. */
  episodeTitle: string | null;
  /** "2024-03-15" for a file named by the day it aired instead of by number. */
  airDate: string | null;
  releaseGroup: string | null;
  /** Set for files that are probably not main features. */
  skip: SkipReason | null;
}

export interface MediaFile {
  id: string;
  path: string;
  /** Folder the file was imported under; organised folders are created inside it. */
  root: string;
  name: string;
  size: number;
  parsed: ParsedName;
  /** For an audio file: what its tags and path say about the track. */
  track?: TrackHints;
}

/** What a music match adds: the release's artist and how it was issued. */
export interface AlbumInfo {
  artist: string;
  /** "CD", "2×CD", "Digital Media". */
  format: string;
  country: string | null;
  trackCount: number;
  disambiguation: string;
  date: string | null;
  /** The MusicBrainz release group, whose cover stands in when the release has none. */
  releaseGroupId?: string;
}

export interface Candidate {
  provider: ProviderName;
  kind: MediaKind;
  /** A whole positive number for film and TV sources; a MusicBrainz UUID for music. */
  id: number | string;
  title: string;
  year: number | null;
  overview: string;
  language?: string;
  sourceUrl?: string;
  /** IDs in other catalogues, when the provider knows them; used for folder ID tags. */
  tvdbId?: number;
  /** The TVDB season an anime entry corresponds to, when its provider maps it. */
  tvdbSeason?: number;
  /** The TMDB ID of a match that came from another provider, when a mapping is known. */
  tmdbId?: number;
  imdbId?: string;
  /** Artwork addresses on the provider's image host, when it has any. */
  posterUrl?: string;
  backdropUrl?: string;
  /** A small poster, when the provider has one whose address cannot be worked out from `posterUrl`. */
  posterThumbUrl?: string;
  /** Set on a music match. */
  album?: AlbumInfo;
}

/** What a provider returns for one season. */
export interface SeasonListing {
  episodes: Episode[];
  posterUrl?: string;
}

export interface Media extends Candidate {
  season?: number;
  episode?: number;
  /** Last episode of a multi-episode file. */
  episodeEnd?: number;
  episodeTitle?: string;
  episodeId?: number;
  aired?: string;
  /** Poster of the episode's season, when the provider has one. */
  seasonPosterUrl?: string;
  /** Each episode of a file that holds more than one, in order, for its NFO. */
  parts?: EpisodePart[];
  /** A music file's release and the track of it the file is. */
  release?: Release;
  track?: ReleaseTrack;
}

/** One episode of a multi-episode file. */
export interface EpisodePart {
  episode: number;
  title: string;
  overview?: string;
  aired?: string;
  id?: number;
}

/** Enough of a match to format a name; the rest is optional detail. */
export type MediaLike = Pick<Media, "title" | "kind"> & Partial<Media>;

export interface Fingerprint {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}

export interface MoveOperation {
  type: "move";
  source: string;
  target: string;
  fingerprint: Fingerprint;
}

export interface WriteOperation {
  type: "write";
  target: string;
  content: string;
}

export interface MkdirOperation {
  type: "mkdir";
  target: string;
}

/** Removes a source folder the batch has emptied; skipped if anything is still inside. */
export interface RmdirOperation {
  type: "rmdir";
  target: string;
}

/**
 * Renames an imported folder that is itself one title's folder. It runs after everything
 * else in the batch, so every other path in the plan stays valid while the batch is applied.
 */
export interface RenameOperation {
  type: "rename";
  source: string;
  target: string;
}

/** Fetches a poster or backdrop into a title's folder; a failed download is skipped, not fatal. */
export interface DownloadOperation {
  type: "download";
  url: string;
  target: string;
}

/**
 * Writes a track's album tags into the file in place: each range is overwritten with bytes of
 * the same length, and the file never grows, shrinks or is replaced. `target` is where the file
 * is by then, after its move; `fingerprint` is the file as previewed. The bytes are base64.
 */
export interface TagOperation {
  type: "tag";
  target: string;
  fingerprint: Fingerprint;
  ranges: { at: number; before: string; after: string; shift?: Shift }[];
}

/**
 * Long stretches of a range that the edit moves and does not change, a cover above all. They are
 * recorded by where they go: the range's `before` and `after` then hold only the bytes outside
 * them, in order, and either side of the range can be worked out from the other.
 */
export interface Shift {
  /** The bytes the range covers in the file. */
  length: number;
  /** In order, with places counted from the start of the range. */
  runs: { from: number; to: number; length: number }[];
  /** SHA-256 of the whole range before and after the edit, in hex. */
  sums: { before: string; after: string };
}

export type Operation =
  | MkdirOperation
  | MoveOperation
  | WriteOperation
  | RmdirOperation
  | RenameOperation
  | DownloadOperation
  | TagOperation;

export interface NamingTemplates {
  movie: string;
  episode: string;
  /**
   * An episode from a file named by its air date, where the layout names it by date again.
   * Without one, such an episode is named by `episode` like any other.
   */
  dated?: string;
  /** A music track. Without one, `MUSIC_TEMPLATE`. */
  music?: string;
}

export interface PlanOptions {
  /** Defaults to the Plex layout. */
  templates?: NamingTemplates;
  /** Create the template's folders inside each file's import root. When false, files are renamed in place. */
  organize?: boolean;
  subtitles?: boolean;
  /** Move NFO files and artwork that belong to a video or its folder. Defaults to true. */
  sidecars?: boolean;
  nfo?: boolean;
  /** Remove source folders that organising leaves empty. Defaults to true. */
  removeEmpty?: boolean;
  /** Download a poster and backdrop into each title's folder. Needs `organize`. */
  artwork?: boolean;
  /** Write each album track's tags into the file, in place, for FLAC and MP3. */
  tags?: boolean;
  /** With `tags`, write Ogg Vorbis, Opus and M4A files' tags too. */
  tagsOtherFormats?: boolean;
}

export interface MediaGroup {
  key: string;
  kind: MediaKind;
  title: string;
  year: number | null;
  fileIds: string[];
}

export interface RankedCandidate {
  candidate: Candidate;
  /** 0 to 1; how well the candidate fits the parsed title and year. */
  score: number;
  /** The score in words. */
  fit: string;
}

export interface Episode {
  season: number;
  number: number;
  title: string;
  id: number;
  aired?: string;
  overview: string;
}

export interface EpisodeRequest {
  /** Null when the episode number is absolute. */
  season: number | null;
  episode: number;
  episodeEnd?: number | null;
  /** Find the episode by the day it aired; `season` and `episode` are then ignored. */
  airDate?: string | null;
  /** The episode's name as the filename gives it; a fallback when the numbers find nothing. */
  title?: string | null;
  /** Find the episode by `title` alone; `season` and `episode` are then ignored. */
  byTitle?: boolean;
}

export type ResolveResult = { media: Media } | { error: string };

export interface Selection {
  file: MediaFile;
  media: MediaLike;
  /**
   * The folder the file was added from, when `file.root` has been pointed at a different
   * destination. Emptied folders are only ever removed strictly inside it.
   */
  sourceRoot?: string;
}

export interface PlanIssue {
  source?: string;
  target?: string;
  message: string;
}

export interface Plan {
  id: string;
  createdAt: string;
  /** One entry per selected file; `changes` lists everything planned for it (video, subtitles, metadata). */
  previews: {
    source: string;
    target: string;
    title: string;
    /** `note` explains a name the file did not get from its match alone, such as a version label. */
    /** `tags` is a track's tags: true when they are written, false with a `note` when left alone. */
    changes: { source: string | null; target: string; artwork?: boolean; tags?: boolean; note?: string }[];
  }[];
  /** The same problems as `errors`, tied to the file or destination they concern. */
  issues: PlanIssue[];
  sourceChecks: { source: string; fingerprint: Fingerprint }[];
  operations: Operation[];
  errors: string[];
}

export type JournalEvent =
  /** `version` is the journal format; a record without one is version 1. */
  | { type: "plan"; version?: number; plan: Plan }
  | { type: "intent"; index: number }
  /**
   * `mtimeMs` is a track's time once its tags were put back, for an undo that stops before its
   * move and is run again; `message` says why undo left its tags as the batch wrote them.
   */
  | { type: "undo-done"; index: number; mtimeMs?: number; message?: string }
  /** `size` is recorded for downloads, so undo only removes a file it still recognises. */
  /**
   * `size` and `mtimeMs` are recorded for a downloaded image, so undo removes the file this
   * batch wrote and not something that replaced it. Records from before that carry no time.
   * `names` is how many names a moved track has at its new place, where its tags are written
   * after; undo leaves the tags of one that has gained another.
   */
  | { type: "done"; index: number; size?: number; mtimeMs?: number; names?: number }
  | { type: "skipped"; index: number; message: string }
  | { type: "complete" | "undone" }
  /**
   * `started` is the last operation begun, when known: operations are announced in runs, so
   * any announced after it never began. Records without it come from before that change.
   */
  | { type: "failed"; message: string; started?: number };

/** How far the running batch, or the running undo, has got. */
/**
 * Files being read into the queue: how many videos and tracks were found so far, of how many for
 * a restored queue.
 */
export interface Reading {
  files: number;
  total?: number;
  /** In the last report of an import: how many of them the queue did not hold already. */
  added?: number;
  /** With `added`: how many items could not be read, which Matching lists. */
  unread?: number;
}

export interface BatchProgress {
  kind: "apply" | "undo";
  /** Operations finished, of `total`. */
  done: number;
  total: number;
}

export type BatchStatus = "complete" | "interrupted" | "undone" | "damaged";

/** `skipped` is artwork or a folder name the batch went on without; `pending` was never started. */
export type ChangeOutcome = "done" | "failed" | "skipped" | "pending";

/** One operation of a batch, as History shows it. */
export interface BatchChange {
  type: Operation["type"];
  source?: string;
  target: string;
  outcome: ChangeOutcome;
  /** Why a change failed or was skipped. */
  message?: string;
}

/** A batch as History lists it. Its changes are loaded on their own, when it is selected. */
export interface BatchSummary {
  id: string;
  createdAt: string;
  count: number;
  status: BatchStatus;
  /** Why an interrupted batch stopped. */
  stopped?: string;
  /** How many changes ended each way; outcomes with none are left out. */
  outcomes: Partial<Record<ChangeOutcome, number>>;
  /** The folder every change happened in, or "" when they share only the disk root. */
  root: string;
}

export interface ScanResult {
  files: MediaFile[];
  /** Files, folders and links the import could not or would not read, each with why. */
  unread: { path: string; reason: string }[];
}

// ---- Queue, preview and settings as the interface sees them ----

export type GroupStatus =
  | "matching"
  | "suggested"
  | "review"
  | "unmatched"
  | "confirmed";

export interface QueueCandidate extends Candidate {
  fit: string;
  /** Not a close fit to the filename. */
  weak: boolean;
}

export interface QueueFile {
  id: string;
  /** Path relative to the folder it was imported from. */
  source: string;
  /** Where the file is on disk. */
  path: string;
  /** "S01E02-E03", "#12 as S01E12" for absolute numbers, "film", or a track's "03" or "2-03". */
  label: string;
  /** New path relative to the destination, when one can be worked out. */
  target: string | null;
  issue: string | null;
  excluded: boolean;
  /** The numbers read from the filename, or as corrected by hand. */
  numbers: EpisodeNumbers;
  /**
   * A track's disc and track number: of the release track it is placed on, otherwise as its
   * tags and name say or as corrected by hand. Null for a video, or a track with no number.
   */
  track: TrackNumbers | null;
}

/** A track's place on an album, as given by hand. */
export interface TrackNumbers {
  /** Null when the album has one disc, or the disc is not known. */
  disc: number | null;
  track: number;
}

export interface EpisodeNumbers {
  /** Null when the episode number is absolute. */
  season: number | null;
  episode: number | null;
  /** Last episode of a multi-episode file. */
  episodeEnd: number | null;
}

export interface QueueGroup {
  key: string;
  kind: MediaKind;
  /** Searched as anime, which adds Kitsu to the sources. */
  anime: boolean;
  parsedTitle: string;
  status: GroupStatus;
  reason: string;
  candidates: QueueCandidate[];
  chosen: number | null;
  query: string;
  files: QueueFile[];
  /** Other ways the chosen show's episodes are numbered, e.g. DVD order; empty if none. */
  orderings: EpisodeOrdering[];
  /** The ordering the files' numbers are read in; null for the usual aired order. */
  ordering: string | null;
  /** Keep the files' own numbers in the new names instead of converting to aired order. */
  keepNumbers: boolean;
  /** For anime matched on Kitsu: whose seasons and episode numbers the new names use. */
  numbering: Catalogue;
  /** Whether that choice applies to this group's current match. */
  numberingChoice: boolean;
  /** Where this group's organised folders are created. */
  destination: string;
  /** A folder other than the one its files were added from was chosen for it. */
  destinationChanged: boolean;
  /** An album's chosen release, track by track, with the file placed on each; absent otherwise. */
  tracks?: QueueTrack[];
}

/** One track of an album's chosen release, as Matching compares it with the files. */
export interface QueueTrack {
  /** "03", or "1-03" on an album of more than one disc, as the files are labelled. */
  label: string;
  title: string;
  /** Its length in milliseconds, when MusicBrainz knows it. */
  lengthMs: number | null;
  /** The file placed on this track, or null when none of the group's files is. */
  fileId: string | null;
}

export type Catalogue = "tmdb" | "tvdb";

export interface EpisodeOrdering {
  id: string;
  name: string;
}

export interface OrderingChoice {
  id: string;
  keepNumbers: boolean;
}

export interface QueueState {
  groups: QueueGroup[];
  skipped: { id: string; source: string; reason: SkipReason }[];
  /** What the last import could not read. */
  unread: ScanResult["unread"];
  /**
   * Progress of the lookups started by adding files; null when none are running. `waiting`
   * names a source that is making every request to it wait, after it said it was busy, and
   * when that wait ends in milliseconds since 1970; null when nothing is waiting.
   */
  lookups: { done: number; total: number; waiting: { source: string; until: number } | null } | null;
}

/**
 * What changed in the queue since the last update. Groups are described in full; `order` is
 * every group's key in queue order and comes only when a group was added or removed; the lists
 * come only when they changed. Applied to a `QueueState` by `applyQueueUpdate`.
 */
export interface QueueUpdate {
  groups: QueueGroup[];
  order?: string[];
  skipped?: QueueState["skipped"];
  unread?: QueueState["unread"];
  lookups: QueueState["lookups"];
}

export interface PreviewItem {
  fileId: string;
  /** "tags" is a track's tags written in place, or left alone with a `note` saying why. */
  kind: "video" | "audio" | "subtitle" | "metadata" | "artwork" | "tags";
  /** New path relative to its group's destination. */
  to: string;
  from: string | null;
  problem: string | null;
  /** Why the name differs from the plain one, for a copy named as another version. */
  note: string | null;
  /**
   * Where the change falls in the batch: the index of the operation that makes it. A batch
   * reporting more than `step` operations done has made it. Null when nothing would make it.
   */
  step: number | null;
}

export interface PreviewGroup {
  key: string;
  kind: MediaKind;
  title: string;
  year: number | null;
  items: PreviewItem[];
  /** Files of this group that will not be touched. */
  left: string[];
  problems: string[];
  /** The folder the group's new paths are inside. */
  destination: string;
}

export interface PreviewState {
  id: string;
  groups: PreviewGroup[];
  /** Folders that will be created, relative to the destination of the group they are for. */
  newFolders: string[];
  /** Source folders the batch empties and will remove. */
  removedFolders: string[];
  /** Imported folders that will be renamed to their title's name; `to` is as it appears in `newFolders` and items. */
  renamedFolders: { from: string; to: string }[];
  counts: {
    videos: number;
    audio: number;
    subtitles: number;
    metadata: number;
    artwork: number;
    /** Tracks whose tags are written, and tracks whose tags are left as they are. */
    tags: number;
    untagged: number;
    folders: number;
    removed: number;
    renamed: number;
    left: number;
    operations: number;
  };
  /** Problems not tied to one group. */
  errors: string[];
  blocked: boolean;
}

export type NamingPreset = "plex" | "jellyfin" | "custom";

export interface AppSettings {
  preset: NamingPreset;
  templates: NamingTemplates;
  organize: boolean;
  subtitles: boolean;
  nfo: boolean;
  /** Move existing NFO files and artwork along with the videos they belong to. */
  sidecars: boolean;
  /** Remove source folders that organising leaves empty. */
  removeEmpty: boolean;
  /** Download a poster and backdrop into each title's folder. */
  artwork: boolean;
  /** Write album tags into FLAC and MP3 files, in place. */
  tags: boolean;
  /** With `tags`, write Ogg Vorbis, Opus and M4A files' tags too; off until asked for. */
  tagsOtherFormats: boolean;
  /** Language for titles, e.g. "en-US". */
  language: string;
  /** Set samples, trailers and extras aside on import. */
  skipExtras: boolean;
  /** Look up matches as soon as files are added. */
  autoMatch: boolean;
  /** For anime releases, search again under the English title Kitsu lists when the lookup is unsure. */
  animeTitles: boolean;
  /** Place Kitsu matches in their TMDB or TVDB season using a downloaded community list. */
  animeSeasons: boolean;
  /** The interface's size in percent, one of `ZOOM_STEPS`; 100 draws it at the size it was designed at. */
  zoom: number;
}

export interface SourcesState {
  /** "saved" in the OS keychain, "session" in memory until quit, or "none". */
  tmdb: "saved" | "session" | "none";
  /** The optional TVDB key, held the same way. */
  tvdb: "saved" | "session" | "none";
  /** Whether this system offers a keychain to save the token in. */
  canSave: boolean;
}

export interface SearchRequest {
  query: string;
  /** "anime" keeps the group's film or TV kind and adds Kitsu to the sources searched. */
  kind: MediaKind | "anime";
}

/**
 * Answers a source gave, kept between runs. `get` gives back what `set` kept under the same
 * key, if it is younger than `maxAge`, which may depend on the answer itself; anything that
 * cannot be read is no answer. Neither ever
 * throws: losing a kept answer costs one request, and a lookup must never fail for it.
 */
export interface AnswerStore {
  get(key: string, maxAge: number | ((data: unknown) => number)): Promise<unknown>;
  set(key: string, data: unknown): Promise<void>;
}

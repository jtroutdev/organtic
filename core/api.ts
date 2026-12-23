import type {
  AppSettings,
  BatchChange,
  BatchSummary,
  Catalogue,
  EpisodeNumbers,
  PreviewState,
  QueueState,
  QueueUpdate,
  BatchProgress,
  Reading,
  SearchRequest,
  SourcesState,
  TrackNumbers,
} from "./types.ts";
import type { BatchResult } from "./batch.ts";
import type { RestoreReport, SavedQueueSummary } from "./savedQueue.ts";

export type ReferenceKey =
  | "tmdb"
  | "token"
  | "tvmaze"
  | "license"
  | "tvdb"
  | "tvdbHome"
  | "kitsu"
  | "musicbrainz"
  | "coverArt";

/**
 * Everything the interface can ask of the app. The desktop build implements it over IPC;
 * the browser preview implements it with example data. Queue changes arrive through
 * `onQueue` as updates to apply to the queue `load` gave, with `applyQueueUpdate`, including
 * ones that finish after the call that started them returns.
 */
/** What Settings shows under About. */
export type AboutState = {
  version: string;
  /** Where problems are written, with the home folder as `~`; null where there is no log. */
  logFile: string | null;
};

export interface MediaApi {
  /** False in the browser preview, where nothing touches real files. */
  readonly desktop: boolean;
  load(): Promise<{
    queue: QueueState;
    settings: AppSettings;
    sources: SourcesState;
    about: AboutState;
    /** Something the person should know from start-up, such as saved settings that could not be read. */
    notice?: string;
    /** The queue the last run saved, while it can still be restored; null when there is none. */
    saved: SavedQueueSummary | null;
  }>;
  /**
   * Brings back the queue the last run saved: its files found again, its groups, and the
   * choices made in them. Confirmed groups are looked up again with their match.
   */
  restoreQueue(): Promise<RestoreReport>;
  onQueue(listener: (update: QueueUpdate) => void): void;
  /**
   * Settings changed outside the window's own requests: the interface's size, from its keys or
   * the scroll wheel. The browser preview never calls it; the browser's own zoom does that job.
   */
  onSettings(listener: (settings: AppSettings) => void): void;
  /** How far a running batch or undo has got, a few times a second while it runs. */
  onProgress(listener: (progress: BatchProgress) => void): void;
  /**
   * How far adding or restoring files has got, a few times a second from when the system's picker
   * closes. An import ends with a report that has `added`; one that was stopped or failed, and a
   * restore, end with null. Looking up what was added goes on after that.
   */
  onReading(listener: (reading: Reading | null) => void): void;
  /**
   * Stops the running batch or undo once the operation in hand is finished. What was done is
   * recorded, and History can put it back. While files are being added it stops reading them
   * instead, and none are added; a restore is not stopped.
   */
  stop(): Promise<void>;
  addFiles(): Promise<void>;
  addFolder(): Promise<void>;
  /** Files or folders dropped onto the window. */
  addDropped(files: File[]): Promise<void>;
  search(key: string, request: SearchRequest): Promise<void>;
  choose(key: string, index: number): Promise<void>;
  confirm(key: string): Promise<void>;
  confirmSuggested(): Promise<void>;
  cancelLookups(): Promise<void>;
  /** Takes groups out of the queue; a list of keys is removed as one change. */
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  include(fileId: string): Promise<void>;
  /**
   * Leaves a file out of the batch or takes it back. This, `setEpisode` and `setTrack` resolve
   * only once the update carrying their change has reached `onQueue`, so whoever awaits one
   * reads the queue as the change left it.
   */
  exclude(fileId: string, excluded: boolean): Promise<void>;
  setEpisode(fileId: string, numbers: EpisodeNumbers): Promise<void>;
  /** Corrects a track's disc and track number and places its album's files again. */
  setTrack(fileId: string, numbers: TrackNumbers): Promise<void>;
  /** For anime matched on Kitsu: whose seasons and episode numbers the new names use. */
  setNumbering(key: string, numbering: Catalogue): Promise<void>;
  /** Sets the order a group's file numbers are read in; null is the usual aired order. */
  setOrdering(key: string, id: string | null, keepNumbers: boolean): Promise<void>;
  /** Moves files to another group, or to a new one when `targetKey` is null; resolves to that group's key. */
  moveFiles(fileIds: string[], targetKey: string | null): Promise<string>;
  /** Asks for the folder one group is organised inside. */
  chooseDestination(key: string): Promise<void>;
  /** Puts a group back in the folder its files were added from. */
  resetDestination(key: string): Promise<void>;
  preview(): Promise<PreviewState>;
  /** Applies the plan shown. Throws only when nothing was changed. */
  apply(planId: string): Promise<BatchResult>;
  /** Every batch, newest first, without its changes. */
  history(): Promise<BatchSummary[]>;
  /** What became of each change of one batch. */
  batch(batchId: string): Promise<BatchChange[]>;
  undo(batchId: string): Promise<object>;
  /** Removes a finished or undone batch from History; it can no longer be undone. The page asks first. */
  removeBatch(batchId: string): Promise<object>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
  /** An empty token removes the stored one. */
  setToken(token: string): Promise<SourcesState>;
  /**
   * An empty key removes the stored one. A key TVDB turns down is not kept, and the reason comes
   * back in `refused`; a failure that says nothing about the key rejects instead.
   */
  setTvdbKey(key: string, pin: string): Promise<{ sources: SourcesState; refused?: string }>;
  openReference(key: ReferenceKey): Promise<void>;
  /** Shows the log file in the system's file manager. */
  showLog(): Promise<void>;
  /** Opens a match's page on its source's site; any other address is refused. */
  openSourcePage(address: string): Promise<void>;
}

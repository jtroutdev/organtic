import { giveWay } from "./giveWay.ts";
import { groupFiles, rankCandidates } from "./group.ts";
import { assignTracks, groupAlbums, rankReleases, trackNumberErrors } from "./music.ts";
import type { BatchResult } from "./batch.ts";
import type { Release, ReleaseCandidate, TrackFile } from "./music.ts";
import { coverArtOf } from "./musicbrainz.ts";
import { nameOf } from "./naming.ts";
// Paths are handled as text so this module needs nothing from Node.
import { episodeNumberErrors } from "./parse.ts";
import { isInside, parentOf, relativeTo, separatorOf } from "./paths.ts";
import type { Providers } from "./providers.ts";
import type { RestoreReport, SavedFile, SavedGroup, SavedQueue } from "./savedQueue.ts";
import type {
  AppSettings,
  Candidate,
  Catalogue,
  EpisodeNumbers,
  EpisodeOrdering,
  MediaFile,
  MediaKind,
  Plan,
  PlanOptions,
  PreviewGroup,
  PreviewItem,
  PreviewState,
  ProviderName,
  QueueCandidate,
  QueueFile,
  QueueGroup,
  QueueTrack,
  QueueState,
  QueueUpdate,
  TrackNumbers,
  ResolveResult,
  ScanResult,
  SearchRequest,
  Selection,
} from "./types.ts";

/** The filesystem half of the engine, injected so the queue logic runs anywhere. */
export interface Planner {
  createPlan(selections: Selection[], options: PlanOptions): Promise<Plan>;
  /**
   * Stops between operations when `signal` is aborted; reports each operation finished. Throws
   * only when nothing was changed.
   */
  applyPlan(
    plan: Plan,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
  ): Promise<BatchResult>;
}

interface Group {
  key: string;
  kind: MediaKind;
  anime: boolean;
  parsedTitle: string;
  year: number | null;
  fileIds: string[];
  status: QueueGroup["status"];
  reason: string;
  candidates: QueueCandidate[];
  chosen: number | null;
  query: string;
  results: Map<string, ResolveResult>;
  orderings: EpisodeOrdering[];
  ordering: string | null;
  keepNumbers: boolean;
  numbering: Catalogue;
  /** The other title an anime was found under, when Kitsu supplied it. */
  via?: string;
  /** The title and year searched when the name's leading number was read as its year. */
  yearFirst?: { title: string; year: number };
  /** Says which sources could not be searched, when some could. */
  missed?: string;
  /** The lookup this group is waiting for; its status is "matching" exactly while it has one. */
  work: Work | null;
  /** The status to return to if a queued lookup is cancelled. */
  before?: QueueGroup["status"];
  /** Where this group's folders are created, when not where its files were added from. */
  destination?: string;
  /** An album's artist, searched with its name. */
  artist?: string | null;
  /** The MusicBrainz release an album's files were already tagged with, when they agree. */
  releaseId?: string | null;
  /** The release an album's files were last placed on, kept even when none of them fit it. */
  release?: Release | null;
}

/**
 * One lookup of a group, from when it is asked for until the group has its result. A newer one
 * takes its place on the group, and then whatever the older one brings back is not used.
 */
interface Work {
  /** Asked for by the person: it does not wait in line, is not counted, and Stop leaves it be. */
  byHand: boolean;
  /** Ask TVmaze even when TMDB is sure, as a search the person typed does. */
  everySource: boolean;
  /** The status the group ends on. Null while its match is still being looked for. */
  lands: QueueGroup["status"] | null;
  /** False while it waits in line. */
  started: boolean;
  /** Resolves when it is over, whether or not its result was used. It never rejects. */
  done: Promise<void>;
}

/** One batch of queued lookups; cancelling replaces it so late finishers are not counted. */
interface LookupRun {
  done: number;
  total: number;
}
interface LookupJob {
  group: Group;
  work: Work;
  run: LookupRun;
  finish: () => void;
}
const newRun = (): LookupRun => ({ done: 0, total: 0 });

const SOURCES: Record<ProviderName, string> = {
  tmdb: "TMDB",
  tvmaze: "TVmaze",
  kitsu: "Kitsu",
  musicbrainz: "MusicBrainz",
};
const SUBTITLE = /\.(srt|ass|ssa|vtt|sub|idx)$/i;
const PICTURE = /\.(jpe?g|png|webp|tbn)$/i;
const AUDIO = /\.(flac|mp3|m4a|ogg|oga|opus)$/i;

/** A MusicBrainz release as a queue candidate: its album, artist, issue and fit. */
function albumCandidate(release: ReleaseCandidate, fit: string, weak: boolean): QueueCandidate {
  const facts = [
    release.artist,
    release.format,
    release.country,
    `${release.trackCount} track${release.trackCount === 1 ? "" : "s"}`,
    release.disambiguation,
  ].filter(Boolean);
  return {
    provider: "musicbrainz",
    kind: "music",
    id: release.id,
    title: release.title,
    year: release.year,
    overview: facts.join(" · "),
    sourceUrl: release.sourceUrl,
    ...coverArtOf(release),
    album: {
      artist: release.artist,
      format: release.format,
      country: release.country,
      trackCount: release.trackCount,
      disambiguation: release.disambiguation,
      date: release.date,
      ...(release.releaseGroupId ? { releaseGroupId: release.releaseGroupId } : {}),
    },
    fit,
    weak,
  };
}
/** A saved or queued music candidate as the release ranking reads it. */
const releaseOf = (candidate: Candidate): ReleaseCandidate => ({
  id: String(candidate.id),
  title: candidate.title,
  artist: candidate.album?.artist ?? "",
  year: candidate.year,
  date: candidate.album?.date ?? null,
  country: candidate.album?.country ?? null,
  format: candidate.album?.format ?? "",
  trackCount: candidate.album?.trackCount ?? 0,
  disambiguation: candidate.album?.disambiguation ?? "",
  sourceUrl: candidate.sourceUrl ?? "",
  ...(candidate.album?.releaseGroupId ? { releaseGroupId: candidate.album.releaseGroupId } : {}),
});
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const two = (value: number) => String(value).padStart(2, "0");
const extensionOf = (value: string) =>
  (/\.[^.\\/]+$/.exec(value)?.[0] ?? "").toLowerCase();

/**
 * The queue behind the interface: imported files grouped by show or film, the match
 * suggested or chosen for each group, and the plan built from the confirmed ones.
 * Changes are reported through `onUpdate` as what changed, a run of them at a time.
 */
export class Session {
  private files = new Map<string, MediaFile>();
  private excluded = new Set<string>();
  /** Numbers corrected by hand, by file, so they are saved with the queue's other choices. */
  private edited = new Map<string, EpisodeNumbers>();
  /** A track's disc and track number corrected by hand, by file, saved likewise. */
  private editedTracks = new Map<string, TrackNumbers>();
  /** Files set aside as samples or extras that were moved into the queue by hand. */
  private included = new Set<string>();
  private unread: QueueState["unread"] = [];
  private groups = new Map<string, Group>();
  /**
   * Which group holds each file. Every change to a group's `fileIds` keeps this in step,
   * so a file's group is found without scanning the queue.
   */
  private ownerOf = new Map<string, string>();
  private plan: { plan: Plan; fileIds: string[]; groups: Set<string> } | null = null;
  private manualGroups = 0;
  private run = newRun();
  /** A source making every request to it wait, and when that ends; null when none is. */
  private sourceWait: { source: string; until: number } | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | undefined;
  private waiting: LookupJob[] = [];
  private active = new Set<LookupJob>();
  /** The next lookups are about to start, once other work has had a turn. */
  private pausing = false;
  private providers: Providers;
  private planner: Planner;
  private settings: AppSettings;
  private onUpdate: (update: QueueUpdate) => void;
  private defer: (flush: () => void) => void;
  /** Each group's description, kept until the group or the settings change. */
  private described = new Map<string, QueueGroup>();
  /** Groups changed since the last update. */
  private dirty = new Set<string>();
  /** The skipped and unread lists may have changed since the last update. */
  private listsChanged = true;
  /** The group order the last update gave. */
  private sentOrder: string[] = [];
  private flushPending = false;
  /** Callers waiting for the update that carries their change; see `sent`. */
  private awaitingSend: (() => void)[] = [];
  /** How many files are described before other work is let in. */
  private describeEvery: number;

  constructor(options: {
    providers: Providers;
    planner: Planner;
    settings: AppSettings;
    onUpdate?: (update: QueueUpdate) => void;
    /**
     * When the update for a run of changes is sent. Changes made before it runs go out
     * together. Defaults to the next microtask; the desktop app waits about a frame.
     */
    defer?: (flush: () => void) => void;
    /**
     * How many files an update describes before it lets other work run, so a change to every
     * group of a large library does not hold up the process. Default 2,000.
     */
    describeEvery?: number;
  }) {
    this.providers = options.providers;
    this.planner = options.planner;
    this.settings = options.settings;
    this.onUpdate = options.onUpdate ?? (() => {});
    this.defer = options.defer ?? queueMicrotask;
    this.describeEvery = options.describeEvery ?? 2000;
    this.providers.onWait?.((source, ms) => this.waitingFor(source, ms));
  }

  // ---- Reading ----

  state(): QueueState {
    return {
      groups: [...this.groups.values()].map((group) => this.cached(group)),
      skipped: this.skipped(),
      unread: this.unread,
      lookups: this.lookups(),
    };
  }

  private skipped(): QueueState["skipped"] {
    return [...this.files.values()]
      .filter((file) => file.parsed.skip)
      .map((file) => ({
        id: file.id,
        source: relativeTo(file.path, file.root),
        reason: file.parsed.skip!,
      }));
  }

  private lookups(): QueueState["lookups"] {
    return this.run.total ? { done: this.run.done, total: this.run.total, waiting: this.sourceWait } : null;
  }

  /**
   * A source has made every request to it wait. Lookups say so until the wait ends, so a long
   * one does not look like the app has stopped.
   */
  private waitingFor(source: string, ms: number) {
    clearTimeout(this.waitTimer);
    const wait = { source, until: Date.now() + ms };
    this.sourceWait = wait;
    this.waitTimer = setTimeout(() => {
      if (this.sourceWait !== wait) return;
      this.sourceWait = null;
      if (this.run.total) this.send();
    }, ms);
    // A wait still to run out never keeps the process alive.
    (this.waitTimer as { unref?: () => void }).unref?.();
    if (this.run.total) this.send();
  }

  private cached(group: Group): QueueGroup {
    let described = this.described.get(group.key);
    if (!described || this.dirty.has(group.key)) {
      described = this.describe(group);
      this.described.set(group.key, described);
    }
    return described;
  }

  /** Where a group's folders are created, as shown to the user. */
  private destinationOf(group: Group) {
    const roots = new Set(group.fileIds.map((id) => this.files.get(id)!.root));
    return (
      group.destination ??
      (roots.size === 1 ? [...roots][0]! : "The folder each file was added from")
    );
  }

  private mediaOf(group: Group, fileId: string) {
    const result = group.results.get(fileId);
    return result && "media" in result ? result.media : null;
  }

  private describeFile(group: Group, file: MediaFile): QueueFile {
    const result = group.results.get(file.id);
    const media = this.mediaOf(group, file.id);
    const { parsed } = file;
    let label = "film",
      target: string | null = null,
      issue = result && "error" in result ? result.error : null;
    let trackNumbers: TrackNumbers | null = null;
    if (group.kind === "music") {
      const track = media?.track;
      const disc = track ? (media.release!.discCount > 1 ? track.disc : null) : file.track?.disc ?? null;
      const number = track?.position ?? file.track?.track ?? null;
      label = number === null ? "no number" : `${disc === null ? "" : `${disc}-`}${two(number)}`;
      trackNumbers = number === null ? null : { disc, track: number };
    } else if (group.kind === "tv") {
      const season = media?.season ?? parsed.season,
        episode = media?.episode ?? parsed.episode,
        end = media?.episodeEnd ?? parsed.episodeEnd;
      const code =
        episode === null
          ? ""
          : `${season === null ? "" : `S${two(season)}`}E${two(episode)}${end ? `-E${two(end)}` : ""}`;
      label =
        parsed.episode === null && parsed.airDate
          ? `${parsed.airDate}${code ? ` as ${code}` : ""}`
          : parsed.episode === null && parsed.episodeTitle && code
          ? `“${parsed.episodeTitle}” as ${code}`
          : episode === null
          ? "no number"
          : `${parsed.season === null && media ? `#${parsed.episode} as ` : ""}${season === null ? "" : `S${two(season)}`}E${two(episode)}${end ? `-E${two(end)}` : ""}`;
    }
    if (media) {
      try {
        const { templates, organize } = this.settings;
        const segments = nameOf(templates, media, parsed);
        const source = relativeTo(file.path, file.root);
        const folder = organize ? segments.slice(0, -1) : [parentOf(source)];
        target =
          [...folder, segments.at(-1)].filter(Boolean).join("/") +
          extensionOf(file.name);
      } catch (error) {
        issue = messageOf(error);
      }
    }
    return {
      id: file.id,
      source: relativeTo(file.path, file.root),
      path: file.path,
      label,
      target,
      issue,
      excluded: this.excluded.has(file.id),
      numbers: {
        season: parsed.season,
        episode: parsed.episode,
        episodeEnd: parsed.episodeEnd,
      },
      track: trackNumbers,
    };
  }

  private describe(group: Group): QueueGroup {
    return {
      key: group.key,
      kind: group.kind,
      anime: group.anime,
      parsedTitle: group.parsedTitle,
      status: group.status,
      reason: group.reason,
      candidates: group.candidates,
      chosen: group.chosen,
      query: group.query,
      orderings: group.orderings,
      ordering: group.ordering,
      keepNumbers: group.keepNumbers,
      numbering: group.numbering,
      numberingChoice:
        group.kind === "tv" &&
        this.settings.animeSeasons &&
        group.candidates[group.chosen ?? -1]?.provider === "kitsu",
      files: group.fileIds.map((id) =>
        this.describeFile(group, this.files.get(id)!),
      ),
      destination: this.destinationOf(group),
      destinationChanged: group.destination !== undefined,
      ...(group.kind === "music" && group.release ? { tracks: this.tracksOf(group, group.release) } : {}),
    };
  }

  /** The release's tracks in order, each with the file placed on it, if any. */
  private tracksOf(group: Group, release: Release): QueueTrack[] {
    const placed = new Map<string, string>();
    for (const id of group.fileIds) {
      const track = this.mediaOf(group, id)?.track;
      if (track) placed.set(track.id, id);
    }
    const discs = release.discCount > 1;
    return release.tracks.map((track) => ({
      label: `${discs ? `${track.disc}-` : ""}${two(track.position)}`,
      title: track.title,
      lengthMs: track.lengthMs,
      fileId: placed.get(track.id) ?? null,
    }));
  }

  /**
   * Records that these groups changed and sends an update soon. Every change to a group's
   * fields, files or results must name the group here, or the window keeps showing its old
   * description. The previewed plan is dropped, unless none of them is or will be part of it:
   * a lookup elsewhere in the queue changes nothing that Preview shows.
   */
  private changed(...groups: Group[]) {
    if (!groups.length || groups.some((group) => group.status === "confirmed" || this.plan?.groups.has(group.key)))
      this.plan = null;
    for (const group of groups) this.dirty.add(group.key);
    this.send();
  }

  /** For changes that reach every group: the settings, the files' paths, or clearing. */
  private changedAll() {
    this.plan = null;
    this.described.clear();
    this.listsChanged = true;
    this.changed(...this.groups.values());
  }

  /** Sends an update soon; changes made before then go in the same one. */
  private send() {
    if (this.flushPending) return;
    this.flushPending = true;
    this.defer(() => void this.flush());
  }

  /**
   * Resolves once every change made so far has gone out in an update, at once when none is
   * waiting. A correction or a choice made in the window resolves after this, so by the time
   * the window hears its call has returned it has already applied the result.
   */
  private sent(): Promise<void> {
    if (!this.flushPending) return Promise.resolve();
    return new Promise((resolve) => this.awaitingSend.push(resolve));
  }

  /**
   * Describes the changed groups, a slice at a time, and sends them as one update. A group
   * that changes while other work runs between slices is described again, so the update
   * matches the queue as it is when it is sent.
   */
  private async flush() {
    const described = new Map<string, QueueGroup>();
    let files = 0;
    while (this.dirty.size) {
      const key: string = this.dirty.values().next().value!;
      const group = this.groups.get(key);
      if (group) {
        described.set(key, this.cached(group));
        files += group.fileIds.length;
      } else {
        described.delete(key);
        this.described.delete(key);
      }
      this.dirty.delete(key);
      if (files >= this.describeEvery && this.dirty.size) {
        files = 0;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    this.flushPending = false;
    // A group removed while other work ran is no longer sent.
    const groups = [...described.values()].filter((group) => this.groups.has(group.key));
    const update: QueueUpdate = { groups, lookups: this.lookups() };
    const order = [...this.groups.keys()];
    if (
      order.length !== this.sentOrder.length ||
      order.some((key, index) => key !== this.sentOrder[index])
    ) {
      update.order = order;
      this.sentOrder = order;
      for (const key of this.described.keys())
        if (!this.groups.has(key)) this.described.delete(key);
    }
    if (this.listsChanged) {
      update.skipped = this.skipped();
      update.unread = this.unread;
      this.listsChanged = false;
    }
    this.onUpdate(update);
    for (const resolve of this.awaitingSend.splice(0)) resolve();
  }

  // ---- Adding and removing ----

  /** Those of the files that the queue does not hold yet. */
  fresh(files: MediaFile[]): MediaFile[] {
    const known = new Set([...this.files.values()].map((file) => file.path));
    return files.filter((file) => !known.has(file.path));
  }

  /**
   * Adds scanned files and queues lookups for the groups they form or join. Resolves once the
   * window has been sent the groups; their lookups carry on (see `settled`).
   */
  async addFiles(scan: ScanResult): Promise<void> {
    this.unread = scan.unread;
    const fresh = this.fresh(scan.files);
    for (const file of fresh) {
      if (!this.settings.skipExtras) file.parsed.skip = null;
      this.files.set(file.id, file);
    }
    this.listsChanged = true;
    this.place(fresh);
    await this.sent();
  }

  private place(files: MediaFile[]) {
    const touched: Group[] = [];
    const tracks: TrackFile[] = files.flatMap((file) =>
      file.track ? [{ id: file.id, path: file.path, hints: file.track }] : [],
    );
    for (const found of groupAlbums(tracks)) {
      let group = this.groups.get(found.key);
      if (group) group.fileIds.push(...found.fileIds);
      else {
        group = this.newGroup(found.key, "music", found.album, found.year, found.fileIds);
        group.artist = found.artist;
        group.releaseId = found.releaseId;
        this.groups.set(group.key, group);
      }
      for (const id of found.fileIds) this.ownerOf.set(id, group.key);
      touched.push(group);
    }
    for (const found of groupFiles(files.filter((file) => !file.track)).groups) {
      let group = this.groups.get(found.key);
      if (group) group.fileIds.push(...found.fileIds);
      else {
        group = this.newGroup(found.key, found.kind, found.title, found.year, found.fileIds);
        group.anime = this.looksLikeAnime(group);
        this.groups.set(group.key, group);
      }
      for (const id of found.fileIds) this.ownerOf.set(id, group.key);
      touched.push(group);
    }
    this.listsChanged = true;
    this.changed(...touched);
    this.schedule(
      touched.filter(
        (group) => group.chosen !== null || this.settings.autoMatch,
      ),
    );
  }

  /** A group with nothing looked up yet. */
  private newGroup(key: string, kind: MediaKind, title: string, year: number | null, fileIds: string[]): Group {
    return {
      key,
      kind,
      anime: false,
      parsedTitle: title,
      year,
      fileIds,
      status: "unmatched",
      reason: "Search to find a match.",
      candidates: [],
      chosen: null,
      query: title,
      results: new Map(),
      orderings: [],
      ordering: null,
      keepNumbers: false,
      numbering: "tmdb",
      work: null,
    };
  }

  /** Whether this is still the lookup its group is waiting for, and the group is still here. */
  private holds(group: Group, work: Work) {
    return group.work === work && this.groups.get(group.key) === group;
  }

  /** Gives a group a new lookup, in place of any it had. */
  private begin(group: Group, wanted: Partial<Work>): Work {
    if (!group.work) group.before = group.status;
    const work: Work = {
      byHand: false,
      everySource: false,
      lands: null,
      started: false,
      done: Promise.resolve(),
      ...wanted,
    };
    group.work = work;
    group.status = "matching";
    group.reason = "Waiting to be looked up.";
    return work;
  }

  /**
   * Queues lookups for these groups. A few run at a time: quick for a folder of shows without
   * flooding the provider. A group already waiting for a lookup is not given a second one.
   */
  private schedule(groups: Group[]) {
    const run = this.run;
    for (const group of groups) {
      if (group.work) {
        // Its files changed. One that has not placed them yet takes them as they are then.
        if (group.work.started && group.work.lands) this.startAgain(group);
        continue;
      }
      const work = this.begin(group, { lands: group.chosen === null ? null : group.status });
      run.total++;
      work.done = new Promise((finish) => this.waiting.push({ group, work, run, finish }));
    }
    this.changed(...groups);
    this.pump();
  }

  private pump() {
    while (this.active.size < 3 && this.waiting.length) {
      const job = this.waiting.shift()!;
      if (!this.holds(job.group, job.work)) {
        this.over(job);
        continue;
      }
      this.active.add(job);
      void this.carryOut(job.group, job.work).then(() => {
        this.active.delete(job);
        this.over(job);
        void this.pumpSoon();
      });
    }
  }

  /**
   * Starts the next lookups once other work has had a turn. Answers kept from an earlier lookup
   * come back at once, so without this a whole library's would run as one piece of work. Lookups
   * that end in the same turn share one pause; one each would start more every time.
   */
  private async pumpSoon() {
    if (this.pausing || !this.waiting.length) return;
    this.pausing = true;
    await giveWay();
    this.pausing = false;
    this.pump();
  }

  /** Counts a queued lookup as done. */
  private over(job: LookupJob) {
    if (job.run === this.run) {
      if (++job.run.done >= job.run.total) this.run = newRun();
      this.send();
    }
    job.finish();
  }

  /** Lets go of queued lookups whose group is gone, or has been given another one since. */
  private passOver() {
    const stale = this.waiting.filter((job) => !this.holds(job.group, job.work));
    if (!stale.length) return;
    this.waiting = this.waiting.filter((job) => this.holds(job.group, job.work));
    for (const job of stale) this.over(job);
  }

  /** Starts a lookup the person asked for, ahead of every one a folder added. */
  private startNow(group: Group, wanted: Partial<Work> = {}) {
    const work = this.begin(group, { byHand: true, ...wanted });
    this.passOver();
    work.done = this.carryOut(group, work);
  }

  /** Starts a group's lookup over, from where it had got to and ending as it would have. */
  private startAgain(group: Group) {
    const { byHand, everySource, lands } = group.work!;
    this.startNow(group, { byHand, everySource, lands });
  }

  /** Works out a group's names again, after its files or the numbers read from them changed. */
  private refresh(group: Group) {
    // One still looking for the match takes the files as they are once it has it.
    const finding = group.work && !group.work.lands;
    if (finding || group.chosen === null) this.changed(group);
    else this.startNow(group, { lands: group.work?.lands ?? group.status });
  }

  private async carryOut(group: Group, work: Work) {
    work.started = true;
    group.reason = work.lands ? "Looking up new names." : "Looking up matches.";
    this.changed(group);
    try {
      if (work.lands) await this.resolve(group, work);
      else if (group.kind === "music") await this.lookUpAlbum(group, work);
      else await this.lookUp(group, work);
    } catch (error) {
      if (!this.holds(group, work)) return;
      if (!work.lands) group.candidates = [];
      this.unmatched(group, messageOf(error));
      this.changed(group);
    }
  }

  /** Resolves once a group has no lookup left to wait for, and the window has its result. */
  private async finished(group: Group) {
    while (group.work && this.groups.get(group.key) === group) await group.work.done;
    await this.sent();
  }

  /** Resolves once no lookup is waiting or running, and the window has their results. */
  async settled() {
    for (;;) {
      const works = [...this.groups.values()].flatMap((group) => group.work ?? []);
      for (const job of this.active) works.push(job.work);
      if (!works.length) break;
      await Promise.all(works.map((work) => work.done));
    }
    await this.sent();
  }

  /**
   * Stops the lookups started by adding files. Groups not yet looked up are left for
   * a manual search; anything already matched keeps its match. One the person asked for
   * themselves carries on.
   */
  cancelLookups() {
    if (!this.run.total) return;
    this.run = newRun();
    const queued = this.waiting.splice(0);
    const working = [...this.groups.values()].filter((group) => group.work);
    const hit = working.filter((group) => !group.work!.byHand);
    for (const group of hit) {
      // Only a group that already had names worked out keeps its match.
      if (group.chosen !== null && group.results.size && group.before) {
        // Discards whatever an in-flight request for this group returns.
        group.work = null;
        group.status = group.before;
        group.reason = "Lookup cancelled. Search to refresh this group.";
      } else
        this.unmatched(group, "Lookup cancelled. Search to find a match.");
    }
    // This ends every request on its way, so what the person asked for is asked again.
    this.providers.cancel();
    for (const group of working) if (group.work) this.startAgain(group);
    queued.forEach((job) => job.finish());
    this.changed(...hit);
  }

  /** Takes groups out of the queue. A list is removed as one change, not one update each. */
  remove(keys: string | string[]) {
    let removed = false;
    for (const key of typeof keys === "string" ? [keys] : keys) {
      const group = this.groups.get(key);
      if (!group) continue;
      for (const id of group.fileIds) this.forgetFile(id);
      this.groups.delete(key);
      removed = true;
    }
    if (!removed) return;
    this.passOver();
    this.changed();
  }

  clear() {
    this.files.clear();
    this.groups.clear();
    this.ownerOf.clear();
    this.excluded.clear();
    this.edited.clear();
    this.editedTracks.clear();
    this.included.clear();
    this.unread = [];
    this.cancelLookups();
    this.changedAll();
  }

  /** Moves a file that was set aside as a sample or extra into the queue. */
  async include(fileId: string) {
    const file = this.files.get(fileId);
    if (!file?.parsed.skip) return;
    file.parsed.skip = null;
    this.included.add(fileId);
    this.place([file]);
    await this.sent();
  }

  /** Leaves a file out of the next batch without removing it from its group. */
  async exclude(fileId: string, excluded: boolean) {
    if (!this.files.has(fileId)) return;
    if (excluded) this.excluded.add(fileId);
    else this.excluded.delete(fileId);
    const owner = this.ownerOf.get(fileId);
    const group = owner === undefined ? undefined : this.groups.get(owner);
    if (group) this.changed(group);
    else this.changed();
    await this.sent();
  }

  /**
   * Moves files into another group, or into a new group of their own when `targetKey`
   * is null. This is how a group is split, and moving every file of a group merges it.
   * Returns the key of the group the files ended up in, once the window has been sent the
   * move; the new names are looked up after that.
   */
  async moveFiles(fileIds: string[], targetKey: string | null): Promise<string> {
    if (!Array.isArray(fileIds) || !fileIds.length)
      throw new Error("Choose at least one file to move.");
    const moving = new Set(fileIds);
    const owner = (fileId: string) => {
      const key = this.ownerOf.get(fileId);
      return key === undefined ? undefined : this.groups.get(key);
    };
    const sources = new Set<Group>();
    for (const fileId of moving) {
      const from = owner(fileId);
      if (!from) throw new Error("That file is no longer in the queue.");
      if (from.key !== targetKey) sources.add(from);
    }
    const first = [...sources][0];
    if (!first) return targetKey!;
    let target: Group;
    if (targetKey === null) {
      const { parsed, track } = this.files.get(fileIds[0]!)!;
      target = this.newGroup(
        `manual:${++this.manualGroups}`,
        first.kind,
        parsed.title || first.parsedTitle,
        parsed.year,
        [],
      );
      target.anime = first.anime;
      target.numbering = first.numbering;
      if (first.kind === "music") target.artist = track?.albumArtist ?? track?.artist ?? first.artist ?? null;
      this.groups.set(target.key, target);
    } else target = this.group(targetKey);
    // Tracks and videos are matched by different sources, so they never share a group.
    const music = target.kind === "music";
    if ([...sources].some((from) => (from.kind === "music") !== music))
      throw new Error("Music and video files cannot share a group.");

    for (const from of sources) {
      const leaving = from.fileIds.filter((fileId) => moving.has(fileId));
      from.fileIds = from.fileIds.filter((fileId) => !moving.has(fileId));
      leaving.forEach((fileId) => from.results.delete(fileId));
      target.fileIds.push(...leaving);
      for (const fileId of leaving) this.ownerOf.set(fileId, target.key);
      if (!from.fileIds.length) this.groups.delete(from.key);
    }
    this.passOver();
    this.changed(...sources, target);
    // Refresh both sides: the moved files need the target's match, and each source's
    // summary no longer counts them.
    for (const from of sources) if (this.groups.has(from.key)) this.refresh(from);
    if (targetKey === null && this.settings.autoMatch) this.startNow(target);
    else this.refresh(target);
    await this.sent();
    return target.key;
  }

  /**
   * Corrects the season and episode read from a filename, then looks the file up again.
   * A null season means the episode number is absolute.
   */
  async setEpisode(fileId: string, numbers: EpisodeNumbers) {
    const file = this.files.get(fileId);
    const owner = this.ownerOf.get(fileId);
    const group = owner === undefined ? undefined : this.groups.get(owner);
    if (!file || !group) throw new Error("That file is no longer in the queue.");
    if (group.kind === "music") throw new Error("A track is placed by its release, not by episode numbers.");
    // The window's request is not trusted to be whole, whatever its type says; the rules are
    // stated once, in core/parse.ts, and the window marks its own fields with the same ones.
    // oxlint-disable-next-line typescript/no-useless-default-assignment
    const { season = null, episode, episodeEnd = null } = numbers ?? {};
    const wrong = episodeNumberErrors({ season, episode, episodeEnd });
    const first = wrong.season || wrong.episode || wrong.episodeEnd;
    if (first) throw new Error(first);
    // Numbers given by hand replace a date read from the name.
    Object.assign(file.parsed, {
      season,
      episode,
      episodeEnd,
      airDate: null,
      episodeTitle: null,
    });
    this.edited.set(fileId, { season, episode, episodeEnd });
    this.refresh(group);
    await this.finished(group);
  }

  /**
   * Corrects the disc and track number read from a track's tags or name, then places the
   * album's files on its release again. Numbers given by hand place the file by them alone.
   * A null disc means the album has one disc, or the track number is enough.
   */
  async setTrack(fileId: string, numbers: TrackNumbers) {
    const file = this.files.get(fileId);
    const owner = this.ownerOf.get(fileId);
    const group = owner === undefined ? undefined : this.groups.get(owner);
    if (!file || !group) throw new Error("That file is no longer in the queue.");
    if (group.kind !== "music" || !file.track) throw new Error("Only a track has a disc and track number.");
    // As with episodes, the request is checked against the rules in core/music.ts.
    // oxlint-disable-next-line typescript/no-useless-default-assignment
    const { disc = null, track } = numbers ?? {};
    const wrong = trackNumberErrors({ disc, track });
    const first = wrong.disc || wrong.track;
    if (first) throw new Error(first);
    Object.assign(file.track, { disc, track });
    this.editedTracks.set(fileId, { disc, track });
    this.refresh(group);
    await this.finished(group);
  }

  /** Has one group's folders created in another folder; null goes back to where its files were added from. */
  setDestination(key: string, folder: string | null) {
    const group = this.group(key);
    if (folder === null) delete group.destination;
    else group.destination = folder;
    this.changed(group);
  }

  /** Everything the queue knows about one file, gone with it. */
  private forgetFile(fileId: string) {
    this.files.delete(fileId);
    this.excluded.delete(fileId);
    this.ownerOf.delete(fileId);
    this.edited.delete(fileId);
    this.editedTracks.delete(fileId);
    this.included.delete(fileId);
  }

  updateSettings(settings: AppSettings) {
    this.settings = settings;
    this.changedAll();
  }

  // ---- Matching ----

  private group(key: string): Group {
    const group = this.groups.get(key);
    if (!group) throw new Error("That group is no longer in the queue.");
    return group;
  }

  /**
   * Fansub-style names: a leading [Group] tag, or episode numbers with no season. Such a
   * group starts out searched as anime.
   */
  private looksLikeAnime(group: Group) {
    return group.fileIds.some((id) => {
      const { parsed } = this.files.get(id)!;
      return (
        parsed.releaseGroup !== null ||
        (parsed.season === null && parsed.episode !== null)
      );
    });
  }

  private unmatched(group: Group, reason: string) {
    group.work = null;
    group.status = "unmatched";
    group.chosen = null;
    group.release = null;
    group.orderings = [];
    group.ordering = null;
    group.results.clear();
    group.reason = reason;
  }

  /** Finds the match for a film or show, then what its files need from it. */
  private async lookUp(group: Group, work: Work) {
    const input = {
      kind: group.kind,
      anime: group.anime,
      query: group.query,
      language: this.settings.language,
    };
    // TVmaze is asked only when TMDB alone does not settle the match.
    const settles = (wanted: { title: string; year: number | null }) =>
      work.everySource ? undefined : (found: Candidate[]) => rankCandidates(wanted, found).confident;
    const { found, failed } = await this.providers.searchAll({
      ...input,
      year: group.year,
      enough: settles({ title: group.query, year: group.year }),
    });
    if (!this.holds(group, work)) return;
    if (!found.length) {
      if (group.kind === "movie" && !this.providers.hasToken)
        throw new Error("Add a TMDB token in Settings to match films.");
      if (failed[0]) throw new Error(failed[0].message);
    }
    const names = failed.map((item) => SOURCES[item.provider]);
    group.missed = names.length
      ? `${names.join(" and ")} could not be searched, so ${names.length === 1 ? "its" : "their"} results are missing.`
      : "";
    let { ranked, confident, rival } = rankCandidates(
      { title: group.query, year: group.year },
      found,
    );
    // Some libraries put the year first: "1999 - The Matrix". A leading number is read as
    // part of the title, as in "1917" or "2001 A Space Odyssey", so try it as the year
    // only when the name as written finds nothing certain.
    let yearFirst: Group["yearFirst"];
    const leading = /^((?:19|20)\d{2})(?: *- *| +)(\S.*)$/.exec(group.query);
    const wanted = leading && { title: leading[2]!, year: Number(leading[1]) };
    // A year later in the name rules this out, unless it is the same year again.
    if (!confident && wanted && (group.year === null || group.year === wanted.year)) {
      const again = rankCandidates(
        wanted,
        (await this.providers.searchAll({ ...input, query: wanted.title, year: wanted.year, enough: settles(wanted) }))
          .found,
      );
      if (!this.holds(group, work)) return;
      if (again.confident) {
        ({ ranked, confident, rival } = again);
        yearFirst = wanted;
      }
    }
    // Anime is often released under its romaji title, which general catalogues list
    // under the English one. Ask Kitsu what else it is called and try again.
    let via = "";
    if (!confident && group.anime && this.settings.animeTitles) {
      const titles = await this.providers
        .alternativeTitles(group.kind, group.query)
        .catch(() => []);
      for (const title of titles.slice(0, 2)) {
        const again = rankCandidates(
          { title, year: null },
          (await this.providers.searchAll({ ...input, query: title, enough: settles({ title, year: null }) })).found,
        );
        if (!again.confident) continue;
        ({ ranked, confident, rival } = again);
        via = title;
        break;
      }
      if (!this.holds(group, work)) return;
    }
    group.via = via;
    group.yearFirst = yearFirst;
    group.candidates = ranked.map(({ candidate, score, fit }) => ({
      ...candidate,
      fit,
      weak: score < 0.85,
    }));
    const [best] = ranked;
    if (!best)
      this.unmatched(group, "No results. Edit the title and search again.");
    else if (!confident && rival && rival.score >= 0.85)
      this.unmatched(
        group,
        ["More than one result fits this name equally well. Choose one.", group.missed]
          .filter(Boolean)
          .join(" "),
      );
    else {
      group.chosen = 0;
      group.orderings = [];
      group.ordering = null;
      group.keepNumbers = false;
      work.lands = confident ? "suggested" : "review";
      await this.resolve(group, work);
      return;
    }
    this.changed(group);
  }

  /**
   * Finds the release an album's files are. Files already tagged with one release are looked
   * up by it; otherwise MusicBrainz is searched by the album's name and artist.
   */
  private async lookUpAlbum(group: Group, work: Work) {
    const wanted = { album: group.query, artist: group.artist ?? null, year: group.year };
    let found: ReleaseCandidate[];
    let tagged = false;
    if (group.releaseId && group.query === group.parsedTitle) {
      const release = await this.providers.release(group.releaseId).catch(() => null);
      found = release ? [release] : [];
      tagged = found.length > 0;
    } else found = [];
    if (!found.length) found = await this.providers.searchReleases({ album: wanted.album, artist: wanted.artist });
    if (!this.holds(group, work)) return;
    const { ranked, confident } = rankReleases({ ...wanted, tracks: group.fileIds.length }, found);
    group.missed = "";
    group.via = tagged ? "tags" : "";
    group.candidates = ranked.map(({ candidate, score, fit }) =>
      albumCandidate(candidate, fit, !tagged && score < 0.85),
    );
    if (!ranked.length) this.unmatched(group, "No results. Edit the album name and search again.");
    else {
      group.chosen = 0;
      work.lands = tagged || confident ? "suggested" : "review";
      await this.resolve(group, work);
      return;
    }
    this.changed(group);
  }

  /** Places an album's files on the chosen release's tracks. */
  private async resolveAlbum(group: Group, work: Work, status: Group["status"]) {
    const candidate = group.candidates[group.chosen ?? -1];
    if (!candidate) throw new Error("Search again and choose a result.");
    const files = group.fileIds.map((id) => this.files.get(id)!);
    const results = new Map<string, ResolveResult>();
    let release: Release | null = null;
    try {
      release = await this.providers.release(String(candidate.id));
      const placed = await assignTracks(
        files.flatMap((file) => (file.track ? [{ id: file.id, path: file.path, hints: file.track }] : [])),
        release,
        new Set(group.fileIds.filter((id) => this.editedTracks.has(id))),
      );
      for (const file of files) {
        const place = placed.get(file.id);
        results.set(
          file.id,
          !place
            ? { error: "This file's tags could not be read." }
            : "error" in place
              ? place
              : {
                  media: {
                    provider: "musicbrainz",
                    kind: "music",
                    id: release.id,
                    // The album artist is the title folder, as a show is for its episodes.
                    title: release.artist,
                    year: release.year,
                    overview: candidate.overview,
                    sourceUrl: release.sourceUrl,
                    release,
                    track: place.track,
                  },
                },
        );
      }
    } catch (error) {
      for (const file of files) results.set(file.id, { error: messageOf(error) });
    }
    if (!this.holds(group, work)) return;
    group.results = results;
    group.release = release;
    group.work = null;
    group.status = status;
    const problems = [...results.values()].filter((result) => "error" in result).length;
    const missing = release ? release.trackCount - (files.length - problems) : 0;
    group.reason = [
      status === "confirmed"
        ? "You confirmed this match."
        : group.via === "tags"
          ? "The files are tagged with this release."
          : status === "suggested"
            ? `${candidate.fit}.`
            : `${candidate.fit}, so this is the closest result rather than a certain match.`,
      problems
        ? `${problems} file${problems === 1 ? "" : "s"} could not be placed on a track and will be left where ${problems === 1 ? "it is" : "they are"}.`
        : "",
      release && missing > 0 && !problems
        ? `${missing} of the release's ${release.trackCount} tracks ${missing === 1 ? "is" : "are"} not among these files.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    this.changed(group);
  }

  /**
   * Fetches what the chosen match needs for every file in the group, e.g. episode titles, and
   * ends the lookup.
   */
  private async resolve(group: Group, work: Work) {
    const status = work.lands!;
    if (group.kind === "music") return this.resolveAlbum(group, work, status);
    const candidate = group.candidates[group.chosen ?? -1];
    if (!candidate) throw new Error("Search again and choose a result.");
    // A restored group's episode order came from a file, and its id goes into the source's
    // address, so it is used only once the show's own list of orders names it.
    if (group.kind === "tv" && group.ordering !== null && !group.orderings.length) {
      const known = await this.providers.orderings(candidate).catch(() => []);
      if (!this.holds(group, work)) return;
      group.orderings = known;
      if (!group.orderings.some((item) => item.id === group.ordering)) {
        group.ordering = null;
        group.keepNumbers = false;
      }
    }
    const files = group.fileIds.map((id) => this.files.get(id)!);
    const results = new Map<string, ResolveResult>();
    let { orderings } = group;
    try {
      const numbered = files.filter(
        (file) =>
          group.kind === "movie" ||
          file.parsed.episode !== null ||
          file.parsed.airDate !== null ||
          file.parsed.episodeTitle !== null,
      );
      const resolved = await this.providers.resolveMany(
        candidate,
        numbered.map(({ parsed }) => ({
          season: parsed.season,
          episode: parsed.episode ?? 1,
          episodeEnd: parsed.episodeEnd,
          airDate: parsed.episode === null ? parsed.airDate : null,
          title: parsed.episodeTitle,
          byTitle: parsed.episode === null && parsed.airDate === null,
        })),
        this.settings.language,
        group.ordering
          ? { id: group.ordering, keepNumbers: group.keepNumbers }
          : null,
        group.numbering,
      );
      // Offer the show's other orderings; having none, or failing to list them, is fine.
      if (group.kind === "tv" && !group.ordering)
        orderings = await this.providers
          .orderings(candidate)
          .catch(() => []);
      numbered.forEach((file, index) => results.set(file.id, resolved[index]!));
      for (const file of files)
        if (!results.has(file.id))
          results.set(file.id, {
            error: "No episode number was found in this filename.",
          });
    } catch (error) {
      for (const file of files)
        results.set(file.id, { error: messageOf(error) });
    }
    if (!this.holds(group, work)) return;
    group.results = results;
    group.orderings = orderings;
    group.work = null;
    group.status = status;
    const problems = [...results.values()].filter((r) => "error" in r).length;
    const seasonless = files.filter(
      (file) => group.kind === "tv" && file.parsed.season === null && file.parsed.episode !== null,
    );
    // A season-less number the lookup read as season and episode run together, e.g. 812.
    const joined = seasonless.filter((file) => {
      const result = results.get(file.id);
      return (
        result &&
        "media" in result &&
        result.media.season! * 100 + result.media.episode! === file.parsed.episode
      );
    });
    const absolute = seasonless.length > joined.length;
    const named = files.filter((file) => {
      const result = results.get(file.id);
      return (
        group.kind === "tv" &&
        file.parsed.episode === null &&
        file.parsed.airDate === null &&
        result &&
        "media" in result
      );
    }).length;
    group.reason = [
      status === "confirmed"
        ? "You confirmed this match."
        : status === "suggested"
          ? `${candidate.fit}.`
          : `${candidate.fit}, so this is the closest result rather than a certain match.`,
      group.via && status !== "confirmed"
        ? `Found under its other title “${group.via}”, which Kitsu lists for “${group.query}”.`
        : "",
      group.yearFirst && status !== "confirmed"
        ? `Searched as “${group.yearFirst.title}” from ${group.yearFirst.year}, reading the number in front of the name as its year.`
        : "",
      status !== "confirmed" ? group.missed : "",
      absolute
        ? "Episode numbers had no season and were counted from the start of the show."
        : "",
      joined.length
        ? `Numbers like ${joined[0]!.parsed.episode} were read as season and episode run together.`
        : "",
      named
        ? `${named} file${named === 1 ? " was" : "s were"} matched by episode name, having no number.`
        : "",
      this.numberingNote(group, candidate, results),
      group.ordering
        ? `Numbers are read in ${group.orderings.find((item) => item.id === group.ordering)?.name ?? "an alternate order"}${group.keepNumbers ? " and kept in the new names" : " and converted to aired order"}.`
        : "",
      problems
        ? `${problems} file${problems === 1 ? "" : "s"} could not be matched and will be left where ${problems === 1 ? "it is" : "they are"}.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    this.changed(group);
  }

  /**
   * Looks up again every group that has no results, e.g. after a token was added. One whose
   * lookup is on its way was asked about without it, so it gets another try if that finds nothing.
   */
  retryUnmatched() {
    const run = this.run;
    const empty = (group: Group) => group.status === "unmatched" && !group.candidates.length;
    for (const { group, work } of this.active)
      void work.done.then(() => {
        // Not when Stop ended it.
        if ((this.run === run || run.done >= run.total) && this.groups.get(group.key) === group && empty(group))
          this.schedule([group]);
      });
    this.schedule([...this.groups.values()].filter(empty));
  }

  /** Looks a group up by what was typed. Resolves once the window shows that it is under way. */
  async search(key: string, request: SearchRequest) {
    const group = this.group(key);
    if (typeof request?.query !== "string" || !request.query.trim())
      throw new Error("Enter a title to search.");
    group.query = request.query.trim();
    if (group.kind === "music") {
      // "Artist - Album" searches both; an album name alone keeps the files' artist.
      const split = /^(.+?) - (.+)$/.exec(group.query);
      if (split) {
        group.artist = split[1]!.trim();
        group.query = split[2]!.trim();
      }
      if (group.query !== group.parsedTitle) group.year = null;
      this.startNow(group, { everySource: true });
      return this.sent();
    }
    if (request.kind === "music") throw new Error("Only an album can be searched as music.");
    group.anime = request.kind === "anime";
    if (!group.anime) group.kind = request.kind === "tv" ? "tv" : "movie";
    // The typed title replaces the parsed one, so its year no longer applies.
    if (group.query !== group.parsedTitle) group.year = null;
    this.startNow(group, { everySource: true });
    await this.sent();
  }

  /** For a Kitsu match, says whose numbering ended up in the names when that is not the default. */
  private numberingNote(
    group: Group,
    candidate: Candidate,
    results: Map<string, ResolveResult>,
  ) {
    if (candidate.provider !== "kitsu" || group.kind !== "tv") return "";
    const media = [...results.values()].flatMap((result) =>
      "media" in result ? [result.media] : [],
    )[0];
    if (!media || group.numbering !== "tvdb") return "";
    return media.tvdbId && !media.tmdbId
      ? "Seasons and episodes are numbered as TVDB lists them; set this show to TVDB ordering in Plex."
      : "TVDB numbering is not known for this entry, so TMDB's is used.";
  }

  /**
   * For anime matched on Kitsu, chooses whose seasons and episode numbers the new names
   * use. TVDB's is where the mapping list places most specials.
   */
  async setNumbering(key: string, numbering: Catalogue) {
    const group = this.group(key);
    group.numbering = numbering === "tvdb" ? "tvdb" : "tmdb";
    this.refresh(group);
    await this.finished(group);
  }

  /**
   * Says which order the files' episode numbers are in. With `keepNumbers` the new names
   * keep those numbers; otherwise they are converted to the usual aired numbering.
   */
  async setOrdering(key: string, id: string | null, keepNumbers: boolean) {
    const group = this.group(key);
    if (id !== null && !group.orderings.some((item) => item.id === id))
      throw new Error("That episode order is not available for this show.");
    group.ordering = id;
    group.keepNumbers = id !== null && keepNumbers === true;
    this.refresh(group);
    await this.finished(group);
  }

  /** Switches to another of the matches found. Resolves once its names are worked out. */
  async choose(key: string, index: number) {
    const group = this.group(key);
    // A property name such as "slice" would read off the prototype and pass the test below,
    // so the index must be a whole number within the list, not merely something truthy.
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= group.candidates.length
    )
      throw new Error("Search again and choose a result.");
    // Orderings belong to one show; a different choice starts from aired order again.
    if (index !== group.chosen) {
      group.orderings = [];
      group.ordering = null;
      group.keepNumbers = false;
    }
    group.chosen = index;
    this.startNow(group, { lands: "confirmed" });
    await this.finished(group);
  }

  confirm(key: string) {
    const group = this.group(key);
    if (group.chosen === null || group.status === "matching") return;
    group.status = "confirmed";
    this.changed(group);
  }

  confirmSuggested() {
    const confirmed = [...this.groups.values()].filter(
      (group) => group.status === "suggested",
    );
    for (const group of confirmed) group.status = "confirmed";
    this.changed(...confirmed);
  }

  // ---- Preview and apply ----

  async preview(): Promise<PreviewState> {
    const confirmed = [...this.groups.values()].filter(
      (group) => group.status === "confirmed",
    );
    const selections: (Selection & { group: Group })[] = [];
    for (const group of confirmed)
      for (const id of group.fileIds) {
        const media = this.mediaOf(group, id);
        const file = this.files.get(id)!;
        if (media && !this.excluded.has(id))
          selections.push({
            group,
            media,
            file: { ...file, root: group.destination ?? file.root },
            sourceRoot: file.root,
          });
      }
    if (!selections.length)
      throw new Error("Confirm at least one group with a matched file first.");
    const {
      templates,
      organize,
      subtitles,
      sidecars,
      nfo,
      removeEmpty,
      artwork,
      tags,
      tagsOtherFormats,
    } = this.settings;
    const plan = await this.planner.createPlan(
      selections.map(({ file, media, sourceRoot }) => ({
        file,
        media,
        sourceRoot,
      })),
      { templates, organize, subtitles, sidecars, nfo, removeEmpty, artwork, tags, tagsOtherFormats },
    );
    this.plan = {
      plan,
      fileIds: selections.map(({ file }) => file.id),
      groups: new Set(confirmed.map((group) => group.key)),
    };

    // An imported folder that takes its title's name is shown under that name, beside its
    // old one, the way a new title folder would be.
    const renames = plan.operations.filter((op) => op.type === "rename");
    const shown = (target: string, root: string) => {
      const rename = renames.find((op) => op.source === root);
      const inside = relativeTo(target, root);
      return (
        rename
          ? [relativeTo(rename.target, parentOf(rename.target)), inside]
          : [inside]
      )
        .join("/")
        .split(separatorOf(target))
        .join("/");
    };
    // A renamed folder is listed inside its parent, under its new name.
    const shownRoot = (root: string) =>
      renames.some((op) => op.source === root) ? parentOf(root) : root;
    // Where each change falls in the batch, so the window can mark it done as the batch runs.
    const stepOf = new Map<string, number>();
    plan.operations.forEach((op, index) => {
      if (op.type !== "mkdir" && op.type !== "rmdir" && !stepOf.has(op.target))
        stepOf.set(op.target, index);
    });
    const tagStep = new Map<string, number>();
    plan.operations.forEach((op, index) => {
      if (op.type === "tag") tagStep.set(op.target, index);
    });
    const attached = new Set<object>();
    // Each file's plan and problems, found by path rather than by going through the plan.
    const bySource = new Map<string, Plan["previews"][number]>();
    for (const item of plan.previews)
      if (!bySource.has(item.source)) bySource.set(item.source, item);
    const issuesAt = (field: "source" | "target") => {
      const found = new Map<string, Plan["issues"]>();
      for (const issue of plan.issues) {
        const at = issue[field];
        if (at === undefined) continue;
        const list = found.get(at) ?? [];
        list.push(issue);
        found.set(at, list);
      }
      return found;
    };
    const issuesBySource = issuesAt("source"),
      issuesByTarget = issuesAt("target");
    const problemFor = (found: Plan["issues"] = []) => {
      found.forEach((issue) => attached.add(issue));
      return found.length ? found.map((issue) => issue.message).join(" ") : null;
    };
    const groups = new Map<string, PreviewGroup>();
    for (const { group, file } of selections) {
      const candidate = group.candidates[group.chosen!]!;
      let entry = groups.get(group.key);
      if (!entry) {
        entry = {
          key: group.key,
          kind: group.kind,
          title: candidate.title,
          year: candidate.year,
          items: [],
          left: [],
          problems: [],
          destination: shownRoot(this.destinationOf(group)),
        };
        groups.set(group.key, entry);
      }
      const planned = bySource.get(file.path);
      const failed = problemFor(issuesBySource.get(file.path));
      if (failed) entry.problems.push(`${file.name}: ${failed}`);
      for (const { source: from, target, artwork, tags, note } of planned?.changes ?? []) {
        const item: PreviewItem = {
          fileId: file.id,
          kind:
            tags !== undefined
              ? "tags"
              : artwork || (from && PICTURE.test(from))
              ? "artwork"
              : !from || /\.nfo$/i.test(from)
                ? "metadata"
                : SUBTITLE.test(from)
                  ? "subtitle"
                  : AUDIO.test(from)
                    ? "audio"
                    : "video",
          to: shown(target, file.root),
          from: from && relativeTo(from, this.files.get(file.id)!.root),
          problem: problemFor(issuesByTarget.get(target)),
          note: note ?? null,
          // A track's tags are written by their own operation, after its move.
          step: tags === true ? (tagStep.get(target) ?? null) : tags === false ? null : (stepOf.get(target) ?? null),
        };
        entry.items.push(item);
      }
    }
    for (const group of confirmed) {
      const entry = groups.get(group.key);
      if (!entry) continue;
      const planned = new Set(entry.items.map((item) => item.fileId));
      entry.left = group.fileIds
        .filter((id) => !planned.has(id))
        .map((id) => {
          const file = this.files.get(id)!;
          return relativeTo(file.path, file.root);
        });
    }
    const list = [...groups.values()];
    const items = list.flatMap((group) => group.items);
    const count = (kind: PreviewItem["kind"]) =>
      items.filter((item) => item.kind === kind).length;
    const folders = plan.operations.filter((op) => op.type === "mkdir");
    // The folder each new folder is listed inside: the innermost one that files are organised into.
    const organised = [...new Set(selections.map(({ file }) => file.root))].sort(
      (a, b) => b.length - a.length,
    );
    // Longest first, so a path inside "/media/Show 2" is not read against "/media/Show".
    const roots = [...new Set(selections.map((item) => item.sourceRoot!))].sort(
      (a, b) => b.length - a.length,
    );
    const removed = plan.operations
      .filter((op) => op.type === "rmdir")
      .map((op) => {
        const root = roots.find((item) => isInside(op.target, item)) ?? "";
        return relativeTo(op.target, root).split(separatorOf(op.target)).join("/");
      });
    return {
      id: plan.id,
      groups: list,
      newFolders: folders.map((op) =>
        shown(
          op.target,
          organised.find((root) => isInside(op.target, root)) ?? "",
        ),
      ),
      removedFolders: removed,
      renamedFolders: renames.map((op) => ({
        from: relativeTo(op.source, parentOf(op.source)),
        to: relativeTo(op.target, parentOf(op.target)),
      })),
      counts: {
        videos: count("video"),
        audio: count("audio"),
        subtitles: count("subtitle"),
        metadata: count("metadata"),
        artwork: count("artwork"),
        tags: items.filter((item) => item.kind === "tags" && item.note === null).length,
        untagged: items.filter((item) => item.kind === "tags" && item.note !== null).length,
        folders: folders.length,
        removed: removed.length,
        renamed: renames.length,
        left: list.reduce((total, group) => total + group.left.length, 0),
        operations: plan.operations.length,
      },
      errors: plan.issues
        .filter((issue) => !attached.has(issue))
        .map((issue) => issue.message)
        .concat(plan.issues.length ? [] : plan.errors),
      blocked: plan.errors.length > 0 || plan.operations.length === 0,
    };
  }

  /** The plan last previewed, for a confirmation prompt; null once the queue has changed. */
  pending(id: string): Plan | null {
    return this.plan?.plan.id === id ? this.plan.plan : null;
  }

  /**
   * Applies the previewed plan. Renamed files leave the queue; everything else stays,
   * including files of the same groups that were left out. A batch that stops before its
   * first change, because a check found something different since Preview, leaves the
   * queue as it was.
   */
  async apply(
    id: string,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
  ) {
    const pending = this.plan;
    if (!pending || pending.plan.id !== id)
      throw new Error("The queue changed. Open Preview again first.");
    let renamed: { from: string; to: string }[] = [];
    let started = true;
    try {
      // A batch that ends early returns as well, with why it stopped.
      const result = await this.planner.applyPlan(pending.plan, signal, onProgress);
      renamed = result.renamed;
      return result;
    } catch (error) {
      started = (error as { started?: unknown } | null)?.started !== false;
      throw error;
    } finally {
      // Stopped before the first change: every file is where the queue says, so it all
      // stays, confirmations included. The plan is dropped so Preview checks again.
      if (!started) this.changed();
      else this.forget(pending.fileIds, renamed);
    }
  }

  /** Takes a batch's files out of the queue: whether or not every operation ran, their paths can no longer be trusted. */
  private forget(fileIds: string[], renamed: { from: string; to: string }[]) {
    const gone = new Set(fileIds);
    for (const fileId of gone) this.forgetFile(fileId);
    const left: Group[] = [];
    // Deleting the entry being visited is safe while iterating a Map.
    for (const group of this.groups.values()) {
      if (!group.fileIds.some((fileId) => gone.has(fileId))) continue;
      group.fileIds = group.fileIds.filter((fileId) => !gone.has(fileId));
      if (!group.fileIds.length) this.groups.delete(group.key);
      else {
        group.status = "review";
        group.reason =
          "The rest of this group was renamed. These files were left where they are.";
        left.push(group);
      }
    }
    if (renamed.length) this.relocate(renamed);
    // Nothing moved under the queue, so only the groups that lost files changed; the rest
    // keep the descriptions they already have.
    else this.changed(...left);
  }

  /** Follows folders that were renamed, by a batch or by undoing one, so queued files are still found. */
  relocate(renamed: { from: string; to: string }[]) {
    // Every file and every group's description is rebuilt below, so there is nothing to do.
    if (!renamed.length) return;
    const moved = (value: string) => {
      for (const { from, to } of renamed)
        if (isInside(value, from)) {
          const rest = relativeTo(value, from);
          return rest ? to + separatorOf(value) + rest : to;
        }
      return value;
    };
    for (const [id, file] of this.files)
      this.files.set(id, { ...file, path: moved(file.path), root: moved(file.root) });
    for (const group of this.groups.values())
      if (group.destination !== undefined) group.destination = moved(group.destination);
    this.changedAll();
  }

  // ---- Saving and restoring ----

  /** Whether the queue holds any file, grouped or set aside. */
  get empty() {
    return this.files.size === 0;
  }

  /**
   * The queue's choices, to be saved and restored after a restart: each group's files, the
   * match the person confirmed, the numbers they corrected and the files they left out. A
   * match the lookup suggested but nobody confirmed is not saved; it is looked up again.
   */
  saved(): Omit<SavedQueue, "savedAt"> {
    const fileOf = (id: string): SavedFile => {
      const file = this.files.get(id)!;
      const saved: SavedFile = { path: file.path, root: file.root, size: file.size };
      if (this.excluded.has(id)) saved.excluded = true;
      if (this.included.has(id)) saved.included = true;
      const numbers = this.edited.get(id);
      if (numbers) saved.numbers = { ...numbers };
      const track = this.editedTracks.get(id);
      if (track) saved.track = { ...track };
      return saved;
    };
    const groups = [...this.groups.values()].map((group) => {
      const saved: SavedGroup = {
        key: group.key,
        kind: group.kind,
        anime: group.anime,
        parsedTitle: group.parsedTitle,
        query: group.query,
        year: group.year,
        numbering: group.numbering,
        files: group.fileIds.map(fileOf),
      };
      if (group.destination !== undefined) saved.destination = group.destination;
      if (group.kind === "music") saved.artist = group.artist ?? null;
      // A confirmed group being looked up again, after a correction, is still confirmed.
      const confirmed =
        group.status === "confirmed" ||
        (group.work !== null && (group.work.lands ?? group.before) === "confirmed");
      const chosen = group.candidates[group.chosen ?? -1];
      if (confirmed && chosen) {
        const { fit: _fit, weak: _weak, ...candidate } = chosen;
        saved.match = { candidate, ordering: group.ordering, keepNumbers: group.keepNumbers };
      }
      return saved;
    });
    const skipped = [...this.files.values()]
      .filter((file) => !this.ownerOf.has(file.id))
      .map((file) => fileOf(file.id));
    return { version: 1, groups, skipped };
  }

  /**
   * Puts saved choices back on files found again by a fresh scan of the saved paths. A saved
   * file the scan did not find is reported, never silently dropped; one found with another
   * size keeps its group but loses numbers corrected by hand, which were about the old file.
   * Nothing from the save is used as a path: only what the scan found is queued. Confirmed
   * groups are looked up again with their match; the rest are looked up as new imports are.
   */
  async restore(saved: SavedQueue, scan: ScanResult): Promise<RestoreReport> {
    const found = new Map(scan.files.map((file) => [file.path, file]));
    const why = new Map(scan.unread.map((item) => [item.path, item.reason]));
    const known = new Set([...this.files.values()].map((file) => file.path));
    const report: RestoreReport = { groups: 0, files: 0, missing: [], changed: [], destinations: [] };
    const take = (wanted: SavedFile, grouped: boolean): MediaFile | null => {
      const file = found.get(wanted.path);
      if (!file) {
        if (!known.has(wanted.path))
          report.missing.push({
            path: wanted.path,
            reason: why.get(wanted.path) ?? "It is no longer there under that name",
          });
        return null;
      }
      // A path saved twice is restored once.
      found.delete(wanted.path);
      if (known.has(file.path)) return null;
      const same = file.size === wanted.size;
      if (!same) report.changed.push(file.path);
      // A file that was in a group stays in it, even if it reads as an extra.
      if (grouped || wanted.included || !this.settings.skipExtras) file.parsed.skip = null;
      if (wanted.included) this.included.add(file.id);
      if (wanted.excluded) this.excluded.add(file.id);
      const numbers = wanted.numbers;
      if (same && numbers && !Object.values(episodeNumberErrors(numbers)).some(Boolean)) {
        Object.assign(file.parsed, { ...numbers, airDate: null, episodeTitle: null });
        this.edited.set(file.id, { ...numbers });
      }
      const track = wanted.track;
      if (same && track && file.track && !Object.values(trackNumberErrors(track)).some(Boolean)) {
        Object.assign(file.track, track);
        this.editedTracks.set(file.id, { ...track });
      }
      this.files.set(file.id, file);
      report.files++;
      return file;
    };
    const restored: Group[] = [];
    for (const wanted of saved.groups) {
      const files = wanted.files.flatMap((file) => take(file, true) ?? []);
      if (!files.length) continue;
      const manual = /^manual:(\d+)$/.exec(wanted.key);
      if (manual) this.manualGroups = Math.max(this.manualGroups, Number(manual[1]));
      // A group of the same name already in the queue keeps its key; this one takes a new one.
      const key = this.groups.has(wanted.key) ? `manual:${++this.manualGroups}` : wanted.key;
      // A music group holds only tracks, and a film or TV group only videos.
      if (files.some((file) => (wanted.kind === "music") !== !!file.track)) {
        for (const file of files) this.forgetFile(file.id);
        report.files -= files.length;
        for (const file of files) report.missing.push({ path: file.path, reason: "It is no longer the kind of file its group holds" });
        continue;
      }
      const group = this.newGroup(key, wanted.kind, wanted.parsedTitle, wanted.year, files.map((file) => file.id));
      group.anime = wanted.anime;
      group.query = wanted.query;
      group.numbering = wanted.numbering;
      if (wanted.kind === "music") group.artist = wanted.artist ?? null;
      if (wanted.destination !== undefined) group.destination = wanted.destination;
      if (wanted.match) {
        const { candidate } = wanted.match;
        if (wanted.kind === "music") {
          const [ranked] = rankReleases(
            { album: group.query, artist: group.artist ?? null, year: group.year, tracks: files.length },
            [releaseOf(candidate)],
          ).ranked;
          group.candidates = [albumCandidate(releaseOf(candidate), ranked?.fit ?? "Confirmed before", (ranked?.score ?? 0) < 0.85)];
        } else {
          const [ranked] = rankCandidates({ title: group.query, year: group.year }, [candidate]).ranked;
          group.candidates = [
            { ...candidate, fit: ranked?.fit ?? "Confirmed before", weak: (ranked?.score ?? 0) < 0.85 },
          ];
        }
        group.chosen = 0;
        group.status = "confirmed";
        group.ordering = wanted.match.ordering;
        group.keepNumbers = wanted.match.keepNumbers;
      }
      this.groups.set(key, group);
      for (const file of files) this.ownerOf.set(file.id, key);
      restored.push(group);
      report.groups++;
    }
    const loose = saved.skipped.flatMap((file) => take(file, false) ?? []);
    this.listsChanged = true;
    this.changed(...restored);
    this.schedule(
      restored.filter((group) => group.chosen !== null || this.settings.autoMatch),
    );
    // Set-aside files go where an import would put them; one that no longer reads as an
    // extra joins a group.
    this.place(loose);
    await this.sent();
    return report;
  }
}

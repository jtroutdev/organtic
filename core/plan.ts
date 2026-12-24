/**
 * Planning a batch: what every confirmed match becomes on disk, as operations nothing has yet
 * carried out. Nothing here imports Node: it is given what it reads and how it writes paths,
 * so the desktop app plans with the real filesystem and the browser preview plans with its
 * example files, through this one piece of code.
 */
import {
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  makeNfo,
  makeShowNfo,
  subtitleTag,
} from "./media.ts";
import { normalizeTitle, parseStem } from "./parse.ts";
import { nameVersions } from "./versions.ts";
import { nameOf, PLEX_TEMPLATES, safeName } from "./naming.ts";
import { isBelow } from "./paths.ts";
import { albumTagsOf, planTagEdit, TAG_SKIPS, toBase64 } from "./tagWrite.ts";
import type { ByteSource } from "./tags.ts";
import type {
  Fingerprint,
  MediaLike,
  MkdirOperation,
  MoveOperation,
  Operation,
  RenameOperation,
  RmdirOperation,
  Plan,
  PlanOptions,
  Selection,
  TagOperation,
} from "./types.ts";

/** What `lstat` tells the planner. Node's `Stats` is one of these, and so is a stand-in. */
export interface PlanStat {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}
export interface PlanEntry {
  name: string;
  isDirectory(): boolean;
}
/** The little of a filesystem the planner uses. It only ever reads. */
export interface PlanFs {
  readdir(dir: string): Promise<string[]>;
  readdir(dir: string, options: { withFileTypes: true }): Promise<PlanEntry[]>;
  lstat(file: string): Promise<PlanStat>;
}
/** The path handling the planner uses, so somewhere without `node:path` can give it its own. */
export interface PathOps {
  join(...parts: string[]): string;
  dirname(file: string): string;
  basename(file: string, suffix?: string): string;
  extname(file: string): string;
  readonly sep: string;
}
/**
 * Where the planner reads and how it writes paths. The app passes Node's own; the browser
 * preview passes its example files and plain `/` paths, so both plan the same way.
 */
export interface PlanEnv {
  fs: PlanFs;
  path: PathOps;
  /**
   * Opens a file to read its tag space, with how many names its data has. Without it, as in
   * the browser preview, no tags are planned.
   */
  openTags?(file: string): Promise<{ source: ByteSource; links: number; close(): Promise<void> }>;
}

export const PLAIN: Record<string, string> = {
  ENOSPC: "The disk is full",
  EDQUOT: "The disk quota is used up",
  EROFS: "The disk is read-only",
  EACCES: "Permission was denied",
  EPERM: "The system did not allow it",
  EBUSY: "It is in use by another program",
  ETXTBSY: "It is in use by another program",
  ENOENT: "It is no longer there",
  ENOTDIR: "Part of the path is not a folder",
  EISDIR: "A folder is in the way",
  EEXIST: "Something with that name is already there",
  ENOTEMPTY: "The folder is not empty",
  ENAMETOOLONG: "The path is too long",
  EIO: "The disk reported a read or write error",
  ENXIO: "The drive is no longer connected",
  ENODEV: "The drive is no longer connected",
  EMFILE: "Too many files are open",
  ENFILE: "Too many files are open",
  ETIMEDOUT: "The drive took too long to answer",
};
/** A failure in plain words, with the path it concerns when the system names one. */
export function messageOf(error: unknown): string {
  const plain = PLAIN[codeOf(error)];
  if (!plain) return error instanceof Error ? error.message : String(error);
  const where =
    error && typeof error === "object" && "path" in error && typeof error.path === "string"
      ? error.path
      : "";
  return where ? `${plain}: ${where}` : `${plain}.`;
}

export const codeOf = (error: unknown) =>
  error && typeof error === "object" && "code" in error
    ? String(error.code)
    : "";

const ARTWORK_HOSTS = [
  "image.tmdb.org",
  "static.tvmaze.com",
  "media.kitsu.app",
  "media.kitsu.io",
  "coverartarchive.org",
];
const IMAGE = /\.(jpe?g|png|webp)$/i;
// Names music players already read as an album's cover.
const ALBUM_ART = ["cover", "folder", "front", "album", "albumart", "albumartsmall"];
// Names Plex, Jellyfin and Kodi already treat as a title's poster or backdrop.
const ARTWORK = [
  { stem: "poster", from: "posterUrl", taken: ["poster", "folder", "cover", "default"] },
  { stem: "fanart", from: "backdropUrl", taken: ["fanart", "background", "backdrop", "art"] },
] as const;

// Files that describe the video they are named after, beyond subtitles.
const SIDECAR_EXTENSIONS = ["nfo", "jpg", "jpeg", "png", "webp", "tbn"];
// A folder beside the videos that holds their subtitles, as many releases ship them.
const SUBTITLE_FOLDER = /^(subs?|subtitles?)$/i;
// Files that describe the folder they are in: a film's folder, or one season's.
const SEASON_ASSET =
  /^season(-?\d{1,3}|-specials|-all)?(-(poster|fanart|banner|landscape|thumb))?\.(jpe?g|png|webp|tbn)$|^season\.nfo$/i;
const FOLDER_ASSET = new RegExp(
  `^(poster|fanart|folder|cover|default|background|backdrop|art|banner|logo|clearlogo|clearart|landscape|thumb|disc|discart)\\.(jpe?g|png|webp|tbn)$|^movie\\.nfo$|${SEASON_ASSET.source}`,
  "i",
);
// Files that describe a whole show and live in its top folder.
const SHOW_ASSET =
  /^(poster|fanart|folder|cover|default|background|backdrop|art|banner|logo|clearlogo|clearart|landscape|thumb|characterart)\.(jpe?g|png|webp|tbn)$|^tvshow\.nfo$/i;
const SEASON_FOLDER =
  /^(?:(?:season|series|staffel|saison)[ ._-]?\d{1,3}|S\d{1,2}|specials?)$/i;

/** Every video under a folder, however deep; null if the folder is too large to judge. */
async function videosUnder(dir: string, env: PlanEnv): Promise<string[] | null> {
  const { fs, path } = env;
  const found: string[] = [];
  const pending = [dir];
  let seen = 0;
  for (let current = pending.pop(); current; current = pending.pop()) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (++seen > 5000) return null;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (isVideo(entry.name, path)) found.push(full);
    }
  }
  return found;
}

const stemOf = (name: string, ops: PathOps) =>
  name.slice(0, name.length - ops.extname(name).length);
const isVideo = (name: string, ops: PathOps) =>
  VIDEO_EXTENSIONS.includes(ops.extname(name).slice(1).toLowerCase());
/** A video or a track: what a folder's own artwork belongs to. */
const isMedia = (name: string, ops: PathOps) =>
  isVideo(name, ops) || AUDIO_EXTENSIONS.includes(ops.extname(name).slice(1).toLowerCase());

/** Artwork is fetched only over HTTPS from the providers' own image hosts. */
export function isArtworkUrl(value: unknown): value is string {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && ARTWORK_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

const key = (name: string) => name.normalize("NFC").toLowerCase();

const exists = async (p: string, io: PlanFs) => {
  try {
    return await io.lstat(p);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
};
const entriesOf = async (dir: string, io: PlanFs) => {
  try {
    return await io.readdir(dir);
  } catch (error) {
    // A folder the plan has yet to create holds nothing to collide with.
    if (codeOf(error) === "ENOENT") return [];
    throw error;
  }
};
/**
 * Lets other work run: timers, the window's requests. A loop over every file of a large
 * library calls it every `YIELD_EVERY` files, so it never holds up the main process for long.
 */
const giveWay = () =>
  new Promise<void>((resolve) => {
    // setImmediate where there is one, which is Node; the browser has only a timer.
    const soon = (globalThis as { setImmediate?: (run: () => void) => unknown }).setImmediate;
    if (soon) soon(resolve);
    else setTimeout(resolve, 0);
  });
const YIELD_EVERY = 500;
const fingerprint = (stat: PlanStat): Fingerprint => ({
  dev: stat.dev,
  ino: stat.ino,
  size: stat.size,
  mtimeMs: stat.mtimeMs,
});

function isTitleFolder(name: string, media: MediaLike, rendered: string) {
  if (key(name) === key(rendered)) return true;
  const wanted = normalizeTitle(media.title);
  if (!wanted) return false;
  if (normalizeTitle(name) === wanted) return true;
  const parsed = parseStem(name);
  return (
    normalizeTitle(parsed.title) === wanted &&
    (parsed.year === null || !media.year || parsed.year === media.year)
  );
}


async function moveOperation(
  source: string,
  target: string,
  env: PlanEnv,
): Promise<MoveOperation> {
  const stat = await env.fs.lstat(source);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error("Only regular files can be renamed.");
  return { type: "move", source, target, fingerprint: fingerprint(stat) };
}

export async function createPlan(
  selections: Selection[],
  options: PlanOptions,
  env: PlanEnv,
): Promise<Plan> {
  // Shadows the module's own `fs` and `path`, so everything below plans through what it
  // was given: Node's in the app, the example files and plain `/` paths in the preview.
  const { fs, path } = env;
  if (!selections.length) throw new Error("Confirm at least one match first.");
  // Folders that must never be removed: where each file was added from, and above.
  const boundaries = [
    ...new Set(selections.map((item) => item.sourceRoot ?? item.file.root)),
  ];
  const templates = options.templates ?? PLEX_TEMPLATES;
  const operations: Operation[] = [],
    errors: string[] = [],
    previews: Plan["previews"] = [],
    sourceChecks: Plan["sourceChecks"] = [],
    issues: Plan["issues"] = [];
  // Folder listings as they will be once planned folders exist, each name under its key, so
  // a name is found without going through the folder: a large folder is read once per plan.
  const listings = new Map<string, Map<string, string>>();
  const mkdirs = new Map<string, MkdirOperation>();
  type Changes = Plan["previews"][number]["changes"];
  // Per source folder: where its videos are going. Per artwork slot: what would be downloaded.
  const departures = new Map<
    string,
    {
      folders: Set<string>;
      videos: Set<string>;
      kinds: Set<string>;
      /** The top folder each video's title is organised into, when the template has one. */
      titles: Set<string>;
      changes: Changes;
    }
  >();
  const wanted: {
    folder: string;
    stem: string;
    url: string | undefined;
    taken: (name: string) => boolean;
    changes: Changes;
  }[] = [];
  // NFO files on their way to a new name, and the ones that would be written if none arrives.
  const nfos = new Set<string>();
  // Tags are written once every file is in place, and before any imported folder is renamed.
  const tagOps: TagOperation[] = [];
  const unwritten: { target: string; media: Selection["media"]; changes: Changes }[] = [];
  // tvshow.nfo for each show folder, written once every move into it is known.
  const showNfos = new Map<string, { target: string; media: Selection["media"]; changes: Changes }>();
  const list = async (dir: string) => {
    let entries = listings.get(dir);
    if (!entries) {
      entries = new Map();
      for (const name of await entriesOf(dir, fs))
        if (!entries.has(key(name))) entries.set(key(name), name);
      listings.set(dir, entries);
    }
    return entries;
  };
  // Per source folder, read once: its subtitles and sidecars under the stem of the video each
  // is named after. A file goes with the longest video name it starts with, so
  // "Film-2-poster.jpg" belongs to "Film-2.mkv", not "Film.mkv". `suffix` is what follows
  // that name (".en.srt"); a subtitle from a Subs folder named for itself ("2_English.srt")
  // has none, and is named for its language once its video's new name is known.
  type Companion = {
    source: string;
    ext: string;
    subtitle: boolean;
    sidecar: boolean;
    suffix: string | null;
  };
  const companions = new Map<string, Map<string, Companion[]>>();
  async function companionsOf(dir: string) {
    let owned = companions.get(dir);
    if (owned) return owned;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const videoStems = new Set(
      entries
        .filter((entry) => !entry.isDirectory() && isVideo(entry.name, path))
        .map((entry) => stemOf(entry.name, path)),
    );
    const found = new Map<string, Companion[]>();
    const claim = (owner: string, companion: Companion) => {
      const list = found.get(owner) ?? [];
      list.push(companion);
      found.set(owner, list);
    };
    // The stem itself, then each shorter name it continues with "." (or "-" for a sidecar).
    const ownerOf = (stem: string, sidecar: boolean) => {
      if (videoStems.has(stem)) return stem;
      for (let at = stem.length - 1; at > 0; at--)
        if ((stem[at] === "." || (sidecar && stem[at] === "-")) && videoStems.has(stem.slice(0, at)))
          return stem.slice(0, at);
      return null;
    };
    const kindOf = (name: string) => {
      const ext = path.extname(name).slice(1).toLowerCase();
      return { ext, subtitle: SUBTITLE_EXTENSIONS.includes(ext), sidecar: SIDECAR_EXTENSIONS.includes(ext) };
    };
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const kind = kindOf(entry.name);
      if (!kind.subtitle && !kind.sidecar) continue;
      const owner = ownerOf(stemOf(entry.name, path), kind.sidecar);
      if (owner !== null)
        claim(owner, { source: path.join(dir, entry.name), ...kind, suffix: entry.name.slice(owner.length) });
    }
    // Releases often keep subtitles in a Subs folder: loose, or one folder per video named
    // after it. A loose one named after no video belongs to the folder's only video, if it
    // has just one.
    const [only] = videoStems.size === 1 ? videoStems : [];
    for (const folder of entries) {
      if (!folder.isDirectory() || !SUBTITLE_FOLDER.test(folder.name)) continue;
      const subs = path.join(dir, folder.name);
      for (const entry of await fs.readdir(subs, { withFileTypes: true })) {
        const inner = entry.isDirectory() && videoStems.has(entry.name) ? entry.name : null;
        const files = inner
          ? (await fs.readdir(path.join(subs, inner), { withFileTypes: true }))
              .filter((file) => !file.isDirectory())
              .map((file) => ({ folder: path.join(subs, inner), name: file.name }))
          : entry.isDirectory()
            ? []
            : [{ folder: subs, name: entry.name }];
        for (const { folder: from, name } of files) {
          const kind = kindOf(name);
          if (!kind.subtitle) continue;
          const stem = stemOf(name, path);
          const named = ownerOf(stem, false);
          // In a video's own folder, only a name that starts with that video's counts as its.
          const owner = inner ?? named ?? only;
          if (owner === undefined) continue;
          const suffix = named === owner ? name.slice(owner.length) : null;
          claim(owner, { source: path.join(from, name), ...kind, sidecar: false, suffix });
        }
      }
    }
    owned = found;
    companions.set(dir, owned);
    return owned;
  }
  // Reuses an existing folder whose name differs only by case or Unicode form, so one
  // show never ends up split across two folders.
  async function resolveFolder(root: string, names: string[]) {
    let current = root;
    for (const name of names) {
      const siblings = await list(current);
      const existing = siblings.get(key(name));
      current = path.join(current, existing ?? name);
      if (mkdirs.has(key(current))) continue;
      if (existing) {
        if (!(await fs.lstat(current)).isDirectory())
          throw new Error(`A file is in the way of the folder "${name}".`);
      } else {
        siblings.set(key(name), name);
        listings.set(current, new Map());
        mkdirs.set(key(current), { type: "mkdir", target: current });
      }
    }
    return current;
  }
  // Each file's name, rendered once. Rendering is the costliest part of planning that does not
  // wait on the disk, so it gives way to other work every so often.
  const rendered = new Map<Selection, { segments: string[] } | { error: unknown }>();
  for (const [index, selection] of selections.entries()) {
    if (index && index % YIELD_EVERY === 0) await giveWay();
    const { media } = selection;
    try {
      rendered.set(selection, {
        segments: nameOf(templates, media, selection.file.parsed),
      });
    } catch (error) {
      rendered.set(selection, { error });
    }
  }
  /** A fresh copy of the selection's name, folders first; throws why it has none. */
  const segmentsOf = (selection: Selection) => {
    const result = rendered.get(selection)!;
    if ("error" in result) throw result.error;
    return [...result.segments];
  };
  // An imported folder that is itself one title's folder is renamed to the title's name, not
  // given a second title folder inside it: every file added from it is going to that one
  // title, and the folder is already named after it. Maps each such folder to its new path
  // and how many of the template's folders it stands for: one, the title's own (a film, a
  // show, an artist), or two for an imported album folder, which becomes the album's folder
  // inside its artist's.
  const titleRoots = new Map<string, { target: string; depth: number }>();
  if (options.organize !== false) {
    const named = new Map<string, { claim: string[]; depth: number } | null>();
    const claimOf = (selection: Selection, segments: string[]) => {
      const { file, media } = selection;
      const folder = path.basename(file.root);
      if (segments.length > 1 && isTitleFolder(folder, media, segments[0]!)) return segments.slice(0, 1);
      // An album folder: its name is the album's, as the files' tags or the release give it.
      if (
        media.kind === "music" &&
        segments.length > 2 &&
        media.release &&
        isTitleFolder(folder, { kind: "music", title: media.release.title, year: media.release.year }, segments[1]!)
      )
        return segments.slice(0, 2);
      return null;
    };
    for (const selection of selections) {
      const { file, sourceRoot } = selection;
      if (named.get(file.root) === null) continue;
      let segments: string[];
      try {
        segments = segmentsOf(selection);
      } catch {
        // Reported against the file below.
        continue;
      }
      const claim = (sourceRoot ?? file.root) === file.root ? claimOf(selection, segments) : null;
      const before = named.get(file.root);
      named.set(
        file.root,
        claim && (!before || before.claim.join("/") === claim.join("/")) ? { claim, depth: claim.length } : null,
      );
    }
    const claimed = new Set<string>();
    for (const [root, found] of named) {
      const parent = path.dirname(root);
      if (!found || parent === root) continue;
      const [name = "", album] = found.claim;
      let target: string;
      if (album === undefined) {
        target = path.join(parent, name);
        // Another folder already has the name: the title folder is made inside, as usual.
        if (
          claimed.has(key(target)) ||
          (key(name) !== key(path.basename(root)) && (await list(parent)).has(key(name)))
        )
          continue;
      } else {
        // The album folder moves into its artist's folder, which may already be there. An
        // album folder of that name already inside it is added to rather than replaced.
        const existing = (await list(parent)).get(key(name));
        if (existing && (await list(path.join(parent, existing))).has(key(album))) continue;
        if (claimed.has(key(path.join(parent, existing ?? name, album)))) continue;
        target = path.join(await resolveFolder(parent, [name]), album);
      }
      claimed.add(key(target));
      titleRoots.set(root, { target, depth: found.depth });
    }
  }
  // Copies that would take the same name are told apart before anything is planned.
  // Two copies of one track keep their own names, or clash and say so: a quality label is a
  // film's way of telling copies apart, not an album's.
  const versions = nameVersions(selections.filter((selection) => selection.media.kind !== "music"), (selection) => {
    const { file } = selection;
    const segments = segmentsOf(selection);
    return options.organize === false
      ? path.join(path.dirname(file.path), segments.pop()!)
      : path.join(file.root, ...segments);
  });
  for (const selection of selections) {
    const { file, media } = selection;
    const version = versions.get(selection);
    try {
      const stat = await fs.lstat(file.path);
      if (!stat.isFile() || stat.isSymbolicLink())
        throw new Error("Only regular files can be processed.");
      sourceChecks.push({ source: file.path, fingerprint: fingerprint(stat) });
      const parent = path.dirname(file.path);
      const segments = segmentsOf(selection);
      const plainStem = segments.pop()!;
      const newStem = version ? safeName(`${plainStem} - ${version.label}`) : plainStem;
      const extension = path.extname(file.path).toLowerCase();
      const depth = titleRoots.get(file.root)?.depth ?? 0;
      const titleFolder = () =>
        depth ? file.root : resolveFolder(file.root, segments.slice(0, 1));
      const folder =
        options.organize === false
          ? parent
          : await resolveFolder(file.root, segments.slice(depth));
      const target = path.join(folder, newStem + extension);
      const changes: Plan["previews"][number]["changes"] = [];
      const add = (op: Operation) => {
        operations.push(op);
        changes.push({
          source: op.type === "move" ? op.source : null,
          target: op.target,
        });
      };
      previews.push({
        source: file.path,
        target,
        title: media.track?.title || media.episodeTitle || media.title,
        changes,
      });
      if (target !== file.path) {
        add(await moveOperation(file.path, target, env));
        if (version) changes.at(-1)!.note = version.note;
      }
      const oldStem = path.basename(file.path, path.extname(file.path));
      {
        // Files named after the video travel with it: subtitles, its NFO, its artwork. A video
        // that keeps its name still gathers subtitles from a Subs folder beside it.
        const named = ((await companionsOf(parent)).get(oldStem) ?? []).filter(
          ({ subtitle, sidecar }) =>
            (subtitle && options.subtitles !== false) || (sidecar && options.sidecars !== false),
        );
        // Names already spoken for: by what is in the folder, and by what keeps its own suffix.
        const present = await list(folder);
        const used = new Set(named.flatMap(({ suffix }) => (suffix === null ? [] : [key(suffix)])));
        // A subtitle named for itself takes its language as a suffix, numbered when that is
        // taken. Files that share a name (an .idx and its .sub) share the suffix too.
        const tags = new Map<string, string>();
        const tagFor = (source: string) => {
          const stem = key(stemOf(source, path));
          let tag = tags.get(stem);
          if (tag !== undefined) return tag;
          const base = subtitleTag(path.basename(stemOf(source, path)));
          const taken = (candidate: string) =>
            SUBTITLE_EXTENSIONS.some(
              (ext) =>
                used.has(key(`${candidate}.${ext}`)) ||
                present.has(key(`${newStem}${candidate}.${ext}`)),
            );
          for (let n = 1; tag === undefined || taken(tag); n++)
            tag = [base, n > 1 ? n : ""].filter(Boolean).map((part) => `.${part}`).join("");
          tags.set(stem, tag);
          SUBTITLE_EXTENSIONS.forEach((ext) => used.add(key(`${tag}.${ext}`)));
          return tag;
        };
        const naturally = (a: Companion, b: Companion) =>
          a.source.localeCompare(b.source, undefined, { numeric: true });
        const ordered = [
          ...named.filter(({ suffix }) => suffix !== null),
          ...named.filter(({ suffix }) => suffix === null).sort(naturally),
        ];
        for (const { source, ext, suffix } of ordered) {
          const ending = suffix ?? `${tagFor(source)}${path.extname(source)}`;
          const arriving = path.join(folder, `${newStem}${ending}`);
          if (arriving === source) continue;
          add(await moveOperation(source, arriving, env));
          if (ext === "nfo") nfos.add(key(arriving));
        }
      }
      if (target !== file.path) {
        // Remember where this folder's videos are going, for the artwork that belongs to the folder.
        const leaving = departures.get(parent) ?? {
          folders: new Set<string>(),
          videos: new Set<string>(),
          kinds: new Set<string>(),
          titles: new Set<string>(),
          changes,
        };
        if (options.organize !== false && segments.length)
          leaving.titles.add(await titleFolder());
        leaving.folders.add(folder);
        leaving.videos.add(path.basename(file.path));
        leaving.kinds.add(media.kind);
        departures.set(parent, leaving);
      }
      // An NFO already waiting under the new name, which is what a correctly named video has
      // beside it, is kept rather than written over. Whether one is being moved there is only
      // known once every file has been planned.
      const nfoName = `${newStem}.nfo`;
      // A further version shares the NFO written for the plain name.
      // Music players read a track's tags, not an NFO beside it.
      if (
        options.nfo &&
        media.kind !== "music" &&
        !version &&
        !(await list(folder)).has(key(nfoName))
      )
        unwritten.push({ target: path.join(folder, nfoName), media, changes });
      // A show's NFO, like its artwork, belongs to its own folder.
      if (options.nfo && media.kind === "tv" && options.organize !== false && segments.length) {
        const target = path.join(await titleFolder(), "tvshow.nfo");
        if (!showNfos.has(key(target))) showNfos.set(key(target), { target, media, changes });
      }
      // A track's album tags, written into the file where it lands, if its tag space allows.
      if (options.tags && media.kind === "music" && media.release && media.track && env.openTags) {
        const opened = await env.openTags(file.path);
        try {
          const edit =
            opened.links > 1
              ? ({ kind: "skip", reason: "linked" } as const)
              : await planTagEdit(opened.source, albumTagsOf(media.release, media.track), options.tagsOtherFormats);
          if (edit.kind === "edit") {
            tagOps.push({
              type: "tag",
              target,
              fingerprint: fingerprint(stat),
              ranges: edit.ranges.map(({ at, before, after, shift }) => ({
                at,
                before: toBase64(before),
                after: toBase64(after),
                ...(shift ? { shift } : {}),
              })),
            });
            changes.push({ source: null, target, tags: true });
          } else if (edit.kind === "skip")
            changes.push({ source: null, target, tags: false, note: TAG_SKIPS[edit.reason] });
        } finally {
          await opened.close();
        }
      }
      // An album's cover sits beside its tracks, under the name players look for there.
      const cover = media.kind === "music" ? media.release?.coverUrl : undefined;
      if (options.artwork && cover && options.organize !== false && segments.length)
        wanted.push({
          folder,
          stem: "cover",
          url: cover,
          taken: (name) => ALBUM_ART.includes(name),
          changes,
        });
      // Artwork belongs to a title's own folder, so it needs a template that makes one.
      // It is decided after the loop, once everything being moved into each folder is known.
      if (options.artwork && media.kind !== "music" && options.organize !== false && segments.length) {
        const artFolder = await titleFolder();
        for (const { stem, from, taken } of ARTWORK)
          wanted.push({
            folder: artFolder,
            stem,
            url: media[from],
            taken: (name) => (taken as readonly string[]).includes(name),
            changes,
          });
        // A season's poster sits beside its episodes, under the name Plex looks for there.
        const { season } = media;
        if (media.kind === "tv" && season !== undefined) {
          const pattern =
            season === 0
              ? /^season-?(specials|0?0)(-poster)?$/
              : new RegExp(`^season-?0?${season}(-poster)?$`);
          wanted.push({
            folder,
            stem:
              season === 0
                ? "season-specials-poster"
                : `season${String(season).padStart(2, "0")}-poster`,
            url: media.seasonPosterUrl,
            taken: (name) => pattern.test(name),
            changes,
          });
        }
      }
    } catch (error) {
      errors.push(`${file.name}: ${messageOf(error)}`);
      issues.push({ source: file.path, message: messageOf(error) });
    }
  }
  // An NFO the file already had is kept rather than written over. Two copies of one title in
  // different formats share a name, and so share one NFO, whichever of them brought it.
  for (const { target, media, changes } of unwritten) {
    if (nfos.has(key(target))) continue;
    nfos.add(key(target));
    operations.push({ type: "write", target, content: makeNfo(media) });
    changes.push({ source: null, target });
  }
  // A show's own files (tvshow.nfo, its poster and fanart) follow it to its new folder, but only
  // when the whole show is going: every video under the old show folder is in this batch and
  // they all end up under one title.
  if (options.sidecars !== false) {
    const shows = new Map<
      string,
      { titles: Set<string>; planned: Set<string>; flat: boolean; changes: Changes }
    >();
    for (const [dir, leaving] of departures) {
      if (!leaving.kinds.has("tv") || leaving.kinds.size !== 1) continue;
      const inSeason = SEASON_FOLDER.test(path.basename(dir));
      const showDir = inSeason ? path.dirname(dir) : dir;
      const show = shows.get(showDir) ?? {
        titles: new Set<string>(),
        planned: new Set<string>(),
        flat: false,
        changes: leaving.changes,
      };
      leaving.titles.forEach((title) => show.titles.add(title));
      leaving.videos.forEach((name) => show.planned.add(path.join(dir, name)));
      show.flat ||= !inSeason;
      shows.set(showDir, show);
    }
    for (const [showDir, show] of shows) {
      const [title] = show.titles;
      if (
        show.titles.size !== 1 ||
        !title ||
        title === showDir ||
        !boundaries.some((root) => isBelow(showDir, root))
      )
        continue;
      const videos = await videosUnder(showDir, env);
      if (!videos || videos.some((video) => !show.planned.has(video))) continue;
      const occupied = await list(title);
      for (const name of await fs.readdir(showDir)) {
        // Season artwork kept in the show folder goes too, unless the episodes are also
        // in this folder, in which case it follows them in the next step.
        const wantedHere =
          SHOW_ASSET.test(name) || (!show.flat && SEASON_ASSET.test(name));
        if (!wantedHere || occupied.has(key(name))) continue;
        try {
          const source = path.join(showDir, name);
          const op = await moveOperation(source, path.join(title, name), env);
          operations.push(op);
          show.changes.push({ source, target: op.target });
        } catch {
          // Not a regular file: leave it where it is.
        }
      }
    }
  }
  // Artwork and NFO files that describe a whole folder (poster.jpg, movie.nfo, season01-poster.jpg)
  // follow its videos when all of them are going to the same place and none is staying behind.
  const moving = new Set(operations.flatMap((op) => (op.type === "move" ? [op.source] : [])));
  if (options.sidecars !== false)
    for (const [dir, leaving] of departures) {
      const [destination] = leaving.folders;
      if (
        leaving.folders.size !== 1 ||
        leaving.kinds.size !== 1 ||
        !destination ||
        destination === dir ||
        !boundaries.some((root) => isBelow(dir, root))
      )
        continue;
      const entries = await fs.readdir(dir);
      if (entries.some((name) => isMedia(name, path) && !leaving.videos.has(name)))
        continue;
      // A show's episodes land in a season folder, so only season artwork follows them there.
      const belongs = leaving.kinds.has("tv") ? SEASON_ASSET : FOLDER_ASSET;
      const occupied = await list(destination);
      for (const name of entries) {
        if (!belongs.test(name) || occupied.has(key(name))) continue;
        const source = path.join(dir, name);
        if (moving.has(source)) continue;
        try {
          const op = await moveOperation(source, path.join(destination, name), env);
          operations.push(op);
          moving.add(source);
          leaving.changes.push({ source, target: op.target });
        } catch {
          // Not a regular file: leave it where it is.
        }
      }
    }
  // A tvshow.nfo already there, or one following the show from its old folder, is kept.
  const arriving = new Set(operations.map((op) => key(op.target)));
  for (const { target, media, changes } of showNfos.values()) {
    if (arriving.has(key(target))) continue;
    if ((await list(path.dirname(target))).has(key(path.basename(target)))) continue;
    operations.push({ type: "write", target, content: makeShowNfo(media) });
    changes.push({ source: null, target });
  }
  const artwork = new Set<string>();
  // What each folder will be given, by name.
  const arrivals = new Map<string, string[]>();
  const arrive = (op: Operation) => {
    const folder = path.dirname(op.target);
    const names = arrivals.get(folder) ?? [];
    names.push(path.basename(op.target));
    arrivals.set(folder, names);
  };
  operations.forEach(arrive);
  for (const { folder, stem, url, taken, changes } of wanted) {
    const slot = `${key(folder)}/${stem}`;
    if (!isArtworkUrl(url) || artwork.has(slot)) continue;
    artwork.add(slot);
    // Whatever artwork is there, or on its way there, stays; nothing is replaced.
    const present = [...(await list(folder)).values(), ...(arrivals.get(folder) ?? [])].some(
      (name) =>
        IMAGE.test(name) && taken(name.replace(IMAGE, "").toLowerCase()),
    );
    if (present) continue;
    const extension = IMAGE.exec(new URL(url).pathname)?.[0] ?? ".jpg";
    const op: Operation = {
      type: "download",
      url,
      target: path.join(folder, stem + extension.toLowerCase()),
    };
    operations.push(op);
    arrive(op);
    changes.push({ source: null, target: op.target, artwork: true });
  }
  const targets = new Map<string, Operation>(),
    sources = new Set<string>();
  // Enough of a path to tell apart two files with the same name in different folders.
  const shortPath = (file: string) =>
    path.join(path.basename(path.dirname(file)), path.basename(file));
  for (const [index, op] of operations.entries()) {
    if (index && index % YIELD_EVERY === 0) await giveWay();
    try {
      const targetKey = key(op.target);
      const other = targets.get(targetKey);
      if (other)
        throw new Error(
          other.type === "move" && op.type === "move"
            ? `Two operations have the same destination: "${shortPath(other.source)}" and "${shortPath(op.source)}".`
            : "Two operations have the same destination.",
        );
      targets.set(targetKey, op);
      if (op.type === "move") {
        if (sources.has(key(op.source)))
          throw new Error("A source file appears more than once.");
        sources.add(key(op.source));
      }
      if ((await list(path.dirname(op.target))).has(key(path.basename(op.target))))
        throw new Error(
          "Destination already exists (including case-only or Unicode-equivalent names).",
        );
    } catch (error) {
      errors.push(`${path.basename(op.target)}: ${messageOf(error)}`);
      issues.push({ target: op.target, message: messageOf(error) });
    }
  }
  // A folder whose name differs only by case is kept as it is, like any other.
  const renames: RenameOperation[] = [...titleRoots]
    .map(([root, { target }]) => [root, target] as const)
    .filter(([root, target]) => key(root) !== key(target))
    .map(([source, target]) => ({ type: "rename", source, target }));
  if (!operations.length && !tagOps.length && !renames.length && !errors.length)
    errors.push("These files already have their proposed names.");
  const rmdirs =
    options.removeEmpty === false || errors.length
      ? []
      : await emptiedFolders(operations, boundaries, env);
  return {
    id: globalThis.crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    previews,
    sourceChecks,
    // Folders first, parents before children, so every move has somewhere to land;
    // emptied source folders after, children before parents; an imported folder takes
    // its new name last, once nothing else needs its old one.
    operations: [...mkdirs.values(), ...operations, ...tagOps, ...rmdirs, ...renames],
    errors,
    issues,
  };
}

/**
 * Source folders that will hold nothing once the moves are done. A folder qualifies only
 * if every entry in it today is being moved out or is itself a qualifying folder, it lies
 * strictly inside the folder its files were added from, and nothing is being moved into
 * it or below it. Anything else in a folder, hidden files included, keeps it.
 */
async function emptiedFolders(
  operations: Operation[],
  boundaries: string[],
  env: PlanEnv,
): Promise<RmdirOperation[]> {
  const { fs, path } = env;
  const leaving = new Map<string, Set<string>>();
  // Every folder something is moved or written into, and every folder above one.
  const receiving = new Set<string>();
  for (const op of operations) {
    for (
      let dir = key(path.dirname(op.target));
      !receiving.has(dir);
      dir = path.dirname(dir)
    ) {
      receiving.add(dir);
      if (path.dirname(dir) === dir) break;
    }
    if (op.type !== "move") continue;
    const from = path.dirname(op.source);
    if (from === path.dirname(op.target)) continue;
    if (!leaving.has(from)) leaving.set(from, new Set());
    leaving.get(from)!.add(path.basename(op.source));
  }
  const removable = (dir: string) =>
    boundaries.some((root) => isBelow(dir, root)) &&
    !receiving.has(key(dir));
  const removed = new Set<string>();
  // Deepest first, so a parent is judged after the children that might empty it.
  const deeper = (a: string, b: string) => b.length - a.length;
  const pending = [...leaving.keys()].sort(deeper);
  for (let dir = pending.shift(); dir; dir = pending.shift()) {
    if (removed.has(dir) || !removable(dir)) continue;
    const moved = leaving.get(dir);
    const left = (await entriesOf(dir, fs)).filter(
      (name) => !moved?.has(name) && !removed.has(path.join(dir!, name)),
    );
    if (left.length) continue;
    removed.add(dir);
    // Its parent, after every folder at least as deep.
    const parent = path.dirname(dir);
    let low = 0,
      high = pending.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pending[middle]!.length >= parent.length) low = middle + 1;
      else high = middle;
    }
    pending.splice(low, 0, parent);
  }
  return [...removed]
    .sort((a, b) => b.length - a.length)
    .map((target) => ({ type: "rmdir", target }));
}



// Shared with core/files.ts, which carries these plans out.
export {
  ARTWORK_HOSTS,
  entriesOf,
  exists,
  giveWay,
  isVideo,
  key,
  stemOf,
  YIELD_EVERY,
};

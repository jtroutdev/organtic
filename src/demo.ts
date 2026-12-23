// Browser preview: the real queue logic over example files and a canned catalogue.
// Nothing here reads or renames local files or contacts a metadata source.
import type { MediaApi } from "../core/api.ts";
import { STOPPED, STOPPED_BEFORE, UNDO_STOPPED } from "../core/batch.ts";
import { parseMediaPath } from "../core/parse.ts";
import { musicParsed, trackHints } from "../core/music.ts";
import { bufferSource } from "../core/tags.ts";
import { createPlan } from "../core/plan.ts";
import type { PathOps, PlanFs } from "../core/plan.ts";
import { Providers } from "../core/providers.ts";
import { Session } from "../core/session.ts";
import type { Planner } from "../core/session.ts";
import { DEFAULT_SETTINGS, mergeSettings } from "../core/settings.ts";
import { commonFolder } from "../core/paths.ts";
import type {
  BatchChange,
  BatchSummary,
  MediaFile,
  QueueUpdate,
  BatchProgress,
  Reading,
  SourcesState,
} from "../core/types.ts";

const ROOT = "/Example media";
// One album, read from its folder and file names as untagged files are.
const ALBUM_FOLDER = "Radiohead - OK Computer (1997) [FLAC]";
const ALBUM_TRACKS = ["Airbag", "Paranoid Android", "Subterranean Homesick Alien", "Exit Music (For a Film)", "Let Down", "Karma Police", "Fitter Happier", "Electioneering", "Climbing Up the Walls", "No Surprises", "Lucky", "The Tourist"];
function albumFiles() {
  return ALBUM_TRACKS.map((title, index) => `${ALBUM_FOLDER}/${String(index + 1).padStart(2, "0")} - ${title}.flac`);
}
const severance = "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E0";
const EXAMPLE_FILES = [
  `${severance}1.1080p.WEB-DL-GRP.mkv`,
  "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E02E03.1080p.WEB-DL-GRP.mkv",
  `${severance}4.1080p.WEB-DL-GRP.mkv`,
  `${severance}5.1080p.WEB-DL-GRP.mkv`,
  ...[1, 2, 3, 4].map(
    (n) => `[SubsPlease] Sousou no Frieren - 0${n} (1080p) [A${n}F3B2C9].mkv`,
  ),
  "The Bear/Season 2/06 - fishes.mkv",
  "The Bear/Season 2/07 - forks.mkv",
  "The Bear/Season 2/11.mkv",
  "Arrival.2016.1080p.BluRay.x264-GRP/grp-arrival.mkv",
  "Arrival.2016.1080p.BluRay.x264-GRP/Sample/arrival-sample.mkv",
  "Arrival.2016.1080p.BluRay.x264-GRP/Featurettes/Making Of.mkv",
  "Dune.2021.2160p.WEB-DL.mkv",
  "Dune.2021.1080p.BluRay.mkv",
  "Solaris.mkv",
  ...albumFiles(),
];

/** Two issues of the album, so the one with the files' track count is the one suggested. */
const RELEASES = [
  { id: "0b6b4ba0-d36f-47bd-b4ea-6a5b91842d29", date: "1997-05-21", country: "GB", disambiguation: "", media: [ALBUM_TRACKS] },
  {
    id: "5d3e5f3a-9e61-4b3e-8a8e-2f6c0e6a1c4b",
    date: "2009-03-24",
    country: "GB",
    disambiguation: "collector's edition",
    media: [ALBUM_TRACKS, ["Polyethylene (Parts 1 & 2)", "Pearly*", "Meeting in the Aisle", "A Reminder", "Melatonin", "Palo Alto", "How I Made My Millions", "Airbag (live)"]],
  },
];
const releaseJson = (release: (typeof RELEASES)[number]) => ({
  id: release.id,
  title: "OK Computer",
  date: release.date,
  country: release.country,
  disambiguation: release.disambiguation,
  "artist-credit": [{ name: "Radiohead" }],
  "track-count": release.media.flat().length,
  "cover-art-archive": { front: true },
  media: release.media.map((titles, disc) => ({
    position: disc + 1,
    format: "CD",
    "track-count": titles.length,
    tracks: titles.map((title, index) => ({
      id: `${release.id.slice(0, 24)}${String(disc * 100 + index + 1).padStart(12, "0")}`,
      position: index + 1,
      title,
      // Lengths for the track list to show; not the album's real ones.
      length: 180000 + ((index * 37) % 11) * 17000,
    })),
  })),
});

const SHOWS = [
  {
    id: 95396,
    name: "Severance",
    first_air_date: "2022-02-17",
    words: ["severance"],
    overview:
      "Mark leads a team of office workers whose memories have been surgically divided.",
    seasons: {
      1: ["Good News About Hell", "Half Loop", "In Perpetuity", "The You You Are", "The Grim Barbarity of Optics and Design", "Hide and Seek", "Defiant Jazz", "What's for Dinner?", "The We We Are"],
    },
  },
  {
    id: 209867,
    name: "Frieren: Beyond Journey's End",
    first_air_date: "2023-09-29",
    words: ["frieren"],
    overview:
      "An elf mage outlives her adventuring party and sets out to understand the people she travelled with.",
    seasons: {
      1: ["The Journey's End", "It Didn't Have to Be Magic...", "Killing Magic", "The Land Where Souls Rest", "Phantoms of the Dead", "The Hero of the Village"],
    },
  },
  {
    id: 136315,
    name: "The Bear",
    first_air_date: "2022-06-23",
    words: ["bear"],
    overview:
      "A fine-dining chef returns to Chicago to run his family's sandwich shop.",
    seasons: {
      1: ["System", "Hands", "Brigade", "Dogs", "Sheridan", "Ceres", "Review", "Braciole"],
      2: ["Beef", "Pasta", "Sundae", "Honeydew", "Pop", "Fishes", "Forks", "Bolognese", "Omelette", "The Bear"],
    },
  },
] as const;
const FILMS = [
  { id: 329865, title: "Arrival", release_date: "2016-11-10", overview: "A linguist is recruited to communicate with visitors whose ships have appeared around the world." },
  { id: 10547, title: "The Arrival", release_date: "1996-05-31", overview: "A radio astronomer intercepts a signal and uncovers a conspiracy." },
  { id: 438631, title: "Dune", release_date: "2021-09-15", overview: "Paul Atreides travels to the desert planet Arrakis." },
  { id: 841, title: "Dune", release_date: "1984-12-14", overview: "David Lynch's adaptation of the Frank Herbert novel." },
  { id: 593, title: "Solaris", release_date: "1972-03-20", overview: "Andrei Tarkovsky. A psychologist is sent to a station orbiting a sentient ocean planet." },
  { id: 2103, title: "Solaris", release_date: "2002-11-27", overview: "Steven Soderbergh. A psychologist investigates a crew's strange behaviour above Solaris." },
];

// `?busy=N` has MusicBrainz answer its first N requests as busy, to see how lookups show the wait.
let busyLeft =
  Number(new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search).get("busy")) || 0;

// `?lookups=N` makes each answer take N milliseconds, to see what can be done meanwhile.
const answerAfter =
  Number(new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search).get("lookups")) || 350;

async function catalogue(url: URL): Promise<Response> {
  // A real source takes a moment; without this, progress and cancelling never show.
  await new Promise((resolve) => setTimeout(resolve, answerAfter));
  if (url.hostname === "musicbrainz.org" && busyLeft > 0) {
    busyLeft--;
    return new Response("", { status: 503 });
  }
  if (url.hostname === "musicbrainz.org") {
    const id = /^\/ws\/2\/release\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1];
    if (!id)
      return Response.json({
        releases: /ok computer/i.test(url.searchParams.get("query") ?? "") ? RELEASES.map(releaseJson) : [],
      });
    const release = RELEASES.find((item) => item.id === id);
    return release ? Response.json(releaseJson(release)) : new Response("", { status: 404 });
  }
  // Only TMDB and MusicBrainz are canned; the other sources have nothing to add.
  if (url.hostname !== "api.themoviedb.org")
    return Response.json(url.hostname === "kitsu.io" ? { data: [] } : []);
  const at = url.pathname.replace("/3/", "");
  const query = (url.searchParams.get("query") ?? "").toLowerCase();
  const year = url.searchParams.get("year");
  if (at === "search/tv")
    return Response.json({
      results: SHOWS.filter((show) =>
        show.words.some((word) => query.includes(word)),
      ),
    });
  if (at === "search/movie")
    return Response.json({
      results: FILMS.filter(
        (film) =>
          film.title.toLowerCase().includes(query) &&
          (!year || film.release_date.startsWith(year)),
      ),
    });
  // One example ordering: The Bear's second season as if a disc set had shuffled it.
  if (at === "tv/136315/episode_groups")
    return Response.json({
      results: [{ id: "0000beef0001", name: "Disc set", type: 3 }],
    });
  if (at === "tv/episode_group/0000beef0001") {
    const titles = SHOWS[2].seasons[2];
    const disc = [6, 7, 1, 2, 3, 4, 5, 8, 9, 10];
    return Response.json({
      groups: [
        {
          order: 2,
          episodes: disc.map((number, order) => ({
            id: 136315200 + number,
            name: titles[number - 1],
            season_number: 2,
            episode_number: number,
            order,
          })),
        },
      ],
    });
  }
  const [, id, season] = /^tv\/(\d+)(?:\/season\/(\d+))?$/.exec(at) ?? [];
  const show = SHOWS.find((item) => String(item.id) === id);
  const seasons: Record<string, readonly string[]> = show?.seasons ?? {};
  if (show && !season)
    return Response.json({
      seasons: Object.entries(seasons).map(([number, titles]) => ({
        season_number: Number(number),
        episode_count: titles.length,
      })),
    });
  const titles = season ? seasons[season] : undefined;
  if (!titles) return new Response("", { status: 404 });
  return Response.json({
    episodes: titles.map((name, index) => ({
      id: Number(id) * 1000 + Number(season) * 100 + index,
      episode_number: index + 1,
      name,
    })),
  });
}

// `?shows=N` adds N generated shows of 12 episodes each, for checking by hand how the window
// copes with a large library. The catalogue knows none of them.
const WORDS = ["Amber", "Birch", "Cobalt", "Dune", "Ember", "Fable", "Garnet", "Harbor", "Ivory", "Juniper", "Kestrel", "Lantern", "Meadow", "Nimbus", "Orchid", "Pebble", "Quarry", "Raven", "Saffron", "Thistle", "Umber", "Velvet", "Willow", "Yarrow", "Zephyr", "Alder", "Bramble", "Cinder", "Drift", "Echo", "Fennel", "Glacier", "Hollow", "Indigo", "Jasper", "Kelp", "Lumen", "Marble", "Nettle", "Opal"];
function generatedFiles() {
  const shows = Math.min(
    Number(
      new URLSearchParams(
        (globalThis as { location?: { search?: string } }).location?.search,
      ).get("shows"),
    ) || 0,
    WORDS.length * (WORDS.length - 1),
  );
  const files: string[] = [];
  for (let index = 0; index < shows; index++) {
    const first = WORDS[Math.floor(index / (WORDS.length - 1))]!;
    const second = WORDS.filter((word) => word !== first)[index % (WORDS.length - 1)]!;
    for (let episode = 1; episode <= 12; episode++)
      files.push(`Generated/${first} ${second}/Season 01/${first}.${second}.S01E${String(episode).padStart(2, "0")}.1080p.mkv`);
  }
  return files;
}

let files: MediaFile[] = [];
function exampleFiles(): MediaFile[] {
  return [...EXAMPLE_FILES, ...generatedFiles()].map((relative, index) => {
    const path = `${ROOT}/${relative}`;
    const base = { id: `example-${index}`, path, root: ROOT, name: relative.split("/").at(-1)!, size: 2 ** 30 };
    if (!path.endsWith(".flac")) return { ...base, parsed: parseMediaPath(path, ROOT) };
    const track = trackHints(path, ROOT, {});
    return { ...base, size: 2 ** 25, track, parsed: musicParsed(track) };
  });
}

/**
 * The example files as a filesystem the planner can read. Nothing is ever written: the preview
 * plans with the same `createPlan` the desktop app uses, so what it shows is what the app
 * would do, options and all.
 */
/**
 * Files beside the videos that the queue never lists but the planner finds: a subtitle, an NFO
 * already written, a show's own poster. Without them, three of Preview's options would have
 * nothing to act on and would look as if they did nothing.
 */
const SIDECAR_FILES = [
  "Severance.S01.1080p.WEB-DL-GRP/Severance.S01E01.1080p.WEB-DL-GRP.en.srt",
  "The Bear/Season 2/06 - fishes.nfo",
  "The Bear/poster.jpg",
  "Arrival.2016.1080p.BluRay.x264-GRP/fanart.jpg",
  `${ALBUM_FOLDER}/cover.jpg`,
];

function memoryPlanFs(files: MediaFile[]): PlanFs {
  const sizes = new Map<string, number>([
    ...files.map((file): [string, number] => [file.path, file.size]),
    ...SIDECAR_FILES.map((name): [string, number] => [`${ROOT}/${name}`, 40_000]),
  ]);
  const children = new Map<string, Set<string>>();
  const add = (dir: string, name: string) => {
    let held = children.get(dir);
    if (!held) children.set(dir, (held = new Set()));
    held.add(name);
  };
  for (const where0 of sizes.keys()) {
    let where = where0;
    for (let parent = posix.dirname(where); parent && parent !== where; parent = posix.dirname(where)) {
      add(parent, posix.basename(where));
      where = parent;
    }
  }
  const entry = (dir: string, name: string) => ({
    name,
    isDirectory: () => children.has(posix.join(dir, name)),
  });
  const missing = (where: string) =>
    Object.assign(new Error(`ENOENT: no such file or directory, ${where}`), { code: "ENOENT" });
  return {
    readdir: ((dir: string, options?: { withFileTypes: true }) => {
      const held = children.get(dir);
      if (!held) return Promise.reject(missing(dir));
      const names = [...held].sort();
      return Promise.resolve(
        options?.withFileTypes ? names.map((name) => entry(dir, name)) : names,
      );
    }) as PlanFs["readdir"],
    lstat: (file: string) => {
      const folder = children.has(file);
      const size = sizes.get(file);
      if (!folder && size === undefined) return Promise.reject(missing(file));
      return Promise.resolve({
        isFile: () => !folder,
        isDirectory: () => folder,
        isSymbolicLink: () => false,
        dev: 1,
        ino: 0,
        size: size ?? 0,
        mtimeMs: 0,
      });
    },
  };
}

/**
 * Paths here are always written with `/`, and the planner only ever joins names it has made
 * safe, so this needs none of `node:path`'s handling of `..` or of drive letters.
 */
const posix: PathOps = {
  sep: "/",
  join: (...parts) => parts.filter(Boolean).join("/").replace(/\/{2,}/g, "/"),
  dirname: (file) => {
    const at = file.lastIndexOf("/");
    return at > 0 ? file.slice(0, at) : at === 0 ? "/" : ".";
  },
  basename: (file, suffix) => {
    const name = file.slice(file.lastIndexOf("/") + 1);
    return suffix && name !== suffix && name.endsWith(suffix)
      ? name.slice(0, -suffix.length)
      : name;
  },
  extname: (file) => {
    const name = file.slice(file.lastIndexOf("/") + 1);
    const at = name.lastIndexOf(".");
    return at > 0 ? name.slice(at) : "";
  },
};

/**
 * The start of an example track as the flac encoder leaves it: stream information, a short
 * comment block and padding for tags to grow into. The album's last two tracks have no
 * padding, to show a file whose tags are left as they are.
 */
function exampleTagSpace(file: string) {
  const roomy = !/ - (Lucky|The Tourist)\.flac$/.test(file);
  const vendor = new TextEncoder().encode("reference libFLAC 1.4.3");
  const comment = [vendor.length, 0, 0, 0, ...vendor, 0, 0, 0, 0];
  const padding = roomy ? [0x81, 0, 0x10, 0, ...new Uint8Array(0x1000)] : [];
  return new Uint8Array([
    ...new TextEncoder().encode("fLaC"),
    0, 0, 0, 34, ...new Uint8Array(34),
    roomy ? 4 : 0x84, 0, 0, comment.length, ...comment,
    ...padding,
  ]);
}

/** The real planner, over the example files. */
const planner: Planner = {
  createPlan(selections, options) {
    return createPlan(selections, options, {
      fs: memoryPlanFs(files),
      path: posix,
      openTags: async (file) => ({
        source: bufferSource(exampleTagSpace(file)),
        links: 1,
        close: async () => {},
      }),
    });
  },
  async applyPlan(plan, signal, onProgress) {
    // Nothing is moved here, but the batch takes long enough to watch its progress and stop it.
    const total = plan.operations.length;
    const step = Math.max(1, Math.ceil(total / 60));
    // About three seconds in all, however many operations.
    const pause = Math.max(50, 3000 / Math.ceil(total / step));
    let done = 0;
    // The checks before the first change, which can take a while on a network share.
    await new Promise((resolve) => setTimeout(resolve, 800));
    if (signal?.aborted) throw Object.assign(new Error(STOPPED_BEFORE), { started: false });
    onProgress?.(0, total);
    for (; done < total; done = Math.min(total, done + step)) {
      if (signal?.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, pause));
      onProgress?.(Math.min(total, done + step), total);
    }
    if (done < total) {
      batches.unshift({
        id: plan.id,
        createdAt: plan.createdAt,
        count: total,
        status: "interrupted",
        stopped: STOPPED,
        operations: plan.operations.map((op, index) => ({
          type: op.type,
          source: op.type === "move" || op.type === "rename" ? op.source : undefined,
          target: op.target,
          outcome: index < done ? ("done" as const) : ("pending" as const),
        })),
      });
      return { id: plan.id, completed: done, warnings: [], renamed: [], stopped: STOPPED };
    }
    batches.unshift({
      id: plan.id,
      createdAt: plan.createdAt,
      count: plan.operations.length,
      status: "complete",
      operations: plan.operations.map((op) => ({
        type: op.type,
        source: op.type === "move" || op.type === "rename" ? op.source : undefined,
        target: op.target,
        outcome: "done" as const,
      })),
    });
    return { id: plan.id, completed: plan.operations.length, warnings: [], renamed: [] };
  },
};

// One batch that stopped part-way, so History has every outcome to show.
const FARGO = `${ROOT}/Fargo (1996)`;
type DemoBatch = Omit<BatchSummary, "outcomes" | "root"> & { operations: BatchChange[] };
/** A batch as History lists it, worked out as the desktop app does from its record. */
const summarise = ({ operations, ...batch }: DemoBatch): BatchSummary => {
  const outcomes: BatchSummary["outcomes"] = {};
  for (const op of operations) outcomes[op.outcome] = (outcomes[op.outcome] ?? 0) + 1;
  const root = commonFolder(operations.flatMap((op) => (op.source ? [op.source, op.target] : [op.target])));
  return { ...batch, outcomes, root };
};
const batches: DemoBatch[] = [
  {
    id: "example-interrupted",
    createdAt: "2026-10-10T19:42:00.000Z",
    count: 5,
    status: "interrupted",
    stopped: `The disk is full: ${FARGO}/Fargo (1996).nfo`,
    operations: [
      { type: "mkdir", target: FARGO, outcome: "done" },
      {
        type: "move",
        source: `${ROOT}/Fargo.1996.1080p.BluRay-GRP/fargo.mkv`,
        target: `${FARGO}/Fargo (1996).mkv`,
        outcome: "done",
      },
      {
        type: "download",
        target: `${FARGO}/poster.jpg`,
        outcome: "skipped",
        message: "The image source could not be reached.",
      },
      {
        type: "write",
        target: `${FARGO}/Fargo (1996).nfo`,
        outcome: "failed",
        message: `The disk is full: ${FARGO}/Fargo (1996).nfo`,
      },
      { type: "rmdir", target: `${ROOT}/Fargo.1996.1080p.BluRay-GRP`, outcome: "pending" },
    ],
  },
];
const listeners: ((update: QueueUpdate) => void)[] = [];
const progressListeners: ((progress: BatchProgress) => void)[] = [];
const reportProgress = (kind: BatchProgress["kind"]) => (done: number, total: number) =>
  progressListeners.forEach((listener) => listener({ kind, done, total }));
const readingListeners: ((reading: Reading | null) => void)[] = [];
const reportReading = (reading: Reading | null) => readingListeners.forEach((listener) => listener(reading));
/** Stops the batch or undo running in the preview. */
let stopRunning = () => {};
/**
 * The preview contacts no source, the Cover Art Archive included, so an album's cover is stood
 * in for by a plain square with a shade worked out from its address.
 */
const exampleCover = (address: string) => {
  let hue = 0;
  for (let at = 0; at < address.length; at++) hue = (hue + address.charCodeAt(at)) % 360;
  const square = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="oklch(55% 0.12 ${hue})"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(square)}`;
};
function withExampleCovers<T extends { groups: QueueUpdate["groups"] }>(update: T): T {
  const copy = structuredClone(update);
  for (const group of copy.groups)
    for (const candidate of group.candidates)
      for (const field of ["posterUrl", "posterThumbUrl"] as const)
        if (candidate[field]?.startsWith("https://coverartarchive.org/")) candidate[field] = exampleCover(candidate[field]);
  return copy;
}
const providers = new Providers({ fetcher: catalogue });
providers.setToken("example");
let settings = DEFAULT_SETTINGS;
let sources: SourcesState = { tmdb: "session", tvdb: "none", canSave: false };
const session = new Session({
  providers,
  planner,
  settings,
  onUpdate: (update) => {
    const shown = withExampleCovers(update);
    listeners.forEach((listener) => listener(shown));
  },
  // As the desktop app does: a burst of changes arrives as one update.
  defer: (flush) => setTimeout(flush, 16),
});
// `?reading=N` makes each step of reading take N milliseconds.
const slow = Number(new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search).get("reading")) || 60;
// Reading takes a moment here, as a folder on a disk or a network drive does.
async function addExamples() {
  const all = exampleFiles();
  let going = true;
  stopRunning = () => (going = false);
  for (let found = 0; found < all.length; found += 3) {
    reportReading({ files: found });
    await new Promise((resolve) => setTimeout(resolve, slow));
    if (!going) return reportReading(null);
  }
  const added = session.fresh(all).length;
  const done = putExamples();
  reportReading({ files: all.length, added });
  await done;
}
const putExamples = () => session.addFiles({
    files: (files = exampleFiles()),
    unread: [
      { path: `${ROOT}/Private`, reason: "Permission was denied" },
      { path: `${ROOT}/Latest.mkv`, reason: "A link to another place; links are not followed" },
    ],
  });

export const demoApi: MediaApi = {
  desktop: false,
  async load() {
    void putExamples();
    return {
      queue: withExampleCovers(session.state()),
      settings,
      sources,
      about: { version: __APP_VERSION__, logFile: null },
      // The preview keeps nothing between visits.
      saved: null,
    };
  },
  async restoreQueue() {
    throw new Error("The browser preview keeps no queue between visits.");
  },
  onQueue: (listener) => void listeners.push(listener),
  onProgress: (listener) => void progressListeners.push(listener),
  onReading: (listener) => void readingListeners.push(listener),
  // The browser zooms the preview itself.
  onSettings: () => {},
  stop: async () => stopRunning(),
  // The preview keeps no log.
  showLog: async () => {},
  addFiles: addExamples,
  addFolder: addExamples,
  addDropped: addExamples,
  search: (key, request) => session.search(key, request),
  choose: (key, index) => session.choose(key, index),
  confirm: async (key) => session.confirm(key),
  confirmSuggested: async () => session.confirmSuggested(),
  cancelLookups: async () => session.cancelLookups(),
  remove: async (keys) => session.remove(keys),
  clear: async () => session.clear(),
  include: (fileId) => session.include(fileId),
  exclude: async (fileId, excluded) => session.exclude(fileId, excluded),
  setEpisode: (fileId, numbers) => session.setEpisode(fileId, numbers),
  setTrack: (fileId, numbers) => session.setTrack(fileId, numbers),
  setNumbering: (key, numbering) => session.setNumbering(key, numbering),
  setOrdering: (key, id, keepNumbers) => session.setOrdering(key, id, keepNumbers),
  moveFiles: (fileIds, targetKey) => session.moveFiles(fileIds, targetKey),
  chooseDestination: async (key) => session.setDestination(key, `${ROOT}/Library`),
  resetDestination: async (key) => session.setDestination(key, null),
  preview: () => session.preview(),
  async apply(planId) {
    const controller = new AbortController();
    stopRunning = () => controller.abort();
    try {
      return await session.apply(planId, controller.signal, reportProgress("apply"));
    } finally {
      stopRunning = () => {};
    }
  },
  history: async () => batches.map(summarise),
  async batch(batchId) {
    // As long as reading a record from disk might take, so the wait can be seen.
    await new Promise((resolve) => setTimeout(resolve, 400));
    return structuredClone(batches.find((item) => item.id === batchId)?.operations ?? []);
  },
  // History asks on the page before it calls either of these.
  async removeBatch(batchId) {
    const index = batches.findIndex((item) => item.id === batchId);
    if (index >= 0) batches.splice(index, 1);
    return {};
  },
  async undo(batchId) {
    const batch = batches.find((item) => item.id === batchId);
    if (!batch) return {};
    const progress = reportProgress("undo");
    const total = batch.operations.filter((op) => op.outcome !== "pending").length;
    const controller = new AbortController();
    stopRunning = () => controller.abort();
    try {
      for (let done = 0; done <= total; done++) {
        if (controller.signal.aborted)
          throw new Error(UNDO_STOPPED);
        progress(done, total);
        if (done < total) await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } finally {
      stopRunning = () => {};
    }
    batch.status = "undone";
    return {};
  },
  async saveSettings(input) {
    settings = mergeSettings(input, settings);
    session.updateSettings(settings);
    return settings;
  },
  async setToken(token) {
    sources = { ...sources, tmdb: token.trim() ? "session" : "none" };
    return sources;
  },
  async setTvdbKey(key) {
    sources = { ...sources, tvdb: key.trim() ? "session" : "none" };
    return { sources };
  },
  async openReference() {},
  async openSourcePage() {},
};

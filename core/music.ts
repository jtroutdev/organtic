/**
 * Music: what a track's tags and path say, how tracks are grouped into albums, how MusicBrainz
 * releases are ranked against an album, and which track of a release each file is. Track
 * names are rendered in `core/naming.ts`. Like `core/plan.ts` it imports nothing from Node, so the browser preview can
 * use it too.
 */
import { givingWay } from "./giveWay.ts";
import { normalizedSimilarity, normalizeTitle, titleSimilarity } from "./parse.ts";
import { parentOf } from "./paths.ts";
import type { AudioTags } from "./tags.ts";
import type { ParsedName } from "./types.ts";

/** What one audio file says about itself: its tags first, then its folders and name. */
export interface TrackHints {
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  disc: number | null;
  track: number | null;
  /** How many tracks and discs the album has, when the tags say. */
  trackTotal: number | null;
  discTotal: number | null;
  year: number | null;
  /** The MusicBrainz release a tagger already matched the file to. */
  releaseId: string | null;
  durationMs: number | null;
  /** The folder that holds the album: the file's own, or the one above a disc folder. */
  albumFolder: string;
}

export interface TrackFile {
  id: string;
  path: string;
  hints: TrackHints;
}

/** Tracks that should share one match: the files of one album. */
export interface AlbumGroup {
  key: string;
  album: string;
  /** The album artist, or the one artist every track shares; "Various Artists" when they differ. */
  artist: string | null;
  year: number | null;
  /** Set when every file names the same MusicBrainz release. */
  releaseId: string | null;
  fileIds: string[];
}

/** A MusicBrainz release as a search returns it. */
export interface ReleaseCandidate {
  /** The release's MusicBrainz ID, a UUID. */
  id: string;
  title: string;
  artist: string;
  year: number | null;
  /** "2004-05-17", as precise as MusicBrainz knows it. */
  date: string | null;
  country: string | null;
  /** The media in words: "CD", "2×CD", "CD + DVD", "Digital Media". */
  format: string;
  trackCount: number;
  /** MusicBrainz's note telling apart releases of the same name, such as "deluxe edition". */
  disambiguation: string;
  sourceUrl: string;
  /** The MusicBrainz ID of the release group, the album all its editions belong to. */
  releaseGroupId?: string;
}

export interface ReleaseTrack {
  /** The track's MusicBrainz ID. */
  id: string;
  recordingId: string;
  disc: number;
  position: number;
  title: string;
  artist: string;
  lengthMs: number | null;
}

/** A release with its track list, as a lookup returns it. */
export interface Release extends ReleaseCandidate {
  discCount: number;
  tracks: ReleaseTrack[];
  /** The Cover Art Archive's front image, when the release has one. */
  coverUrl?: string | null;
}

export interface RankedRelease {
  candidate: ReleaseCandidate;
  score: number;
  fit: string;
}

const DISC_FOLDER = /^(?:cd|dis[ck])\s*[-_.]?\s*(\d{1,2})\b/i;
const VARIOUS = "Various Artists";

const segmentsOf = (path: string) => path.split(/[\\/]+/).filter(Boolean);
const stemOf = (name: string) => name.replace(/\.[^.]+$/, "");
const tidy = (text: string) =>
  text
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** An album folder's name: "Artist - Album (2004)", "Album [2004]", "2004 - Album". */
function albumFolderHints(name: string): { artist?: string; album?: string; year?: number } {
  // Format tags such as "[FLAC]" go; an edition such as "(Deluxe Edition)" is left for the search to weigh.
  let rest = tidy(name)
    .replace(/\s*\[(?:flac|mp3|aac|alac|ogg|opus|web|cd|vinyl|\d+ ?kbps|24.?bit[^\]]*)\]\s*/gi, " ")
    .trim();
  let year: number | undefined;
  const trailing = /\s*[([](\d{4})[)\]]\s*$/.exec(rest);
  const leading = /^[([]?(\d{4})[)\]]?\s*-?\s+/.exec(rest);
  const found = trailing ?? leading;
  if (found && Number(found[1]) >= 1900 && Number(found[1]) <= 2999) {
    year = Number(found[1]);
    rest = trailing ? rest.slice(0, trailing.index) : rest.slice(found[0].length);
  }
  const split = /^(.+?) - (.+)$/.exec(rest);
  if (split) return { artist: split[1]!.trim(), album: split[2]!.trim(), year };
  return { album: rest || undefined, year };
}

/**
 * What a file's name says: "01 - Title", "01. Title", "1-03 Title" (disc and track), with an
 * artist in front of the title dropped when it is the album's artist.
 */
function fileNameHints(stem: string, artists: (string | null | undefined)[]) {
  const name = tidy(stem);
  let disc: number | undefined;
  let track: number | undefined;
  let title = name;
  const discTrack = /^(\d{1,2})[-.](\d{1,3})(?:\s*[-.)]\s*|\s+)(.+)$/.exec(name);
  const plain = /^(\d{1,3})(?:\s*[-.)]\s*|\s+)(.+)$/.exec(name);
  if (discTrack && Number(discTrack[1]) <= 20) {
    disc = Number(discTrack[1]);
    track = Number(discTrack[2]);
    title = discTrack[3]!;
  } else if (plain) {
    track = Number(plain[1]);
    title = plain[2]!;
  }
  const split = /^(.+?) - (.+)$/.exec(title);
  const known = artists.filter(Boolean).map((artist) => normalizeTitle(artist!));
  if (split && known.includes(normalizeTitle(split[1]!))) title = split[2]!;
  return { disc, track: track && track <= 999 ? track : undefined, title: title.trim() };
}

/** An audio file as the queue reads any file's name: its album and year, of the music kind. */
export function musicParsed(track: TrackHints): ParsedName {
  return {
    title: track.album ?? track.title,
    year: track.year,
    kind: "music",
    season: null,
    episode: null,
    episodeEnd: null,
    episodeTitle: null,
    airDate: null,
    releaseGroup: null,
    skip: null,
  };
}

/**
 * Everything a file says about the track it holds. Tags win over the path; the path fills what
 * the tags leave out. Folders above the import's own folder are never read, since they say
 * nothing about what was imported.
 */
export function trackHints(path: string, root: string, tags: AudioTags): TrackHints {
  const rootSegments = segmentsOf(root);
  const segments = segmentsOf(path);
  // The import's own folder counts, so importing one album folder still reads its name.
  const inside = segments.slice(Math.max(0, rootSegments.length - 1));
  const fileName = inside.pop() ?? "";
  let albumFolder = parentOf(path);
  let folderDisc: number | undefined;
  const parent = inside.at(-1);
  if (parent && DISC_FOLDER.test(parent)) {
    folderDisc = Number(DISC_FOLDER.exec(parent)![1]);
    inside.pop();
    albumFolder = parentOf(albumFolder);
  }
  const fromFolder = inside.length ? albumFolderHints(inside.at(-1)!) : {};
  const artistFolder = inside.length > 1 ? tidy(inside.at(-2)!) : undefined;
  const artist = tags.artist ?? fromFolder.artist ?? artistFolder ?? null;
  const albumArtist = tags.albumArtist ?? null;
  const fromName = fileNameHints(stemOf(fileName), [artist, albumArtist, fromFolder.artist, artistFolder]);
  return {
    title: tags.title ?? fromName.title,
    artist,
    albumArtist,
    album: tags.album ?? fromFolder.album ?? null,
    disc: tags.disc ?? folderDisc ?? fromName.disc ?? null,
    track: tags.track ?? fromName.track ?? null,
    trackTotal: tags.trackTotal ?? null,
    discTotal: tags.discTotal ?? null,
    year: tags.year ?? fromFolder.year ?? null,
    releaseId: tags.releaseId ?? null,
    durationMs: tags.durationMs ?? null,
    albumFolder,
  };
}

/**
 * Collects tracks into albums by folder. An album is its name within one folder, so a single or
 * a set of B-sides whose tags name the album is not pulled into it from another folder, and a
 * compilation is not split by its track artists. The disc folders of one album folder ("CD 1",
 * "Disc 2") are one album whatever their tags call each disc, named as the lowest disc names
 * it, so a bonus disc tagged "Album (Bonus Disc)" stays with its album. Two folders that are one
 * album without disc folder names stay apart, to be merged by hand.
 */
export function groupAlbums(files: TrackFile[]): AlbumGroup[] {
  const groups = new Map<
    string,
    { group: AlbumGroup; artists: Set<string>; albumArtists: Set<string>; releases: Set<string | null>; disc: number }
  >();
  for (const { id, path, hints } of files) {
    const album = hints.album ? normalizeTitle(hints.album) : "";
    const inDiscFolder = parentOf(path) !== hints.albumFolder;
    const key = !album
      ? `album:?:${id}`
      : inDiscFolder
        ? `album:@${hints.albumFolder}:discs`
        : `album:@${hints.albumFolder}:${album}`;
    const disc = hints.disc ?? Number.MAX_SAFE_INTEGER;
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        group: {
          key,
          album: hints.album ?? hints.title,
          artist: null,
          year: hints.year,
          releaseId: null,
          fileIds: [],
        },
        artists: new Set(),
        albumArtists: new Set(),
        releases: new Set(),
        disc,
      };
      groups.set(key, entry);
    } else if (disc < entry.disc && hints.album) {
      // The lowest disc names the album: "Album", not its bonus disc's "Album (Bonus Disc)".
      entry.disc = disc;
      entry.group.album = hints.album;
      entry.group.year = hints.year ?? entry.group.year;
    }
    entry.group.fileIds.push(id);
    entry.group.year ??= hints.year;
    if (hints.artist) entry.artists.add(hints.artist);
    if (hints.albumArtist) entry.albumArtists.add(hints.albumArtist);
    entry.releases.add(hints.releaseId);
  }
  return [...groups.values()]
    .map(({ group, artists, albumArtists, releases }) => {
      const named = albumArtists.size ? albumArtists : artists;
      if (named.size) group.artist = named.size === 1 ? [...named][0]! : VARIOUS;
      const [release] = releases;
      if (releases.size === 1 && release) group.releaseId = release;
      return group;
    })
    .sort((a, b) => (a.artist ?? "").localeCompare(b.artist ?? "") || a.album.localeCompare(b.album));
}

/** The same album as another release lists it: another edition is no reason to doubt a match. */
const sameAlbum = (a: ReleaseCandidate, b: ReleaseCandidate) =>
  normalizeTitle(a.title) === normalizeTitle(b.title) && normalizeTitle(a.artist) === normalizeTitle(b.artist);

/**
 * Orders releases by how well they fit an album's files: its name, its artist, its year and how
 * many tracks it has. The top release is `confident` only when its name and artist fit, it has
 * exactly as many tracks as there are files, and it is clearly ahead of the next release that
 * is a different album. Editions of the same album rank by their track count.
 */
export function rankReleases(
  wanted: { album: string; artist: string | null; year: number | null; tracks: number },
  candidates: ReleaseCandidate[],
): { ranked: RankedRelease[]; confident: boolean } {
  const ranked = candidates
    .map((candidate, order) => {
      const title = titleSimilarity(wanted.album, candidate.title);
      const artist = wanted.artist ? titleSimilarity(wanted.artist, candidate.artist) : 0.5;
      const year =
        wanted.year === null || candidate.year === null
          ? 0.5
          : Math.max(0, 1 - Math.abs(wanted.year - candidate.year) / 2);
      const tracks = Math.max(0, 1 - Math.abs(wanted.tracks - candidate.trackCount) / Math.max(wanted.tracks, 1));
      const fit = [
        title === 1 ? "Exact title" : title >= 0.5 ? "Similar title" : "Title differs from the files",
        wanted.artist && artist < 0.8 ? "artist differs" : "",
        `${wanted.tracks} of ${candidate.trackCount} tracks`,
      ]
        .filter(Boolean)
        .join(", ");
      return {
        candidate,
        order,
        score: 0.55 * title + 0.25 * artist + 0.05 * year + 0.15 * tracks,
        fit,
      };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ candidate, score, fit }) => ({ candidate, score, fit }));
  const [best, ...rest] = ranked;
  const rival = best && rest.find((item) => !sameAlbum(best.candidate, item.candidate));
  return {
    ranked,
    confident:
      !!best &&
      best.score >= 0.85 &&
      best.candidate.trackCount === wanted.tracks &&
      (!rival || best.score - rival.score >= 0.1),
  };
}

export type TrackAssignment = { track: ReleaseTrack } | { error: string };

/**
 * What is wrong with a disc and track number given by hand: a message per field, empty where
 * the field is fine. As with `episodeNumberErrors`, the values may be anything, since the
 * window's request is not trusted; only a whole number counts, and a null disc means none.
 * The session refuses what these rules refuse, and the window marks the field.
 */
export function trackNumberErrors(numbers: { disc?: unknown; track?: unknown }): { disc: string; track: string } {
  const { disc = null, track } = numbers;
  const whole = (value: unknown, max: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;
  return {
    disc: disc === null || whole(disc, 99) ? "" : "Enter a disc from 1 to 99, or leave it empty.",
    track: whole(track, 999) ? "" : "Enter a track number from 1 to 999.",
  };
}

/** Things by their title as `normalizeTitle` gives it, in the order they came. */
async function byTitle<T>(things: T[], title: (thing: T) => string, pause: () => Promise<void>) {
  const found = new Map<string, T[]>();
  for (const thing of things) {
    const name = normalizeTitle(title(thing));
    const same = found.get(name);
    if (same) same.push(thing);
    else found.set(name, [thing]);
    await pause();
  }
  return found;
}

/**
 * Which track of the release each file is. A file whose numbers were given by hand (`byHand`)
 * is placed by them first and by nothing else. The rest are placed by disc and track number
 * when the title agrees, then by title alone, then by numbers alone; a file that fits no track
 * still free is given the reason instead. Numbers read from tags are trusted last because
 * another edition of an album can number the same songs differently. Titles come from files and
 * can be many and long, so this gives way to other work as it goes.
 */
export async function assignTracks(
  files: TrackFile[],
  release: Release,
  byHand: ReadonlySet<string> = new Set(),
): Promise<Map<string, TrackAssignment>> {
  const pause = givingWay();
  const result = new Map<string, TrackAssignment>();
  const free = new Set(release.tracks);
  const single = release.discCount <= 1;
  const numbered = Map.groupBy(release.tracks, (track) => track.position);
  const byNumber = (hints: TrackHints) => {
    if (hints.track === null) return undefined;
    const position = numbered.get(hints.track) ?? [];
    const matches = hints.disc === null ? position : position.filter((track) => track.disc === hints.disc);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const take = (file: TrackFile, track: ReleaseTrack) => {
    free.delete(track);
    result.set(file.id, { track });
  };
  const waiting = () => files.filter((file) => !result.has(file.id));
  // Numbers given by hand are the person's word: placed by them, or told why not.
  for (const file of files) {
    if (!byHand.has(file.id) || file.hints.track === null) continue;
    const track = byNumber(file.hints);
    const { disc, track: position } = file.hints;
    if (track && free.has(track)) take(file, track);
    else
      result.set(file.id, {
        error: track
          ? `Another file is already ${trackLabel(track, single)}.`
          : single && disc !== null && disc !== 1
            ? "This release has one disc. Leave the disc empty."
            : disc === null && !single && release.tracks.some((t) => t.position === position)
              ? `This release has a track ${position} on more than one disc. Give the disc as well.`
              : `This release has no ${disc === null || single ? `track ${position}` : `disc ${disc}, track ${position}`}.`,
      });
  }
  // Numbers and title agree.
  for (const file of waiting()) {
    const track = byNumber(file.hints);
    if (track && free.has(track) && titleSimilarity(file.hints.title, track.title) >= 0.5) take(file, track);
    await pause();
  }
  // Title alone, best fits first, then in the files' and the tracks' own order. Each title is
  // compared once, however many files or tracks bear it.
  const bearers = await byTitle(waiting(), (file) => file.hints.title, pause);
  const tracks = await byTitle([...free], (track) => track.title, pause);
  // For each score, the files' titles that reach it and the tracks each reaches it with.
  const levels = new Map<number, Map<string, ReleaseTrack[][]>>();
  for (const title of bearers.keys())
    for (const [name, named] of tracks) {
      const score = normalizedSimilarity(title, name, 0.8);
      if (score >= 0.8) {
        const level = levels.get(score) ?? new Map<string, ReleaseTrack[][]>();
        const fits = level.get(title);
        if (fits) fits.push(named);
        else level.set(title, [named]);
        levels.set(score, level);
      }
      await pause();
    }
  const place = new Map(release.tracks.map((track, index) => [track, index]));
  const turn = new Map(files.map((file, index) => [file, index]));
  for (const [, level] of [...levels].sort(([a], [b]) => b - a)) {
    const reaching = [...level].flatMap(([title, fits]) => bearers.get(title)!.map((file) => ({ file, fits })));
    for (const { file, fits } of reaching.sort((a, b) => turn.get(a.file)! - turn.get(b.file)!)) {
      await pause();
      if (result.has(file.id)) continue;
      let first: ReleaseTrack | undefined;
      for (const named of fits) {
        while (named.length && !free.has(named[0]!)) named.shift();
        if (named.length && (!first || place.get(named[0]!)! < place.get(first)!)) first = named[0];
      }
      if (first) take(file, first);
    }
  }
  // Numbers alone.
  for (const file of waiting()) {
    const track = byNumber(file.hints);
    if (track && free.has(track)) take(file, track);
  }
  for (const file of waiting()) {
    const taken = byNumber(file.hints);
    result.set(file.id, {
      error: taken
        ? `Another file is already ${trackLabel(taken, single)}.`
        : "No track of this release fits this file. Check its title or track number.",
    });
  }
  return result;
}

/** "Track 3", or "disc 2, track 3" for an album of more than one disc. */
export function trackLabel(track: Pick<ReleaseTrack, "disc" | "position">, single: boolean): string {
  return single ? `track ${track.position}` : `disc ${track.disc}, track ${track.position}`;
}

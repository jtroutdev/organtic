import test from "node:test";
import assert from "node:assert/strict";
import { assignTracks, groupAlbums, rankReleases, trackHints, trackNumberErrors } from "../core/music.ts";
import { MUSIC_TEMPLATE, renderTrack, validateMusicTemplate } from "../core/naming.ts";
import type { Release, ReleaseCandidate, ReleaseTrack, TrackFile } from "../core/music.ts";

const ROOT = "/music";
const file = (id: string, path: string, tags = {}): TrackFile => ({ id, path, hints: trackHints(path, ROOT, tags) });

function release(id: string, tracks: [disc: number, position: number, title: string][], extra: Partial<Release> = {}): Release {
  const list: ReleaseTrack[] = tracks.map(([disc, position, title], index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    recordingId: "",
    disc,
    position,
    title,
    artist: extra.artist ?? "Artist",
    lengthMs: null,
  }));
  return {
    id,
    title: "Album",
    artist: "Artist",
    year: 2004,
    date: "2004",
    country: "GB",
    format: "CD",
    trackCount: list.length,
    disambiguation: "",
    sourceUrl: `https://musicbrainz.org/release/${id}`,
    discCount: new Set(tracks.map(([disc]) => disc)).size,
    tracks: list,
    ...extra,
  };
}

test("tags win over the path, and the path fills what the tags leave out", () => {
  const tagged = trackHints("/music/Wrong/Wrong Album/05 Wrong.flac", ROOT, {
    title: "Right",
    artist: "Artist",
    album: "Right Album",
    track: 2,
    year: 2001,
  });
  assert.deepEqual(
    [tagged.title, tagged.artist, tagged.album, tagged.track, tagged.year],
    ["Right", "Artist", "Right Album", 2, 2001],
  );
  const bare = trackHints("/music/The Artist/The Album (1999) [FLAC]/CD2/1-07 - The Artist - Seventh Song.flac", ROOT, {});
  assert.deepEqual(
    [bare.artist, bare.album, bare.year, bare.disc, bare.track, bare.title, bare.albumFolder],
    ["The Artist", "The Album", 1999, 2, 7, "Seventh Song", "/music/The Artist/The Album (1999) [FLAC]"],
  );
  const named = trackHints("/music/Band - Record [2010]/03. Third.mp3", ROOT, {});
  assert.deepEqual([named.artist, named.album, named.year, named.track, named.title], ["Band", "Record", 2010, 3, "Third"]);
  // A title that looks like "Artist - Title" keeps its dash unless the left side is a known artist.
  assert.equal(trackHints("/music/Band - Record/01 - Love - Live.mp3", ROOT, {}).title, "Love - Live");
});

test("folders above the import are not read for an artist or album", () => {
  const hints = trackHints("/home/me/Downloads/01 Song.mp3", "/home/me/Downloads", {});
  assert.equal(hints.artist, null);
  assert.equal(hints.album, "Downloads");
  const album = trackHints("/srv/Artist/Album/01 Song.mp3", "/srv/Artist/Album", {});
  assert.deepEqual([album.artist, album.album], [null, "Album"]);
});

test("an album is its name within one folder, with the disc folders of one album folder together", () => {
  const groups = groupAlbums([
    file("a1", "/music/Artist/Album/CD1/01 One.flac", { albumArtist: "Artist", album: "Album", disc: 1 }),
    // A bonus disc tagged with a name of its own stays with its album, which the first disc names.
    file("a2", "/music/Artist/Album/CD2/01 Two.flac", { albumArtist: "Artist", album: "Album (Bonus Disc)", disc: 2, year: 2008 }),
    file("a3", "/music/Artist/Album/CD 3/01 Three.flac", { albumArtist: "Artist", album: "Album" }),
    // A compilation with no album artist: one album, not one per track artist.
    file("c1", "/music/Hits/01 A.mp3", { artist: "Singer A", album: "Hits" }),
    file("c2", "/music/Hits/02 B.mp3", { artist: "Singer B", album: "Hits" }),
    // The same album name in another folder is another album, album artist or not: a single
    // tagged with its album's name does not join the album.
    file("d1", "/music/Other/Hits/01 C.mp3", { artist: "Singer C", album: "Hits" }),
    file("s1", "/music/Artist/Single/01 Song.mp3", { albumArtist: "Artist", album: "Album" }),
    // Two albums in one folder stay two.
    file("m1", "/music/Mixed/01 X.mp3", { albumArtist: "Artist", album: "First" }),
    file("m2", "/music/Mixed/01 Y.mp3", { albumArtist: "Artist", album: "Second" }),
  ]);
  assert.deepEqual(
    groups.map((group) => [group.artist, group.album, group.fileIds]),
    [
      ["Artist", "Album", ["a1", "a2", "a3"]],
      ["Artist", "Album", ["s1"]],
      ["Artist", "First", ["m1"]],
      ["Artist", "Second", ["m2"]],
      ["Singer C", "Hits", ["d1"]],
      ["Various Artists", "Hits", ["c1", "c2"]],
    ],
  );
  // Whichever disc is read first, the lowest names the album.
  const [late] = groupAlbums([
    file("b2", "/music/Artist/Album/CD2/01 Two.flac", { albumArtist: "Artist", album: "Album (Bonus Disc)", disc: 2, year: 2008 }),
    file("b1", "/music/Artist/Album/CD1/01 One.flac", { albumArtist: "Artist", album: "Album", disc: 1, year: 1998 }),
  ]);
  assert.deepEqual([late?.album, late?.year, late?.fileIds], ["Album", 1998, ["b2", "b1"]]);
});

test("a group names its release only when every file agrees on it", () => {
  const id = "0a9c3b6e-1c2d-4e5f-8a7b-123456789abc";
  const [agreed] = groupAlbums([
    file("1", "/music/A/01 x.flac", { albumArtist: "A", album: "B", releaseId: id }),
    file("2", "/music/A/02 y.flac", { albumArtist: "A", album: "B", releaseId: id }),
  ]);
  assert.equal(agreed?.releaseId, id);
  const [mixed] = groupAlbums([
    file("1", "/music/A/01 x.flac", { albumArtist: "A", album: "B", releaseId: id }),
    file("2", "/music/A/02 y.flac", { albumArtist: "A", album: "B" }),
  ]);
  assert.equal(mixed?.releaseId, null);
});

const candidate = (id: string, title: string, artist: string, trackCount: number, year: number | null = 2004): ReleaseCandidate => ({
  id,
  title,
  artist,
  year,
  date: year ? String(year) : null,
  country: null,
  format: "CD",
  trackCount,
  disambiguation: "",
  sourceUrl: "",
});

test("editions rank by track count, and only an exact count is a confident match", () => {
  const wanted = { album: "Album", artist: "Artist", year: 2004, tracks: 12 };
  const { ranked, confident } = rankReleases(wanted, [
    candidate("deluxe", "Album", "Artist", 16),
    candidate("standard", "Album", "Artist", 12),
    candidate("other", "Album Two", "Someone", 12),
  ]);
  assert.deepEqual(ranked.map((item) => item.candidate.id), ["standard", "deluxe", "other"]);
  assert.equal(ranked[0]?.fit, "Exact title, 12 of 12 tracks");
  assert.equal(confident, true);
  assert.equal(rankReleases({ ...wanted, tracks: 11 }, [candidate("standard", "Album", "Artist", 12)]).confident, false);
  assert.equal(rankReleases(wanted, [candidate("x", "Albun", "Artist", 12), candidate("y", "Albums", "Artist", 12)]).confident, false);
});

test("files are placed by number and title, then title, then number, and the rest say why not", async () => {
  const album = release("r", [
    [1, 1, "Intro"],
    [1, 2, "Song"],
    [1, 3, "Song"],
    [1, 4, "Ballad"],
    [1, 5, "Outro"],
  ]);
  const files = [
    // Numbered differently on another edition: the title places it.
    file("ballad", "/music/A/Album/02 Ballad.flac"),
    // Two tracks share a name; the number tells them apart.
    file("song3", "/music/A/Album/03 Song.flac"),
    file("song2", "/music/A/Album/02 Song.flac"),
    // A title nothing fits, with a number that is free.
    file("mystery", "/music/A/Album/05 Untitled.flac"),
    file("dupe", "/music/A/Album/05 Something Else.flac"),
    file("lost", "/music/A/Album/Bonus.flac"),
  ];
  const placed = await assignTracks(files, album);
  const where = (id: string) => {
    const result = placed.get(id)!;
    return "track" in result ? result.track.position : result.error;
  };
  assert.equal(where("ballad"), 4);
  assert.equal(where("song2"), 2);
  assert.equal(where("song3"), 3);
  assert.equal(where("mystery"), 5);
  assert.equal(where("dupe"), "Another file is already track 5.");
  assert.match(String(where("lost")), /No track of this release fits/);
});

test("on a multi-disc release a number with no disc counts only when it is unique", async () => {
  const album = release("r", [
    [1, 1, "One"],
    [1, 2, "Two"],
    [2, 1, "Three"],
  ]);
  const placed = await assignTracks([file("x", "/music/A/Album/02 Untitled.flac"), file("y", "/music/A/Album/01 Untitled.flac")], album);
  assert.equal((placed.get("x") as { track: ReleaseTrack }).track.title, "Two");
  assert.match((placed.get("y") as { error: string }).error, /No track/);
});

test("numbers given by hand place a file by them alone, or say why they cannot", async () => {
  const album = release("r", [
    [1, 1, "Intro"],
    [1, 2, "Song"],
    [2, 1, "Reprise"],
    [2, 2, "Song"],
  ]);
  const hand = (id: string, title: string, disc: number | null, track: number): TrackFile => {
    const made = file(id, `/music/A/Album/${title}.flac`);
    return { ...made, hints: { ...made.hints, title, disc, track } };
  };
  const where = (placed: Awaited<ReturnType<typeof assignTracks>>, id: string) => {
    const result = placed.get(id)!;
    return "track" in result ? `${result.track.disc}-${result.track.position}` : result.error;
  };
  // Two files that both claim disc 1, track 2: the one renumbered by hand goes where it was told,
  // even though its title fits disc 1, track 2 better, and the other keeps its place.
  const both = [hand("a", "Song", 1, 2), hand("b", "Song", 2, 2)];
  const placed = await assignTracks(both, album, new Set(["b"]));
  assert.equal(where(placed, "b"), "2-2");
  assert.equal(where(placed, "a"), "1-2");
  // Without the hand-given numbers, the title would have been weighed first.
  const titled = [hand("c", "Intro", 2, 2)];
  assert.equal(where(await assignTracks(titled, album), "c"), "1-1");
  assert.equal(where(await assignTracks(titled, album, new Set(["c"])), "c"), "2-2");
  // Numbers that fit no track, or that two files were given, are refused with the reason.
  const wrong = await assignTracks(
    [hand("d", "X", 3, 1), hand("e", "Y", null, 1), hand("f", "Intro", 1, 1), hand("g", "Z", 1, 1)],
    album,
    new Set(["d", "e", "f", "g"]),
  );
  assert.equal(where(wrong, "d"), "This release has no disc 3, track 1.");
  assert.equal(where(wrong, "e"), "This release has a track 1 on more than one disc. Give the disc as well.");
  assert.equal(where(wrong, "f"), "1-1");
  assert.equal(where(wrong, "g"), "Another file is already disc 1, track 1.");
  const single = release("s", [[1, 1, "Only"]]);
  const one = await assignTracks([hand("h", "Only", 2, 1), hand("i", "Only", null, 4)], single, new Set(["h", "i"]));
  assert.equal(where(one, "h"), "This release has one disc. Leave the disc empty.");
  assert.equal(where(one, "i"), "This release has no track 4.");
});

test("a disc and track given by hand must be whole numbers in range", () => {
  const none = { disc: "", track: "" };
  assert.deepEqual(trackNumberErrors({ disc: null, track: 1 }), none);
  assert.deepEqual(trackNumberErrors({ disc: 99, track: 999 }), none);
  assert.deepEqual(trackNumberErrors({ track: 3 }), none);
  for (const disc of [0, 100, 1.5, "2", Number.NaN]) assert.match(trackNumberErrors({ disc, track: 1 }).disc, /1 to 99/);
  for (const track of [0, 1000, 2.5, "3", null, undefined]) assert.match(trackNumberErrors({ track }).track, /1 to 999/);
});

test("track names: disc only on a multi-disc album, empty brackets and slashes handled", () => {
  const single = release("r", [[1, 3, "AC/DC Tribute"]], { year: null });
  assert.deepEqual(renderTrack(MUSIC_TEMPLATE, single, single.tracks[0]!), ["Artist", "Album", "03 - AC DC Tribute"]);
  const double = release("r", [
    [1, 1, "One"],
    [2, 4, "Four"],
  ]);
  assert.deepEqual(renderTrack(MUSIC_TEMPLATE, double, double.tracks[1]!), ["Artist", "Album (2004)", "2-04 - Four"]);
  const compilation = release("r", [[1, 1, "Song"]], { artist: "Various Artists" });
  compilation.tracks[0]!.artist = "Singer";
  assert.deepEqual(renderTrack("{albumartist}/{album}/{track:00} {artist} - {title}", compilation, compilation.tracks[0]!), [
    "Various Artists",
    "Album",
    "01 Singer - Song",
  ]);
});

test("a music template needs the track number and title in its filename", () => {
  assert.deepEqual(validateMusicTemplate(MUSIC_TEMPLATE), []);
  assert.deepEqual(validateMusicTemplate("{album}/{title}"), ["The filename must include {track}."]);
  assert.deepEqual(validateMusicTemplate("{album}/{track} {season}"), [
    "Unknown placeholder {season}.",
    "The filename must include {title}.",
  ]);
  assert.throws(() => renderTrack("{title}", release("r", [[1, 1, "x"]]), release("r", [[1, 1, "x"]]).tracks[0]!), /\{track\}/);
});

test("placing many files gives way to other work, and long titles do not hold it up", async () => {
  const long = (i: number) => `${i} ${"abcdefghij klmnopqrs ".repeat(24)}`.slice(0, 500);
  const count = 200;
  const album = release("r", Array.from({ length: count }, (_, i) => [1, i + 1, i % 2 ? long(i) : `Song number ${i}`]));
  const files = Array.from({ length: count }, (_, i) => {
    const made = file(String(i), `/music/A/Album/${i}.flac`);
    return { ...made, hints: { ...made.hints, title: i % 2 ? long(count - i) : `Tune ${i} of the lot`, disc: null, track: null } };
  });
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    worst = Math.max(worst, performance.now() - last);
    last = performance.now();
  }, 1);
  await assignTracks(files, album);
  clearInterval(timer);
  // The budget is 100 ms; a busy test machine is given more.
  assert.ok(worst > 0 && worst < 300, `held up for ${Math.round(worst)} ms`);
});

test("titles alike are placed best fit first, and files of one title take its tracks in order", async () => {
  const album = release("r", [
    [1, 1, "Untitled"],
    [1, 2, "Polyethylene"],
    [1, 3, "Untitled"],
  ]);
  const bare = (id: string, title: string): TrackFile => {
    const made = file(id, `/music/A/Album/${id}.flac`);
    return { ...made, hints: { ...made.hints, title, disc: null, track: null } };
  };
  const placed = await assignTracks([bare("a", "Untitled"), bare("typo", "Polyethylen"), bare("b", "untitled"), bare("exact", "Polyethylene"), bare("c", "Untitled")], album);
  const where = (id: string) => {
    const result = placed.get(id)!;
    return "track" in result ? result.track.position : null;
  };
  assert.deepEqual(["a", "b", "c", "exact", "typo"].map(where), [1, 3, null, 2, null]);
});

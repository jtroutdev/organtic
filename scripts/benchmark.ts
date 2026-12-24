/**
 * Times the app's own work on a generated library: import and lookups, preview, apply, history
 * and undo, with the network stood in for so only the app is measured. Builds the library in a
 * temporary folder and removes it afterwards; never touches anything else.
 *
 *   npm run bench                       the three standard libraries
 *   npm run bench -- --only large       one of them: small, large, flat
 *   npm run bench -- --files 20000 --shows 1600 [--flat]
 *   npm run bench -- --dir /some/disk   where the temporary folder goes (default: the OS temp
 *                                       folder, which is often in memory; use a real disk to
 *                                       compare with the budget)
 *
 * "Main process blocked" is the longest the main process's event loop was held up, in any
 * phase; the window's own work on each push is not measured here.
 *
 * The budget and the recorded results are in docs/VALIDATION.md.
 */
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { applyPlan, batchChanges, checkRoom, createPlan, history, scanPaths, undoBatch } from "../core/files.ts";
import { groupFiles } from "../core/group.ts";
import { parseMediaPath } from "../core/parse.ts";
import { LIMITS, Providers } from "../core/providers.ts";
import { Session } from "../core/session.ts";
import { DEFAULT_SETTINGS } from "../core/settings.ts";
import type { MediaFile } from "../core/types.ts";

type Library = { name: string; files: number; shows: number; flat: boolean };

const STANDARD: Library[] = [
  { name: "small", files: 500, shows: 50, flat: false },
  { name: "large", files: 4800, shows: 400, flat: false },
  { name: "flat", files: 3000, shows: 300, flat: true },
];

const WORDS = [
  "Amber", "Birch", "Cobalt", "Dune", "Ember", "Fable", "Garnet", "Harbor", "Ivory", "Juniper",
  "Kestrel", "Lantern", "Meadow", "Nimbus", "Orchid", "Pebble", "Quarry", "Raven", "Saffron", "Thistle",
  "Umber", "Velvet", "Willow", "Xenon", "Yarrow", "Zephyr", "Alder", "Bramble", "Cinder", "Drift",
  "Echo", "Fennel", "Glacier", "Hollow", "Indigo", "Jasper", "Kelp", "Lumen", "Marble", "Nettle",
];

/** Show titles from pairs of words: plain, distinct, and free of numbers a parser could misread. */
function titles(count: number) {
  const result: string[] = [];
  for (const first of WORDS)
    for (const second of WORDS)
      if (first !== second && result.length < count) result.push(`${first} ${second}`);
  if (result.length < count) throw new Error(`At most ${result.length} shows.`);
  return result;
}

/** Episodes per show, spread as evenly as the counts allow. */
function episodes(library: Library) {
  const base = Math.floor(library.files / library.shows);
  const extra = library.files % library.shows;
  return titles(library.shows).map((title, index) => ({
    title,
    id: 10_000 + index,
    count: base + (index < extra ? 1 : 0),
  }));
}

const dotted = (title: string, episode: number) =>
  `${title.replace(" ", ".")}.S01E${String(episode).padStart(2, "0")}.1080p.WEB.mkv`;

/**
 * The same library in memory, as one flat folder, with half as many files again that carry
 * no number and are named after their show: what grouping alone costs, with no disk in it.
 */
function flatFiles(library: Library): MediaFile[] {
  const root = "/library";
  const files: MediaFile[] = [];
  const add = (name: string) => {
    const where = `${root}/${name}`;
    files.push({
      id: String(files.length),
      path: where,
      root,
      name,
      size: 1,
      parsed: parseMediaPath(where, root),
    });
  };
  for (const show of episodes(library)) {
    for (let episode = 1; episode <= show.count; episode++) add(dotted(show.title, episode));
    for (let extra = 1; extra <= Math.ceil(show.count / 2); extra++)
      add(`${show.title} - ${WORDS[extra % WORDS.length]} ${WORDS[Math.floor(extra / WORDS.length) % WORDS.length]}.mkv`);
  }
  return files;
}

async function build(root: string, library: Library) {
  const shows = episodes(library);
  for (const show of shows) {
    const folder = library.flat ? root : path.join(root, show.title, "Season 01");
    await fs.mkdir(folder, { recursive: true });
    for (let episode = 1; episode <= show.count; episode++) {
      const name = dotted(show.title, episode);
      await fs.writeFile(path.join(folder, name), `${show.title} ${episode}`);
    }
  }
  return shows;
}

/** TMDB answering at once from the generated shows; the other sources answer with nothing. */
function catalogue(shows: ReturnType<typeof episodes>) {
  const byTitle = new Map(shows.map((show) => [show.title.toLowerCase(), show]));
  const byId = new Map(shows.map((show) => [String(show.id), show]));
  const unknown = new Map<string, number>();
  const asked = new Map<string, number>();
  const fetcher = async (url: URL) => {
    asked.set(url.hostname, (asked.get(url.hostname) ?? 0) + 1);
    if (url.hostname !== "api.themoviedb.org")
      return Response.json(url.hostname === "kitsu.io" ? { data: [] } : []);
    const at = url.pathname.replace("/3/", "");
    if (at === "search/tv") {
      const show = byTitle.get((url.searchParams.get("query") ?? "").toLowerCase());
      return Response.json({
        results: show ? [{ id: show.id, name: show.title, first_air_date: "2020-01-01" }] : [],
      });
    }
    if (at === "search/movie" || /^tv\/\d+\/episode_groups$/.test(at))
      return Response.json({ results: [] });
    const series = /^tv\/(\d+)$/.exec(at);
    if (series && byId.has(series[1]!))
      return Response.json({ seasons: [{ season_number: 1, episode_count: byId.get(series[1]!)!.count }] });
    const season = /^tv\/(\d+)\/season\/1$/.exec(at);
    if (season && byId.has(season[1]!))
      return Response.json({
        episodes: Array.from({ length: byId.get(season[1]!)!.count }, (_, index) => ({
          id: index + 1,
          episode_number: index + 1,
          name: `Chapter ${index + 1}`,
        })),
      });
    const shape = at.replace(/\d+/g, "N");
    unknown.set(shape, (unknown.get(shape) ?? 0) + 1);
    return new Response("", { status: 404 });
  };
  return { fetcher, unknown, asked };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const megabytes = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(0)} MB`;

async function run(library: Library, base: string) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(base, "organtic-bench-")));
  try {
    const media = path.join(root, "media");
    const journalDir = path.join(root, "history");
    const shows = await build(media, library);
    const { fetcher, unknown, asked } = catalogue(shows);
    // The stand-in answers at once, so the sources' own limits are left out: waiting on them is
    // not the app's work. The requests are counted instead, to show what those limits would cost.
    const providers = new Providers({ fetcher, limits: {} });
    providers.setToken("benchmark");

    // Each push is serialised as the desktop app does when it sends the queue to the window.
    let pushes = 0;
    let bytes = 0;
    const planner = {
      // As the desktop app plans: the plan, then the room check.
      createPlan: async (selections, options) => {
        const plan = await createPlan(selections, options);
        if (plan.operations.length)
          for (const message of await checkRoom(plan, journalDir)) plan.errors.push(message);
        return plan;
      },
      applyPlan: (plan, signal) => applyPlan(plan, journalDir, undefined, signal),
    } satisfies ConstructorParameters<typeof Session>[0]["planner"];
    const session = new Session({
      providers,
      settings: DEFAULT_SETTINGS,
      planner,
      onUpdate: (update) => {
        pushes++;
        bytes += JSON.stringify(update).length;
      },
      // As the desktop app waits before sending.
      defer: (flush) => setTimeout(flush, 16),
    });

    const delay = monitorEventLoopDelay({ resolution: 10 });
    const phase = async <T>(work: () => Promise<T>) => {
      delay.reset();
      delay.enable();
      const start = performance.now();
      const value = await work();
      const elapsed = performance.now() - start;
      // A hold-up is only seen by a sample taken after it, so let one be taken before stopping:
      // otherwise work that ran in one piece until the end would read as no hold-up at all.
      await new Promise((resolve) => setTimeout(resolve, 30));
      delay.disable();
      return { value, elapsed, blocked: delay.max / 1e6 };
    };

    const imported = await phase(async () => {
      await session.addFiles(await scanPaths([media]));
      await session.settled();
    });
    // Let the last update of the run go out before counting: it is built a slice at a time,
    // so wait until one has come and none has followed for 100 ms.
    for (let seen = -1; !pushes || seen !== pushes; ) {
      seen = pushes;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const queue = session.state();
    const suggested = queue.groups.filter((group) => group.status === "suggested").length;
    const lookupPushes = pushes;
    const lookupBytes = bytes;
    session.confirmSuggested();
    const preview = await phase(() => session.preview());
    if (preview.value.errors?.length)
      throw new Error(`Preview found problems: ${preview.value.errors.slice(0, 3).join(" ")}`);
    const applied = await phase(() => session.apply(preview.value.id));
    // Opening History: the list, then the changes of the batch it selects.
    const listed = await phase(async () => {
      const [first] = await history(journalDir);
      if (!first) throw new Error("The batch is not in History.");
      await batchChanges(first.id, journalDir);
      return first;
    });
    const batch = listed.value;
    const undone = await phase(() => undoBatch(batch.id, journalDir));

    // Interactive editing, which the phases above never touch: selecting the whole queue and
    // merging it into one group, and grouping a flat folder of files without numbers. Both are
    // the main process's own work on the files it already holds, with no disk or network in them.
    const quiet = new Session({
      providers,
      // No lookups: this measures the editing, not the catalogue.
      settings: { ...DEFAULT_SETTINGS, autoMatch: false },
      planner,
      onUpdate: () => {},
      defer: (flush) => flush(),
    });
    await quiet.addFiles(await scanPaths([media]));
    await quiet.settled();
    const queued = quiet.state().groups;
    const everything = queued.flatMap((group) => group.files.map((file) => file.id));
    // Only the merge is timed: the import that filled this session is measured above.
    const merged = await phase(async () => {
      await quiet.moveFiles(everything, queued[0]!.key);
      return { groups: queued.length, files: everything.length };
    });
    // Both hold the main process for as long as they take, since neither gives way: the
    // event loop is never sampled during them, so "blocked" reads 0 and the time is the
    // hold-up. Likewise only the grouping is timed, not the parsing that made the files.
    const flat = flatFiles(library);
    const grouped = await phase(async () => ({
      files: flat.length,
      groups: groupFiles(flat).groups.length,
    }));

    return {
      library,
      groups: queue.groups.length,
      suggested,
      pushes: lookupPushes,
      bytes: lookupBytes,
      phases: { imported, preview, applied, listed, undone, merged, grouped },
      unknown,
      asked,
    };
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

const { values } = parseArgs({
  options: {
    only: { type: "string" },
    files: { type: "string" },
    shows: { type: "string" },
    flat: { type: "boolean", default: false },
    dir: { type: "string", default: os.tmpdir() },
  },
});
const libraries = values.files
  ? [{
      name: "custom",
      files: Number(values.files),
      shows: Number(values.shows ?? Math.max(1, Math.round(Number(values.files) / 12))),
      flat: values.flat,
    }]
  : STANDARD.filter((library) => !values.only || library.name === values.only);
if (!libraries.length) throw new Error(`No library called "${values.only}".`);

console.log(`Organtic benchmark, Node ${process.version}, ${os.platform()} ${os.arch()}, in ${values.dir}\n`);
console.log("| Library | Groups | Pushes | Serialised | Import and lookups | Preview | Apply | History | Undo | Main process blocked |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const library of libraries) {
  const result = await run(library, values.dir);
  const { imported, preview, applied, listed, undone } = result.phases;
  const blocked = Math.max(...Object.values(result.phases).map((phase) => phase.blocked));
  console.log(
    `| ${library.files.toLocaleString("en")} files, ${library.shows} shows${library.flat ? ", one folder" : ""} | ${result.groups} | ${result.pushes} | ${megabytes(result.bytes)} | ${seconds(imported.elapsed)} | ${seconds(preview.elapsed)} | ${seconds(applied.elapsed)} | ${seconds(listed.elapsed)} | ${seconds(undone.elapsed)} | ${Math.round(blocked)} ms |`,
  );
  const worst = Object.entries(result.phases).sort((a, b) => b[1].blocked - a[1].blocked)[0]!;
  const names: Record<string, string> = {
    imported: "import and lookups",
    preview: "preview",
    applied: "apply",
    listed: "History",
    undone: "undo",
    merged: "merging every group",
    grouped: "grouping a flat folder",
  };
  console.log(`  Held up longest during ${names[worst[0]]}.`);
  const { merged, grouped } = result.phases;
  console.log(
    `  Interactive: merging all ${merged.value.groups} groups (${merged.value.files.toLocaleString("en")} files) ${seconds(merged.elapsed)}, ` +
      `grouping ${grouped.value.files.toLocaleString("en")} files in one folder, half of them unnumbered, into ${grouped.value.groups} groups ${seconds(grouped.elapsed)}.`,
  );
  if (result.suggested !== library.shows)
    console.warn(`  ${result.suggested} of ${library.shows} shows were suggested; the stand-in catalogue needs a look.`);
  // What the sources' limits would add if they answered at once: at least this long to ask them all.
  const waits = [...result.asked].map(([host, count]) => {
    const limit = LIMITS[host];
    const seconds = limit ? Math.max(0, count - limit.calls) * (limit.per / limit.calls) / 1000 : 0;
    return `${host} ${count.toLocaleString("en")} (${seconds.toFixed(0)} s at its limit)`;
  });
  console.log(`  Requests: ${waits.join(", ")}.`);
  for (const [shape, count] of result.unknown)
    console.warn(`  Unanswered request: ${shape} (${count})`);
}

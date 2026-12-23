import * as fs from "node:fs/promises";
import path from "node:path";
import type {
  OpenDialogOptions,
  OpenDialogReturnValue,
} from "electron";
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from "../core/media.ts";
import { sourcePage } from "../core/providers.ts";
import {
  scanPaths,
  scanSaved,
  batchChanges,
  history,
  onSameDrive,
  readHistoryIndex,
  removeBatch,
  undoBatch,
} from "../core/files.ts";
import type { HistoryCache } from "../core/files.ts";
import type { Session } from "../core/session.ts";
import { byPerson } from "../core/batch.ts";
import { mergeSettings, stepZoom, type ZoomStep } from "../core/settings.ts";
import type { MediaApi } from "../core/api.ts";
import type { AppSettings, Reading } from "../core/types.ts";
import type { AppLog } from "./appLog.ts";
import type { BatchKind, ExitGuard } from "./exitGuard.ts";
import type { Keys } from "./keys.ts";
import type { QueueSaver } from "./queueFile.ts";
import { writeSettings } from "./settingsFile.ts";

/** The pages the window may ask to open in the browser, by name. */
export const REFERENCES: Record<string, string> = {
  tmdb: "https://www.themoviedb.org",
  token: "https://www.themoviedb.org/settings/api",
  tvmaze: "https://www.tvmaze.com",
  license: "https://creativecommons.org/licenses/by-sa/4.0/",
  tvdb: "https://thetvdb.com/api-information",
  tvdbHome: "https://thetvdb.com",
  kitsu: "https://kitsu.app",
  musicbrainz: "https://musicbrainz.org",
  coverArt: "https://coverartarchive.org",
};

/** Where a request came from, as Electron gives it to a handler. */
export type Sender = { sender: unknown; senderFrame: { url: string } | null };

/** The part of Electron's `ipcMain` the handlers use. */
export type Ipc = {
  handle(channel: string, listener: (event: Sender, ...args: unknown[]) => Promise<unknown>): void;
};

/** The window the interface runs in: requests are trusted only from its main frame. */
export type AppWindow = {
  webContents: {
    mainFrame: unknown;
    send(channel: string, payload: unknown): void;
    setZoomFactor(factor: number): void;
  };
};

/** Dialogs, already tied to the window. */
export type Dialogs = {
  showOpenDialog(options: OpenDialogOptions): Promise<OpenDialogReturnValue>;
};

/** The part of Electron's `shell` the handlers use. */
export type Shell = {
  openExternal(url: string): Promise<void>;
  showItemInFolder(file: string): void;
};

export type HandlerOptions = {
  ipc: Ipc;
  dialogs: Dialogs;
  shell: Shell;
  /** The window, while it is open. */
  window: () => AppWindow | undefined;
  /** The interface's page; a request from any other page is refused. */
  uiUrl: string;
  /** The user data folder, where the settings and the last folder used are kept. */
  userData: string;
  journalDir: string;
  session: Session;
  keys: Keys;
  /** Told when the anime seasons setting changes. */
  animeMap: { enabled: boolean };
  log: AppLog;
  guard: ExitGuard;
  version: string;
  settings: AppSettings;
  /** Said once, on the first load: saved settings could not be read. */
  notice?: string;
  /** Saves the queue's choices, and holds the queue the last run saved until it is restored. */
  queue?: QueueSaver;
};

// Handlers receive renderer input. Its types say nothing about what actually arrives, so each
// argument is checked here before it is passed on, and the session and core check their own
// invariants again: the browser preview drives the same core without this boundary.
type Handlers = {
  [K in Exclude<keyof MediaApi, "desktop" | "onQueue" | "onProgress" | "onReading" | "onSettings" | "addDropped">]: MediaApi[K];
} & { addPaths(paths: string[]): Promise<void> };

/** The file the last folder used is kept in, in the user data folder. */
export const LAST_FOLDER_FILE = "last-folder";
export const SETTINGS_FILE = "settings.json";

/** What the desktop process does with the settings outside a request from the window. */
export type SettingsControl = {
  /** The settings as last saved. */
  settings(): AppSettings;
  /** Steps the interface's size, from its keys or the scroll wheel, saves it and tells the window. */
  zoom(step: ZoomStep): Promise<void>;
};

/** The part of a key press Electron gives `before-input-event` that the zoom keys look at. */
export type KeyInput = { type: string; key: string; code: string; control: boolean; meta: boolean; alt: boolean };

/**
 * Which zoom key, if any, a key press is: Ctrl (Command on macOS) with plus, minus or 0, on the
 * main keys or the number pad, as a browser takes them. Shift is allowed, since plus is a
 * shifted key on many layouts; Alt is not, so its shortcuts and typed characters are left alone.
 */
export function zoomKey(input: KeyInput, platform: string): ZoomStep | undefined {
  if (input.type !== "keyDown" || input.alt) return undefined;
  if (!(platform === "darwin" ? input.meta : input.control)) return undefined;
  if (input.key === "=" || input.key === "+" || input.code === "NumpadAdd") return "in";
  if (input.key === "-" || input.key === "_" || input.code === "NumpadSubtract") return "out";
  if (input.key === "0" || input.code === "Numpad0") return "reset";
  return undefined;
}

/**
 * Registers every request the window can make, as `media:<name>`. Each one is refused unless it
 * comes from the window's main frame showing the interface's page, and a failure is logged
 * before it reaches the window. Electron is kept out, given as arguments, so this can be tested
 * with stand-ins.
 */
export async function registerHandlers(options: HandlerOptions): Promise<SettingsControl> {
  const { ipc, dialogs, shell, uiUrl, userData, journalDir, session, keys, log, guard } = options;
  const settingsFile = path.join(userData, SETTINGS_FILE);
  let settings = options.settings;
  let notice = options.notice;
  // One write at a time, each of the settings as they are when it starts: a held zoom key
  // saves many times a second, and two writes at once would share a temporary file.
  let writing: Promise<void> = Promise.resolve();
  const save = () => {
    const done = writing.catch(() => {}).then(() => writeSettings(settingsFile, settings));
    writing = done;
    return done;
  };
  const showZoom = () => options.window()?.webContents.setZoomFactor(settings.zoom / 100);

  const register = <K extends keyof Handlers>(name: K, handler: Handlers[K]) =>
    ipc.handle(`media:${name}`, async (event, ...args) => {
      try {
        const window = options.window();
        if (
          !window ||
          event.sender !== window.webContents ||
          !event.senderFrame ||
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url !== uiUrl
        )
          throw new Error("Untrusted request.");
        return await (handler as (...args: unknown[]) => unknown)(...args);
      } catch (error) {
        log.error(name, error);
        throw error;
      }
    });
  /** An argument the window said was text. Anything else is refused before it is used. */
  const text = (value: unknown, what: string): string => {
    if (typeof value !== "string") throw new Error(`That ${what} could not be read.`);
    return value;
  };
  // The file browser reopens where it was last used: beside the folder picked, or in the folder
  // the files were picked from.
  const lastFolderFile = path.join(userData, LAST_FOLDER_FILE);
  let lastFolder: string | undefined;
  try {
    lastFolder = (await fs.readFile(lastFolderFile, "utf8")).trim() || undefined;
  } catch {
    // Nothing remembered yet.
  }
  async function remember(picked: string) {
    lastFolder = path.dirname(picked);
    try {
      // The folder holds a path from the person's own disk, so only they may read it.
      await fs.mkdir(userData, { recursive: true, mode: 0o700 });
      await fs.writeFile(lastFolderFile, lastFolder, { mode: 0o600 });
      // writeFile sets the mode only when it creates the file; this fixes one written before.
      await fs.chmod(lastFolderFile, 0o600);
    } catch {
      // Still remembered until the app closes.
    }
  }
  /** Tells the window how far reading files has got, about ten times a second. */
  const tellReading = (reading: Reading | null) => options.window()?.webContents.send("media:reading", reading);
  const countReading = (total?: number) => {
    let sent = Date.now();
    tellReading({ files: 0, ...(total === undefined ? {} : { total }) });
    return (files: number) => {
      const now = Date.now();
      if (now - sent < 100) return;
      sent = now;
      tellReading({ files, ...(total === undefined ? {} : { total }) });
    };
  };
  /** The imports being read, for Stop to end. */
  const imports = new Set<AbortController>();
  /**
   * Reads the files under the paths and puts them in the queue. Stop lets go at once, though a
   * slow drive may still be answering, and then nothing is added.
   */
  async function take(paths: string[]) {
    const controller = new AbortController();
    const { signal } = controller;
    imports.add(controller);
    let last: Reading | null = null;
    let adding: Promise<void>;
    try {
      const count = countReading();
      const stopped = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null)));
      const onFound = (files: number) => signal.aborted || count(files);
      const scan = await Promise.race([scanPaths(paths, { audio: true, signal, onFound }), stopped]);
      if (!scan) return;
      last = { files: scan.files.length, added: session.fresh(scan.files).length, unread: scan.unread.length };
      adding = session.addFiles(scan);
    } finally {
      imports.delete(controller);
      tellReading(last);
    }
    await adding;
  }
  async function pick(folder: boolean) {
    const result = await dialogs.showOpenDialog({
      title: folder ? "Add a media folder" : "Add media files",
      defaultPath: lastFolder,
      properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"],
      ...(folder
        ? {}
        : {
            filters: [
              { name: "Video and music", extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS] },
              { name: "Video", extensions: VIDEO_EXTENSIONS },
              { name: "Music", extensions: AUDIO_EXTENSIONS },
            ],
          }),
    });
    if (result.canceled) return;
    if (result.filePaths[0]) await remember(result.filePaths[0]);
    await take(result.filePaths);
  }

  register("load", async () => {
    const shown = notice;
    // Said once: a reload of the window does not repeat it.
    notice = undefined;
    return {
      queue: session.state(),
      settings,
      sources: keys.sources(),
      about: { version: options.version, logFile: log.shown(log.file) },
      ...(shown ? { notice: shown } : {}),
      saved: options.queue?.offer() ?? null,
    };
  });
  register("restoreQueue", async () => {
    const saved = options.queue?.take();
    if (!saved) throw new Error("There is no saved queue to restore.");
    try {
      // Every saved path is found again as an import would find it; nothing is taken on trust.
      const entries = [...saved.groups.flatMap((group) => group.files), ...saved.skipped];
      const scan = await scanSaved(entries, { onFound: countReading(entries.length) });
      const found = new Set(scan.files.map((file) => file.path));
      // A chosen folder is checked as it was when it was chosen: it is there, and on the same
      // drive as the group's files. One that is not is dropped, and said.
      const destinations: string[] = [];
      for (const group of saved.groups) {
        if (group.destination === undefined) continue;
        let chosen: string | undefined;
        try {
          if (path.isAbsolute(group.destination)) {
            const real = await fs.realpath(group.destination);
            const files = group.files.map((file) => file.path).filter((file) => found.has(file));
            if ((await fs.stat(real)).isDirectory() && (await onSameDrive(real, files))) chosen = real;
          }
        } catch {
          // Gone, or not readable: dropped below.
        }
        if (chosen !== undefined) group.destination = chosen;
        else {
          delete group.destination;
          destinations.push(group.match?.candidate.title ?? (group.parsedTitle || group.query));
        }
      }
      const report = await session.restore(saved, scan);
      return { ...report, destinations };
    } finally {
      tellReading(null);
    }
  });
  register("addFiles", () => pick(false));
  register("addFolder", () => pick(true));
  register("addPaths", async (paths) => {
    if (
      !Array.isArray(paths) ||
      paths.length > 2000 ||
      paths.some((item) => typeof item !== "string" || !path.isAbsolute(item))
    )
      throw new Error("Those files could not be added.");
    await take(paths);
  });
  register("search", (key, request) => session.search(text(key, "group"), request));
  register("choose", (key, index) => session.choose(text(key, "group"), index));
  register("confirm", async (key) => session.confirm(text(key, "group")));
  register("confirmSuggested", async () => session.confirmSuggested());
  register("cancelLookups", async () => session.cancelLookups());
  register("remove", async (keys) => {
    if (Array.isArray(keys)) {
      if (keys.some((key) => typeof key !== "string"))
        throw new Error("Those groups could not be removed.");
      session.remove(keys);
    } else session.remove(text(keys, "group"));
  });
  register("clear", async () => session.clear());
  register("include", (fileId) => session.include(text(fileId, "file")));
  register("exclude", async (fileId, excluded) =>
    session.exclude(text(fileId, "file"), excluded === true),
  );
  register("moveFiles", (fileIds, targetKey) => {
    if (!Array.isArray(fileIds) || fileIds.some((id) => typeof id !== "string"))
      throw new Error("Those files could not be moved.");
    return session.moveFiles(fileIds, typeof targetKey === "string" ? targetKey : null);
  });
  register("setNumbering", (key, numbering) =>
    session.setNumbering(text(key, "group"), numbering === "tvdb" ? "tvdb" : "tmdb"),
  );
  register("setOrdering", (key, id, keepNumbers) =>
    session.setOrdering(
      text(key, "group"),
      typeof id === "string" ? id : null,
      keepNumbers === true,
    ),
  );
  register("setEpisode", (fileId, numbers) => session.setEpisode(text(fileId, "file"), numbers));
  register("setTrack", (fileId, numbers) => session.setTrack(text(fileId, "file"), numbers));
  register("chooseDestination", async (key) => {
    const wanted = text(key, "group");
    const group = session.state().groups.find((item) => item.key === wanted);
    if (!group) throw new Error("That group is no longer in the queue.");
    const result = await dialogs.showOpenDialog({
      title: "Organise inside this folder",
      defaultPath: lastFolder,
      properties: ["openDirectory", "createDirectory"],
    });
    const [folder] = result.filePaths;
    if (result.canceled || !folder) return;
    const chosen = await fs.realpath(folder);
    // Refused here, not when the batch is applied and some of it has already moved.
    if (!(await onSameDrive(chosen, group.files.map((file) => file.path))))
      throw new Error(
        `"${chosen}" is on a different drive from this group's files, and files are not moved between drives. Choose a folder on the same drive.`,
      );
    await remember(folder);
    session.setDestination(key, chosen);
  });
  register("resetDestination", async (key) => session.setDestination(text(key, "group"), null));
  register("preview", () => session.preview());
  /**
   * Reports a batch's progress to the window about ten times a second, and always its start
   * and its last operation, so the bar neither floods the bridge nor stops short.
   */
  const progressOf = (kind: BatchKind) => {
    let sent = 0;
    return (done: number, total: number) => {
      const now = Date.now();
      if (done !== 0 && done !== total && now - sent < 100) return;
      sent = now;
      options.window()?.webContents.send("media:progress", { kind, done, total });
    };
  };
  register("stop", async () => {
    if (imports.size) imports.forEach((controller) => controller.abort());
    else guard.stop();
  });
  register("apply", (id) =>
    guard.run("apply", async (signal) => {
      const plan = session.pending(text(id, "preview"));
      // No dialog asks again: Preview is the confirmation, and the window holds still once
      // Apply is pressed, so a second press cannot start another batch.
      if (!plan) throw new Error("The queue changed. Open Preview again first.");
      const result = await session.apply(id, signal, progressOf("apply"));
      // The batch began, so it returns; what cut it short is still a failure worth a line in the log.
      if (result.stopped && !byPerson(result.stopped)) log.error("apply", new Error(result.stopped));
      return result;
    }),
  );
  // Records that have not changed since History last opened are not read again. On the first
  // call the summaries written beside the records are read, so a restart does not parse every
  // record again; `history` writes that index back whenever the cache changes.
  let historyCache: HistoryCache | null = null;
  register("history", async () => {
    historyCache ??= await readHistoryIndex(journalDir);
    return history(journalDir, historyCache);
  });
  register("batch", (id) => batchChanges(text(id, "batch"), journalDir));
  register("removeBatch", async (id) => {
    if (guard.busy) throw new Error("A batch is running. Remove this one once it has finished.");
    await removeBatch(text(id, "batch"), journalDir);
    return {};
  });
  register("undo", (id) =>
    guard.run("undo", async (signal) => {
      const batchId = text(id, "batch");
      // Files still queued under a folder that got its old name back are followed there,
      // also when the undo stopped part-way.
      try {
        const { renamed } = await undoBatch(batchId, journalDir, undefined, signal, progressOf("undo"));
        if (renamed.length) session.relocate(renamed);
      } catch (error) {
        const partial = (error as { renamed?: unknown } | null)?.renamed;
        if (Array.isArray(partial) && partial.length) session.relocate(partial);
        throw error;
      }
      return {};
    }),
  );
  register("saveSettings", async (input) => {
    const before = settings;
    settings = mergeSettings(input, settings);
    await save();
    options.animeMap.enabled = settings.animeSeasons;
    if (settings.zoom !== before.zoom) showZoom();
    // The interface's size changes nothing in the queue, so it does not describe every group again.
    if (JSON.stringify({ ...settings, zoom: 0 }) !== JSON.stringify({ ...before, zoom: 0 }))
      session.updateSettings(settings);
    return settings;
  });
  register("setToken", async (token) => {
    const sources = await keys.setToken(text(token, "token"));
    // Groups that could not be looked up without a token get another try.
    if (sources.tmdb !== "none") void session.retryUnmatched();
    return sources;
  });
  register("setTvdbKey", (key, pin) => keys.setTvdbKey(text(key, "key"), text(pin, "PIN")));
  register("openReference", async (key) => {
    const url = Object.hasOwn(REFERENCES, key) ? REFERENCES[key] : undefined;
    if (!url) throw new Error("Unknown reference.");
    await shell.openExternal(url);
  });
  register("showLog", async () => {
    // Before anything has gone wrong there is no file to point at, so start one.
    log.info("Log shown from Settings");
    shell.showItemInFolder(log.file);
  });
  register("openSourcePage", async (address) => {
    const url = sourcePage(text(address, "address"));
    if (!url) throw new Error("That page cannot be opened.");
    await shell.openExternal(url);
  });

  return {
    settings: () => settings,
    async zoom(step) {
      const zoom = stepZoom(settings.zoom, step);
      if (zoom === settings.zoom) return;
      settings = { ...settings, zoom };
      showZoom();
      options.window()?.webContents.send("media:settings", settings);
      // The new size is already showing; a failed save is logged, and the next one tries again.
      await save().catch((error: unknown) => log.error("Saving the interface size", error));
    },
  };
}

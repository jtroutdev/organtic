import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  protocol,
  safeStorage,
  shell,
} from "electron";
import * as fs from "node:fs/promises";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import path from "node:path";
import { AnimeMap } from "../core/animeMap.ts";
import { DiskAnswerStore } from "../core/answerStore.ts";
import { Providers } from "../core/providers.ts";
import { createPlan, applyPlan, checkRoom } from "../core/files.ts";
import { Session } from "../core/session.ts";
import { APP_SCHEME, APP_URL, serveApp } from "./appProtocol.ts";
import { AppLog } from "./appLog.ts";
import { ExitGuard } from "./exitGuard.ts";
import { registerHandlers, SETTINGS_FILE, zoomKey } from "./handlers.ts";
import { Keys } from "./keys.ts";
import { QUEUE_FILE, QueueSaver, readQueue, UNREADABLE_QUEUE } from "./queueFile.ts";
import { readSettings, UNREADABLE_NAME } from "./settingsFile.ts";
import type { BatchKind, ExitChoice } from "./exitGuard.ts";

// Compiled to build/desktop/, so project files are two levels up.
const root = path.join(import.meta.dirname, "../..");
/** The least time between two steps of the interface's size from the scroll wheel. */
const WHEEL_ZOOM_MS = 150;

// Before the app is ready: the window's own scheme behaves like https, so the page is an
// ordinary secure origin without the file: protocol's extra privileges.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

// A source with both an IPv4 and an IPv6 address is tried on one, then the other. Node gives
// each try 250 ms before giving it up, and a connection to a source far away, such as
// MusicBrainz in Germany, can take longer than that to open. On a network without IPv6 the
// second try then fails at once, and a source that is there is reported as unreachable.
setDefaultAutoSelectFamilyAttemptTimeout(2000);

let mainWindow: BrowserWindow | undefined;

// Problems are written here for bug reports; see AppLog for what it may hold.
const log = new AppLog({
  file: path.join(app.getPath("userData"), "logs", "organtic.log"),
  home: app.getPath("home"),
});
process.on("uncaughtExceptionMonitor", (error) => log.error("Uncaught", error));
process.on("unhandledRejection", (reason) => log.error("Unhandled", reason));

const EXIT_CHOICES: ExitChoice[] = ["keep", "wait", "stop"];
const EXIT_WORDING: Record<BatchKind, { message: string; detail: string }> = {
  apply: {
    message: "A batch is still renaming files.",
    detail:
      "Stopping finishes the file in hand and records where the batch stopped, so History can undo what was done.",
  },
  undo: {
    message: "A batch is still being undone.",
    detail:
      "Stopping finishes the file in hand. Undo the batch again from History to put back the rest.",
  },
};
// File operations run one at a time, and closing or quitting during one asks first.
const guard = new ExitGuard({
  ask: async (kind) => {
    const options = {
      type: "warning" as const,
      title: "Close Organtic?",
      ...EXIT_WORDING[kind],
      buttons: ["Keep open", "Close when finished", "Stop and close"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const { response } = mainWindow
      ? await dialog.showMessageBox(mainWindow, options)
      : await dialog.showMessageBox(options);
    return EXIT_CHOICES[response] ?? "keep";
  },
  exit: (how) => (how === "quit" || !mainWindow ? app.quit() : mainWindow.close()),
});

async function start() {
  const userData = app.getPath("userData");
  const journalDir = path.join(userData, "history");
  const settingsFile = path.join(userData, SETTINGS_FILE);
  const dist = path.join(root, "dist");
  const uiUrl = APP_URL;
  protocol.handle(APP_SCHEME, (request) => serveApp(request.url, dist));

  log.info(
    `Organtic ${app.getVersion()} on ${process.platform} ${process.arch} ${process.getSystemVersion()}, Electron ${process.versions.electron}`,
  );
  const read = await readSettings(settingsFile);
  const settings = read.settings;
  let notice: string | undefined;
  if (read.problem) {
    log.error("Reading settings", read.problem);
    notice = read.kept
      ? `Your saved settings could not be read, so the defaults are in use. The old file is kept as ${UNREADABLE_NAME} in ${log.shown(userData)}.`
      : "Your saved settings could not be read, so the defaults are in use.";
  }

  // The queue the last run saved is offered on Add files, not restored unasked, so a queue that
  // brings the app down cannot do so at every start.
  const queueRead = await readQueue(path.join(userData, QUEUE_FILE));
  if (queueRead.problem) {
    log.error("Reading the saved queue", queueRead.problem);
    const queueNotice = queueRead.kept
      ? `The queue saved when Organtic last closed could not be read, so it cannot be restored. The file is kept as ${UNREADABLE_QUEUE} in ${log.shown(userData)}.`
      : "The queue saved when Organtic last closed could not be read, so it cannot be restored.";
    notice = notice ? `${notice} ${queueNotice}` : queueNotice;
  }

  const animeMapFile = path.join(userData, "anime-index-2.json");
  const animeMap = new AnimeMap({
    cache: {
      read: async () => ({
        savedAt: (await fs.stat(animeMapFile)).mtimeMs,
        text: await fs.readFile(animeMapFile, "utf8"),
      }),
      write: async (text) => {
        await fs.mkdir(userData, { recursive: true, mode: 0o700 });
        await fs.writeFile(animeMapFile, text, { mode: 0o600 });
        await fs.chmod(animeMapFile, 0o600);
      },
    },
  });
  animeMap.enabled = settings.animeSeasons;
  // MusicBrainz's answers are kept between runs, so matching a library again asks it only for
  // what is new; its data is public domain, so keeping it needs no one's leave.
  const musicbrainzStore = new DiskAnswerStore({ dir: path.join(userData, "cache", "musicbrainz") });
  const providers = new Providers({ animeMap, musicbrainzStore });
  const keys = new Keys({
    keychain: safeStorage,
    platform: process.platform,
    folder: userData,
    providers,
    secret: (value) => log.secret(value),
  });
  await keys.load();

  // Given the session once it exists; told of every change to the queue.
  let queue: QueueSaver | undefined;
  const session = new Session({
    providers,
    settings,
    planner: {
      // The preview also says when the batch has nowhere to go: a read-only or full disk.
      createPlan: async (selections, options) => {
        const plan = await createPlan(selections, options);
        if (plan.operations.length)
          for (const message of await checkRoom(plan, journalDir)) {
            plan.errors.push(message);
            plan.issues.push({ message });
          }
        return plan;
      },
      applyPlan: (plan, signal, onProgress) =>
        applyPlan(plan, journalDir, undefined, signal, onProgress),
    },
    onUpdate: (update) => {
      mainWindow?.webContents.send("media:queue", update);
      queue?.changed();
    },
    // About a frame: a burst of lookups reaches the window as one update.
    defer: (flush) => setTimeout(flush, 16),
  });

  queue = new QueueSaver({
    file: path.join(userData, QUEUE_FILE),
    session,
    ...(queueRead.saved ? { offered: queueRead.saved } : {}),
    onError: (error) => log.error("Saving the queue", error),
  });
  // Whatever is still waiting to be saved is written as the app goes.
  app.on("will-quit", () => queue?.flushNow());

  const control = await registerHandlers({
    ipc: ipcMain,
    dialogs: {
      showMessageBox: (options) => dialog.showMessageBox(mainWindow!, options),
      showOpenDialog: (options) => dialog.showOpenDialog(mainWindow!, options),
    },
    shell,
    window: () => mainWindow,
    uiUrl,
    userData,
    journalDir,
    session,
    keys,
    animeMap,
    log,
    guard,
    version: app.getVersion(),
    settings,
    queue,
    ...(notice ? { notice } : {}),
  });

  function createWindow() {
    mainWindow = new BrowserWindow({
      // Linux takes the window's icon from here; Windows and macOS use the packaged one.
      icon: path.join(root, "dist/icon.png"),
      width: 1280,
      height: 900,
      minWidth: 840,
      minHeight: 650,
      // --color-background in sRGB hex: this option does not take oklch.
      backgroundColor: "#0e0c19",
      title: "Organtic",
      webPreferences: {
        // Sandboxed preload scripts must be CommonJS, so this one is not compiled.
        preload: path.join(root, "desktop/preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // The interface's size from Settings, from the first paint.
        zoomFactor: control.settings().zoom / 100,
      },
    });
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    mainWindow.webContents.on("will-navigate", (event) =>
      event.preventDefault(),
    );
    mainWindow.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    // The window has no View menu, so the zoom keys a browser has are handled here, on every
    // platform and in every build, and the size they reach is saved as Settings' interface size.
    // Holding Ctrl (Command on macOS) and turning the scroll wheel does the same.
    const { webContents } = mainWindow;
    webContents.on("before-input-event", (event, input) => {
      const step = zoomKey(input, process.platform);
      if (step) {
        event.preventDefault();
        void control.zoom(step);
      }
    });
    // One turn of the wheel can arrive as two events, and a touchpad sends a stream of them, so
    // the wheel takes one step at most every so often rather than one per event.
    let wheeled = 0;
    webContents.on("zoom-changed", (_event, direction) => {
      if (Date.now() - wheeled < WHEEL_ZOOM_MS) return;
      wheeled = Date.now();
      void control.zoom(direction);
    });
    // Nor does anything open devtools, so unpackaged runs get the usual shortcut back.
    if (!app.isPackaged) {
      webContents.on("before-input-event", (event, input) => {
        if (
          input.type === "keyDown" &&
          input.control &&
          input.shift &&
          input.key.toLowerCase() === "i"
        ) {
          event.preventDefault();
          webContents.toggleDevTools();
        }
      });
    }
    mainWindow.on("close", (event) => {
      if (!guard.request("close")) event.preventDefault();
    });
    mainWindow.on("closed", () => (mainWindow = undefined));
    mainWindow.loadURL(uiUrl).catch((error: unknown) => log.error("Loading the window", error));
  }
  // macOS keeps its menu: it sits in the system bar, not the window, and
  // copy, paste and quit stop working without it. Its View menu, with reload
  // and devtools, is for unpackaged runs only.
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([
          { role: "appMenu" },
          { role: "editMenu" },
          ...(app.isPackaged ? [] : [{ role: "viewMenu" } as const]),
          { role: "windowMenu" },
        ])
      : null,
  );
  createWindow();
  app.on("before-quit", (event) => {
    if (!guard.request("quit")) event.preventDefault();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      log.error("Start-up", error);
      dialog.showErrorBox(
        "Organtic could not start",
        `${error instanceof Error ? error.message : String(error)}\n\nThe details are in ${log.shown(log.file)}.`,
      );
      app.exit(1);
    });
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

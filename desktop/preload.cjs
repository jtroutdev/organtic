const { contextBridge, ipcRenderer, webUtils } = require("electron");
const invoke =
  (/** @type {string} */ method) =>
  (/** @type {unknown[]} */ ...args) =>
    ipcRenderer.invoke(`media:${method}`, ...args);
contextBridge.exposeInMainWorld("organtic", {
  desktop: true,
  ...Object.fromEntries(
    [
      "load",
      "restoreQueue",
      "addFiles",
      "addFolder",
      "search",
      "choose",
      "confirm",
      "confirmSuggested",
      "cancelLookups",
      "remove",
      "clear",
      "include",
      "exclude",
      "setEpisode",
      "setTrack",
      "setOrdering",
      "setNumbering",
      "moveFiles",
      "chooseDestination",
      "resetDestination",
      "preview",
      "apply",
      "history",
      "batch",
      "undo",
      "removeBatch",
      "saveSettings",
      "setToken",
      "setTvdbKey",
      "openReference",
      "openSourcePage",
      "showLog",
      "stop",
    ].map((method) => [method, invoke(method)]),
  ),
  onQueue: (/** @type {(update: unknown) => void} */ listener) =>
    ipcRenderer.on("media:queue", (_event, update) => listener(update)),
  onProgress: (/** @type {(progress: unknown) => void} */ listener) =>
    ipcRenderer.on("media:progress", (_event, progress) => listener(progress)),
  onReading: (/** @type {(reading: unknown) => void} */ listener) =>
    ipcRenderer.on("media:reading", (_event, reading) => listener(reading)),
  onSettings: (/** @type {(settings: unknown) => void} */ listener) =>
    ipcRenderer.on("media:settings", (_event, settings) => listener(settings)),
  // Paths come only from real dropped files; the page cannot name a path itself.
  addDropped: (/** @type {Iterable<File>} */ files) =>
    invoke("addPaths")(
      Array.from(files, (file) => webUtils.getPathForFile(file)).filter(Boolean),
    ),
});

import { MUSIC_TEMPLATE, PLEX_TEMPLATES, PRESETS, validateMusicTemplate, validateTemplate } from "./naming.ts";
import type { AppSettings } from "./types.ts";

/**
 * The settings a batch's options are, in the order both Preview and Settings show them. The
 * wording is each screen's own — Preview's menu is terse, Settings has room to explain — but the
 * list is stated once, so an option added here has to be worded on both before it type checks.
 */
export const BATCH_OPTIONS = [
  "organize",
  "subtitles",
  "sidecars",
  "nfo",
  "removeEmpty",
  "artwork",
  "tags",
] as const;
export type BatchOption = (typeof BATCH_OPTIONS)[number];

/**
 * The sizes the interface can be drawn at, in percent: the browser's own steps around 100, so
 * the zoom keys move through them as they would in a browser. 100 is the size it was designed at.
 */
export const ZOOM_STEPS = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export const DEFAULT_ZOOM = 100;
export type ZoomStep = "in" | "out" | "reset";

/** The size one step in or out from `zoom`, or the default; the ends of the range stay put. */
export function stepZoom(zoom: number, step: ZoomStep): number {
  if (step === "reset") return DEFAULT_ZOOM;
  const steps: readonly number[] = ZOOM_STEPS;
  const next =
    step === "in"
      ? steps.find((size) => size > zoom)
      : steps.findLast((size) => size < zoom);
  return next ?? zoom;
}

export const DEFAULT_SETTINGS: AppSettings = {
  preset: "plex",
  templates: { ...PLEX_TEMPLATES },
  organize: true,
  subtitles: true,
  nfo: false,
  sidecars: true,
  removeEmpty: true,
  artwork: false,
  tags: false,
  tagsOtherFormats: false,
  language: "en-US",
  skipExtras: true,
  autoMatch: true,
  animeTitles: true,
  // Off until asked for: it downloads community lists whose terms of use are unconfirmed.
  animeSeasons: false,
  zoom: DEFAULT_ZOOM,
};

/**
 * Merges untrusted input (a settings file or a request from the interface) over `base`.
 * Unknown or wrongly typed fields are ignored; an unusable naming template is an error,
 * because silently reverting it would rename files differently from what was asked.
 */
export function mergeSettings(
  input: unknown,
  base: AppSettings = DEFAULT_SETTINGS,
): AppSettings {
  const raw = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const flag = (
    key:
      | "organize"
      | "subtitles"
      | "nfo"
      | "sidecars"
      | "removeEmpty"
      | "artwork"
      | "tags"
      | "tagsOtherFormats"
      | "skipExtras"
      | "autoMatch"
      | "animeTitles"
      | "animeSeasons",
  ) =>
    typeof raw[key] === "boolean" ? raw[key] : base[key];
  const preset =
    raw.preset === "plex" || raw.preset === "jellyfin" || raw.preset === "custom"
      ? raw.preset
      : base.preset;
  const given = (raw.templates ?? {}) as Record<string, unknown>;
  const templates =
    preset === "custom"
      ? {
          movie:
            typeof given.movie === "string" ? given.movie : base.templates.movie,
          episode:
            typeof given.episode === "string"
              ? given.episode
              : base.templates.episode,
          // Settings saved before music had no album template; they take the preset's.
          music:
            typeof given.music === "string"
              ? given.music
              : (base.templates.music ?? MUSIC_TEMPLATE),
        }
      : { ...PRESETS[preset] };
  const errors = [
    ...validateTemplate(templates.movie, "movie").map((e) => `Films: ${e}`),
    ...validateTemplate(templates.episode, "tv").map((e) => `TV episodes: ${e}`),
    ...validateMusicTemplate(templates.music ?? MUSIC_TEMPLATE).map((e) => `Albums: ${e}`),
  ];
  if (errors.length) throw new Error(errors.join(" "));
  return {
    preset,
    templates,
    organize: flag("organize"),
    subtitles: flag("subtitles"),
    nfo: flag("nfo"),
    sidecars: flag("sidecars"),
    removeEmpty: flag("removeEmpty"),
    artwork: flag("artwork"),
    tags: flag("tags"),
    tagsOtherFormats: flag("tagsOtherFormats"),
    language:
      typeof raw.language === "string" &&
      /^[a-z]{2}(?:-[A-Z]{2})?$/.test(raw.language)
        ? raw.language
        : base.language,
    skipExtras: flag("skipExtras"),
    autoMatch: flag("autoMatch"),
    animeTitles: flag("animeTitles"),
    animeSeasons: flag("animeSeasons"),
    // Only a size the zoom keys could reach, so the keys and the Settings list always agree.
    zoom: (ZOOM_STEPS as readonly unknown[]).includes(raw.zoom) ? (raw.zoom as number) : base.zoom,
  };
}

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import {
  MUSIC_PLACEHOLDERS,
  MUSIC_TEMPLATE,
  PLACEHOLDERS,
  PRESETS,
  renderTemplate,
  renderTrack,
  validateMusicTemplate,
  validateTemplate,
} from "../../core/naming.ts";
import type { Release } from "../../core/music.ts";
import { BATCH_OPTIONS, DEFAULT_ZOOM, ZOOM_STEPS, type BatchOption } from "../../core/settings.ts";
import type { MediaLike, NamingPreset } from "../../core/types.ts";
import ActionButton from "../components/ActionButton.vue";
import CheckOption from "../components/CheckOption.vue";
import FilePath from "../components/FilePath.vue";
import FormField from "../components/FormField.vue";
import IssueText from "../components/IssueText.vue";
import ListItem from "../components/ListItem.vue";
import PageHeading from "../components/PageHeading.vue";
import SegmentedSet from "../components/SegmentedSet.vue";
import SelectInput from "../components/SelectInput.vue";
import SplitView from "../components/SplitView.vue";
import StatusPill from "../components/StatusPill.vue";
import TextInput from "../components/TextInput.vue";
import WebLink from "../components/WebLink.vue";
import { announce, api, resume, resumeLabel, run, saveSettings, store } from "../store.ts";
import tmdbLogo from "/tmdb-logo.svg";

const SAMPLES: Record<"movie" | "episode", MediaLike> = {
  movie: { kind: "movie", title: "Arrival", year: 2016, provider: "tmdb", id: 329865 },
  episode: {
    kind: "tv",
    title: "Severance",
    year: 2022,
    provider: "tmdb",
    id: 95396,
    season: 1,
    episode: 2,
    episodeEnd: 3,
    episodeTitle: "Half Loop & In Perpetuity",
  },
};
/** An album for the music template's example: one disc, so {disc} is left out as it would be. */
const ALBUM: Release = {
  id: "",
  title: "OK Computer",
  artist: "Radiohead",
  year: 1997,
  date: "1997-05-21",
  country: "GB",
  format: "CD",
  trackCount: 12,
  disambiguation: "",
  sourceUrl: "",
  discCount: 1,
  tracks: [
    { id: "", recordingId: "", disc: 1, position: 2, title: "Paranoid Android", artist: "Radiohead", lengthMs: null },
  ],
};
const LANGUAGES = [
  ["en-US", "English"],
  ["de-DE", "Deutsch"],
  ["es-ES", "Español"],
  ["fr-FR", "Français"],
  ["it-IT", "Italiano"],
  ["pt-BR", "Português (Brasil)"],
  ["ja-JP", "日本語"],
  ["ko-KR", "한국어"],
  ["zh-CN", "中文"],
];
const presets: [NamingPreset, string][] = [
  ["plex", "Plex"],
  ["jellyfin", "Jellyfin"],
  ["custom", "Custom"],
];
// Fuller than Preview's wording for the same options, which this page has room for.
const WORDS: Record<BatchOption, [label: string, note: string]> = {
  organize: ["Organise into folders", "Off renames each file where it is"],
  subtitles: ["Rename subtitles too", "Keeps language tags such as .en.forced"],
  sidecars: ["Move existing NFO files and artwork", "Those named after a video, and a film or season folder's own poster, fanart and NFO"],
  nfo: ["Write NFO metadata files", "Read by Kodi and Jellyfin, ignored by Plex"],
  removeEmpty: ["Remove folders left empty after organising", "A folder that still holds anything is kept"],
  artwork: ["Download posters, backdrops and album covers", "Saved as poster and fanart images in each title's folder, and as cover.jpg beside an album's tracks; existing artwork is never replaced"],
  tags: ["Write album tags into FLAC and MP3 files", "Album, artists, track and disc numbers, date and MusicBrainz IDs, written into the space the tags already have; a file without room, or sharing its data through a hard link, is left as it is"],
};
const toggles = [
  ["skipExtras", "Set samples, trailers and extras aside", "They stay listed under the queue and can be included by hand"],
  ["autoMatch", "Look up matches as soon as files are added", "Suggestions still wait for you to confirm them"],
  ...BATCH_OPTIONS.map((key) => [key, WORDS[key][0], WORDS[key][1]] as const),
  ["tagsOtherFormats", "Write tags into Ogg, Opus and M4A files too", "Needs album tags on. Written in place in the same way, a file without room left as it is; off until asked for, since fewer real files of these kinds have been checked"],
] as const;

// Templates are edited as a draft and saved together, so a half-typed one is never used.
// Settings saved before music have no album template; they are shown the one they will use.
const templatesOf = (templates: typeof store.settings.templates) => ({
  movie: templates.movie,
  episode: templates.episode,
  music: templates.music ?? MUSIC_TEMPLATE,
});
const draft = reactive(templatesOf(store.settings.templates));
const preset = ref(store.settings.preset);
watch(
  () => store.settings,
  (settings) => {
    Object.assign(draft, templatesOf(settings.templates));
    preset.value = settings.preset;
  },
);
type TemplateKey = keyof typeof draft;
const fields: [TemplateKey, string][] = [
  ["movie", "Films"],
  ["episode", "TV episodes"],
  ["music", "Albums"],
];
const errors = computed<Record<TemplateKey, string[]>>(() => ({
  movie: validateTemplate(draft.movie, "movie"),
  episode: validateTemplate(draft.episode, "tv"),
  music: validateMusicTemplate(draft.music),
}));
const example = (key: TemplateKey) =>
  key === "music"
    ? `${renderTrack(draft.music, ALBUM, ALBUM.tracks[0]!).join("/")}.flac`
    : `${renderTemplate(draft[key], SAMPLES[key]).join("/")}.mkv`;
const saved = computed(() => templatesOf(store.settings.templates));
const dirty = computed(() => fields.some(([key]) => draft[key] !== saved.value[key]));
const valid = computed(() => fields.every(([key]) => !errors.value[key].length));
function pick(id: NamingPreset) {
  preset.value = id;
  if (id !== "custom") {
    Object.assign(draft, PRESETS[id]);
    void saveSettings({ preset: id });
  }
}
const saveTemplates = () =>
  saveSettings({ preset: "custom", templates: { ...draft } });

const token = ref("");
async function setToken(value: string) {
  const sources = await run(() => api.setToken(value));
  if (sources) {
    store.sources = sources;
    announce(value ? "Token saved." : "Token removed.");
  }
  token.value = "";
}
const tvdbKey = ref("");
const tvdbPin = ref("");
// Why TVDB turned down the key just entered, shown at the field until it is changed. A failure
// that says nothing about the key, such as no connection, is an ordinary error instead.
const tvdbRejected = ref("");
watch([tvdbKey, tvdbPin], () => (tvdbRejected.value = ""));
async function setTvdbKey(key: string, pin: string) {
  const result = await run(() => api.setTvdbKey(key, pin));
  if (!result) return;
  store.sources = result.sources;
  if (result.refused) {
    tvdbRejected.value = result.refused;
    return;
  }
  announce(key ? "TVDB key saved." : "TVDB key removed.");
  tvdbKey.value = "";
  tvdbPin.value = "";
}
const NOTES = {
  saved: "Saved in your system keychain",
  session: "Kept until you quit",
  none: "Not set",
};
const tokenNote = computed(
  () =>
    ({
      saved: "Saved in your system keychain",
      session: "Kept until you quit",
      none: "No token set",
    })[store.sources.tmdb],
);
// The zoom keys, named as the keyboard shortcuts list names them.
const mod = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

const sections = computed<[string, string, string, string][]>(() => [
  [
    "naming",
    "Naming",
    { plex: "Plex layout", jellyfin: "Jellyfin layout", custom: "Custom templates" }[
      store.settings.preset
    ],
    "ok",
  ],
  [
    "sources",
    "Sources",
    store.sources.tmdb === "none" ? "TVmaze, Kitsu and MusicBrainz" : "TMDB, TVmaze, Kitsu and MusicBrainz",
    store.sources.tmdb === "none" ? "warn" : "ok",
  ],
  ["behaviour", "Adding and renaming", "Defaults for every batch", "ok"],
  ["display", "Display", api.desktop ? `Interface at ${store.settings.zoom}%` : "Sized by the browser", "ok"],
  ["about", "About", `Version ${store.about.version}`, "ok"],
]);
</script>

<template>
  <div class="page">
    <div class="above">
      <PageHeading title="Settings">
        Saved on this computer and used for every batch.
        <template #actions>
          <ActionButton @click="resume">Back to {{ resumeLabel() }}</ActionButton>
        </template>
      </PageHeading>
    </div>
    <SplitView :current="store.section" list="Settings sections" detail="Selected section">
      <template #side>
        <ListItem
          v-for="[id, name, note, tone] in sections"
          :key="id"
          :current="store.section === id"
          :tone="tone"
          :note="note"
          @click="store.section = id"
        >
          {{ name }}
        </ListItem>
      </template>

      <template v-if="store.section === 'naming'">
        <h2 class="title">Naming</h2>
        <div class="row">
          <span class="label">Preset</span>
          <SegmentedSet
            label="Preset"
            :options="presets"
            :model-value="preset"
            @update:model-value="pick"
          />
        </div>
        <div v-for="[key, label] in fields" :key="key" class="stack">
          <FormField :label="`${label} template`">
            <TextInput
              v-model="draft[key]"
              mono
              spellcheck="false"
              maxlength="500"
              :invalid="errors[key].length > 0"
              :aria-describedby="`template-${key}-example`"
              @input="preset = 'custom'"
            />
          </FormField>
          <div :id="`template-${key}-example`" class="example mono" aria-live="polite">
            <span class="sr-only">Example: </span>
            <IssueText v-if="errors[key].length" bad>{{ errors[key].join(" ") }}</IssueText>
            <template v-else>{{ example(key) }}</template>
          </div>
        </div>
        <div v-if="preset === 'custom'" class="row">
          <ActionButton
            variant="primary"
            :unavailable="!valid || (!dirty && store.settings.preset === 'custom')"
            :disabled="store.busy"
            @click="saveTemplates"
          >
            Save templates
          </ActionButton>
          <span v-if="dirty" class="muted">Not saved yet.</span>
        </div>
        <div class="stack">
          <h3 class="label">Film and TV placeholders</h3>
          <div class="tokens">
            <code v-for="name in PLACEHOLDERS" :key="name" v-text="'{' + name + '}'"></code>
            <code>{season:00}</code>
          </div>
          <p class="muted">
            “/” starts a folder. Add :00 to pad a number. A placeholder with no
            value is dropped along with its empty brackets. {idsource} and {id}
            give the best ID the match has: TMDB, then TVDB, then IMDb.
          </p>
        </div>
        <div class="stack">
          <h3 class="label">Album placeholders</h3>
          <div class="tokens">
            <code v-for="name in MUSIC_PLACEHOLDERS" :key="name" v-text="'{' + name + '}'"></code>
            <code>{track:00}</code>
          </div>
          <p class="muted">
            {albumartist} is the album's artist, and {artist} each track's own.
            {disc} is filled only on an album of more than one disc. The file
            name needs {track} and {title}, so two tracks never share a name.
          </p>
        </div>
      </template>

      <template v-else-if="store.section === 'sources'">
        <h2 class="title">Sources</h2>
        <div>
          <h3 class="sub">The Movie Database</h3>
          <p class="muted">
            Films, shows and episode titles. Uses your own free API read access
            token.
            <WebLink @click="api.openReference('token')">Get a token</WebLink>
          </p>
        </div>
        <form class="row" @submit.prevent="setToken(token)">
          <TextInput
            v-model="token"
            class="grow"
            type="password"
            autocomplete="off"
            aria-label="TMDB API read access token"
            placeholder="Paste your TMDB token"
          />
          <ActionButton
            variant="primary"
            type="submit"
            :unavailable="!token.trim()"
            :disabled="store.busy"
          >
            Save token
          </ActionButton>
          <ActionButton
            v-if="store.sources.tmdb !== 'none'"
            :disabled="store.busy"
            @click="setToken('')"
          >
            Remove
          </ActionButton>
        </form>
        <div class="row">
          <StatusPill :tone="store.sources.tmdb === 'none' ? 'off' : 'ok'">{{
            tokenNote
          }}</StatusPill>
          <span v-if="!store.sources.canSave" class="muted"
            >No system keychain is available, so the token is not stored and must
            be entered again next time.</span
          >
        </div>
        <p class="muted row">
          <img :src="tmdbLogo" alt="TMDB" height="12" />
          This product uses the TMDB API but is not endorsed or certified by
          TMDB.
        </p>
        <div class="section">
          <h3 class="sub">TVmaze</h3>
          <p class="muted">
            TV shows only. Needs no account, and is used for shows when no TMDB
            token is set. Data from
            <WebLink @click="api.openReference('tvmaze')">TVmaze</WebLink>, licensed
            <WebLink @click="api.openReference('license')">CC BY-SA</WebLink>.
          </p>
        </div>
        <div class="section">
          <h3 class="sub">Kitsu</h3>
          <p class="muted">
            An anime catalogue with romaji, English and Japanese titles. Needs
            no account. It is searched only for groups set to Anime on Matching,
            where its results are offered beside the others. Each season or
            part is usually its own entry there. Data from
            <WebLink @click="api.openReference('kitsu')">Kitsu</WebLink>, which
            does not endorse this app.
          </p>
        </div>
        <CheckOption
          label="Use Kitsu to find anime under their English titles"
          note="When a group searched as anime is not matched with confidence, every source is searched again under the other title Kitsu lists for it"
          :checked="store.settings.animeTitles"
          :disabled="store.busy"
          @change="saveSettings({ animeTitles: $event })"
        />
        <div class="section">
          <h3 class="sub">MusicBrainz</h3>
          <p class="muted">
            Albums and their track lists. Needs no account; it answers about one
            request a second, so a large music import takes a while to look up.
            Album covers, when artwork is downloaded, come from the
            <WebLink @click="api.openReference('coverArt')">Cover Art Archive</WebLink>.
            Data from
            <WebLink @click="api.openReference('musicbrainz')">MusicBrainz</WebLink>,
            which does not endorse this app.
          </p>
        </div>
        <div class="section">
          <h3 class="sub">TheTVDB <span class="muted">(optional)</span></h3>
          <p class="muted">
            Used only to title anime specials that are numbered as TVDB lists
            them, which no other source here can do. Needs your own v4 API key,
            and a subscriber PIN if your key requires one.
            <WebLink @click="api.openReference('tvdb')">About TVDB keys</WebLink>
          </p>
        </div>
        <form class="row" @submit.prevent="setTvdbKey(tvdbKey, tvdbPin)">
          <TextInput
            v-model="tvdbKey"
            class="grow more"
            type="password"
            autocomplete="off"
            aria-label="TVDB API key"
            placeholder="Paste your TVDB API key"
            :invalid="!!tvdbRejected"
            aria-describedby="tvdb-rejected"
          />
          <TextInput
            v-model="tvdbPin"
            class="grow less"
            type="password"
            autocomplete="off"
            aria-label="TVDB subscriber PIN, if your key needs one"
            placeholder="PIN, if needed"
          />
          <ActionButton
            variant="primary"
            type="submit"
            :unavailable="!tvdbKey.trim()"
            :disabled="store.busy"
          >
            Check and save
          </ActionButton>
          <ActionButton
            v-if="store.sources.tvdb !== 'none'"
            :disabled="store.busy"
            @click="setTvdbKey('', '')"
          >
            Remove
          </ActionButton>
        </form>
        <IssueText v-if="tvdbRejected" id="tvdb-rejected" as="p" bad role="alert">
          {{ tvdbRejected }}
        </IssueText>
        <div class="row">
          <StatusPill :tone="store.sources.tvdb === 'none' ? 'off' : 'ok'">{{
            NOTES[store.sources.tvdb]
          }}</StatusPill>
          <span class="muted"
            >Metadata provided by
            <WebLink @click="api.openReference('tvdbHome')">TheTVDB</WebLink>.
            Please consider adding missing information or subscribing.</span
          >
        </div>
        <CheckOption
          label="Place Kitsu matches in their TMDB or TVDB season"
          note="Off unless you turn it on. Downloads two community-maintained lists from GitHub the first time Kitsu is used as a source, and refreshes them weekly. Their terms of use are not stated"
          :checked="store.settings.animeSeasons"
          :disabled="store.busy"
          @change="saveSettings({ animeSeasons: $event })"
        />
        <FormField label="Titles in">
          <SelectInput
            :model-value="store.settings.language"
            @update:model-value="saveSettings({ language: $event })"
          >
            <option v-for="[code, name] in LANGUAGES" :key="code" :value="code">
              {{ name }} ({{ code }})
            </option>
          </SelectInput>
        </FormField>
      </template>

      <template v-else-if="store.section === 'display'">
        <h2 class="title">Display</h2>
        <template v-if="api.desktop">
          <FormField label="Interface size">
            <SelectInput
              :model-value="String(store.settings.zoom)"
              :disabled="store.busy"
              @update:model-value="saveSettings({ zoom: Number($event) })"
            >
              <option v-for="size in ZOOM_STEPS" :key="size" :value="String(size)">
                {{ size }}%{{ size === DEFAULT_ZOOM ? " (default)" : "" }}
              </option>
            </SelectInput>
          </FormField>
          <p class="muted">
            Text, controls and spacing change together. Anywhere in the app,
            {{ mod }}+Plus and {{ mod }}+Minus change it a step, as does the
            scroll wheel with {{ mod }} held, and {{ mod }}+0 puts it back to
            {{ DEFAULT_ZOOM }}%.
          </p>
        </template>
        <p v-else class="muted">
          The browser preview is sized with the browser's own zoom.
        </p>
      </template>

      <template v-else-if="store.section === 'about'">
        <h2 class="title">About</h2>
        <p>Organtic <span class="mono">{{ store.about.version }}</span></p>
        <div class="section stack">
          <h3 class="sub">Log file</h3>
          <p class="muted">
            Problems are written here to help with a bug report: when the app
            started, its version and system, and each error with the paths it
            names, your home folder shown as ~. It never holds a token, a key or
            a list of your files. Read it before you send it to anyone.
          </p>
          <div v-if="store.about.logFile" class="row">
            <FilePath class="grow" :path="store.about.logFile" />
            <ActionButton :disabled="store.busy" @click="run(api.showLog)">Show in folder</ActionButton>
          </div>
          <p v-else class="muted">The browser preview keeps no log.</p>
        </div>
      </template>

      <template v-else>
        <h2 class="title">Adding and renaming</h2>
        <CheckOption
          v-for="[key, label, note] in toggles"
          :key="key"
          :label="label"
          :note="note"
          :checked="store.settings[key]"
          :disabled="store.busy || (key === 'tagsOtherFormats' && !store.settings.tags)"
          @change="saveSettings({ [key]: $event })"
        />
      </template>
    </SplitView>
  </div>
</template>

<style scoped>
.stack{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-nested)}
/* A further part of the pane, under a rule. */
.section{border-top:1px solid var(--color-outline-subtle);padding-top:var(--space-surface)}
.tokens{display:flex;flex-wrap:wrap;gap:var(--space-dense)}
.tokens code{font:var(--font-code-md);line-height:1;background:var(--color-surface-raised);border:1px solid var(--color-outline-subtle);border-radius:var(--radius-sm);padding:var(--space-xs) var(--space-sm)}
.example{background:var(--color-surface-raised);border:1px solid var(--color-outline-subtle);border-radius:var(--radius-md);padding:var(--space-sm) var(--space-md)}
/* How the fields of a row share its width. */
.row>.input.grow{flex:1 1 220px;width:auto}
.row>.input.grow.more{flex:2 1 200px}
.row>.input.grow.less{flex:1 1 120px}
.row>.path.grow{flex:1 1 0}
</style>

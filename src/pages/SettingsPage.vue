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
import InlineAsk from "../components/InlineAsk.vue";
import ItemHeader from "../components/ItemHeader.vue";
import ListHeader from "../components/ListHeader.vue";
import PaneSection from "../components/PaneSection.vue";
import ListItem from "../components/ListItem.vue";
import SegmentedSet from "../components/SegmentedSet.vue";
import SelectInput from "../components/SelectInput.vue";
import SplitView from "../components/SplitView.vue";
import StatusPill from "../components/StatusPill.vue";
import TextInput from "../components/TextInput.vue";
import WebLink from "../components/WebLink.vue";
import { focusOn } from "../focus.ts";
import { announce, api, run, saveSettings, store } from "../store.ts";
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
/** Why the templates cannot be saved yet. */
const templatesHeld = computed(() =>
  !valid.value
    ? "Fix the template marked below first"
    : !dirty.value && store.settings.preset === "custom"
      ? "Nothing has changed since the last save"
      : undefined,
);
function pick(id: NamingPreset) {
  preset.value = id;
  if (id !== "custom") {
    Object.assign(draft, PRESETS[id]);
    void saveSettings({ preset: id });
  }
}
const saveTemplates = () =>
  saveSettings({ preset: "custom", templates: { ...draft } });

// A key or token cannot be brought back once it is removed, so removing one asks once more.
const removing = ref<"tmdb" | "tvdb" | null>(null);
async function keep(id: "tmdb" | "tvdb") {
  removing.value = null;
  await focusOn(`#remove-${id}`);
}
/** Removes one; its button goes with it, so focus moves to the field for a new one. */
async function forget(id: "tmdb" | "tvdb") {
  await (id === "tmdb" ? setToken("") : setTvdbKey("", ""));
  removing.value = null;
  await focusOn(`#${id}-secret`);
}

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
const checking = ref(false);
async function setTvdbKey(key: string, pin: string) {
  checking.value = !!key;
  const result = await run(() => api.setTvdbKey(key, pin));
  checking.value = false;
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
/** Where a token or a key is kept, said under its field once there is one, or if it cannot last. */
const keptAt = (state: "none" | "saved" | "session") =>
  state === "saved"
    ? "Kept in your system keychain"
    : store.sources.canSave
      ? ""
      : "No system keychain is available, so it is kept only until you quit";
const kept = computed(() => ({ tmdb: keptAt(store.sources.tmdb), tvdb: keptAt(store.sources.tvdb) }));
// The zoom keys, named as the keyboard shortcuts list names them.
const mod = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

const sections = computed<[string, string, string][]>(() => [
  [
    "naming",
    "Naming",
    { plex: "Plex layout", jellyfin: "Jellyfin layout", custom: "Custom templates" }[
      store.settings.preset
    ],
  ],
  [
    "sources",
    "Sources",
    store.sources.tmdb === "none" ? "TVmaze, Kitsu and MusicBrainz" : "TMDB, TVmaze, Kitsu and MusicBrainz",
  ],
  ["behaviour", "Adding and renaming", "Defaults for every batch"],
  ["display", "Display", api.desktop ? `Interface at ${store.settings.zoom}%` : "Sized by the browser"],
  ["about", "About", `Version ${store.about.version}`],
]);
</script>

<template>
  <div class="page">
    <SplitView :current="store.section" list="Settings sections" detail="Selected section">
      <template #head>
        <ListHeader name="Settings" />
      </template>
      <template #side>
        <ListItem
          v-for="[id, name, note] in sections"
          :key="id"
          :current="store.section === id"
          :note="note"
          @click="store.section = id"
        >
          {{ name }}
        </ListItem>
      </template>

      <template #item>
        <ItemHeader>
          <h2 class="title">{{ sections.find(([id]) => id === store.section)?.[1] }}</h2>
          <template v-if="store.section === 'naming' && preset === 'custom'" #action>
            <span v-if="dirty" class="supporting">Not saved yet</span>
            <ActionButton
              variant="primary"
              aria-label="Save the templates"
              :blocked="templatesHeld"
              :disabled="store.busy"
              @click="saveTemplates"
            >
              Save
            </ActionButton>
          </template>
        </ItemHeader>
      </template>
      <template v-if="store.section === 'naming'">
        <PaneSection>
          <div class="row">
            <span class="fieldname">Preset</span>
            <SegmentedSet
              label="Preset"
              :options="presets"
              :model-value="preset"
              @update:model-value="pick"
            />
          </div>
          <FormField v-for="[key, label] in fields" :key="key" :label="`${label} template`" :error="errors[key].join(' ')">
            <template #default="field">
              <TextInput
                v-bind="field"
                v-model="draft[key]"
                mono
                maxlength="500"
                :invalid="errors[key].length > 0"
                @input="preset = 'custom'"
              />
            </template>
            <template #note>Example: <span class="mono">{{ example(key) }}</span></template>
          </FormField>
        </PaneSection>
        <PaneSection heading="Film and TV placeholders">
          <div class="tokens">
            <code v-for="name in PLACEHOLDERS" :key="name" v-text="'{' + name + '}'"></code>
            <code>{season:00}</code>
          </div>
          <p class="supporting">
            “/” starts a folder. Add :00 to pad a number. A placeholder with no
            value is dropped along with its empty brackets. {idsource} and {id}
            give the best ID the match has: TMDB, then TVDB, then IMDb.
          </p>
        </PaneSection>
        <PaneSection heading="Album placeholders">
          <div class="tokens">
            <code v-for="name in MUSIC_PLACEHOLDERS" :key="name" v-text="'{' + name + '}'"></code>
            <code>{track:00}</code>
          </div>
          <p class="supporting">
            {albumartist} is the album's artist, and {artist} each track's own.
            {disc} is filled only on an album of more than one disc. The file
            name needs {track} and {title}, so two tracks never share a name.
          </p>
        </PaneSection>
      </template>

      <template v-else-if="store.section === 'sources'">
        <PaneSection heading="The Movie Database">
          <template #beside><StatusPill :tone="store.sources.tmdb === 'none' ? 'off' : 'ok'">{{ store.sources.tmdb === "none" ? "Not set" : "Set" }}</StatusPill></template>
          <template #note>
            Films, shows and episode titles. Uses your own free API read access
            token.
            <WebLink @click="api.openReference('token')">Get a token</WebLink>
          </template>
          <form class="fields" @submit.prevent="setToken(token)">
            <FormField id="tmdb-secret" label="TMDB API read access token">
              <template #default="field"><TextInput
                v-bind="field"
                v-model="token"
                type="password"
                autocomplete="off"
                :placeholder="store.sources.tmdb === 'none' ? undefined : 'Paste another to replace it'"
              /></template>
              <template v-if="kept.tmdb" #note>{{ kept.tmdb }}</template>
            </FormField>
            <div class="row act">
              <InlineAsk
                v-if="removing === 'tmdb'"
                question="Remove the token?"
                keep="Keep"
                act="Remove"
                removes
                :disabled="store.busy"
                @keep="keep('tmdb')"
                @act="forget('tmdb')"
              />
              <template v-else>
                <ActionButton
                  type="submit"
                  aria-label="Save the TMDB token"
                  :blocked="token.trim() ? undefined : 'Paste a token first'"
                  :disabled="store.busy"
                >
                  Save
                </ActionButton>
                <ActionButton
                  v-if="store.sources.tmdb !== 'none'"
                  id="remove-tmdb"
                  variant="quiet"
                  removes
                  aria-label="Remove the TMDB token"
                  :disabled="store.busy"
                  @click="removing = 'tmdb'"
                >
                  Remove
                </ActionButton>
              </template>
            </div>
          </form>
          <p class="supporting row">
            <img :src="tmdbLogo" alt="TMDB" height="12" />
            This product uses the TMDB API but is not endorsed or certified by
            TMDB.
          </p>
        </PaneSection>
        <PaneSection heading="TVmaze">
          <template #note>
            TV shows only. Needs no account, and is used for shows when no TMDB
            token is set. Data from
            <WebLink @click="api.openReference('tvmaze')">TVmaze</WebLink>, licensed
            <WebLink @click="api.openReference('license')">CC BY-SA</WebLink>.
          </template>
        </PaneSection>
        <PaneSection heading="Kitsu">
          <template #note>
            An anime catalogue with romaji, English and Japanese titles. Needs
            no account. It is searched only for groups set to Anime on Matching,
            where its results are offered beside the others. Each season or
            part is usually its own entry there. Data from
            <WebLink @click="api.openReference('kitsu')">Kitsu</WebLink>, which
            does not endorse this app.
          </template>
          <CheckOption
            label="Use Kitsu to find anime under their English titles"
            note="When a group searched as anime is not matched with confidence, every source is searched again under the other title Kitsu lists for it"
            :checked="store.settings.animeTitles"
            :disabled="store.busy"
            @change="saveSettings({ animeTitles: $event })"
          />
        </PaneSection>
        <PaneSection heading="MusicBrainz">
          <template #note>
            Albums and their track lists. Needs no account; it answers about one
            request a second, so a large music import takes a while to look up.
            Album covers, when artwork is downloaded, come from the
            <WebLink @click="api.openReference('coverArt')">Cover Art Archive</WebLink>.
            Data from
            <WebLink @click="api.openReference('musicbrainz')">MusicBrainz</WebLink>,
            which does not endorse this app.
          </template>
        </PaneSection>
        <PaneSection heading="TheTVDB (optional)">
          <template #beside><StatusPill :tone="store.sources.tvdb === 'none' ? 'off' : 'ok'">{{ store.sources.tvdb === "none" ? "Not set" : "Set" }}</StatusPill></template>
          <template #note>
            Used only to title anime specials that are numbered as TVDB lists
            them, which no other source here can do. Needs your own v4 API key,
            and a subscriber PIN if your key requires one.
            <WebLink @click="api.openReference('tvdb')">About TVDB keys</WebLink>
          </template>
          <form class="fields two" @submit.prevent="setTvdbKey(tvdbKey, tvdbPin)">
            <FormField id="tvdb-secret" label="TVDB API key" :error="tvdbRejected">
              <template #default="field"><TextInput
                v-bind="field"
                v-model="tvdbKey"
                type="password"
                autocomplete="off"
                :placeholder="store.sources.tvdb === 'none' ? undefined : 'Paste another to replace it'"
                :invalid="!!tvdbRejected"
              /></template>
              <template v-if="kept.tvdb" #note>{{ kept.tvdb }}</template>
            </FormField>
            <FormField v-slot="field" label="Subscriber PIN, if your key needs one">
              <TextInput v-bind="field" v-model="tvdbPin" type="password" autocomplete="off" />
            </FormField>
            <div class="row act">
              <InlineAsk
                v-if="removing === 'tvdb'"
                question="Remove the key?"
                keep="Keep"
                act="Remove"
                removes
                :disabled="store.busy"
                @keep="keep('tvdb')"
                @act="forget('tvdb')"
              />
              <template v-else>
                <ActionButton
                  type="submit"
                  aria-label="Check and save the TVDB key"
                  :blocked="tvdbKey.trim() ? undefined : 'Paste a key first'"
                  :loading="checking"
                  :disabled="store.busy"
                >
                  Check and save
                </ActionButton>
                <ActionButton
                  v-if="store.sources.tvdb !== 'none'"
                  id="remove-tvdb"
                  variant="quiet"
                  removes
                  aria-label="Remove the TVDB key"
                  :disabled="store.busy"
                  @click="removing = 'tvdb'"
                >
                  Remove
                </ActionButton>
              </template>
            </div>
          </form>
          <p class="supporting">
            Metadata provided by
            <WebLink @click="api.openReference('tvdbHome')">TheTVDB</WebLink>.
            Please consider adding missing information or subscribing.
          </p>
          <CheckOption
            label="Place Kitsu matches in their TMDB or TVDB season"
            note="Off unless you turn it on. Downloads two community-maintained lists from GitHub the first time Kitsu is used as a source, and refreshes them weekly. Their terms of use are not stated"
            :checked="store.settings.animeSeasons"
            :disabled="store.busy"
            @change="saveSettings({ animeSeasons: $event })"
          />
        </PaneSection>
        <PaneSection>
          <FormField v-slot="field" label="Titles in">
            <SelectInput
              v-bind="field"
              :model-value="store.settings.language"
              :disabled="store.busy"
              @update:model-value="saveSettings({ language: $event })"
            >
              <option v-for="[code, name] in LANGUAGES" :key="code" :value="code">
                {{ name }} ({{ code }})
              </option>
            </SelectInput>
          </FormField>
        </PaneSection>
      </template>

      <template v-else-if="store.section === 'display'">
        <PaneSection>
          <template v-if="api.desktop">
            <FormField v-slot="field" label="Interface size">
              <SelectInput
                v-bind="field"
                :model-value="String(store.settings.zoom)"
                :disabled="store.busy"
                @update:model-value="saveSettings({ zoom: Number($event) })"
              >
                <option v-for="size in ZOOM_STEPS" :key="size" :value="String(size)">
                  {{ size }}%{{ size === DEFAULT_ZOOM ? " (default)" : "" }}
                </option>
              </SelectInput>
            </FormField>
            <p class="supporting">
              Text, controls and spacing change together. Anywhere in the app,
              {{ mod }}+Plus and {{ mod }}+Minus change it a step, as does the
              scroll wheel with {{ mod }} held, and {{ mod }}+0 puts it back to
              {{ DEFAULT_ZOOM }}%.
            </p>
          </template>
          <p v-else class="supporting">
            The browser preview is sized with the browser's own zoom.
          </p>
        </PaneSection>
      </template>

      <template v-else-if="store.section === 'about'">
        <PaneSection>
          <div class="stack">
            <p>Organtic <span class="mono">{{ store.about.version }}</span></p>
            <p class="supporting">Settings are saved on this computer and used for every batch.</p>
          </div>
        </PaneSection>
        <PaneSection heading="Log file">
          <template #note>
            Problems are written here to help with a bug report: when the app
            started, its version and system, and each error with the paths it
            names, your home folder shown as ~. It never holds a token, a key or
            a list of your files. Read it before you send it to anyone.
          </template>
          <div v-if="store.about.logFile" class="row">
            <FilePath class="grow" :path="store.about.logFile" />
            <ActionButton :disabled="store.busy" @click="run(api.showLog)">Show in folder</ActionButton>
          </div>
          <p v-else class="supporting">The browser preview keeps no log.</p>
        </PaneSection>
      </template>

      <template v-else>
        <PaneSection>
          <CheckOption
            v-for="[key, label, note] in toggles"
            :key="key"
            :label="label"
            :note="note"
            :checked="store.settings[key]"
            :disabled="store.busy"
            :blocked="key === 'tagsOtherFormats' && !store.settings.tags"
            @change="saveSettings({ [key]: $event })"
          />
        </PaneSection>
      </template>
    </SplitView>
  </div>
</template>

<style scoped>
.stack{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-nested)}
.tokens{display:flex;flex-wrap:wrap;gap:var(--space-dense)}
.tokens code{font:var(--font-code);line-height:1;background:var(--color-surface-control);border:1px solid var(--color-outline-area);border-radius:var(--radius-sm);padding:var(--space-xs) var(--space-sm)}
/* Fields with their buttons beside them: the names on one line, the fields and buttons on the next,
   and what is wrong under its own field. */
.fields{display:grid;grid-template:auto auto auto/minmax(0,1fr) auto;gap:var(--space-dense) var(--space-nested)}
.fields.two{grid-template-columns:minmax(0,3fr) minmax(0,2fr) auto}
.fields>.field{grid-row:1/-1;grid-template-rows:subgrid}
.fields>.act{grid-row:2}
@media (max-width:760px){
  .fields,.fields.two{grid-template:none/minmax(0,1fr);row-gap:var(--space-nested)}
  .fields>.field,.fields>.act{grid-row:auto}
  .fields>.field{grid-template-rows:none}
}
.row>.path.grow{flex:1 1 0}
</style>

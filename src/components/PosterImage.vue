<script setup lang="ts">
import { computed, ref, watch } from "vue";
import SkeletonBlock from "./SkeletonBlock.vue";

const props = defineProps<{
  src?: string;
  /** A reduced size, from a provider whose address for one cannot be worked out. */
  thumb?: string;
  /** Shown in the poster's place when there is none, e.g. "FILM". */
  placeholder?: string;
  /** Loads only once it is near the screen, for a poster in a long strip. */
  lazy?: boolean;
  /** Twice the size, for a dialog. */
  large?: boolean;
  /** As tall as it is wide, for an album's cover. */
  square?: boolean;
}>();
// Posters are shown small. TMDB and TVmaze serve a reduced size at a predictable address.
const small = computed(
  () =>
    props.thumb ??
    props.src
      ?.replace("/t/p/original/", props.large ? "/t/p/w342/" : "/t/p/w185/")
      .replace("/original_untouched/", "/medium_portrait/"),
);
// Falls back to the full-size poster once before giving up on it.
const failed = ref(0);
watch(
  () => props.src,
  () => (failed.value = 0),
);
const shown = computed(() => (failed.value ? props.src : small.value));
// Until the picture is here its place shows a picture's sign, as on a card that is still loading.
const loaded = ref(false);
watch(shown, () => (loaded.value = false));
</script>

<template>
  <span v-if="src && (failed === 0 || (failed === 1 && small !== src))" class="poster" :class="{ large, square }">
    <SkeletonBlock v-if="!loaded" shape="image" />
    <img
      :src="shown"
      alt=""
      :loading="lazy ? 'lazy' : undefined"
      referrerpolicy="no-referrer"
      @load="loaded = true"
      @error="failed++"
    />
  </span>
  <span v-else-if="placeholder" class="poster words" :class="{ large, square }" aria-hidden="true">{{ placeholder }}</span>
</template>

<style scoped>
.poster{position:relative;display:grid;overflow:hidden;width:var(--size-poster);aspect-ratio:2/3;border-radius:var(--radius-sm);background:var(--color-surface-item)}
.poster>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.poster.words{display:grid;place-items:center;font:var(--font-code);color:var(--color-text-supporting)}
.poster.square{width:calc(1.5 * var(--size-poster));aspect-ratio:1}
/* On a dialog, which is as light as the area outline. */
.poster.large{--color-outline-area:var(--color-waiting)}
.poster.large,.poster.large.square{width:calc(2 * var(--size-poster))}
</style>

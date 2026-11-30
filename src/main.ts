import { createApp } from "vue";
import "@fontsource/red-hat-text/400.css";
import "@fontsource/red-hat-text/500.css";
import "@fontsource/red-hat-text/600.css";
import "@fontsource/red-hat-mono/400.css";
import "@fontsource/red-hat-mono/500.css";
import "@fontsource/readex-pro/600.css";
import App from "./App.vue";
import { useApi } from "./store.ts";
import "./style.css";
// In the desktop app the preload bridge is there; in the browser preview it is not, and the
// store keeps the stand-in it starts with.
if (window.organtic) useApi(window.organtic);
createApp(App).mount("#app");

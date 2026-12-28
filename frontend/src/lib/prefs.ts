import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light" | "system";
export type Motion = "system" | "full" | "reduced";
type Prefs = { theme: Theme; motion: Motion; light: boolean; calm: boolean };

const media = (q: string) => (typeof matchMedia === "function" ? matchMedia(q) : null);
const lightQuery = media("(prefers-color-scheme: light)"), calmQuery = media("(prefers-reduced-motion: reduce)");
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

function current(): Prefs {
  const theme = (read("vf-theme") as Theme) || "dark", motion = (read("vf-motion") as Motion) || "system";
  return { theme, motion, light: theme === "light" || (theme === "system" && !!lightQuery?.matches), calm: motion === "reduced" || (motion === "system" && !!calmQuery?.matches) };
}

let state = current();
const listeners = new Set<() => void>();
function refresh() {
  state = current();
  document.documentElement.classList.toggle("light", state.light);
  document.documentElement.classList.toggle("reduce-motion", state.calm);
  listeners.forEach((l) => l());
}
lightQuery?.addEventListener("change", refresh);
calmQuery?.addEventListener("change", refresh);

const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window: the choice lasts until the page closes */ } refresh(); };
export const setTheme = (t: Theme) => write("vf-theme", t);
export const setMotion = (m: Motion) => write("vf-motion", m);
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Theme and motion choices. `light` and `calm` already include the system setting. */
export const usePrefs = () => useSyncExternalStore(subscribe, () => state);
export const useCalm = () => usePrefs().calm;
export function useTheme() {
  const { light } = usePrefs();
  return { light, toggle: () => setTheme(light ? "dark" : "light") };
}

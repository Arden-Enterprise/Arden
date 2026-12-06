import { useSyncExternalStore } from "react";

export type Appearance = "dark" | "light";

const storageKey = "arden.appearance";
const defaultAppearance: Appearance = "dark";
const listeners = new Set<() => void>();
let currentAppearance: Appearance = defaultAppearance;

function parseAppearance(value: string | null): Appearance {
  return value === "light" ? "light" : defaultAppearance;
}

function applyAppearance(appearance: Appearance) {
  document.documentElement.dataset.ardenAppearance = appearance;
  if (currentAppearance === appearance) return;
  currentAppearance = appearance;
  for (const notify of listeners) notify();
}

function syncAppearance(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) applyAppearance(parseAppearance(event.newValue));
}

export function initializeAppearance() {
  let appearance: Appearance = defaultAppearance;
  try {
    appearance = parseAppearance(window.localStorage.getItem(storageKey));
  } catch {
    // The renderer can still switch appearance when storage is unavailable.
  }
  applyAppearance(appearance);
  window.addEventListener("storage", syncAppearance);
}

export function setAppearance(appearance: Appearance) {
  applyAppearance(appearance);
  try {
    window.localStorage.setItem(storageKey, appearance);
  } catch {
    // Keep the choice for this renderer session when storage is unavailable.
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useAppearance() {
  return useSyncExternalStore(subscribe, () => currentAppearance, () => defaultAppearance);
}

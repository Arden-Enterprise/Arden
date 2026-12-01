/**
 * A deploy replaces the hashed files under /assets/. A tab that loaded the previous index still asks for the
 * old chunk names, gets 404, and the lazy page fails to render. Reloading fetches the new index and its chunks.
 * The reload happens at most once per window so a chunk that is really missing cannot cause a reload loop.
 */
const reloadKey = "arden.staleChunkReloadAt";
const reloadWindowMs = 30_000;

const staleChunkMessages = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS/i, // Vite CSS preload
];

export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return staleChunkMessages.some(pattern => pattern.test(message));
}

type ReloadEnvironment = {
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  reload: () => void;
  now: () => number;
};

function browserEnvironment(): ReloadEnvironment {
  let storage: ReloadEnvironment["storage"] = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return { storage, reload: () => window.location.reload(), now: () => Date.now() };
}

/**
 * Reloads once to pick up the current release. Returns false when a reload already happened within the
 * window, or when the guard cannot be stored (without it a reload could repeat forever).
 */
export function reloadForStaleChunk(environment: ReloadEnvironment = browserEnvironment()): boolean {
  const { storage, reload, now } = environment;
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(reloadKey));
    if (Number.isFinite(last) && last > 0 && now() - last < reloadWindowMs) return false;
    storage.setItem(reloadKey, String(now()));
  } catch {
    return false;
  }
  reload();
  return true;
}

/**
 * Vite dispatches `vite:preloadError` when a dynamic import or its preloaded CSS fails. The event is not
 * cancelled, so the import still rejects and the page boundary shows its fallback if the reload is refused.
 */
export function installStaleChunkRecovery(target: Window = window): () => void {
  const listener = (event: Event) => {
    if (isStaleChunkError((event as Event & { payload?: unknown }).payload)) reloadForStaleChunk();
  };
  target.addEventListener("vite:preloadError", listener);
  return () => target.removeEventListener("vite:preloadError", listener);
}

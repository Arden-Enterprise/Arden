// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "../src/shared/ErrorBoundary";
import { installStaleChunkRecovery, isStaleChunkError, reloadForStaleChunk } from "../src/shared/staleChunk";

const chromiumError = new TypeError(
  "Failed to fetch dynamically imported module: https://staging.example.test/assets/ArdenRichTextEditor-C0mhbCbO.js");

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("stale chunk recovery", () => {
  it("recognizes the browsers' failed dynamic import messages only", () => {
    expect(isStaleChunkError(chromiumError)).toBe(true);
    expect(isStaleChunkError(new TypeError("error loading dynamically imported module: /assets/a.js"))).toBe(true);
    expect(isStaleChunkError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("Unable to preload CSS for /assets/index.css"))).toBe(true);
    expect(isStaleChunkError(new Error("Cannot read properties of null"))).toBe(false);
    expect(isStaleChunkError(undefined)).toBe(false);
  });

  it("reloads once and refuses a second reload inside the window", () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    let now = 1_000_000;
    const environment = { storage, reload, now: () => now };
    expect(reloadForStaleChunk(environment)).toBe(true);
    now += 5_000;
    expect(reloadForStaleChunk(environment)).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
    now += 60_000;
    expect(reloadForStaleChunk(environment)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload when the guard cannot be stored", () => {
    const reload = vi.fn();
    expect(reloadForStaleChunk({ storage: null, reload, now: () => 1 })).toBe(false);
    const throwing = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(reloadForStaleChunk({ storage: throwing, reload, now: () => 1 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reacts to Vite's preload error event without cancelling it", () => {
    const target = new EventTarget() as unknown as Window;
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const dispose = installStaleChunkRecovery(target);
    const unrelated = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: new Error("other") });
    target.dispatchEvent(unrelated);
    expect(setItem).not.toHaveBeenCalled();
    const stale = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: chromiumError });
    target.dispatchEvent(stale);
    expect(setItem).toHaveBeenCalledWith("arden.staleChunkReloadAt", expect.any(String));
    expect(stale.defaultPrevented).toBe(false);
    dispose();
  });

  it("shows a reload action instead of Try again for a stale chunk", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A reload already happened, so the boundary must not reload again and shows the fallback.
    window.sessionStorage.setItem("arden.staleChunkReloadAt", String(Date.now()));
    function StalePage(): never { throw chromiumError; }
    render(createElement(ErrorBoundary, null, createElement(StalePage)));
    expect(screen.getByText("Arden was updated")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText(/C0mhbCbO/)).toBeNull();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("keeps the generic fallback for other render errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    function BrokenPage(): never { throw new Error("broken"); }
    render(createElement(ErrorBoundary, null, createElement(BrokenPage)));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(setItem).not.toHaveBeenCalled();
  });
});

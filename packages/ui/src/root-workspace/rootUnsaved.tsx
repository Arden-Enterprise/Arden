import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

type RootUnsavedChanges = {
  /** A screen reports whether it holds unsaved work under its own key. */
  setDirty(key: string, dirty: boolean): void;
  /** Runs `leave` now, or after Root chooses Discard when unsaved work exists (G6, G10). */
  requestLeave(leave: () => void): void;
  /** Whether any screen holds unsaved work right now. */
  hasUnsaved(): boolean;
};

const UnsavedContext = createContext<RootUnsavedChanges>({ setDirty() {}, requestLeave: (leave) => leave(),
  hasUnsaved: () => false });

export function RootUnsavedProvider({ organizationName, children }: { organizationName: string | null; children: ReactNode }) {
  const dirty = useRef(new Set<string>());
  const [pending, setPending] = useState<{ leave: () => void } | null>(null);
  const titleId = useId();
  useEffect(() => {
    const warnBeforeClosing = (event: Event) => {
      if (dirty.current.size === 0) return;
      event.preventDefault();
      (event as BeforeUnloadEvent).returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeClosing);
    return () => window.removeEventListener("beforeunload", warnBeforeClosing);
  }, []);
  const value = useMemo<RootUnsavedChanges>(() => ({
    setDirty(key, isDirty) { if (isDirty) dirty.current.add(key); else dirty.current.delete(key); },
    requestLeave(leave) { if (dirty.current.size === 0) leave(); else setPending({ leave }); },
    hasUnsaved: () => dirty.current.size > 0,
  }), []);
  return <UnsavedContext.Provider value={value}>
    {children}
    {pending && <div className="root-overlay">
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} className="root-confirm">
        <h2 id={titleId}>You have unsaved changes in {organizationName ?? "this organization"}</h2>
        <p>Leaving now discards them.</p>
        <div>
          <button type="button" autoFocus onClick={() => setPending(null)}>Stay</button>
          <button type="button" className="is-primary" onClick={() => {
            dirty.current.clear();
            setPending(null);
            pending.leave();
          }}>Discard and switch</button>
        </div>
      </div>
    </div>}
  </UnsavedContext.Provider>;
}

export function useRootUnsavedChanges(): RootUnsavedChanges {
  return useContext(UnsavedContext);
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";

export type WorkspaceShortcut = { key: string; title: string; icon: IconName; onOpen: () => void };

export function WorkspaceOverflow({ items, onOpenWorkspace }: {
  items: WorkspaceShortcut[];
  onOpenWorkspace: () => void;
}) {
  const [open, setOpen] = useState<"hover" | "pinned" | null>(null);
  const [query, setQuery] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const panelId = useId();
  const usesPopover = typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";
  const isOpen = open !== null;
  const stopClose = () => window.clearTimeout(timer.current);
  const close = () => { stopClose(); setOpen(null); setQuery(""); };
  const closeAfterHover = () => {
    stopClose();
    timer.current = window.setTimeout(() => {
      if (!panel.current?.contains(document.activeElement)) setOpen(current => current === "hover" ? null : current);
    }, 160);
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!isOpen || !anchor.current || !panel.current) return;
    const button = anchor.current;
    const flyout = panel.current;
    if (usesPopover && !flyout.matches(":popover-open")) flyout.showPopover();
    const place = () => {
      const rect = button.getBoundingClientRect();
      const margin = 8;
      const gap = 6;
      const width = flyout.offsetWidth;
      const height = flyout.offsetHeight;
      const side = rect.right + gap + width <= window.innerWidth - margin ? rect.right + gap : rect.left;
      flyout.style.left = `${Math.max(margin, Math.min(side, window.innerWidth - margin - width))}px`;
      flyout.style.top = `${Math.max(margin, Math.min(rect.top, window.innerHeight - margin - height))}px`;
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    observer?.observe(flyout);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [isOpen, usesPopover]);
  useEffect(() => {
    if (!isOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchor.current?.contains(target) && !panel.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (panel.current?.contains(document.activeElement)) anchor.current?.focus();
      close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [isOpen]);

  const needle = query.trim().toLocaleLowerCase();
  const matches = items.filter(item => item.title.toLocaleLowerCase().includes(needle));
  return <>
    <button ref={anchor} type="button" className="pn-row-main workspace-overflow-trigger" aria-haspopup="dialog"
      aria-controls={isOpen ? panelId : undefined} aria-expanded={isOpen}
      onPointerEnter={event => {
        if (event.pointerType !== "mouse") return;
        stopClose();
        setOpen(current => current ?? "hover");
      }} onPointerLeave={closeAfterHover}
      onClick={() => {
        if (open === "pinned") { close(); return; }
        stopClose();
        setOpen("pinned");
        requestAnimationFrame(() => panel.current?.querySelector("input")?.focus());
      }}>
      <Icon name="more" size={15} />View all
    </button>
    {isOpen && <div ref={panel} id={panelId} popover={usesPopover ? "manual" : undefined}
      className="workspace-overflow-panel list-results-enter" role="dialog" aria-label="My Workspace items"
      onPointerEnter={stopClose} onPointerLeave={closeAfterHover}
      onFocusCapture={() => { stopClose(); setOpen("pinned"); }}
      onBlur={event => {
        if (event.relatedTarget !== anchor.current && !event.currentTarget.contains(event.relatedTarget)) close();
      }}>
      <SearchField value={query} onChange={setQuery} placeholder="Search workspace items…" shortcutHint="" />
      <ul className="workspace-overflow-results list-results-enter" aria-label="Workspace items" key={needle}>
        {matches.map(item => <li key={item.key}>
          <button type="button" className="pn-row-main" data-tooltip={item.title} onClick={() => { close(); item.onOpen(); }}>
            <Icon name={item.icon} size={15} /><span className="pn-ellipsis">{item.title}</span>
          </button>
        </li>)}
      </ul>
      {!matches.length && <p className="pn-empty-page" role="status">No matching items.</p>}
      <button type="button" className="secondary-button workspace-overflow-open"
        onClick={() => { close(); onOpenWorkspace(); }}>Open in workspace</button>
    </div>}
  </>;
}

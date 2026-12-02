import { useId, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../shared/Icon";

const actions = [
  { key: "rename", label: "Rename", icon: "edit" },
  { key: "share", label: "Share", icon: "people" },
  { key: "create-draft", label: "Create review draft", icon: "document" },
  { key: "download", label: "Download", icon: "download" },
  { key: "delete", label: "Delete", icon: "trash" },
] as const satisfies ReadonlyArray<{ key: string; label: string; icon: IconName }>;

type PdfAction = (typeof actions)[number]["key"];

export function UploadedPdfActions({ name, disabled, onAction }: {
  name: string; disabled: boolean; onAction: (action: PdfAction) => void;
}) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [openAt, setOpenAt] = useState<"first" | "last" | null>(null);
  const open = openAt !== null && !disabled;

  useLayoutEffect(() => {
    const button = trigger.current;
    const panel = menu.current;
    if (!open || !button || !panel) return;
    panel.showPopover?.();
    const positionMenu = () => {
      const rect = button.getBoundingClientRect();
      const gap = 6;
      const fitsBelow = rect.bottom + gap + panel.offsetHeight <= window.innerHeight;
      panel.style.left = `${Math.max(gap, rect.right - panel.offsetWidth)}px`;
      panel.style.top = `${fitsBelow ? rect.bottom + gap : Math.max(gap, rect.top - gap - panel.offsetHeight)}px`;
    };
    positionMenu();
    panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[openAt === "last" ? actions.length - 1 : 0]?.focus();
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !button.contains(event.target)) setOpenAt(null);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [open, openAt]);

  const close = () => {
    trigger.current?.focus({ preventScroll: true });
    setOpenAt(null);
  };

  return <>
    <button type="button" ref={trigger} className="island-icon-button" disabled={disabled}
      aria-label={`Actions for ${name}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      data-tooltip="More actions" onClick={() => setOpenAt(open ? null : "first")}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        setOpenAt(event.key === "ArrowDown" ? "first" : "last");
      }}>
      <Icon name="more" size={17} />
    </button>
    {open && <div className="uploaded-pdf-menu" ref={menu} id={menuId} role="menu" aria-label={`Actions for ${name}`}
      popover={typeof trigger.current?.showPopover === "function" ? "manual" : undefined}
      onBlur={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)
          && event.relatedTarget !== trigger.current) setOpenAt(null);
      }}
      onKeyDown={event => {
        if (event.key === "Tab" || event.key === "Escape") {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
          close();
          return;
        }
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const index = items.findIndex(item => item === event.target);
        const next = {
          Home: 0, End: items.length - 1,
          ArrowDown: (index + 1) % items.length,
          ArrowUp: (index - 1 + items.length) % items.length,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        items[next]?.focus();
      }}>
      {actions.map(action => <button key={action.key} type="button" role="menuitem" tabIndex={-1}
        className={action.key === "delete" ? "is-danger" : undefined} onClick={() => { close(); onAction(action.key); }}>
        <Icon name={action.icon} size={15} />{action.label}
      </button>)}
    </div>}
  </>;
}

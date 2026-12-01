import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";

const sections = [
  { key: "my-documents", label: "My Documents", icon: "folder" },
  { key: "my-contributions", label: "My Contributions", icon: "work" },
  { key: "create", label: "New submission", icon: "plus" },
] as const;

export type ReleaseDocumentSection = (typeof sections)[number]["key"];

export function ReleaseDocumentNavigation({ label, variant, current, onSelect }: {
  label: string;
  variant: "sidebar" | "mobile";
  current?: ReleaseDocumentSection;
  onSelect: (section: ReleaseDocumentSection) => void;
}) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const sidebar = variant === "sidebar";
  const active = Boolean(current);
  const [expanded, setExpanded] = useState(sidebar && active);

  useEffect(() => {
    if (sidebar && active) setExpanded(true);
  }, [sidebar, active]);

  const close = () => {
    trigger.current?.focus();
    setExpanded(false);
  };

  const triggerClass = sidebar ? "sidebar-nav-item release-nav-trigger" : "release-nav-trigger";
  return <div className={`release-nav release-nav-${variant}`}
    onBlur={sidebar ? undefined : event => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false); }}
    onKeyDown={event => {
      if (event.key !== "Escape" || !expanded) return;
      event.stopPropagation();
      close();
    }}>
    <button ref={trigger} type="button" className={`${triggerClass}${active && (!sidebar || !expanded) ? " is-active" : ""}`}
      aria-label={label} data-tooltip={label} aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}>
      <Icon name="document" size={18} />
      <span className={sidebar ? "sidebar-nav-label" : undefined}>{sidebar ? label : "Release"}</span>
      {sidebar && <span className="release-nav-chevron" aria-hidden="true"><Icon name="chevron" size={12} /></span>}
    </button>
    <ul id={listId} className="release-nav-list" aria-label={label} hidden={!expanded}>
      {sections.map(section => <li key={section.key}>
        <button type="button" className="release-nav-link" aria-current={current === section.key ? "page" : undefined} aria-label={section.label} data-tooltip={section.label}
          onClick={() => { if (!sidebar) close(); onSelect(section.key); }}>
          <Icon name={section.icon} size={15} /><span>{section.label}</span>
        </button>
      </li>)}
    </ul>
  </div>;
}

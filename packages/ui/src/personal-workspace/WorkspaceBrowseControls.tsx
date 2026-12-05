import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";

export function WorkspaceFileViews({ current, onSwitch }: {
  current: "Private" | "Shared";
  onSwitch?: () => void;
}) {
  if (!onSwitch) return null;
  return <div className="island-seg workspace-file-views" role="group" aria-label="Workspace files">
    {(["Private", "Shared"] as const).map(view =>
      <button key={view} type="button" aria-pressed={view === current} onClick={view === current ? undefined : onSwitch}>{view}</button>)}
  </div>;
}

export function WorkspaceBrowseControls({ children, placeholder, query, onSearch, activeLabels, onClear }: {
  children: ReactNode;
  placeholder: string;
  query: string;
  onSearch: (query: string) => void;
  activeLabels: string[];
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="workspace-browse-controls" onKeyDown={event => {
    if (event.key !== "Escape" || !open || event.target instanceof HTMLInputElement) return;
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }}>
    <div className="workspace-list-controls">
      <SearchField placeholder={placeholder} value={query} onChange={onSearch} shortcutHint="" />
      <button ref={trigger} type="button" className="secondary-button workspace-filters-button"
        aria-controls={panelId} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="filter" size={15} />Filters{activeLabels.length ? ` (${activeLabels.length})` : ""}
      </button>
    </div>
    <div id={panelId} className="workspace-filter-fields" hidden={!open}>{open && children}</div>
    {!!activeLabels.length && <div className="workspace-active-filters">
      {activeLabels.map((label, index) => <span key={`${index}:${label}`}>{label}</span>)}
      <button type="button" className="pn-link-button" onClick={event => {
        onClear();
        if (event.detail === 0) trigger.current?.focus();
      }}>Clear filters</button>
    </div>}
  </div>;
}

type FilterOption = { value: string; label: string };
export function WorkspaceFilterField({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: readonly FilterOption[];
  onChange: (value: string) => void;
}) {
  return <label className="workspace-filter-field">
    <span>{label}</span>
    <select value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      {!options.some(option => option.value === value) && <option value={value}>Unavailable</option>}
    </select>
  </label>;
}

export const workspaceDateOptions = [
  { value: "", label: "Any time" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

export const workspaceFormatOptions = [
  { value: "", label: "All formats" },
  { value: "Note", label: "Note" },
  { value: "PDF", label: "PDF" },
];

export function workspaceFilterLabel(options: readonly FilterOption[], value: string) {
  return value ? options.find(option => option.value === value)?.label ?? "Unavailable" : "";
}

export function workspaceDateCutoff(days: string) {
  return days ? Date.now() - Number(days) * 24 * 60 * 60 * 1000 : null;
}

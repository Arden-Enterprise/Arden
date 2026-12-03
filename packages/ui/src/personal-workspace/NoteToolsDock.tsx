import { useId, useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";

export function NoteToolsDock({ children, interactionOpen = false }: { children: ReactNode; interactionOpen?: boolean }) {
  const toolsId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const visible = !collapsed || hovered || focused || interactionOpen;
  const label = collapsed ? "Show note tools" : "Hide note tools";

  return <div className="note-tools-dock" data-collapsed={collapsed} data-visible={visible}
    onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true); }}
    onPointerLeave={() => setHovered(false)}>
    <div id={toolsId} className="note-starter-actions" role="group" aria-label="Note tools" inert={!visible}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      {children}
    </div>
    <button type="button" className="note-tools-toggle" aria-label={label} data-tooltip={label}
      aria-expanded={visible} aria-controls={toolsId}
      onClick={() => { setHovered(false); setFocused(false); setCollapsed(!collapsed); }}>
      <Icon name="chevron" size={12} />
    </button>
  </div>;
}

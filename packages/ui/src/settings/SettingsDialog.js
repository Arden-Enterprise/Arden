import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../shared/Icon";
import { getRegisteredSettingsSections, getSettingsRegistryVersion, subscribeSettingsSections } from "./registry";
export function SettingsDialog({ open = true, initialSectionId, extraSections, onClose, ...sectionProps }) {
    const dialogRef = useRef(null);
    const titleId = useId();
    const registryVersion = useSyncExternalStore(subscribeSettingsSections, getSettingsRegistryVersion, getSettingsRegistryVersion);
    const sections = useMemo(() => {
        return getRegisteredSettingsSections(extraSections);
    }, [extraSections, registryVersion]);
    const [activeSectionId, setActiveSectionId] = useState(initialSectionId ?? sections[0]?.id ?? "account");
    // Keep active section valid if sections list changes
    useEffect(() => {
        if (!sections.some((s) => s.id === activeSectionId) && sections[0]) {
            setActiveSectionId(sections[0].id);
        }
    }, [sections, activeSectionId]);
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog)
            return;
        const previousFocus = document.activeElement;
        if (open && !dialog.open) {
            dialog.showModal();
            // showModal() would focus the first button (the active section) and draw its focus ring on open.
            // Start on the dialog itself; Tab still reaches the sections with a visible ring.
            dialog.focus({ preventScroll: true });
        }
        else if (!open && dialog.open) {
            dialog.close();
        }
        return () => {
            if (dialog.open)
                dialog.close();
            if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
                previousFocus.focus();
            }
        };
    }, [open]);
    if (!open)
        return null;
    const activeSection = sections.find((s) => s.id === activeSectionId) ?? sections[0];
    const ActiveComponent = activeSection?.component;
    const renderIcon = (icon) => {
        if (!icon)
            return null;
        if (typeof icon === "string") {
            return _jsx(Icon, { name: icon, size: 16 });
        }
        return icon;
    };
    return (_jsx("dialog", { ref: dialogRef, className: "settings-dialog", tabIndex: -1, "aria-labelledby": titleId, "aria-modal": "true", onCancel: (event) => {
            event.preventDefault();
            onClose();
        }, onClick: (event) => {
            // Close if backdrop is clicked directly
            if (event.target === dialogRef.current) {
                onClose();
            }
        }, children: _jsxs("div", { className: "settings-dialog-layout", children: [_jsxs("aside", { className: "settings-sidebar", "aria-label": "Settings categories", children: [_jsxs("div", { className: "settings-sidebar-header", children: [_jsx("span", { className: "meta-label", children: "PREFERENCES" }), _jsx("h2", { id: titleId, className: "settings-sidebar-title", children: "Settings" })] }), _jsx("nav", { className: "settings-nav", "aria-label": "Settings sections", children: sections.map((section) => {
                                const isActive = section.id === activeSection?.id;
                                return (_jsxs("button", { type: "button", "aria-pressed": isActive, className: `settings-nav-item${isActive ? " is-active" : ""}`, onClick: () => setActiveSectionId(section.id), children: [_jsx("span", { className: "settings-nav-icon", children: renderIcon(section.icon) }), _jsx("span", { className: "settings-nav-label", children: section.label }), section.badge !== undefined && (_jsx("span", { className: "settings-nav-badge", children: section.badge }))] }, section.id));
                            }) }), _jsx("div", { className: "settings-sidebar-footer", children: _jsx("span", { className: "settings-version-label", children: "Arden Workspace" }) })] }), _jsxs("section", { className: "settings-content", "aria-label": activeSection?.label, children: [_jsxs("div", { className: "settings-content-header", children: [_jsx("div", { className: "settings-content-titles", children: _jsxs("span", { className: "settings-content-crumb", children: ["Settings / ", activeSection?.label] }) }), _jsx("button", { type: "button", className: "settings-close-button", onClick: onClose, "aria-label": "Close settings", children: _jsx(Icon, { name: "close", size: 18 }) })] }), _jsx("div", { className: "settings-content-body", children: ActiveComponent ? (_jsx(ActiveComponent, { ...sectionProps, onClose: onClose })) : (_jsx("div", { className: "settings-empty", children: _jsx("p", { children: "No settings available for this section." }) })) })] })] }) }));
}

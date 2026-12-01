import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { matchesPublicationScope } from "@arden/domain";
import { loadKnowledgeCatalog } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { CollectionForm } from "./CollectionForm";
import { CollectionPlacementEditor } from "./CollectionPlacementEditor";
export function KnowledgeCatalogEditor(props) {
    return _jsx(CollectionManager, { ...props }, props.organizationId);
}
function CollectionManager({ platform, organizationId, catalog: suppliedCatalog, publications, publicationsUnavailable = false, onSaved, onClose }) {
    const [catalog, setCatalog] = useState(suppliedCatalog);
    const [selected, setSelected] = useState("");
    const [editing, setEditing] = useState(false), [moving, setMoving] = useState(null);
    const [busy, setBusy] = useState(false), [search, setSearch] = useState(""), [message, setMessage] = useState("");
    const live = useRef(true), moveButtons = useRef(new Map());
    const editButton = useRef(null), newButton = useRef(null);
    const restoreFocus = useRef(null);
    const heading = useRef(null);
    useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
    useEffect(() => { setCatalog(suppliedCatalog); }, [suppliedCatalog]);
    useEffect(() => {
        if (!suppliedCatalog.canManage) {
            setEditing(false);
            setMoving(null);
            setBusy(false);
        }
    }, [suppliedCatalog.canManage]);
    useEffect(() => {
        if (editing || moving || !restoreFocus.current)
            return;
        const target = restoreFocus.current;
        restoreFocus.current = null;
        (target === "new" ? newButton.current : target === "edit" ? editButton.current : moveButtons.current.get(target) ?? heading.current)?.focus();
    }, [editing, moving]);
    const eligible = publications.filter(item => matchesPublicationScope(item.targetReaders?.mode, "ORGANIZATION"));
    const folder = catalog.collections.find(item => item.id === selected) ?? null;
    const assigned = new Set(catalog.collections.filter(item => item.status === "ACTIVE").flatMap(item => item.documentIds));
    const visible = eligible.filter(item => (selected ? folder?.documentIds.includes(item.id) : !assigned.has(item.id))
        && item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
    const closeMove = () => { setMoving(null); setBusy(false); };
    const closeEdit = () => { setEditing(false); setBusy(false); };
    const refresh = async () => {
        const next = await loadKnowledgeCatalog(platform, organizationId);
        if (!live.current)
            return;
        setCatalog(next);
        setBusy(false);
        closeEdit();
        closeMove();
        setMessage("Updated.");
        // A list refresh failure does not turn a confirmed write into a failed save.
        try {
            await onSaved();
        }
        catch {
            if (live.current)
                setMessage("Updated. Reopen Home to refresh documents.");
        }
    };
    if (!catalog.canManage || !suppliedCatalog.canManage)
        return _jsx("p", { role: "status", children: "Handbook management is unavailable." });
    return _jsxs("section", { className: "island km-catalog", "aria-labelledby": "km-catalog-title", children: [_jsxs("header", { className: "km-section-heading", children: [_jsx("div", { children: _jsx("h2", { id: "km-catalog-title", ref: heading, tabIndex: -1, children: "Manage handbooks" }) }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy || editing || !!moving, onClick: onClose, children: "Back" })] }), message && _jsx("p", { role: "status", className: "island-note", children: message }), _jsxs("div", { className: "km-catalog-layout", children: [_jsx("nav", { className: "km-catalog-nav", "aria-label": "Handbooks", children: _jsxs("section", { children: [_jsx("button", { type: "button", "aria-current": !selected && !editing ? "page" : undefined, disabled: busy || editing || !!moving, onClick: () => { setSelected(""); setSearch(""); }, children: "Unassigned" }), catalog.collections.map(item => _jsxs("button", { type: "button", "aria-current": selected === item.id ? "page" : undefined, disabled: busy || editing || !!moving, onClick: () => { setSelected(item.id); setSearch(""); }, children: [_jsx("span", { children: item.name }), item.status === "INACTIVE" ? _jsx("small", { children: "Archived" }) : !item.allowedTypes?.length ? _jsx("small", { children: "Setup needed" }) : null] }, item.id)), _jsxs("button", { type: "button", ref: newButton, disabled: busy || editing || !!moving, onClick: () => { restoreFocus.current = "new"; setSelected(""); setEditing(true); setMessage(""); }, children: [_jsx(Icon, { name: "plus", size: 14 }), "New handbook"] })] }) }), _jsx("div", { className: "km-folder-content", children: editing ? _jsx(CollectionForm, { platform: platform, organizationId: organizationId, entry: folder, onBusy: setBusy, onSaved: refresh, onCancel: closeEdit }) : moving ? _jsx(CollectionPlacementEditor, { platform: platform, organizationId: organizationId, publication: moving, collections: catalog.collections, onBusy: setBusy, onSaved: refresh, onClose: closeMove }, moving.draftId) : _jsxs(_Fragment, { children: [_jsxs("header", { className: "km-section-heading", children: [_jsxs("div", { children: [_jsx("h3", { children: folder?.name ?? "Unassigned" }), _jsx("p", { children: folder?.status === "INACTIVE" ? "Archived · documents returned to Unassigned."
                                                        : folder ? folder.allowedTypes?.length ? folder.allowedTypes.join(" · ") : "Set allowed types before adding documents." : "Organization documents without a handbook." })] }), folder && _jsx("button", { type: "button", ref: editButton, className: "secondary-button", onClick: () => { restoreFocus.current = "edit"; setEditing(true); setMessage(""); }, children: folder.status === "INACTIVE" ? "View details" : "Edit handbook" })] }), _jsxs("label", { className: "island-field", children: [_jsx("span", { className: "sr-only", children: "Find organization documents" }), _jsx("input", { type: "search", value: search, placeholder: "Find a document\u2026", onChange: event => setSearch(event.target.value) })] }), publicationsUnavailable && _jsx("p", { role: "alert", className: "island-note is-warning", children: "Documents unavailable. Reopen Home and refresh before moving documents." }), _jsx("ul", { className: "km-folder-documents", children: !publicationsUnavailable && visible.map(item => _jsxs("li", { children: [_jsxs("span", { children: [_jsx("strong", { children: item.title }), _jsxs("small", { children: [item.management?.type ?? "Type not recorded", " \u00B7 ", item.management?.version || "Version not recorded"] })] }), _jsx("button", { type: "button", className: "secondary-button", "aria-label": `Move ${item.title}`, ref: node => { if (node)
                                                    moveButtons.current.set(item.draftId, node);
                                                else
                                                    moveButtons.current.delete(item.draftId); }, onClick: () => { restoreFocus.current = item.draftId; setMoving(item); setMessage(""); }, children: "Move" })] }, item.id)) }), !publicationsUnavailable && !visible.length && _jsx("p", { className: "km-empty-inline", children: search ? "No matching documents." : "No documents here." })] }) })] })] });
}

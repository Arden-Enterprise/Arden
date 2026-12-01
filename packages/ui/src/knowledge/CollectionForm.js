import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { knowledgeTypes } from "@arden/domain";
import { ApiError, saveKnowledgeCatalogEntry } from "../shared/api-client";
import { DiscardChangesDialog } from "../shared/DiscardChangesDialog";
import { IslandConfirm } from "../shared/IslandConfirm";
/** Configuration only. Placement has a separate revision and mutation path. */
export function CollectionForm({ platform, organizationId, entry: suppliedEntry, onSaved, onCancel, onBusy }) {
    // Focus refreshes must not replace the revision against which these edits began.
    const [entry] = useState(suppliedEntry);
    const live = useRef(true), heading = useRef(null);
    useEffect(() => {
        live.current = true;
        heading.current?.focus();
        return () => { live.current = false; };
    }, []);
    const [initial] = useState(() => ({ name: entry?.name ?? "", description: entry?.description ?? "",
        status: entry?.status ?? "ACTIVE", cover: entry?.cover ?? "handbook", allowedTypes: entry?.allowedTypes ?? [] }));
    const [value, setValue] = useState(initial);
    const [busy, setBusy] = useState(false), [error, setError] = useState("");
    const [blocked, setBlocked] = useState(false), [discard, setDiscard] = useState(false), [archive, setArchive] = useState(false);
    const dirty = JSON.stringify(value) !== JSON.stringify(initial);
    const archived = entry?.status === "INACTIVE";
    useEffect(() => {
        if (!dirty && !busy)
            return;
        const warn = (event) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty, busy]);
    const cancel = () => { if (busy)
        return; if (dirty && !blocked)
        setDiscard(true);
    else
        onCancel(); };
    const save = async (input) => {
        if (busy || blocked || archived || !input.name.trim() || !input.allowedTypes?.length)
            return;
        setBusy(true);
        onBusy(true);
        setError("");
        try {
            await saveKnowledgeCatalogEntry(platform, organizationId, "collections", entry, input);
        }
        catch (cause) {
            if (!live.current)
                return;
            setArchive(false);
            setBlocked(true);
            // Never blindly repeat a create or a write whose result may be unknown.
            setError(cause instanceof ApiError && cause.status === 412 ? "Handbook changed. Reload before editing."
                : cause instanceof ApiError && cause.status === 409 ? "Handbook could not be saved. Reload and check its name."
                    : cause instanceof ApiError && [400, 404].includes(cause.status) ? "Handbook is unavailable or its details are no longer valid. Reload to check."
                        : "Couldn’t confirm the change. Reload to check.");
            setBusy(false);
            onBusy(false);
            return;
        }
        if (!live.current)
            return;
        setBlocked(true);
        setArchive(false);
        try {
            await onSaved();
        }
        catch {
            setError("Saved. Reload to update this view.");
        }
        finally {
            if (live.current) {
                setBusy(false);
                onBusy(false);
            }
        }
    };
    const reload = async () => {
        setBusy(true);
        onBusy(true);
        try {
            await onSaved();
        }
        catch {
            setError("Couldn’t reload. Try again.");
        }
        finally {
            if (live.current) {
                setBusy(false);
                onBusy(false);
            }
        }
    };
    return _jsxs("form", { className: "km-catalog-form knowledge-live-form", onSubmit: event => { event.preventDefault(); void save(value); }, children: [_jsx("h3", { ref: heading, tabIndex: -1, children: entry ? archived ? "Archived handbook" : "Edit handbook" : "New handbook" }), error && _jsx("p", { className: "knowledge-live-error", role: "alert", children: error }), blocked && _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => void reload(), children: "Reload handbooks" }), _jsxs("fieldset", { className: "km-collection-fields", disabled: busy || blocked || archived, children: [_jsxs("label", { className: "island-field", children: ["Name *", _jsx("input", { required: true, maxLength: 80, value: value.name, onChange: event => setValue({ ...value, name: event.target.value }) })] }), _jsxs("fieldset", { className: "km-allowed-types", children: [_jsx("legend", { children: "Allowed types *" }), knowledgeTypes.map(type => _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: value.allowedTypes?.includes(type) ?? false, onChange: event => setValue({ ...value, allowedTypes: knowledgeTypes.filter(candidate => candidate === type
                                                ? event.target.checked : value.allowedTypes?.includes(candidate)) }) }), type] }, type))] }), _jsxs("label", { className: "island-field", children: ["Description", _jsx("textarea", { rows: 2, maxLength: 300, value: value.description, onChange: event => setValue({ ...value, description: event.target.value }) })] }), _jsxs("label", { className: "island-field", children: ["Icon", _jsxs("select", { value: value.cover, onChange: event => setValue({ ...value, cover: event.target.value }), children: [_jsx("option", { value: "handbook", children: "People & practices" }), _jsx("option", { value: "production", children: "Systems & operations" })] })] })] }), entry && !archived && dirty && _jsx("p", { className: "island-note", children: "Documents outside the allowed types will return to Unassigned." }), _jsxs("div", { className: "knowledge-live-actions", children: [!archived && _jsx("button", { type: "submit", className: "primary-button", disabled: busy || blocked || !dirty || !value.name.trim() || !value.allowedTypes?.length, children: busy ? "Saving…" : "Save" }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: cancel, children: "Cancel" }), entry && !archived && _jsx("button", { type: "button", className: "km-text-button", disabled: busy || blocked || dirty || !value.allowedTypes?.length, onClick: () => setArchive(true), children: "Archive handbook" })] }), archive && _jsx(IslandConfirm, { title: `Archive ${entry?.name}?`, description: "Documents will return to Unassigned. They stay published.", actionLabel: "Archive handbook", busy: busy, error: "", onCancel: () => { if (!busy)
                    setArchive(false); }, onConfirm: () => void save({ ...value, status: "INACTIVE" }) }), discard && _jsx(DiscardChangesDialog, { exiting: false, onCancel: () => setDiscard(false), onDiscard: onCancel })] });
}

import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { ApiError, loadCollectionPlacement, saveCollectionPlacement } from "../shared/api-client";
export function CollectionPlacementEditor({ platform, organizationId, publication, collections, onSaved, onClose, onBusy }) {
    const [current, setCurrent] = useState(null), [destination, setDestination] = useState("");
    const [busy, setBusy] = useState(false), [error, setError] = useState(""), [blocked, setBlocked] = useState(false);
    const [mutating, setMutating] = useState(false);
    const live = useRef(true), requestId = useRef(0);
    const heading = useRef(null);
    useEffect(() => { live.current = true; heading.current?.focus(); return () => { live.current = false; requestId.current++; }; }, []);
    useEffect(() => {
        if (!mutating)
            return;
        const warn = (event) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [mutating]);
    const load = async () => {
        const attempt = ++requestId.current;
        setBusy(true);
        onBusy(true);
        setCurrent(null);
        setError("");
        try {
            const next = await loadCollectionPlacement(platform, organizationId, publication.draftId);
            if (live.current && attempt === requestId.current) {
                setCurrent(next);
                setDestination(next.collectionId ?? "");
                setBlocked(false);
            }
        }
        catch {
            if (live.current && attempt === requestId.current) {
                setBlocked(true);
                setError("Document location is unavailable. Reload to check.");
            }
        }
        finally {
            if (live.current && attempt === requestId.current) {
                setBusy(false);
                onBusy(false);
            }
        }
    };
    useEffect(() => { void load(); }, [platform, organizationId, publication.draftId]);
    const compatible = collections.filter(item => item.status === "ACTIVE" && publication.management?.type
        && item.allowedTypes?.includes(publication.management.type));
    const valid = !destination || compatible.some(item => item.id === destination);
    const save = async () => {
        if (!current || busy || blocked || !valid || destination === (current.collectionId ?? ""))
            return;
        setBusy(true);
        setMutating(true);
        onBusy(true);
        setError("");
        try {
            const next = await saveCollectionPlacement(platform, organizationId, current, destination || null);
            if (!live.current)
                return;
            setCurrent(next);
            setDestination(next.collectionId ?? "");
            setBlocked(true);
        }
        catch (cause) {
            if (!live.current)
                return;
            setBlocked(true);
            setError(cause instanceof ApiError && cause.status === 412 ? "Document moved or changed. Reload before moving it."
                : cause instanceof ApiError && cause.status === 404 ? "Document or handbook is no longer available. Reload to check."
                    : "Couldn’t confirm the move. Reload to check.");
            setBusy(false);
            setMutating(false);
            onBusy(false);
            return;
        }
        try {
            await onSaved();
        }
        catch {
            if (live.current)
                setError("Moved. Reload to update this view.");
        }
        finally {
            if (live.current) {
                setBusy(false);
                setMutating(false);
                onBusy(false);
            }
        }
    };
    return _jsxs("section", { className: "km-placement-editor", "aria-labelledby": "km-placement-title", "aria-busy": busy, children: [_jsx("h3", { id: "km-placement-title", ref: heading, tabIndex: -1, children: "Move document" }), _jsx("p", { className: "km-placement-document", children: publication.title }), error && _jsx("p", { className: "knowledge-live-error", role: "alert", children: error }), !current && busy && _jsx("p", { role: "status", children: "Loading location\u2026" }), current && _jsxs("label", { className: "island-field", children: ["Handbook", _jsxs("select", { value: destination, disabled: busy || blocked, onChange: event => setDestination(event.target.value), children: [_jsx("option", { value: "", children: "Unassigned" }), current.collectionId && !compatible.some(item => item.id === current.collectionId) && _jsx("option", { disabled: true, value: current.collectionId, children: "Unavailable handbook" }), compatible.map(item => _jsx("option", { value: item.id, children: item.name }, item.id))] })] }), current && !compatible.length && _jsx("p", { className: "island-note", children: "No handbooks allow this document type." }), _jsxs("div", { className: "knowledge-live-actions", children: [!blocked && current && _jsx("button", { type: "button", className: "primary-button", disabled: busy || !valid || destination === (current.collectionId ?? ""), onClick: () => void save(), children: busy ? "Moving…" : "Move" }), blocked && _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => void load(), children: "Reload location" }), _jsx("button", { type: "button", className: "secondary-button", disabled: mutating, onClick: onClose, children: "Cancel" })] })] });
}

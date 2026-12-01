import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { loadDirectSharing, saveDirectSharing } from "../shared/direct-share-api";
/**
 * Decision 0034 (spec F03-SHR): the Organization Admin decides whether members may share private items with
 * named colleagues without review, and with how many people per item. Turning it off also hides existing shares.
 */
export function DirectSharingSettings({ platform, organizationId }) {
    const [saved, setSaved] = useState(null);
    const [enabled, setEnabled] = useState(true);
    const [limit, setLimit] = useState("10");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    useEffect(() => {
        let present = true;
        void loadDirectSharing(platform, organizationId).then((settings) => {
            if (!present)
                return;
            setSaved(settings);
            setEnabled(settings.enabled);
            setLimit(String(settings.recipientLimit));
        }).catch((cause) => { if (present)
            setError(cause instanceof Error ? cause.message : "Sharing settings couldn’t be loaded."); });
        return () => { present = false; };
    }, [platform, organizationId]);
    const parsedLimit = Number(limit);
    const validLimit = Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100;
    const changed = saved !== null && (saved.enabled !== enabled || String(saved.recipientLimit) !== limit);
    const submit = async (event) => {
        event.preventDefault();
        if (!validLimit || busy)
            return;
        setBusy(true);
        setError("");
        setStatus("");
        try {
            const result = await saveDirectSharing(platform, organizationId, { enabled, recipientLimit: parsedLimit });
            setSaved(result);
            setEnabled(result.enabled);
            setLimit(String(result.recipientLimit));
            setStatus("Sharing settings saved.");
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : "Sharing settings couldn’t be saved.");
        }
        finally {
            setBusy(false);
        }
    };
    return _jsxs("section", { className: "island admin-sharing", "aria-labelledby": "admin-sharing-title", children: [_jsx("h3", { id: "admin-sharing-title", children: "Sharing with people" }), _jsx("p", { className: "island-meta", children: "Members can give individual colleagues view-only access to private notes and PDFs." }), !saved && !error && _jsx("p", { className: "island-meta", role: "status", children: "Loading\u2026" }), saved && _jsxs("form", { className: "admin-sharing-form", onSubmit: (event) => void submit(event), children: [_jsxs("label", { className: "admin-sharing-toggle", children: [_jsx("input", { type: "checkbox", checked: enabled, disabled: busy, onChange: (event) => setEnabled(event.target.checked) }), "Allow sharing with people"] }), _jsxs("label", { children: ["People per item", _jsx("input", { type: "number", min: 1, max: 100, step: 1, inputMode: "numeric", value: limit, disabled: busy || !enabled, "aria-invalid": !validLimit || undefined, "aria-describedby": "admin-sharing-limit-help", onChange: (event) => setLimit(event.target.value) })] }), _jsx("small", { id: "admin-sharing-limit-help", children: validLimit ? "1–100 people. Existing shares stay active."
                            : "Enter a whole number from 1 to 100." }), !enabled && saved.enabled && _jsx("p", { className: "share-choice-reason", role: "note", children: "Existing recipients lose access while sharing is off." }), _jsx("div", { className: "dialog-actions", children: _jsx("button", { type: "submit", className: "primary-button", disabled: busy || !changed || !validLimit, children: busy ? "Saving…" : "Save" }) })] }), status && _jsx("p", { className: "island-meta", role: "status", children: status }), error && _jsx("p", { className: "admin-feedback is-error", role: "alert", children: error })] });
}

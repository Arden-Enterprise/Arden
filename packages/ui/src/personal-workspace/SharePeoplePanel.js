import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, findKnowledgeReaders } from "../shared/api-client";
import { listItemShares, revokeItemShare, shareItem } from "../shared/direct-share-api";
import { Icon } from "../shared/Icon";
/**
 * Decision 0034 (spec F03-SHR): give named members of this organization view-only access to a private item,
 * without review, and revoke it. Departments and the whole organization are reached by contributing a copy.
 */
export function SharePeoplePanel({ platform, organizationId, item, onBack, onContribute, scope = "private-workspace", authorEmail }) {
    const inFileDialog = scope !== "private-workspace";
    const [shares, setShares] = useState(null);
    const [selected, setSelected] = useState([]);
    const [query, setQuery] = useState("");
    const [matches, setMatches] = useState([]);
    const [searching, setSearching] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const heading = useRef(null);
    const titleId = useId();
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        heading.current?.focus();
        let present = true;
        void listItemShares(platform, organizationId, item.id, scope)
            .then((loaded) => { if (present)
            setShares(loaded); })
            .catch((cause) => { if (present)
            setError(message(cause, "Who has access couldn’t be loaded.")); });
        return () => { present = false; mounted.current = false; };
    }, [platform, organizationId, item.id, scope]);
    useEffect(() => {
        if (query.trim().length < 2) {
            setMatches([]);
            setSearching(false);
            return;
        }
        let present = true;
        const timer = window.setTimeout(() => {
            setSearching(true);
            void findKnowledgeReaders(platform, organizationId, query).then((items) => { if (present)
                setMatches(items); })
                .catch((cause) => { if (present)
                setError(message(cause, "Couldn’t load members.")); })
                .finally(() => { if (present)
                setSearching(false); });
        }, 250);
        return () => { present = false; window.clearTimeout(timer); };
    }, [platform, organizationId, query]);
    const recipients = shares?.recipients ?? [];
    const limit = shares?.recipientLimit ?? 0;
    const remaining = Math.max(0, limit - recipients.length - selected.length);
    const taken = new Set([...recipients.map((recipient) => recipient.membershipId), ...selected.map((member) => member.id)]);
    const offered = matches.filter((member) => !taken.has(member.id)
        && (!authorEmail || member.email?.toLowerCase() !== authorEmail.toLowerCase()));
    const nearLimit = Boolean(shares) && limit > 0 && recipients.length + selected.length >= Math.max(1, limit - 1);
    const run = async (work, done) => {
        if (busy)
            return;
        setBusy(true);
        setError("");
        setStatus("");
        try {
            const result = await work();
            if (!mounted.current)
                return;
            setShares(result);
            setStatus(done(result));
        }
        catch (cause) {
            if (mounted.current)
                setError(message(cause, "This change couldn’t be saved."));
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    };
    const share = () => run(() => shareItem(platform, organizationId, item.id, selected.map((member) => member.id), scope), () => {
        const names = selected.map((member) => member.name).join(", ");
        setSelected([]);
        return `Shared with ${names}`;
    });
    const revoke = (shareId, name) => run(() => revokeItemShare(platform, organizationId, item.id, shareId, scope), () => {
        if (inFileDialog)
            return name ? `Revoked access for ${name}` : "Direct access revoked";
        return name ? `${name} no longer has access` : "Nobody else has access now";
    });
    return _jsxs("div", { className: inFileDialog ? "share-island release-file-share" : "contribute-island share-island", role: inFileDialog ? undefined : "dialog", "aria-labelledby": inFileDialog ? undefined : titleId, onKeyDown: (event) => { if (!inFileDialog && event.key === "Escape" && !busy) {
            event.stopPropagation();
            onBack();
        } }, children: [!inFileDialog && _jsxs("div", { children: [_jsx("h2", { id: titleId, ref: heading, tabIndex: -1, children: "Share with people" }), _jsx("p", { className: "island-meta", children: "View only \u00B7 Not reviewed" })] }), inFileDialog && _jsx("p", { className: "island-meta", children: "Recipients can view the saved PDF shared with them." }), !shares && !error && _jsx("p", { className: "island-meta", role: "status", children: "Loading who has access\u2026" }), shares && _jsxs("section", { "aria-label": "People with access", className: "share-people", children: [recipients.length === 0 ? _jsx("p", { className: "island-meta", children: inFileDialog ? "No direct shares." : "Only you have access." })
                        : _jsx("ul", { className: "share-recipients", children: recipients.map((recipient) => _jsxs("li", { children: [_jsxs("span", { className: "km-member-identity", children: [_jsx("strong", { children: recipient.name }), _jsx("small", { children: recipient.active ? recipient.email ?? "" : "No longer an active member" })] }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy, "aria-label": `Revoke access for ${recipient.name}`, onClick: () => void revoke(recipient.shareId, recipient.name), children: "Revoke" })] }, recipient.shareId)) }), recipients.length > 1 && _jsx("button", { type: "button", className: "pn-link-button", disabled: busy, onClick: () => void revoke(null), children: "Revoke all" })] }), inFileDialog && shares && !shares.enabled && _jsx("p", { className: "island-meta", children: "Direct sharing is turned off for this organization." }), shares && (!inFileDialog || shares.enabled) && _jsxs("div", { className: "km-readers share-add", children: [selected.length > 0 && _jsx("div", { className: "km-selected-readers", children: selected.map((member) => _jsxs("button", { type: "button", "data-tooltip": member.email, onClick: () => setSelected((current) => current.filter((entry) => entry.id !== member.id)), children: [member.name, _jsx(Icon, { name: "close", size: 11 }), _jsxs("span", { className: "sr-only", children: ["Remove ", member.name] })] }, member.id)) }), _jsx("input", { type: "search", maxLength: 80, "aria-label": "Add people by name or email", placeholder: "Add people by name or email", value: query, disabled: busy || remaining === 0, onChange: (event) => setQuery(event.target.value) }), query.trim().length >= 2 && _jsx("ul", { className: "km-member-results", children: offered.map((member) => _jsx("li", { children: _jsxs("button", { type: "button", disabled: remaining === 0, "aria-label": `Add ${member.name}${member.email ? `, ${member.email}` : ""}`, onClick: () => { setSelected((current) => [...current, member]); setQuery(""); }, children: [_jsxs("span", { className: "km-member-identity", children: [_jsx("strong", { children: member.name }), (member.email || member.department) && _jsx("small", { children: [member.email, member.department].filter(Boolean).join(" · ") })] }), _jsx(Icon, { name: "plus", size: 12 })] }) }, member.id)) }), _jsx("small", { role: "status", children: searching ? "Finding members…" : query.trim().length >= 2 && !offered.length
                            ? "No other members found." : `${recipients.length + selected.length} of ${limit} people` })] }), nearLimit && onContribute && _jsxs("p", { className: "share-choice-reason", role: "note", children: ["This item is reaching many people. To share it with a department or the whole organization, contribute a copy for review.", " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: onContribute, children: "Contribute instead" })] }), status && _jsx("p", { className: "island-meta", role: "status", children: status }), error && _jsx("p", { role: "alert", className: "knowledge-form-error", children: error }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onBack, children: inFileDialog ? "Done" : "Back" }), _jsx("button", { type: "button", className: "primary-button", disabled: busy || selected.length === 0 || (inFileDialog && !shares?.enabled), onClick: () => void share(), children: busy ? "Saving…" : "Share" })] })] });
}
function message(cause, fallback) {
    return cause instanceof ApiError || cause instanceof Error ? cause.message || fallback : fallback;
}

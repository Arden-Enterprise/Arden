import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useState } from "react";
import { ApiError, findKnowledgeReaders } from "../shared/api-client";
import { Icon } from "../shared/Icon";
const modeLabels = {
    ORGANIZATION: "Everyone in the organization", DEPARTMENT: "Department", SELECTED_MEMBERS: "Selected members",
};
/** True when the selection is complete enough to send; the server still validates membership and limits. */
export function targetReadersComplete(readers) {
    return Boolean(readers && (readers.mode === "ORGANIZATION"
        || (readers.mode === "DEPARTMENT" && readers.departmentId)
        || (readers.mode === "SELECTED_MEMBERS" && readers.memberIds.length >= 2 && readers.memberIds.length <= 100)));
}
export function readerSelectionError(readers) {
    if (targetReadersComplete(readers))
        return "";
    if (readers?.mode === "SELECTED_MEMBERS")
        return readers.memberIds.length > 100
            ? "Select up to 100 members." : "Select at least 2 members.";
    return "Choose who can read this document.";
}
/**
 * Target Readers picker: everyone, one department, or 2–100 members found by name or email (decision 0021).
 * `modes` limits the offered choices. A department-scoped lookup includes active secondary memberships.
 */
export function TargetReadersField({ readers, departments, busy, platform, organizationId, onReaders, legend = "Target Readers *", modes = ["ORGANIZATION", "DEPARTMENT", "SELECTED_MEMBERS"], memberReviewId, fixedDepartment, validationError }) {
    const validationId = useId();
    const validationAttributes = {
        "aria-invalid": Boolean(validationError) || undefined,
        "aria-describedby": validationError ? validationId : undefined,
    };
    const [query, setQuery] = useState("");
    const [matches, setMatches] = useState([]);
    const [known, setKnown] = useState({});
    const [error, setError] = useState("");
    const [searching, setSearching] = useState(false);
    const memberKey = readers?.mode === "SELECTED_MEMBERS" ? readers.memberIds.join(",") : "";
    useEffect(() => {
        if (readers?.mode !== "SELECTED_MEMBERS")
            return;
        let present = true;
        const ids = memberKey ? memberKey.split(",") : [];
        if (query.trim().length < 2 && !ids.length) {
            setMatches([]);
            return;
        }
        const timer = window.setTimeout(() => {
            setSearching(true);
            setError("");
            const search = memberReviewId ? findKnowledgeReaders(platform, organizationId, query, ids, memberReviewId)
                : findKnowledgeReaders(platform, organizationId, query, ids);
            void search.then(items => {
                if (!present)
                    return;
                setMatches(items);
                setKnown(previous => ({ ...previous, ...Object.fromEntries(items.map(item => [item.id, item])) }));
            }).catch(cause => { if (present)
                setError(cause instanceof ApiError ? cause.message : "Couldn’t load members."); })
                .finally(() => { if (present)
                setSearching(false); });
        }, 250);
        return () => { present = false; window.clearTimeout(timer); };
    }, [platform, organizationId, query, memberKey, readers?.mode, memberReviewId]);
    const offered = matches.filter(member => readers?.mode === "SELECTED_MEMBERS" && !readers.memberIds.includes(member.id));
    const showMode = modes.length !== 1 || readers?.mode !== modes[0];
    return _jsxs("fieldset", { className: "km-readers", disabled: busy, children: [_jsx("legend", { children: legend }), showMode && _jsxs("select", { "aria-label": legend.replace(/\s*\*$/, ""), value: readers?.mode ?? "", ...(readers?.mode !== "SELECTED_MEMBERS" ? validationAttributes : {}), onChange: event => {
                    const mode = event.target.value;
                    onReaders({ mode, departmentId: mode === "DEPARTMENT" && fixedDepartment ? fixedDepartment.id : null, memberIds: [] });
                    setQuery("");
                    setMatches([]);
                }, children: [_jsx("option", { value: "", disabled: true, children: "Choose readers" }), modes.map(mode => _jsx("option", { value: mode, children: mode === "DEPARTMENT" && fixedDepartment !== undefined
                            ? "My department" : modeLabels[mode] }, mode))] }), readers?.mode === "DEPARTMENT" && fixedDepartment !== undefined && _jsx("p", { className: "km-fixed-department", children: fixedDepartment ? _jsxs(_Fragment, { children: ["Readers: everyone in ", _jsx("strong", { children: fixedDepartment.name })] }) : "Ask an admin to assign your department." }), readers?.mode === "DEPARTMENT" && fixedDepartment === undefined && _jsxs("select", { "aria-label": "Reader department", value: readers.departmentId ?? "", onChange: event => onReaders({ ...readers, departmentId: event.target.value || null }), children: [_jsx("option", { value: "", children: "Choose department" }), departments.map(department => _jsx("option", { value: department.id, children: department.name }, department.id))] }), readers?.mode === "SELECTED_MEMBERS" && _jsxs(_Fragment, { children: [_jsx("div", { className: "km-selected-readers", children: readers.memberIds.map(id => _jsxs("button", { type: "button", "data-tooltip": known[id]?.email, onClick: () => onReaders({ ...readers, memberIds: readers.memberIds.filter(member => member !== id) }), children: [known[id]?.name ?? "Selected member", _jsx(Icon, { name: "close", size: 11 }), _jsxs("span", { className: "sr-only", children: ["Remove ", known[id]?.name ?? "member"] })] }, id)) }), _jsx("input", { type: "search", maxLength: 80, "aria-label": "Add people by name or email", placeholder: "Add people by name or email", ...validationAttributes, value: query, onChange: event => setQuery(event.target.value) }), query.trim().length >= 2 && _jsx("ul", { className: "km-member-results", children: offered.map(member => _jsx("li", { children: _jsxs("button", { type: "button", disabled: readers.memberIds.length >= 100, "aria-label": `Add ${member.name}${member.email ? `, ${member.email}` : ""}`, onClick: () => { onReaders({ ...readers, memberIds: [...readers.memberIds, member.id] }); setQuery(""); }, children: [_jsxs("span", { className: "km-member-identity", children: [_jsx("strong", { children: member.name }), (member.email || member.department) && _jsx("small", { children: [member.email, member.department].filter(Boolean).join(" · ") })] }), _jsx(Icon, { name: "plus", size: 12 })] }) }, member.id)) }), _jsx("small", { role: "status", children: searching ? "Finding members…" : error || (query.trim().length >= 2 && !matches.length
                            ? (query.includes("@") && !memberReviewId ? "No member with this email in this organization." : "No members found.")
                            : validationError ? "" : `${readers.memberIds.length} selected · choose 2–100`) })] }), validationError && _jsx("small", { id: validationId, className: "field-error", role: "alert", children: validationError })] });
}

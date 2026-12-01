import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId } from "react";
import { expirationDateError, formatVersionTenths, knowledgeTypes, maximumVersionTenths, parseVersionTenths } from "@arden/domain";
import { todayIso } from "./KnowledgeLibraryBrowse";
import { TargetReadersField } from "./TargetReadersField";
import { Icon } from "../shared/Icon";
export function editableKnowledgeMetadata(value) {
    // The response may carry server-owned snapshot labels; never send them as inputs.
    // Historical Topic/Effective Date JSON stays frozen; current inputs omit it.
    return { type: value.type, version: value.version,
        expirationDate: value.expirationDate, changeNote: value.changeNote };
}
export function targetReadersLabel(readers, departmentName) {
    if (!readers)
        return "Not selected";
    if (readers.mode === "ORGANIZATION")
        return "Everyone in organization";
    if (readers.mode === "DEPARTMENT")
        return departmentName(readers.departmentId);
    return `${readers.memberIds.length} selected members`;
}
export { minimumVersion, parseVersionTenths } from "@arden/domain";
const firstVersionTenths = 10;
/** The draft's version when it is a valid step at or above the minimum; otherwise the minimum. */
export function effectiveVersion(version, minimum) {
    const floor = parseVersionTenths(minimum) ?? firstVersionTenths;
    const current = parseVersionTenths(version);
    return formatVersionTenths(current !== null && current >= floor ? current : floor);
}
export function DraftAuthorFields({ name, email, department, loading = false }) {
    return _jsxs("section", { className: "km-form-section", "aria-label": "Author", children: [_jsx("h3", { children: "Author" }), _jsxs("dl", { className: "km-form-grid km-readonly-fields", children: [_jsxs("div", { children: [_jsx("dt", { children: "Author" }), _jsxs("dd", { children: [name || "—", email && _jsx("small", { children: email })] })] }), _jsxs("div", { children: [_jsx("dt", { children: "Department" }), _jsx("dd", { className: !department && !loading ? "is-missing" : undefined, children: loading ? "Loading…" : department ?? _jsxs(_Fragment, { children: [_jsx(Icon, { name: "warning", size: 14 }), "Ask an admin to assign your department."] }) })] })] })] });
}
export function DraftReviewer({ readers, department, organizationReviewerAvailable }) {
    const organization = readers?.mode === "ORGANIZATION";
    return _jsxs(_Fragment, { children: [_jsx("dl", { className: "km-readonly-fields", children: _jsxs("div", { children: [_jsx("dt", { children: "Reviewer" }), _jsx("dd", { children: !readers ? "—" : organization
                                ? "Organization reviewer" : department ? `${department} reviewer` : "Department reviewer" })] }) }), organization && organizationReviewerAvailable === false && _jsxs("p", { className: "island-note is-warning", role: "note", children: [_jsx(Icon, { name: "warning", size: 14 }), _jsx("span", { children: "No organization reviewer assigned." })] })] });
}
export function KnowledgeMetadataFields({ value, readers, departments, busy, isUpdate, platform, organizationId, onChange, onReaders, documentFields, readersNote, versionFloor = formatVersionTenths(firstVersionTenths), publishedVersion = null, readerDepartment, errors }) {
    const versionLabelId = useId();
    const errorId = (field) => `${versionLabelId}-${field}-error`;
    const today = todayIso();
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const expirationError = expirationDateError(value, today);
    const version = effectiveVersion(value.version, versionFloor);
    const tenths = parseVersionTenths(version) ?? firstVersionTenths;
    const floor = parseVersionTenths(versionFloor) ?? firstVersionTenths;
    const step = (delta) => onChange({ ...value, version: formatVersionTenths(tenths + delta) });
    return _jsxs("div", { className: "km-metadata-fields", children: [_jsxs("section", { className: "km-form-section", "aria-label": "Document", children: [_jsx("h3", { children: "Document" }), _jsxs("div", { className: "km-form-grid", children: [documentFields, _jsxs("label", { className: "island-field", children: ["Type *", _jsxs("select", { disabled: busy, "aria-label": "Type *", "aria-invalid": Boolean(errors?.type) || undefined, "aria-describedby": errors?.type ? errorId("type") : undefined, value: value.type ?? "", onChange: event => onChange({ ...value, type: (event.target.value || null) }), children: [_jsx("option", { value: "", children: "Choose type" }), knowledgeTypes.map(type => _jsx("option", { children: type }, type))] }), errors?.type && _jsx("small", { id: errorId("type"), className: "field-error", role: "alert", children: errors.type })] })] })] }), _jsxs("section", { className: "km-form-section", "aria-label": "Version", children: [_jsx("h3", { children: "Version" }), _jsxs("div", { className: "km-form-grid", children: [_jsxs("div", { className: "island-field km-version-field", children: [_jsx("span", { id: versionLabelId, children: "Version *" }), _jsxs("div", { className: "km-version-stepper", role: "group", "aria-labelledby": versionLabelId, tabIndex: errors?.version ? -1 : undefined, "aria-invalid": Boolean(errors?.version) || undefined, "aria-describedby": errors?.version ? errorId("version") : undefined, children: [_jsx("button", { type: "button", className: "secondary-button", "aria-label": "Decrease version", disabled: busy || tenths <= floor, onClick: () => step(-1), children: "\u2212" }), _jsx("output", { "aria-live": "polite", "aria-labelledby": versionLabelId, children: version }), _jsx("button", { type: "button", className: "secondary-button", "aria-label": "Increase version", disabled: busy || tenths >= maximumVersionTenths, onClick: () => step(1), children: "+" })] }), errors?.version && _jsx("small", { id: errorId("version"), className: "field-error", role: "alert", children: errors.version }), publishedVersion && _jsxs("small", { children: ["Current published version: ", publishedVersion] })] }), _jsxs("label", { className: "island-field", children: ["Expiration Date", _jsx("input", { disabled: busy, type: "date", min: tomorrow, value: value.expirationDate ?? "", "aria-label": "Expiration Date", "aria-invalid": Boolean(expirationError) || undefined, "aria-describedby": expirationError ? errorId("date") : undefined, onChange: event => onChange({ ...value, expirationDate: event.target.value || null }) }), expirationError && _jsx("small", { id: errorId("date"), className: "field-error", role: "alert", children: expirationError })] }), isUpdate && _jsxs("label", { className: "island-field km-form-wide", children: ["Change Note *", _jsx("textarea", { disabled: busy, rows: 3, maxLength: 1000, "aria-label": "Change Note *", "aria-invalid": Boolean(errors?.changeNote) || undefined, "aria-describedby": errors?.changeNote ? errorId("change-note") : undefined, value: value.changeNote, onChange: event => onChange({ ...value, changeNote: event.target.value }) }), errors?.changeNote && _jsx("small", { id: errorId("change-note"), className: "field-error", role: "alert", children: errors.changeNote })] })] })] }), _jsxs("section", { className: "km-form-section", "aria-label": "Readers and review", children: [_jsx("h3", { children: "Readers and review" }), _jsxs("div", { className: "km-form-grid", children: [_jsx(TargetReadersField, { legend: "Read access *", readers: readers, departments: departments, busy: busy, platform: platform, organizationId: organizationId, onReaders: onReaders, fixedDepartment: readerDepartment, validationError: errors?.readers }), readersNote && _jsx("div", { className: "km-readers-note", children: readersNote })] })] })] });
}

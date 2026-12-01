import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, iamPermissionOptions, listIamAdmins, loadOrganizationAdministration, setIamAdminPermissions } from "../shared/api-client";
import { useRootUnsavedChanges } from "./rootUnsaved";
function sameSet(a, b) {
    return a.length === b.length && a.every((item) => b.includes(item));
}
function ordered(permissions) {
    const held = new Set(permissions);
    return iamPermissionOptions.map((option) => option.id).filter((id) => held.has(id));
}
function failure(cause, fallback) {
    return cause instanceof ApiError && cause.message ? cause.message : fallback;
}
/** RW-AC8: every IAM admin against the five permissions; changes are staged and saved once (G12 guards the last admin). */
export function IamMatrix({ platform, organization }) {
    const unsaved = useRootUnsavedChanges();
    const [admins, setAdmins] = useState(null);
    const [members, setMembers] = useState([]);
    const [drafts, setDrafts] = useState({});
    const [candidate, setCandidate] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState(null);
    const [removing, setRemoving] = useState(null);
    const titleId = useId();
    /** `keepExcept` keeps staged switches of every admin other than the one an action just changed. */
    const load = useCallback(async (keepExcept) => {
        const [iam, administration] = await Promise.all([listIamAdmins(platform, organization.id),
            loadOrganizationAdministration(platform, organization.id)]);
        setAdmins(iam);
        setMembers(administration.members.filter((member) => member.status === "ACTIVE"));
        setDrafts((current) => Object.fromEntries(iam.map((admin) => [admin.membershipId,
            keepExcept !== undefined && admin.membershipId !== keepExcept && current[admin.membershipId]
                ? current[admin.membershipId] : admin.permissions])));
    }, [platform, organization.id]);
    useEffect(() => {
        load().catch((cause) => { setAdmins([]); setError(failure(cause, "Couldn’t load IAM admins.")); });
    }, [load]);
    const changed = (admins ?? []).filter((admin) => !sameSet(drafts[admin.membershipId] ?? [], admin.permissions));
    const changeCount = (admins ?? []).reduce((count, admin) => {
        const draft = drafts[admin.membershipId] ?? [];
        return count + iamPermissionOptions.filter((option) => draft.includes(option.id) !== admin.permissions.includes(option.id)).length;
    }, 0);
    useEffect(() => { unsaved.setDirty("iam", changeCount > 0); }, [unsaved, changeCount]);
    useEffect(() => () => unsaved.setDirty("iam", false), [unsaved]);
    const toggle = (membershipId, permission) => setDrafts((current) => {
        const held = new Set(current[membershipId] ?? []);
        if (held.has(permission))
            held.delete(permission);
        else
            held.add(permission);
        return { ...current, [membershipId]: ordered(held) };
    });
    const run = async (work, done, fallback, keepExcept) => {
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
            await work();
            setMessage(done);
            await load(keepExcept);
        }
        catch (cause) {
            setError(failure(cause, fallback));
            // Some saves may have landed; refresh the server values and keep every staged switch.
            await load("").catch(() => undefined);
        }
        finally {
            setBusy(false);
        }
    };
    const saveChanges = () => void run(async () => {
        for (const admin of changed) {
            await setIamAdminPermissions(platform, organization.id, admin.membershipId, drafts[admin.membershipId] ?? []);
        }
    }, "Permissions saved. They apply on each admin’s next request.", "Couldn’t save the permissions. Your changes are kept.");
    const remove = (admin) => void run(() => setIamAdminPermissions(platform, organization.id, admin.membershipId, []), `${admin.fullName} is no longer an IAM admin.`, "Couldn’t remove the IAM admin.", admin.membershipId);
    const adminIds = new Set((admins ?? []).map((admin) => admin.membershipId));
    const candidates = members.filter((member) => !adminIds.has(member.id));
    return _jsxs("section", { className: "root-iam", "aria-label": "IAM admins", children: [_jsx("p", { className: "root-lead", children: "Members with the permissions you enable. They decide submissions only with a reviewer grant, and never their own. Changes take effect on the admin\u2019s next request." }), error && _jsx("p", { role: "alert", className: "system-console-error", children: error }), message && _jsx("p", { role: "status", className: "root-iam-message", children: message }), admins === null ? _jsx("p", { role: "status", className: "system-console-loading", children: "Loading IAM admins\u2026" }) : _jsxs(_Fragment, { children: [admins.length === 0 ? _jsxs("p", { className: "system-console-empty", children: [organization.name, " has no IAM admins. Only you can manage it, so it appears under Needs Root."] })
                        : _jsxs("div", { className: "root-iam-matrix", role: "table", "aria-label": "IAM admin permissions", children: [_jsxs("div", { className: "root-iam-row is-head", role: "row", children: [_jsx("span", { role: "columnheader", children: "Admin" }), iamPermissionOptions.map((option) => _jsx("span", { role: "columnheader", "data-tooltip": option.description, children: option.label }, option.id)), _jsx("span", { role: "columnheader", children: _jsx("span", { className: "sr-only", children: "Actions" }) })] }), admins.map((admin) => {
                                    const draft = drafts[admin.membershipId] ?? [];
                                    return _jsxs("div", { className: "root-iam-row", role: "row", children: [_jsxs("span", { role: "rowheader", className: "root-iam-who", children: [_jsx("strong", { children: admin.fullName }), _jsx("small", { children: admin.email })] }), iamPermissionOptions.map((option) => {
                                                const on = draft.includes(option.id);
                                                const isChanged = on !== admin.permissions.includes(option.id);
                                                return _jsx("span", { role: "cell", children: _jsx("button", { type: "button", role: "switch", "aria-checked": on, disabled: busy, "aria-label": `${option.label} for ${admin.fullName}`, className: `root-switch${on ? " is-on" : ""}${isChanged ? " is-changed" : ""}`, onClick: () => toggle(admin.membershipId, option.id) }) }, option.id);
                                            }), _jsx("span", { role: "cell", children: _jsx("button", { type: "button", className: "system-console-link", disabled: busy, "aria-label": `Remove ${admin.fullName} as IAM admin`, onClick: () => admins.length === 1 ? setRemoving(admin) : remove(admin), children: "Remove" }) })] }, admin.membershipId);
                                }), changeCount > 0 && _jsxs("div", { className: "root-iam-savebar", children: [_jsx("span", { children: changeCount === 1 ? "1 unsaved change" : `${changeCount} unsaved changes` }), _jsx("button", { type: "button", disabled: busy, onClick: () => setDrafts(Object.fromEntries(admins.map((admin) => [admin.membershipId, admin.permissions]))), children: "Discard" }), _jsx("button", { type: "button", className: "root-primary", disabled: busy || changed.some((admin) => (drafts[admin.membershipId] ?? []).length === 0), onClick: saveChanges, children: "Save changes" })] })] }), _jsxs("form", { className: "root-iam-add", onSubmit: (event) => {
                            event.preventDefault();
                            const chosen = candidates.find((item) => item.id === candidate);
                            if (chosen)
                                void run(() => setIamAdminPermissions(platform, organization.id, chosen.id, ["MEMBERS"]), `${chosen.name} is now an IAM admin with Members. Turn on more permissions as needed.`, "Couldn’t make the member an IAM admin.", chosen.id);
                        }, children: [_jsxs("label", { children: ["Member", _jsxs("select", { value: candidate, disabled: busy, onChange: (event) => setCandidate(event.target.value), children: [_jsx("option", { value: "", children: "Choose an active member" }), candidates.map((member) => _jsxs("option", { value: member.id, children: [member.name, " \u00B7 ", member.email] }, member.id))] })] }), _jsx("button", { type: "submit", className: "root-primary", disabled: busy || !candidate, children: "Make IAM admin" })] })] }), removing && _jsx("div", { className: "root-overlay", children: _jsxs("div", { role: "alertdialog", "aria-modal": "true", "aria-labelledby": titleId, className: "root-confirm", children: [_jsx("h2", { id: titleId, children: "Remove the last IAM admin?" }), _jsxs("p", { children: ["Nobody else will be able to manage ", organization.name, ". It will appear under Needs Root."] }), _jsxs("div", { children: [_jsx("button", { type: "button", autoFocus: true, onClick: () => setRemoving(null), children: "Cancel" }), _jsx("button", { type: "button", className: "is-primary", onClick: () => { const admin = removing; setRemoving(null); remove(admin); }, children: "Remove" })] })] }) })] });
}

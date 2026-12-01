import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { ApiError, listPublicationRenewals, loadResponsiblePublication } from "../shared/api-client";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { GovernanceContentDialog } from "./PublicationGovernance";
import { RenewPublicationDialog } from "./RenewPublicationDialog";
/** Reads the live exact-version gate before opening a responsible view or the renewal form. */
export function GovernanceActionDialog({ target, platform, organizationId, onClose, onSent }) {
    const { kind, documentId, publishedVersionId, title } = target;
    const [document, setDocument] = useState(null);
    const [renewal, setRenewal] = useState(null);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                if (kind === "responsible") {
                    const loaded = await loadResponsiblePublication(platform, organizationId, documentId);
                    if (loaded.documentId !== documentId || loaded.publishedVersionId !== publishedVersionId) {
                        if (active)
                            setError("This version is no longer available.");
                    }
                    else if (active)
                        setDocument(loaded);
                }
                else {
                    const states = await listPublicationRenewals(platform, organizationId, documentId);
                    const current = states.find((state) => state.documentId === documentId
                        && state.publishedVersionId === publishedVersionId && state.canRenew && !state.renewalPending);
                    if (current) {
                        if (active)
                            setRenewal(current);
                    }
                    else if (active)
                        setError("Renewal is unavailable for this version.");
                }
            }
            catch (cause) {
                if (active)
                    setError(cause instanceof ApiError ? cause.message : "Couldn’t open this document action.");
            }
        };
        void load();
        return () => { active = false; };
    }, [documentId, kind, organizationId, platform, publishedVersionId, retry]);
    if (document) {
        return _jsx(GovernanceContentDialog, { document: document, heading: "Responsible reviewer view", onClose: onClose });
    }
    if (renewal) {
        return _jsx(RenewPublicationDialog, { platform: platform, organizationId: organizationId, target: renewal, onClose: onClose, onSent: () => { onClose(); onSent?.(); } });
    }
    return _jsx(KnowledgeDialog, { title: title, subtitle: kind === "responsible" ? "Responsible reviewer view" : "Renew document", onClose: onClose, children: error ? _jsxs(_Fragment, { children: [_jsx("p", { role: "alert", className: "knowledge-live-error", children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => { setError(""); setRetry((count) => count + 1); }, children: "Retry" })] }) : _jsx("p", { role: "status", children: "Checking document access\u2026" }) });
}

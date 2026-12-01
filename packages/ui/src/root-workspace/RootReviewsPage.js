import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import { useRootUnsavedChanges } from "./rootUnsaved";
/**
 * RW-AC5: the member review queue through Root's audited forward. Root needs no reviewer grant, the queue omits
 * Root's own submissions (F05-AC5), and pending submissions are grouped by department.
 */
export function RootReviewsPage({ platform, organization }) {
    const unsaved = useRootUnsavedChanges();
    const [contextOpen, setContextOpen] = useState(false);
    return _jsxs("section", { className: "root-reviews", "aria-label": "Reviews", children: [_jsx("p", { className: "root-lead", children: "Submissions from every department wait here. Your own submissions never appear here; find them under Contribute, where a reviewer with a matching grant decides them." }), _jsx(ServerKnowledgeFeaturePage, { platform: platform, organizationId: organization.id, organizationName: organization.name, view: "review-queue", active: true, createdDraftId: null, isAdmin: true, groupReviewsByDepartment: true, embedded: true, contextOpen: contextOpen, onToggleContext: () => setContextOpen((open) => !open), onDirtyChange: (dirty) => unsaved.setDirty("reviews", dirty) })] });
}

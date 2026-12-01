/** Approval copy must describe the action actually committed, not treat every request as publication. */
export function reviewRequestPresentation(type) {
    if (type === "WITHDRAWAL")
        return {
            label: "Withdrawal", title: "Withdraw this document?",
            effect: "This document will leave Home, search and Ask Arden.", success: "Document withdrawn",
        };
    if (type === "RENEWAL")
        return {
            label: "Renewal", title: "Renew this document?",
            effect: "Only the expiration date changes; readers see it again until the new date.", success: "Renewal approved",
        };
    if (type === "READER_CHANGE")
        return {
            label: "Reader change", title: "Change this document’s readers?",
            effect: "The proposed readers will replace the current readers.", success: "Readers updated",
        };
    return {
        label: "New version", title: "Approve this submission?",
        effect: "This version will be prepared for publication.", success: "Preparing publication",
    };
}

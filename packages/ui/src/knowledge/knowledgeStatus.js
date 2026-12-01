import { reviewRequestPresentation } from "./reviewRequest";
export function statusLabel(status) {
    return ({ PENDING_REVIEW: "Awaiting review", APPROVED: "Approved", REJECTED: "Rejected",
        WITHDRAWN: "Withdrawn" })[status];
}
export function validatePdfFile(file) {
    if (!file)
        return "Choose a PDF file from your computer.";
    if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== "application/pdf"))
        return "Choose a PDF file. Other formats aren't accepted.";
    if (!file.size)
        return "Choose a PDF file that isn't empty.";
    if (file.size > 5 * 1024 * 1024)
        return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.`;
    return "";
}
export function submissionStatus(submission) {
    if (submission.status === "WITHDRAWN")
        return { label: "Request withdrawn", tone: "" };
    if (submission.status !== "APPROVED") {
        const tone = submission.status === "PENDING_REVIEW" ? "is-info" : submission.status === "REJECTED" ? "is-danger" : "";
        return { label: statusLabel(submission.status), tone };
    }
    if (submission.publicationState === "WITHDRAWN")
        return { label: "Publication withdrawn", tone: "" };
    if (submission.requestType && submission.requestType !== "CONTENT") {
        return { label: reviewRequestPresentation(submission.requestType).success, tone: "is-info" };
    }
    switch (submission.publicationState) {
        case "SUPERSEDED": return { label: "Replaced", tone: "" };
        case "FAILED": return { label: "Publication failed", tone: "is-danger" };
        case "ACTIVE": return { label: "Published", tone: "is-success" };
        default: return { label: "Preparing publication", tone: "is-info" };
    }
}
const statusChipTone = { "is-info": "tone-info", "is-success": "tone-success", "is-danger": "tone-danger", "is-attention": "tone-warning" };
export function chipTone(tone) { return statusChipTone[tone] ?? ""; }

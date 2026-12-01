import { ApiError, apiRequest } from "./api-client";
export async function runWritingAction(platform, organizationId, action, text, scope, signal) {
    const requestId = crypto.randomUUID();
    const response = await apiRequest(platform, `/api/v1/organizations/${organizationId}/ai/writing-actions`, { method: "POST",
        body: JSON.stringify({ requestId, action, scope, text }), signal });
    if (!response || typeof response !== "object")
        throw new ApiError(502, "Writing assistant returned an invalid result.");
    const value = response;
    if (value.contractVersion !== 1 || value.requestId !== requestId || value.action !== action
        || typeof value.status !== "string" || !["CHANGED", "UNCHANGED", "EXPLAINED"].includes(value.status)
        || (action === "EXPLAIN") !== (value.status === "EXPLAINED")
        || typeof value.text !== "string" || !value.text.trim() || value.text.length > 24_000
        || typeof value.sourceQuote !== "string" || value.sourceQuote.length > 300
        || (action === "EXPLAIN" && scope === "PAGE" && (!value.sourceQuote || !text.includes(value.sourceQuote)))
        || ((action !== "EXPLAIN" || scope === "SELECTION") && value.sourceQuote !== "")) {
        throw new ApiError(502, "Writing assistant returned an invalid result.");
    }
    return { status: value.status, text: value.text, sourceQuote: value.sourceQuote };
}

import { ApiError, apiRequest } from "./api-client";
import { assertReaderSummaryContext, parsePublicReaderSummary, parseReaderSummaryAccess } from "./reader-summary-contracts";
/** Fixed operation envelope; dismissal abandons local waiting, not provider work/cost. */
export async function boundedReaderRequest(signal, timeoutMs, work) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal.aborted)
        controller.abort();
    else
        signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    let rejectWait;
    try {
        if (controller.signal.aborted)
            throw new ApiError(0, "Summary request stopped.");
        const cancelled = new Promise((_resolve, reject) => {
            rejectWait = () => reject(new ApiError(0, "Summary request stopped."));
            controller.signal.addEventListener("abort", rejectWait, { once: true });
        });
        return await Promise.race([work(controller.signal), cancelled]);
    }
    finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (rejectWait)
            controller.signal.removeEventListener("abort", rejectWait);
    }
}
const path = (context) => `/api/v1/organizations/${context.organizationId}/knowledge/published/${context.versionId}/summary`;
export async function generateReaderSummary(platform, context, requestId, signal) {
    assertReaderSummaryContext(context);
    return boundedReaderRequest(signal, 300_000, async (signal) => {
        const value = await apiRequest(platform, path(context), { method: "POST", body: JSON.stringify({ requestId }), signal });
        try {
            return parsePublicReaderSummary(value, context, requestId);
        }
        catch {
            throw new ApiError(0, "Summary is unavailable. Please retry.");
        }
    });
}
export async function checkReaderSummaryAccess(platform, context, signal) {
    assertReaderSummaryContext(context);
    await boundedReaderRequest(signal, 30_000, async (signal) => {
        const value = await apiRequest(platform, `${path(context)}/access`, { signal });
        try {
            parseReaderSummaryAccess(value, context);
        }
        catch {
            throw new ApiError(404, "This document is unavailable.");
        }
    });
}

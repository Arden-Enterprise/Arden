import { createHash } from "node:crypto";
import { readUsageEnvelope, type ProviderUsageEvent } from "../answers/usage-contracts.js";

export type AnalysisState = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export const maintenanceSourceTextLimit = 8_000;
export const maintenanceV3SourceTextLimit = 20_000;

export type AnalysisFinding = {
  versionId: string;
  summary: string;
  quote?: string;
};

export type AnalysisRequest = {
  contractVersion: 1;
  requestId: string;
  caseId: string;
  versionIds: string[];
  reportedDescription?: string;
  anchorPage?: number | null;
  anchorPassage?: string | null;
  reviewerInstructions?: string | null;
  sources?: { versionId: string; versionLabel?: string | null; text: string }[];
};

export type AnalysisResult = {
  contractVersion: 1;
  state: "succeeded";
  findings: AnalysisFinding[];
  usageEvents: ProviderUsageEvent[];
};

export type AnalysisRun = {
  runId: string;
  state: AnalysisState;
  findings: AnalysisFinding[];
  versionIds: string[];
  startedByMembershipId: string;
  fence: string | null;
  attempt: number;
};

export type AnalysisAdapter = ((request: AnalysisRequest) => Promise<AnalysisResult>) & {
  sourceTextLimit?: number;
};

/**
 * The provider answered but its findings or citations were rejected. The provider call still
 * happened, so its usage travels with the rejection and is recorded for the failed run.
 */
export class AnalysisRejectedError extends Error {
  constructor(readonly usageEvents: ProviderUsageEvent[]) {
    super("Maintenance analysis returned an invalid result.");
    this.name = "AnalysisRejectedError";
  }
}

/** Posts the versioned maintenance contract to Arden-AI. The token and response body are not logged. */
export function httpAnalysisAdapter(
  baseUrl: string,
  serviceToken: string,
  mode: "controlled" | "provider" | "provider-v3" = "controlled",
): AnalysisAdapter {
  const isV3 = mode === "provider-v3";
  const provider = mode === "provider" || isV3;
  const sourceLimit = isV3 ? maintenanceV3SourceTextLimit : maintenanceSourceTextLimit;
  const adapter: AnalysisAdapter = async (request) => {
    const sources = provider ? request.sources?.map(({ versionId, versionLabel, text }) => ({
      versionId,
      ...(isV3 && versionLabel ? { versionLabel } : {}),
      text,
      textHash: createHash("sha256").update(text).digest("hex"),
    })) : undefined;
    if (provider && (!sources || sources.length !== request.versionIds.length
      || sources.some((source, index) => source.versionId !== request.versionIds[index]
        || !source.text.trim() || source.text.length > sourceLimit))) {
      throw new Error("Maintenance analysis evidence is unavailable or too large.");
    }
    const body = isV3
      ? {
        contractVersion: 3,
        requestId: request.requestId,
        caseId: request.caseId,
        reportedDescription: request.reportedDescription?.trim() || "Review this document version.",
        ...(request.anchorPage !== undefined && request.anchorPage !== null ? { anchorPage: request.anchorPage } : {}),
        ...(request.anchorPassage?.trim() ? { anchorPassage: request.anchorPassage.trim() } : {}),
        ...(request.reviewerInstructions?.trim() ? { reviewerInstructions: request.reviewerInstructions.trim() } : {}),
        sources,
      }
      : provider
        ? { contractVersion: 2, requestId: request.requestId, caseId: request.caseId, sources }
        : { contractVersion: 1, caseId: request.caseId, versionIds: request.versionIds };
    const endpoint = isV3
      ? "/v3/maintenance-analyses"
      : provider
        ? "/v2/maintenance-analyses"
        : "/v1/maintenance-analyses";
    const response = await fetch(new URL(endpoint, baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${serviceToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(27_000),
      redirect: "error",
    });
    if (!response.ok) {
      if (provider) {
        const failedBody: unknown = await response.json().catch(() => null);
        if (failedBody && typeof failedBody === "object" && !Array.isArray(failedBody)
          && "usageContractVersion" in failedBody && "usageEvents" in failedBody) {
          const rejectedUsage = readUsageEnvelope(failedBody as Record<string, unknown>, {
            scopeId: request.requestId,
            allowed: ["MAINTENANCE_ANALYSIS"],
            fallback: "MAINTENANCE_ANALYSIS",
            providerCallRequired: true,
          });
          if (rejectedUsage.length > 0) {
            throw new AnalysisRejectedError(rejectedUsage.length > 1
              ? rejectedUsage.slice(0, 1).map((event) => ({ ...event, usageComplete: false }))
              : rejectedUsage);
          }
        }
      }
      throw new Error("Maintenance analysis is unavailable.");
    }
    const parsed: unknown = await response.json();
    const result = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as {
      contractVersion?: unknown; state?: unknown; findings?: unknown };
    // A provider-backed analysis always calls a provider: missing or malformed usage is incomplete, not free.
    const reported = provider ? readUsageEnvelope(result as Record<string, unknown>, { scopeId: request.requestId,
      allowed: ["MAINTENANCE_ANALYSIS"], fallback: "MAINTENANCE_ANALYSIS", providerCallRequired: true }) : [];
    const usageEvents = reported.length > 1 ? reported.slice(0, 1).map((event) => ({ ...event, usageComplete: false })) : reported;
    if (result.contractVersion !== body.contractVersion || result.state !== "succeeded" || !Array.isArray(result.findings)
      || result.findings.length < 1 || result.findings.length > 4) {
      throw new AnalysisRejectedError(usageEvents);
    }
    return {
      contractVersion: 1,
      state: "succeeded",
      findings: result.findings.map((item) => {
        const finding = item as { versionId?: unknown; summary?: unknown; textHash?: unknown; quote?: unknown };
        if (typeof finding?.versionId !== "string" || typeof finding.summary !== "string") {
          throw new AnalysisRejectedError(usageEvents);
        }
        if (sources) {
          const source = sources.find((entry) => entry.versionId === finding.versionId);
          if (!source || source.textHash !== finding.textHash || typeof finding.quote !== "string"
            || !finding.quote.trim() || [...finding.quote].length > 240 || !source.text.includes(finding.quote)) {
            throw new AnalysisRejectedError(usageEvents);
          }
          return { versionId: finding.versionId, summary: finding.summary, quote: finding.quote };
        }
        return { versionId: finding.versionId, summary: finding.summary };
      }),
      usageEvents,
    };
  };
  adapter.sourceTextLimit = sourceLimit;
  return adapter;
}

/** Controlled stand-in for the versioned Arden-AI maintenance contract. It does not call a provider. */
export const controlledAnalysisAdapter: AnalysisAdapter = async (request) => ({
  contractVersion: 1,
  state: "succeeded",
  usageEvents: [],
  findings: request.versionIds.slice(0, 4).map((versionId) => ({
    versionId,
    summary: "The selected version was compared with the reported evidence.",
  })),
});

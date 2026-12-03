import { parseCandidateRetrievalResponse, parseRetrievalResponse, type Evidence,
  type RetrievalRequest, type RetrievalResponse } from "./governed-contracts.js";

export type PassageRerankRequest = {
  contractVersion: 2;
  requestId: string;
  query: string;
  passages: Array<{ id: string; text: string }>;
  timeoutMs: number;
};

export interface RerankTransport {
  retrieve(request: RetrievalRequest, signal?: AbortSignal): Promise<unknown>;
  retrieveCandidates?(request: RetrievalRequest, signal?: AbortSignal): Promise<unknown>;
  rerankPassages?(request: PassageRerankRequest, signal?: AbortSignal): Promise<unknown>;
}

export type JevRerankConfig = { organizationIds: ReadonlySet<string> | "all"; timeoutMs: number };
export type RerankObserver = (outcome: "SCORED" | "FAILED", attempt: number) => void;
type CandidateResult = RetrievalResponse & { candidates?: Evidence[] };

export function readJevRerankConfig(env: NodeJS.ProcessEnv): JevRerankConfig | undefined {
  const scope = env.ARDEN_AI_JEV_RERANK_ORGANIZATION_IDS?.trim() ?? "";
  if (!scope) return undefined;
  const allOrganizations = scope === "*";
  if (allOrganizations && env.ARDEN_PUBLIC_WEB_ORIGIN?.replace(/\/$/, "") !== "https://staging.ardenai.tech") {
    throw new Error("Jev reranking for all organizations is limited to Arden staging");
  }
  const organizationIds = new Set(allOrganizations ? [] : scope.split(",").map((id) => id.trim().toLowerCase()).filter(Boolean));
  if (!allOrganizations && !organizationIds.size) return undefined;
  for (const id of organizationIds) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("ARDEN_AI_JEV_RERANK_ORGANIZATION_IDS must be a comma-separated list of UUIDs");
    }
  }
  const timeoutMs = Number(env.ARDEN_AI_JEV_RERANK_TIMEOUT_MS?.trim() || "1500");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 10_000) {
    throw new Error("ARDEN_AI_JEV_RERANK_TIMEOUT_MS must be an integer between 100 and 10000");
  }
  return { organizationIds: allOrganizations ? "all" : organizationIds, timeoutMs };
}

export async function retrieveForJev(ai: RerankTransport, request: RetrievalRequest,
  config?: JevRerankConfig, signal?: AbortSignal): Promise<CandidateResult> {
  signal?.throwIfAborted();
  const allowed = config?.organizationIds === "all" || config?.organizationIds.has(request.organizationId.toLowerCase());
  if (allowed && ai.retrieveCandidates && ai.rerankPassages) {
    return parseCandidateRetrievalResponse(await ai.retrieveCandidates(request, signal), request);
  }
  const result = await (signal ? ai.retrieve(request, signal) : ai.retrieve(request));
  return parseRetrievalResponse(result, request.requestId, request.purpose);
}

function parseScores(value: unknown, request: PassageRerankRequest): Map<string, number> {
  if (!value || typeof value !== "object" || !("contractVersion" in value) || value.contractVersion !== 2
    || !("requestId" in value) || value.requestId !== request.requestId || !("scores" in value)
    || !value.scores || typeof value.scores !== "object" || Array.isArray(value.scores)
    || Object.keys(value.scores).length !== request.passages.length) throw new Error("INVALID_RERANK_RESPONSE");
  const scores = new Map<string, number>();
  for (const { id } of request.passages) {
    const score: unknown = (value.scores as Record<string, unknown>)[id];
    if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
      throw new Error("INVALID_RERANK_SCORE");
    }
    scores.set(id, score);
  }
  return scores;
}

export async function rankWithJev(ai: RerankTransport, retrieval: CandidateResult, query: string,
  config: JevRerankConfig | undefined, verify: (candidates: Evidence[]) => Promise<unknown>,
  signal?: AbortSignal, observe?: RerankObserver): Promise<Evidence[]> {
  signal?.throwIfAborted();
  const candidates = retrieval.candidates;
  if (!config || !candidates || candidates.length < 2 || !ai.rerankPassages) return retrieval.evidence;
  const request: PassageRerankRequest = {
    contractVersion: 2, requestId: retrieval.requestId, query, timeoutMs: config.timeoutMs,
    passages: candidates.map((chunk, index) => ({ id: "p" + String(index + 1).padStart(2, "0"), text: chunk.content })),
  };
  let scores: Map<string, number>;
  for (const attempt of [1, 2]) {
    signal?.throwIfAborted();
    await verify(candidates);
    signal?.throwIfAborted();
    try {
      scores = parseScores(await ai.rerankPassages(request, signal), request);
    } catch {
      signal?.throwIfAborted();
      observe?.("FAILED", attempt);
      continue;
    }
    signal?.throwIfAborted();
    observe?.("SCORED", attempt);
    const ranked = candidates
      .map((chunk, index) => ({ chunk, score: scores.get(request.passages[index]!.id)! }))
      .sort((a, b) => b.score - a.score);
    let length = 0;
    const evidence: Evidence[] = [];
    for (const { chunk } of ranked) {
      if (evidence.length === 8) break;
      if (length + chunk.content.length > 64_000) continue;
      evidence.push(chunk);
      length += chunk.content.length;
    }
    return evidence;
  }
  return retrieval.evidence;
}

import { readUsageEnvelope, type ProviderUsageEvent } from "../answers/usage-contracts.js";

export type SimilarityCaseInput = {
  caseId: string;
  documentId: string;
  title: string;
  description: string;
  anchorPage: number | null;
  anchorPassage: string | null;
};

export type SimilarityMatchRequest = {
  requestId: string;
  sourceCase: SimilarityCaseInput;
  candidates: SimilarityCaseInput[];
};

export type SimilaritySuggestionResult = {
  caseId: string;
  score: number;
  reason: string;
};

export type SimilarityMatchResponse = {
  suggestions: SimilaritySuggestionResult[];
  usageEvents: ProviderUsageEvent[];
};

export type SimilarityAdapter = (request: SimilarityMatchRequest) => Promise<SimilarityMatchResponse>;

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (const word of words) {
    const chars = [...word];
    if (chars.length >= 3) {
      tokens.add(word);
    }
    // Support scripts without spaces (e.g., CJK) via 2-codepoint shingles when non-ASCII letters are present.
    if (/[^\x00-\x7f]/u.test(word) && chars.length >= 2) {
      if (chars.length === 2) tokens.add(word);
      for (let i = 0; i < chars.length - 1; i += 1) {
        tokens.add(`${chars[i]}${chars[i + 1]}`);
      }
    }
  }
  return tokens;
}

/** Deterministic Core-local similarity score (0..1) used without AI and as fallback when AI is unavailable. */
export function scoreDeterministicSimilarity(
  source: SimilarityCaseInput,
  candidate: SimilarityCaseInput,
): { score: number; reason: string } | null {
  const srcTokens = tokenize(`${source.title} ${source.description} ${source.anchorPassage ?? ""}`);
  const candTokens = tokenize(`${candidate.title} ${candidate.description} ${candidate.anchorPassage ?? ""}`);
  if (srcTokens.size === 0 || candTokens.size === 0) return null;
  let overlap = 0;
  for (const token of srcTokens) {
    if (candTokens.has(token)) overlap += 1;
  }
  const union = srcTokens.size + candTokens.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  const sameDoc = source.documentId === candidate.documentId;
  let bonus = sameDoc ? 0.15 : 0;
  const samePage = sameDoc && source.anchorPage !== null && candidate.anchorPage !== null && source.anchorPage === candidate.anchorPage;
  const samePassage = sameDoc && Boolean(source.anchorPassage?.trim()) && Boolean(candidate.anchorPassage?.trim())
    && source.anchorPassage!.trim().length >= 8
    && source.anchorPassage!.trim().toLowerCase() === candidate.anchorPassage!.trim().toLowerCase();
  if (samePage) bonus += 0.2;
  if (samePassage) bonus += 0.35;
  const score = Math.min(1, Number((jaccard * 0.85 + bonus).toFixed(3)));
  const threshold = sameDoc ? 0.35 : 0.32;
  if (score < threshold || overlap < (samePassage ? 1 : 2)) return null;
  const reason = samePassage
    ? "Same document and matching quoted passage."
    : samePage
      ? `Same document, page ${source.anchorPage}, with overlapping issue details.`
      : sameDoc
        ? "Same document with overlapping issue wording."
        : "Overlapping issue wording across documents.";
  return { score, reason };
}

/** Posts bounded reviewer-authorized similarity candidates to Arden-AI `/v1/maintenance-similarities`. */
export function httpSimilarityAdapter(baseUrl: string, serviceToken: string): SimilarityAdapter {
  return async (request) => {
    const candidates = request.candidates.slice(0, 25);
    if (candidates.length === 0) return { suggestions: [], usageEvents: [] };
    const allowed = new Set(candidates.map((item) => item.caseId.toLowerCase()));
    const truncate = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);
    const pack = (item: SimilarityCaseInput) => ({
      caseId: item.caseId,
      documentId: item.documentId,
      title: truncate(item.title.trim() || "Untitled document", 240),
      description: truncate(item.description.trim() || "Reported issue", 1_000),
      anchorPage: item.anchorPage,
      anchorPassage: item.anchorPassage?.trim() ? truncate(item.anchorPassage.trim(), 500) : null,
    });
    const response = await fetch(new URL("/v1/maintenance-similarities", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${serviceToken}` },
      body: JSON.stringify({
        contractVersion: 1,
        requestId: request.requestId,
        sourceCase: pack(request.sourceCase),
        candidates: candidates.map(pack),
      }),
      signal: AbortSignal.timeout(22_000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("Maintenance similarity matching is unavailable.");
    const parsed: unknown = await response.json();
    const body = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as {
      contractVersion?: unknown; suggestions?: unknown;
    };
    const usageEvents = readUsageEnvelope(body as Record<string, unknown>, {
      scopeId: request.requestId,
      allowed: ["MAINTENANCE_SIMILARITY"],
      fallback: "MAINTENANCE_SIMILARITY",
      providerCallRequired: true,
    });
    if (body.contractVersion !== 1 || !Array.isArray(body.suggestions)) {
      return { suggestions: [], usageEvents };
    }
    const seen = new Set<string>();
    const suggestions: SimilaritySuggestionResult[] = [];
    for (const raw of body.suggestions) {
      const item = raw as { caseId?: unknown; score?: unknown; reason?: unknown };
      if (typeof item?.caseId !== "string" || typeof item.score !== "number"
        || !Number.isFinite(item.score) || item.score < 0 || item.score > 1
        || typeof item.reason !== "string" || !item.reason.trim()) continue;
      const id = item.caseId.toLowerCase();
      if (!allowed.has(id) || seen.has(id)) continue;
      seen.add(id);
      suggestions.push({ caseId: id, score: Number(item.score.toFixed(3)), reason: item.reason.trim().slice(0, 240) });
      if (suggestions.length >= 10) break;
    }
    return { suggestions, usageEvents };
  };
}

import type { ServerResponse } from "node:http";
import type { ReaderSourceRequest, ReaderSourceResponse } from "../reader-ai/contracts.js";
import type { ReaderCitationRequest } from "../reader-ai/citation-routes.js";
import { parseGenerationResponse, parseGenerationV3Response, parseRetrievalResponse, type GenerationRequest,
  type GenerationResponse, type GenerationV3Request, type GenerationV3Response, type RetrievalRequest,
  type RetrievalResponse } from "./governed-contracts.js";

import type { PassageRerankRequest } from "./jev-rerank.js";
import type { QuestionRouteInput, QuestionRouter } from "./question-routing.js";

const maxResponseBytes = 2 * 1024 * 1024;
const generationV3TimeoutMs = 120_000;

/** Cancel downstream AI work when the caller closes the response early. */
export function watchRequestDisconnect(response: ServerResponse) {
  const controller = new AbortController();
  const closed = () => {
    if (!response.writableEnded) controller.abort();
  };
  response.once("close", closed);
  if (response.destroyed) closed();
  return { signal: controller.signal, dispose: () => response.removeListener("close", closed) };
}

/** Governed answering v2/v3 only (decision 0021 / ADR 0036): there is no one-call v1 answer fallback. */
export interface AskArdenClient extends QuestionRouter {
  retrieve(request: RetrievalRequest, signal?: AbortSignal): Promise<RetrievalResponse>;
  retrieveCandidates?(request: RetrievalRequest, signal?: AbortSignal): Promise<unknown>;
  rerankPassages?(request: PassageRerankRequest, signal?: AbortSignal): Promise<unknown>;
  generate(request: GenerationRequest, signal?: AbortSignal): Promise<GenerationResponse>;
  generateV3?(request: GenerationV3Request, signal?: AbortSignal): Promise<GenerationV3Response>;
  writing?(request: unknown, signal?: AbortSignal): Promise<unknown>;
  reviewSubmission?(request: unknown): Promise<unknown>;
  summarizeDraft?(request: unknown): Promise<unknown>;
  resolveReaderCitation?(request: ReaderCitationRequest, signal?: AbortSignal): Promise<unknown>;
}

export class ArdenAiAnswerError extends Error {
  constructor(readonly code: string, readonly usageEnvelope?: Record<string, unknown>) { super(code); }
}

export class HttpAskArdenClient implements AskArdenClient {
  private readonly endpoint: URL;

  constructor(baseUrl: string, private readonly serviceToken: string, private readonly timeoutMs = 90_000) {
    const parsed = new URL(baseUrl);
    if (!(parsed.protocol === "http:" || parsed.protocol === "https:") || parsed.username || parsed.password
      || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) {
      throw new Error("ARDEN_AI_URL must be an HTTP(S) origin without credentials or a path");
    }
    if (!serviceToken) throw new Error("ARDEN_AI_SERVICE_TOKEN is required");
    this.endpoint = new URL(parsed.origin);
  }

  async routeQuestion(request: QuestionRouteInput): Promise<unknown> {
    try {
      return await this.post("/v2/question-routing", { contractVersion: 2, ...request }, 20 * 1024, 7_000);
    } catch (error) {
      if (error instanceof ArdenAiAnswerError && error.code === "AI_SERVICE_HTTP_404") return null;
      throw error;
    }
  }

  async retrieve(request: RetrievalRequest, signal?: AbortSignal): Promise<RetrievalResponse> {
    return parseRetrievalResponse(await this.post("/v2/retrievals", request, maxResponseBytes,
      request.purpose === "READER_QUESTION" ? 75_000 : this.timeoutMs, signal), request.requestId, request.purpose);
  }

  retrieveCandidates(request: RetrievalRequest, signal?: AbortSignal): Promise<unknown> {
    return this.post("/v2/retrieval-candidates", request, maxResponseBytes,
      request.purpose === "READER_QUESTION" ? 75_000 : this.timeoutMs, signal);
  }

  rerankPassages(request: PassageRerankRequest, signal?: AbortSignal): Promise<unknown> {
    return this.post("/v2/passage-reranks", request, 8 * 1024, request.timeoutMs, signal);
  }

  async prepareReaderSource(request: ReaderSourceRequest): Promise<unknown> {
    return this.post("/v1/reader-sources", request, 8 * 1024 * 1024);
  }

  async resolveReaderCitation(request: ReaderCitationRequest, signal?: AbortSignal): Promise<unknown> {
    return this.post("/v1/reader-citation-anchors", request, 256 * 1024, 8_000, signal);
  }

  async summarizeReaderSource(source: ReaderSourceResponse): Promise<unknown> {
    return this.post("/v1/reader-summaries", source, maxResponseBytes, 200_000);
  }

  async generate(request: GenerationRequest, signal?: AbortSignal): Promise<GenerationResponse> {
    return parseGenerationResponse(await this.post("/v2/generations", request, maxResponseBytes,
      request.purpose === "READER_QUESTION" ? 125_000 : this.timeoutMs, signal), request);
  }

  async generateV3(request: GenerationV3Request, signal?: AbortSignal): Promise<GenerationV3Response> {
    return parseGenerationV3Response(
      await this.post("/v3/generations", request, maxResponseBytes, generationV3TimeoutMs, signal),
      request,
    );
  }

  async writing(request: unknown, signal?: AbortSignal): Promise<unknown> {
    const wholeNote = typeof request === "object" && request !== null && "action" in request
      && request.action === "REWRITE_NOTE";
    return this.post("/v1/writing-actions", request, wholeNote ? 512 * 1024 : 64 * 1024,
      wholeNote ? 125_000 : 65_000, signal);
  }

  async reviewSubmission(request: unknown): Promise<unknown> {
    return this.post("/v1/submission-reviews", request, 64 * 1024, 65_000);
  }

  async summarizeDraft(request: unknown): Promise<unknown> {
    return this.post("/v1/draft-summaries", request, 64 * 1024, 45_000);
  }

  private async post(path: string, payload: unknown, responseLimit = maxResponseBytes, timeoutMs = this.timeoutMs,
    signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const transportSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(new URL(path, this.endpoint), { method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.serviceToken}` },
        body: JSON.stringify(payload), signal: transportSignal });
    } catch (error) {
      signal?.throwIfAborted();
      throw new ArdenAiAnswerError(path === "/v1/reader-summaries" && error instanceof Error && error.name === "TimeoutError"
        ? "AI_SUMMARY_TIMEOUT" : "AI_SERVICE_UNAVAILABLE");
    }
    if (!response.ok) {
      if (path === "/v1/reader-summaries" && response.status === 502) {
        const code = await summaryFailureCode(response);
        if (code) throw new ArdenAiAnswerError(`AI_SUMMARY_${code}`);
      }
      if (path === "/v1/draft-summaries" && response.status === 502) {
        const usageEnvelope = await readBoundedUsageEnvelope(response);
        throw new ArdenAiAnswerError("AI_SERVICE_HTTP_502", usageEnvelope ?? undefined);
      }
      await response.body?.cancel().catch(() => undefined);
      throw new ArdenAiAnswerError(`AI_SERVICE_HTTP_${response.status}`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ArdenAiAnswerError("AI_ANSWER_EMPTY");
    let bytes = 0;
    const parts: Uint8Array[] = [];
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > responseLimit) throw new ArdenAiAnswerError("AI_ANSWER_TOO_LARGE");
        parts.push(part.value);
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown; }
    catch { throw new ArdenAiAnswerError("AI_ANSWER_INVALID_JSON"); }
  }
}

/** Read only a tiny, closed error-code envelope. Never surface provider messages. */
async function summaryFailureCode(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength; if (size > 4_096) return null;
      parts.push(part.value);
    }
    const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (typeof value !== "object" || value === null || !("detail" in value)
      || typeof value.detail !== "object" || value.detail === null || !("code" in value.detail)) return null;
    const code = value.detail.code;
    return typeof code === "string" && ["TIMEOUT", "PROVIDER_BUSY", "PROVIDER_AUTH", "INVALID_OUTPUT", "UNAVAILABLE"].includes(code) ? code : null;
  } catch { return null; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

async function readBoundedUsageEnvelope(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength; if (size > 16_384) return null;
      parts.push(part.value);
    }
    const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (typeof value === "object" && value !== null && !Array.isArray(value)
      && "usageContractVersion" in value && "usageEvents" in value) {
      return value as Record<string, unknown>;
    }
    return null;
  } catch { return null; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

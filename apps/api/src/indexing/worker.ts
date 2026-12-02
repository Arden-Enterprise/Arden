import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { ArdenAiRequestError, type IndexGenerationClient } from "./ai-client.js";
import { buildIndexGenerationRequest, IndexContractError, IndexGenerationSupersededError,
  IndexOrganizationUnavailableError } from "./contracts.js";
import type { IndexGenerationStore } from "./store.js";

export type IndexingWorkerLogger = {
  info(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
};

export class IndexingWorker {
  constructor(
    private readonly workerId: string,
    private readonly leaseSeconds: number,
    private readonly store: IndexGenerationStore,
    private readonly storage: PrivateContentStorage,
    private readonly ai: IndexGenerationClient,
    private readonly logger: IndexingWorkerLogger,
  ) {}

  async runOnce(): Promise<boolean> {
    const job = await this.store.claim(this.workerId, this.leaseSeconds);
    if (!job) return false;
    try {
      const snapshot = job.mimeType === "text/plain"
        ? await this.storage.read(job.sourceUri, job.snapshotContentHash)
        : job.mimeType === "application/pdf"
          ? await this.storage.readPdf(job.sourceUri, job.snapshotContentHash)
          : (() => { throw new WorkerFailure("UNSUPPORTED_SNAPSHOT_MIME_TYPE", false); })();
      const request = buildIndexGenerationRequest(job, snapshot);
      const manifest = await this.ai.index(request, job);
      // Usage is telemetry: a failed write is logged and never blocks index activation.
      await this.store.recordUsage(job, this.workerId, manifest.usageEvents).catch((error: unknown) => {
        this.logger.error({ jobId: job.jobId, generationId: job.generationId, errorCode: "INDEX_USAGE_NOT_RECORDED",
          errorType: error instanceof Error ? error.name : "Unknown" }, "Knowledge index usage was not recorded");
      });
      const publishedVersionId = await this.store.complete(job, this.workerId, manifest);
      this.logger.info({ jobId: job.jobId, generationId: job.generationId, publishedVersionId },
        "Knowledge index generation activated");
    } catch (error) {
      const failure = classifyFailure(error);
      const status = await this.store.fail(job, this.workerId, failure.code, failure.retryable);
      this.logger.error({ jobId: job.jobId, generationId: job.generationId, errorCode: failure.code,
        retryable: failure.retryable, status }, "Knowledge index generation failed");
    }
    return true;
  }
}

class WorkerFailure extends Error {
  constructor(readonly code: string, readonly retryable: boolean) { super(code); }
}

function classifyFailure(error: unknown): WorkerFailure {
  if (error instanceof WorkerFailure) return error;
  if (error instanceof ArdenAiRequestError) return new WorkerFailure(error.code, error.retryable);
  if (error instanceof IndexContractError) return new WorkerFailure(error.code, false);
  if (error instanceof IndexGenerationSupersededError) return new WorkerFailure(error.code, false);
  // Migration 0110 returns this job to the queue without consuming an attempt.
  if (error instanceof IndexOrganizationUnavailableError) return new WorkerFailure(error.code, true);
  if (error instanceof Error && error.message === "Private content integrity check failed") {
    return new WorkerFailure("SNAPSHOT_INTEGRITY_FAILURE", false);
  }
  return new WorkerFailure("INDEXING_UNEXPECTED_FAILURE", true);
}

export function indexWorkerLeaseSeconds(value: string | undefined): number {
  const seconds = Number(value ?? 300);
  if (!Number.isInteger(seconds) || seconds < 180 || seconds > 600) {
    throw new Error("ARDEN_INDEX_LEASE_SECONDS must be an integer from 180 to 600");
  }
  return seconds;
}

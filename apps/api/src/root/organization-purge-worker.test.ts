import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeletionLedgerEntry } from "./organization-deletion-ledger.js";
import { OrganizationAiPurgeClient } from "./organization-purge-worker.js";

const requestBody = JSON.parse(readFileSync(new URL("./fixtures/organization-purge-v1.json", import.meta.url), "utf8"));
const entry: DeletionLedgerEntry = { organizationId: requestBody.organizationId, operationId: requestBody.operationId,
  rootId: "7d20df9e-d8d8-4176-a6fe-5db0a641d47c", requestedAt: "2026-11-01T00:00:00Z", deleteAfter: "2026-12-01T00:00:00Z" };

afterEach(() => vi.unstubAllGlobals());

describe("organization AI purge contract", () => {
  it("requires an authenticated acknowledgement bound to the environment, org and operation", async () => {
    const client = new OrganizationAiPurgeClient("http://127.0.0.1:9876", "synthetic-token", "test");
    const transport = vi.fn<typeof fetch>();
    transport.mockResolvedValueOnce(Response.json({ ...requestBody, result: "FENCED_AND_EMPTY" }));
    transport.mockResolvedValueOnce(Response.json({ ...requestBody, operationId: entry.rootId, result: "FENCED_AND_EMPTY" }));
    transport.mockResolvedValueOnce(Response.json({ ...requestBody, environment: "production" }));
    vi.stubGlobal("fetch", transport);

    await expect(client.erase(entry)).resolves.toBeUndefined();
    expect(transport).toHaveBeenCalledWith(new URL("http://127.0.0.1:9876/v1/organization-purge"),
      expect.objectContaining({ method: "POST", body: JSON.stringify(requestBody),
        headers: expect.objectContaining({ Authorization: "Bearer synthetic-token" }) }));
    await expect(client.erase(entry)).rejects.toThrow(/does not match/);
    await expect(client.check()).rejects.toThrow(/contract mismatch/);
  });
});

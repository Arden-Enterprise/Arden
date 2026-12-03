import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { httpSimilarityAdapter, scoreDeterministicSimilarity, type SimilarityCaseInput } from "./similarity.js";

describe("maintenance similarity matching (T-21)", () => {
  it("scores deterministic same-document and cross-document similarity accurately", () => {
    const source: SimilarityCaseInput = {
      caseId: "11111111-1111-4111-8111-111111111111",
      documentId: "33333333-3333-4333-8333-333333333333",
      title: "IT Support Guide",
      description: "VPN reset step 3 references the retired token portal.",
      anchorPage: 3,
      anchorPassage: "Open the legacy token portal.",
    };
    const samePassage = scoreDeterministicSimilarity(source, {
      ...source,
      caseId: "22222222-2222-4222-8222-222222222222",
      description: "Broken token portal link on step 3.",
    });
    expect(samePassage).not.toBeNull();
    expect(samePassage!.score).toBeGreaterThanOrEqual(0.7);
    expect(samePassage!.reason).toContain("matching quoted passage");

    const crossDoc = scoreDeterministicSimilarity(source, {
      caseId: "22222222-2222-4222-8222-222222222223",
      documentId: "44444444-4444-4444-8444-444444444444",
      title: "Remote Access VPN Guide",
      description: "VPN reset references the retired token portal.",
      anchorPage: null,
      anchorPassage: null,
    });
    expect(crossDoc).not.toBeNull();
    expect(crossDoc!.reason).toContain("across documents");

    const unrelated = scoreDeterministicSimilarity(source, {
      caseId: "22222222-2222-4222-8222-222222222224",
      documentId: "55555555-5555-4555-8555-555555555555",
      title: "Travel Reimbursement Policy",
      description: "Hotel meal allowance needs updated currency caps.",
      anchorPage: null,
      anchorPassage: null,
    });
    expect(unrelated).toBeNull();

    // Unicode-only report text (e.g. CJK without ASCII tokens) still produces deterministic similarity matches.
    const unicodeSource: SimilarityCaseInput = {
      caseId: "22222222-2222-4222-8222-222222222225",
      documentId: "66666666-6666-4666-8666-666666666666",
      title: "操作指南",
      description: "第三步中的令牌门户链接已经失效。",
      anchorPage: 3,
      anchorPassage: "请打开旧版令牌门户。",
    };
    const unicodeMatch = scoreDeterministicSimilarity(unicodeSource, {
      ...unicodeSource,
      caseId: "22222222-2222-4222-8222-222222222226",
      description: "令牌门户地址需要更新。",
    });
    expect(unicodeMatch).not.toBeNull();
    expect(unicodeMatch!.reason).toContain("matching quoted passage");
  });

  it("posts /v1/maintenance-similarities matching the parity fixture, drops unknown IDs, and parses usageEvents", async () => {
    const fixture = JSON.parse(
      readFileSync(new URL("./fixtures/maintenance-similarity-v1.json", import.meta.url), "utf8"),
    ) as {
      request: {
        contractVersion: 1; requestId: string;
        sourceCase: SimilarityCaseInput; candidates: SimilarityCaseInput[];
      };
      response: {
        contractVersion: 1;
        suggestions: Array<{ caseId: string; score: number; reason: string }>;
        usageContractVersion: 1; usageEvents: unknown[];
      };
    };
    const network = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      ...fixture.response,
      suggestions: [
        ...fixture.response.suggestions,
        { caseId: "77777777-7777-4777-8777-777777777777", score: 0.99, reason: "Unauthorized ID not in candidates" },
      ],
    }));
    try {
      const adapter = httpSimilarityAdapter("http://127.0.0.1:8096", "local-token");
      const result = await adapter({
        requestId: fixture.request.requestId,
        sourceCase: fixture.request.sourceCase,
        candidates: fixture.request.candidates,
      });
      const [url, options] = network.mock.calls[0]!;
      expect(String(url)).toBe("http://127.0.0.1:8096/v1/maintenance-similarities");
      expect(JSON.parse(String(options?.body))).toEqual(fixture.request);
      expect(result.suggestions).toEqual(fixture.response.suggestions);
      expect(result.usageEvents).toEqual(fixture.response.usageEvents);
    } finally {
      network.mockRestore();
    }
  });
});

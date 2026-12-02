import { afterEach, describe, expect, it } from "vitest";
import { scopedOrganizationPath, setOrganizationApiScope } from "../src/shared/api-client";

describe("organization API scope", () => {
  afterEach(() => setOrganizationApiScope("member"));
  it("sends organization paths through Root's route group only in Root scope", () => {
    const path = "/api/v1/organizations/11111111-1111-4111-8111-111111111111/administration";
    expect(scopedOrganizationPath(path)).toBe(path);
    setOrganizationApiScope("root");
    expect(scopedOrganizationPath(path)).toBe("/api/v1/root/organizations/11111111-1111-4111-8111-111111111111/administration");
    expect(scopedOrganizationPath("/api/v1/system/overview")).toBe("/api/v1/system/overview");
    expect(scopedOrganizationPath("/api/v1/organizations")).toBe("/api/v1/organizations");
  });
});

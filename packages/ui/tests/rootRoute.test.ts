import { describe, expect, it } from "vitest";
// @vitest-environment jsdom
import { isRootPath, parseRootPath, rememberRootReturnPath, rootPath, takeRootReturnPath } from "../src/root-workspace/rootRoute";

const org = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("Root workspace addresses (G15)", () => {
  it("parses every Root screen from its address", () => {
    expect(parseRootPath("/root")).toEqual({ view: "organizations" });
    expect(parseRootPath("/root/")).toEqual({ view: "organizations" });
    expect(parseRootPath("/root/reports")).toEqual({ view: "reports" });
    expect(parseRootPath("/root/health")).toEqual({ view: "health" });
    expect(parseRootPath(`/root/organizations/${org}/reviews`)).toEqual({ view: "reviews", organizationId: org });
    expect(parseRootPath(`/root/organizations/${org}/contribute/mine`))
      .toEqual({ view: "contribute", organizationId: org, tab: "mine" });
    expect(parseRootPath(`/root/organizations/${org}`)).toEqual({ view: "administration", organizationId: org });
  });

  it("refuses unknown screens and malformed organization ids", () => {
    expect(parseRootPath("/root/unknown")).toBeNull();
    expect(parseRootPath(`/root/organizations/${org}/graph`)).toBeNull();
    expect(parseRootPath("/root/organizations/not-a-uuid/library")).toBeNull();
    expect(parseRootPath(`/root/organizations/${org}/contribute/other`)).toBeNull();
    expect(parseRootPath("/rooted")).toBeNull();
    expect(isRootPath("/root/reports")).toBe(true);
    expect(isRootPath("/system")).toBe(false);
  });

  it("writes the address back so reload and Back/Forward keep the screen", () => {
    for (const path of ["/root", "/root/reports", "/root/health", `/root/organizations/${org}/library`,
      `/root/organizations/${org}/contribute`, `/root/organizations/${org}/contribute/mine`,
      `/root/organizations/${org}/administration`]) {
      expect(rootPath(parseRootPath(path)!)).toBe(path);
    }
  });

  it("returns Root to the screen it was using after signing in again (G13)", () => {
    rememberRootReturnPath(`/root/organizations/${org}/reviews`);
    expect(takeRootReturnPath()).toBe(`/root/organizations/${org}/reviews`);
    expect(takeRootReturnPath()).toBe("/root");
    rememberRootReturnPath("/system/sign-in");
    expect(takeRootReturnPath()).toBe("/root");
  });
});

import { describe, expect, it } from "vitest";
import { parseRootRecoveryArguments, RootRecoveryError, validateRootRecovery } from "./recovery.js";

describe("Root recovery command input (decision 0041)", () => {
  it("takes the email and name as flags and never the password", () => {
    expect(parseRootRecoveryArguments(["--email", "root@example.org", "--full-name", "Root Person"]))
      .toEqual({ email: "root@example.org", fullName: "Root Person" });
    for (const args of [[], ["--email", "root@example.org"], ["--email", "a@b.c", "--email", "d@e.f", "--full-name", "R"],
      ["--email", "a@b.c", "--full-name", "R", "--password", "x"], ["--full-name"]]) {
      expect(() => parseRootRecoveryArguments(args)).toThrow(RootRecoveryError);
    }
  });

  it("normalizes like First-Time Setup and refuses weak or malformed input", () => {
    expect(validateRootRecovery({ email: " Root@Example.ORG ", fullName: " Root ", password: "Recovered!Pass1" }))
      .toEqual({ email: "root@example.org", fullName: "Root", password: "Recovered!Pass1" });
    for (const input of [{ email: "not-an-email", fullName: "Root", password: "Recovered!Pass1" },
      { email: "root@example.org", fullName: "  ", password: "Recovered!Pass1" },
      { email: "root@example.org", fullName: "Root", password: "short" },
      { email: "root@example.org", fullName: "Root", password: `A!1${"a".repeat(120)}` }]) {
      expect(() => validateRootRecovery(input)).toThrow(RootRecoveryError);
    }
  });
});

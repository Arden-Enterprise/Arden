// @vitest-environment jsdom
import { createElement, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { emptyKnowledgeMetadata, type KnowledgeMetadata } from "@arden/domain";
import { KnowledgeMetadataFields, effectiveVersion, minimumVersion, parseVersionTenths } from "../src/knowledge/KnowledgeMetadataFields";
import type { TargetReaders } from "../src/shared/api-client";

afterEach(cleanup);

describe("draft version stepper", () => {
  it("starts at 1.0 and steps 0.1 above the highest published label", () => {
    expect(minimumVersion([])).toBe("1.0");
    expect(minimumVersion(["1.0", "1.4", null])).toBe("1.5");
    expect(minimumVersion(["1.9"])).toBe("2.0");
    expect(minimumVersion(["v2", "legacy label"])).toBe("2.1");
    expect(parseVersionTenths("1.25")).toBeNull();
    expect(effectiveVersion("", "1.0")).toBe("1.0");
    expect(effectiveVersion("1.3", "1.5")).toBe("1.5");
    expect(effectiveVersion("2.4", "1.5")).toBe("2.4");
  });

  it("changes the version only with the buttons and never below the minimum", () => {
    function Harness() {
      const [value, setValue] = useState<KnowledgeMetadata>(emptyKnowledgeMetadata());
      return createElement(KnowledgeMetadataFields, { value, readers: null, departments: [], busy: false, isUpdate: true,
        platform: "web", organizationId: "org", onChange: setValue, onReaders: () => undefined,
        versionFloor: "1.9", publishedVersion: "1.8" });
    }
    render(createElement(Harness));
    const version = screen.getByRole("group", { name: "Version *" });
    expect(version.querySelector("input")).toBeNull();
    expect(version.querySelector("output")?.textContent).toBe("1.9");
    expect(screen.getByText("Current published version: 1.8")).toBeTruthy();
    const decrease = screen.getByRole("button", { name: "Decrease version" }) as HTMLButtonElement;
    expect(decrease.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Increase version" }));
    expect(version.querySelector("output")?.textContent).toBe("2.0");
    expect(decrease.disabled).toBe(false);
    fireEvent.click(decrease);
    expect(version.querySelector("output")?.textContent).toBe("1.9");
  });

  it("uses the author's department for Department readers without a department choice", () => {
    const readers: TargetReaders[] = [];
    function Harness() {
      const [value, setValue] = useState<TargetReaders | null>(null);
      return createElement(KnowledgeMetadataFields, { value: emptyKnowledgeMetadata(), readers: value, busy: false, isUpdate: false,
        departments: [{ id: "eng", name: "Engineering" }, { id: "hr", name: "HR" }], platform: "web", organizationId: "org",
        onChange: () => undefined, onReaders: (next) => { readers.push(next); setValue(next); },
        readerDepartment: { id: "eng", name: "Engineering" } });
    }
    render(createElement(Harness));
    fireEvent.change(screen.getByRole("combobox", { name: "Read access" }), { target: { value: "DEPARTMENT" } });
    expect(readers.at(-1)).toEqual({ mode: "DEPARTMENT", departmentId: "eng", memberIds: [] });
    expect(screen.queryByRole("combobox", { name: "Reader department" })).toBeNull();
    expect(screen.getByText("Engineering", { selector: "strong" })).toBeTruthy();
  });

  it("offers only future expiration dates and flags a past one", () => {
    const today = new Date().toLocaleDateString("en-CA");
    function Harness() {
      const [value, setValue] = useState<KnowledgeMetadata>({ ...emptyKnowledgeMetadata(), expirationDate: "2020-01-01" });
      return createElement(KnowledgeMetadataFields, { value, readers: null, departments: [], busy: false, isUpdate: false,
        platform: "web", organizationId: "org", onChange: setValue, onReaders: () => undefined });
    }
    render(createElement(Harness));
    const input = screen.getByLabelText(/^Expiration Date/) as HTMLInputElement;
    expect(input.min > today).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("Choose an expiration date after today.");
    fireEvent.change(input, { target: { value: input.min } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

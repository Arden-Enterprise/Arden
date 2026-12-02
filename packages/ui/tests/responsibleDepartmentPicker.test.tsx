// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResponsibleDepartmentPicker } from "../src/knowledge/ResponsibleDepartmentPicker";
import { ownerPrimaryDepartment } from "../src/knowledge/readerSelection";

const departments = [{ id: "eng", name: "Engineering" }, { id: "sec", name: "Security" }];

afterEach(cleanup);

describe("Responsible department for Root (RW-AC6, G5)", () => {
  it("lists every active department with member counts and reports the choice", () => {
    const onChange = vi.fn();
    render(createElement(ResponsibleDepartmentPicker, { departments, value: null, memberCounts: { eng: 48, sec: 1 },
      onChange, onOpenAdministration: vi.fn() }));
    const select = screen.getByLabelText("Responsible department *") as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(
      ["Choose a department", "Engineering · 48 members", "Security · 1 member"]);
    fireEvent.change(select, { target: { value: "sec" } });
    expect(onChange).toHaveBeenCalledWith("sec");
    expect(screen.getByText(/Root has no department of its own/)).toBeTruthy();
    expect(screen.getByText("You can decide your own submission under Reviews, or a reviewer with a matching grant decides it.")).toBeTruthy();
  });

  it("sends Root to Administration when the organization has no departments", () => {
    const onOpenAdministration = vi.fn();
    render(createElement(ResponsibleDepartmentPicker, { departments: [], value: null, onChange: vi.fn(), onOpenAdministration }));
    expect(screen.getByText(/has no departments yet/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Go to Administration" }));
    expect(onOpenAdministration).toHaveBeenCalled();
  });

  it("keeps Root's chosen department instead of deriving one from a primary department", () => {
    expect(ownerPrimaryDepartment({ primaryDepartmentId: null }, true)).toBeUndefined();
    expect(ownerPrimaryDepartment({ primaryDepartmentId: null }, false)).toBeNull();
    expect(ownerPrimaryDepartment({ primaryDepartmentId: "eng" }, false)).toBe("eng");
    expect(ownerPrimaryDepartment(undefined, false)).toBeUndefined();
  });
});

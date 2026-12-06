// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RewriteSelectionTools } from "../src/knowledge/RewriteSelectionTools";
import * as api from "../src/shared/writing-action-api";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("requests only the selected text, waits for Apply, and blocks stale results", async () => {
  const result = vi.spyOn(api, "runRewrite").mockResolvedValue({
    status: "CHANGED", text: "Send the agenda.", sourceQuote: "",
  });
  const props = { platform: "web" as const, organizationId: "org-1", text: "Please send out the agenda.",
    stale: false, replacement: null, onReplacement: vi.fn(), onApply: vi.fn(() => true), onCancel: vi.fn() };
  const view = render(<RewriteSelectionTools {...props} />);
  const instruction = screen.getByRole("textbox", { name: "Rewrite selection" });
  expect(document.activeElement).toBe(instruction);
  expect(result).not.toHaveBeenCalled();
  fireEvent.change(instruction, { target: { value: "Make it concise." } });
  fireEvent.click(screen.getByRole("button", { name: "Preview rewrite" }));
  await vi.waitFor(() => expect(props.onReplacement).toHaveBeenCalledWith("Send the agenda."));
  expect(result).toHaveBeenCalledWith("web", "org-1", props.text, "Make it concise.", expect.any(AbortSignal));
  expect(props.onApply).not.toHaveBeenCalled();
  view.rerender(<RewriteSelectionTools {...props} replacement="Send the agenda." />);
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(props.onApply).toHaveBeenCalledWith("Send the agenda.");
  view.rerender(<RewriteSelectionTools {...props} replacement="Send the agenda." stale />);
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("The document changed");
});

it("discards a response after leaving the rewrite", async () => {
  let finish: (result: api.WritingResult) => void = () => {};
  const run = vi.spyOn(api, "runRewrite").mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const onReplacement = vi.fn();
  const view = render(<RewriteSelectionTools platform="web" organizationId="org-1" text="Original."
    stale={false} replacement={null} onReplacement={onReplacement} onApply={() => true} onCancel={() => {}} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Rewrite selection" }), { target: { value: "Clarify." } });
  fireEvent.click(screen.getByRole("button", { name: "Preview rewrite" }));
  view.unmount();
  expect(run.mock.calls[0]?.[4].aborted).toBe(true);
  finish({ status: "CHANGED", text: "Late suggestion.", sourceQuote: "" });
  await Promise.resolve();
  expect(onReplacement).not.toHaveBeenCalledWith("Late suggestion.");
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipLayer } from "../src/shared/TooltipLayer";

afterEach(cleanup);

describe("TooltipLayer", () => {
  it("shows a Tippy description on focus and dismisses it with Escape", async () => {
    render(<><TooltipLayer /><button data-tooltip="Copy answer">Copy</button></>);
    const button = screen.getByRole("button", { name: "Copy" });
    button.focus();
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toBe("Copy answer");
    expect(button.getAttribute("aria-describedby")).toBe(tooltip.parentElement?.id);

    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it("updates active content and removes tooltips when their anchor unmounts", async () => {
    const view = render(<><TooltipLayer /><button data-tooltip="Initial details">Details</button></>);
    fireEvent.pointerOver(screen.getByRole("button", { name: "Details" }));
    await screen.findByText("Initial details");
    view.rerender(<><TooltipLayer /><button data-tooltip="Updated details">Details</button></>);
    await screen.findByText("Updated details");
    view.rerender(<><TooltipLayer /></>);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});

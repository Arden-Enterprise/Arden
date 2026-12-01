// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SurfaceAction } from "@arden/domain";
import type { RootOrganization } from "../src/shared/api-client";

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock("../src/ask-arden/AskArdenPage", async () => {
  const { SurfaceActionButton } = await import("../src/ask-arden/surface/ActionBar");
  const { createElement: h } = await import("react");
  return { AskArdenPage: (props: Record<string, unknown>) => {
    seen.props = props;
    const actions: SurfaceAction[] = [
      { kind: "graph_action", label: "Focus in Graph", intent: { type: "focus_nodes", documentIds: ["d"] } } as unknown as SurfaceAction,
      { kind: "prompt_chip", label: "Ask a follow-up", prompt: "More?" } as unknown as SurfaceAction,
    ];
    return h("div", null, actions.map((action, index) => h(SurfaceActionButton, { key: index, action, onPrefillPrompt: () => undefined })));
  } };
});

const { RootAskPage } = await import("../src/root-workspace/RootAskPage");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 0, unreadNoticeCount: 0,
  iamAdminCount: 1 };

afterEach(() => { cleanup(); seen.props = null; });

describe("Root Ask Arden (RW-AC7, B5)", () => {
  it("answers from the whole organization and says citations do not notify authors", () => {
    render(createElement(RootAskPage, { platform: "web", organization, onOpenDocument: vi.fn() }));
    expect(screen.getByText(/Answering from every current publication in NorthStar Corp/)).toBeTruthy();
    expect(screen.getByText("Requests audited · authors aren’t notified when cited")).toBeTruthy();
    expect(screen.getByText(/Opening a source’s full text notifies another author once per document per UTC day/)).toBeTruthy();
    expect(seen.props).toMatchObject({ organizationId: organization.id, active: true });
  });

  it("hides Graph and workflow hand-offs the Root workspace cannot serve", () => {
    render(createElement(RootAskPage, { platform: "web", organization, onOpenDocument: vi.fn() }));
    expect(screen.queryByRole("button", { name: /Focus in Graph/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Ask a follow-up/ })).toBeTruthy();
  });

  it("opens a cited document in the Root reader", () => {
    const onOpenDocument = vi.fn();
    render(createElement(RootAskPage, { platform: "web", organization, onOpenDocument }));
    (seen.props!.onOpenCitation as (citation: { versionId: string }) => void)({ versionId: "v1" });
    expect(onOpenDocument).toHaveBeenCalledWith("v1");
  });
});

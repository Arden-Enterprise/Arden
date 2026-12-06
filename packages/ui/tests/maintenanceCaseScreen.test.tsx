// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MaintenanceCaseScreen } from "../src/maintenance/MaintenanceCaseScreen";
import type { MaintenanceCase } from "../src/maintenance/maintenance-client";
import * as maintenance from "../src/maintenance/maintenance-client";
import { ApiError } from "../src/shared/api-client";

vi.mock("../src/knowledge/PdfReader", () => ({
  PdfReader: ({ title, base64 }: { title: string; base64: string }) => <div data-testid="mock-pdf-reader" data-title={title} data-base64={base64}>PDF viewer</div>,
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const item: MaintenanceCase = {
  kind: "assigned",
  caseId: "case-1",
  reporterStatus: "In Progress",
  title: "IT Support Guide",
  description: "Step 3 is wrong.",
  canDecide: true,
  canReassign: false,
};

function chooseAction(label: string) {
  if (!screen.queryByRole("button", { name: label })) fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("maintenance case screen", () => {
  it("sends a selected passage to the explicit audience and opens the audit separately", async () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      hasReporter: true, publishedVersionId: versionId, revision: 2 };
    const write = vi.spyOn(maintenance, "postCaseDiscussion").mockResolvedValue(activeCase);
    const read = vi.spyOn(maintenance, "listCaseActivity").mockImplementation(async (_platform, _org, _case, feed) => ({
      items: feed === "audit" ? [{ sequence: 1, occurredAt: "2026-12-05T00:00:00Z", message: "Review claimed.", actor: "Reviewer" }] : [],
      nextCursor: null,
    }));
    render(<MaintenanceCaseScreen item={activeCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} original={{ unavailable: false, label: "1.0", versionId, text: "Check the old step." }}
      onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    const source = screen.getByText("Check the old step.");
    const range = document.createRange();
    range.selectNodeContents(source);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.pointerUp(source);
    fireEvent.click(screen.getByRole("button", { name: "Comment on selection" }));
    expect(document.querySelector("mark.maintenance-citation-mark")?.textContent).toBe("Check the old step.");
    expect(screen.getByRole("button", { name: "Reviewer notes" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Visible to the assigned reviewer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reporter chat" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Is this the step you meant?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to reporter" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith("web", "org", item.caseId, {
      expectedRevision: 2, audience: "REPORTER", message: "Is this the step you meant?",
      anchor: { versionId, passage: "Check the old step." },
    }, expect.any(String)));
    fireEvent.click(screen.getByRole("button", { name: "Audit history" }));
    expect(await screen.findByText("Review claimed.")).toBeTruthy();
    expect(read).toHaveBeenCalledWith("web", "org", item.caseId, "audit", undefined, undefined);
    window.getSelection()?.removeAllRanges();
  });

  it("shows the named recipient and uses message ownership for the two sides", async () => {
    const activeCase = { ...item, kind: "reporter" as const, activityAvailable: true as const, discussionAvailable: true as const, revision: 2 };
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ nextCursor: null,
      recipient: { role: "Assigned reviewer", displayName: "Sam Patel", assigned: true },
      items: [
        { sequence: 2, occurredAt: "2026-12-05T00:00:00Z", author: "Reviewer", audience: "REPORTER", mine: false, message: "Which page?" },
        { sequence: 3, occurredAt: "2026-12-05T00:01:00Z", author: "Reporter", audience: "REPORTER", mine: true, message: "Page seven." },
      ] });
    render(<MaintenanceCaseScreen item={activeCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()}
      onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    expect(await screen.findByText("To Sam Patel")).toBeTruthy();
    expect(screen.getByText("Which page?").closest("li")?.dataset.mine).toBe("false");
    expect(screen.getByText("Page seven.").closest("li")?.dataset.mine).toBe("true");
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reviewer notes" })).toBeNull();
  });

  it("selects a side comment and highlights its saved passage across source line breaks", async () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const anchor = { versionId, passage: "Travel must be authorized." };
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      publishedVersionId: versionId, revision: 2 };
    const read = vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ nextCursor: null, items: [{
      sequence: 3, occurredAt: "2026-12-05T00:00:00Z", author: "Reviewer", audience: "REVIEWER", mine: true,
      message: "Name the person who approves the request.", anchor,
    }] });
    const source = { unavailable: false as const, label: "1.0", versionId, text: "Policy\n\nTravel must be\n authorized." };
    const open = vi.fn();
    const actions = { onBack: vi.fn(), onClaim: vi.fn(), onResolve: vi.fn(), onReassign: vi.fn(), onMoreHistory: vi.fn(), onRetry: vi.fn() };
    const view = (original: typeof source & { focusQuote?: string; focusId?: number }) => <MaintenanceCaseScreen
      item={activeCase} platform="web" organizationId="org" history={null} loading={false} error="" busy={false}
      original={original} onOpenDiscussionAnchor={open} {...actions} />;
    const rendered = render(view(source));
    const jump = await screen.findByRole("button", { name: "Jump to passage" });
    fireEvent.click(jump);
    expect(open).toHaveBeenCalledWith(anchor);
    expect(jump.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Name the person who approves the request.").closest("article")?.dataset.active).toBe("true");
    rendered.rerender(view({ ...source, focusQuote: anchor.passage, focusId: 1 }));
    expect(document.querySelector("mark.maintenance-citation-mark")?.textContent).toBe("Travel must be\n authorized.");

    fireEvent.click(screen.getByRole("button", { name: "Audit history" }));
    await waitFor(() => expect(read).toHaveBeenCalledWith("web", "org", item.caseId, "audit", undefined, undefined));
    fireEvent.click(screen.getByRole("button", { name: "View review notes" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Case activity");
    expect((await screen.findByRole("button", { name: "Jump to passage" })).getAttribute("aria-pressed")).toBe("true");
  });

  it("labels reviewer-started cases as Maintenance review with Review notes instead of Discussion", async () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const internalCase: MaintenanceCase = {
      ...item,
      activityAvailable: true,
      discussionAvailable: true,
      hasReporter: false,
      publishedVersionId: versionId,
      revision: 2,
    };
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({
      nextCursor: null,
      items: [{
        sequence: 2, occurredAt: "2026-12-05T00:00:00Z", author: "Reviewer", audience: "REVIEWER", mine: true,
        message: "Double-check section 2 against the updated handbook.",
      }],
    });
    render(<MaintenanceCaseScreen item={internalCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} onOpenReported={vi.fn()}
      onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);

    expect(screen.getByText("Maintenance review")).toBeTruthy();
    expect(screen.queryByText("Reader report")).toBeNull();
    expect(screen.getByRole("button", { name: "Review notes" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Discussion" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reporter chat" })).toBeNull();
    expect(screen.getByRole("button", { name: "View review notes" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View discussion" })).toBeNull();
    const note = await screen.findByRole("article", { name: "Your review note" });
    expect(note.closest(".maintenance-chat")?.getAttribute("data-channel")).toBe("REVIEWER");
  });

  it("keeps Reader report and Discussion labels on reader-reported cases and avoids a nested rail scrollbar", async () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const readerCase: MaintenanceCase = {
      ...item,
      activityAvailable: true,
      discussionAvailable: true,
      hasReporter: true,
      publishedVersionId: versionId,
      revision: 2,
    };
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({
      nextCursor: null,
      recipient: { role: "Reporter", displayName: "Synthetic Reporter", assigned: true },
      items: [],
    });
    render(<MaintenanceCaseScreen item={readerCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} onOpenReported={vi.fn()}
      onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);

    expect(screen.getByText("Reader report")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discussion" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "View discussion" })).toBeTruthy();
    expect(await screen.findByText("To Synthetic Reporter")).toBeTruthy();
    expect(document.querySelector(".maintenance-chat")?.getAttribute("data-channel")).toBe("REPORTER");

    const css = readFileSync(resolve(process.cwd(), "src/styles/maintenance.css"), "utf8");
    expect(css).not.toMatch(/\.case-aside:has\(\.maintenance-activity\)\s*\{[^}]*overflow-y:\s*auto/);
    expect(css).not.toMatch(/\.case-aside\s*\{[^}]*position:\s*sticky/);
  });

  it("keeps the reporter explanation and reviewer rationale as separate labeled notes", () => {
    render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.getByRole("heading", { name: "IT Support Guide" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    chooseAction("Close without changes");
    expect(screen.getByLabelText("Reporter explanation").getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByLabelText("Reviewer rationale").getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByRole("button", { name: "No change needed" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Add both notes before recording no change.")).toBeTruthy();
    expect(screen.getByText("Visible to the reporter.")).toBeTruthy();
  });

  it("offers eligible reviewers by name and keeps reassignment closed until one is chosen", () => {
    render(<MaintenanceCaseScreen item={{ ...item, canDecide: false, canReassign: true }} history={{ items: [], nextCursor: null }}
      loading={false} error="" busy={false} reviewers={[{ membershipId: "member-next", displayName: "Synthetic Next" }]}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.queryByRole("combobox", { name: "Reviewer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reassign reviewer" }));
    const picker = screen.getByRole("combobox", { name: "Reviewer" });
    expect(picker.querySelector("option[value='member-next']")?.textContent).toBe("Synthetic Next");
    expect(screen.getByRole("button", { name: "Reassign" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByText("Membership ID of a reviewer who did not write the document.")).toBeNull();
  });

  it("clears a reviewer question after it is accepted and keeps it when sending fails", async () => {
    const sent: string[] = [];
    const view = render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onAsk={async (message) => { sent.push(message); if (message === "Again") throw new Error("stale"); }}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    chooseAction("Ask reporter");
    fireEvent.change(screen.getByRole("textbox", { name: "Question for the reporter" }), { target: { value: "Which page?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(sent).toEqual(["Which page?"]);
    expect(await screen.findByLabelText("Question for the reporter")).toHaveProperty("value", "");
    fireEvent.change(screen.getByLabelText("Question for the reporter"), { target: { value: "Again" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(sent).toEqual(["Which page?", "Again"]);
    expect(view.getByLabelText("Question for the reporter")).toHaveProperty("value", "Again");
  });

  it("shows one review action at a time and keeps typed notes when switching actions", () => {
    render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()}
      onAsk={vi.fn()} onHandoffToOwnerDepartment={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Request a correction" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close without changes" })).toBeNull();
    chooseAction("Ask reporter");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Selected case action" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Question for the reporter" }), { target: { value: "Which page?" } });

    fireEvent.click(screen.getByRole("button", { name: "Request a correction" }));
    expect(screen.getByRole("textbox", { name: "What needs to change?" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Question for the reporter" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Reviewer rationale" })).toBeNull();

    chooseAction("Ask reporter");
    expect(screen.getByRole("textbox", { name: "Question for the reporter" })).toHaveProperty("value", "Which page?");
    fireEvent.click(screen.getByRole("button", { name: "Close action" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More actions" }));
  });

  it.each([
    { status: "PENDING_REVIEW", publicationState: "NONE", message: "Replacement in review" },
    { status: "APPROVED", publicationState: "PREPARING", message: "Waiting for the update to go live" },
  ])("shows $message for a linked replacement and keeps a new correction request in More actions", ({ status, publicationState, message }) => {
    render(<MaintenanceCaseScreen item={{ ...item, publicationLinkSubmissionId: "request-1" }}
      publicationRequests={[{ submissionId: "request-1", title: item.title!, requestType: "CONTENT", status,
        publicationState, versionLabel: "2.0", submittedAt: "2026-12-05T00:00:00Z" }]}
      history={null} loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()}
      onReassign={vi.fn()} onHandoffToOwnerDepartment={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.getByText(message).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("button", { name: "Request a correction" })).toBeNull();
    chooseAction("Request a correction");
    expect(screen.getByRole("textbox", { name: "What needs to change?" })).toBeTruthy();
  });

  it("lets the reporter send a reply", async () => {
    const sent: string[] = [];
    render(<MaintenanceCaseScreen item={{ ...item, kind: "reporter", canDecide: false }} history={{ items: [], nextCursor: null }}
      loading={false} error="" busy={false}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onAsk={async (message) => { sent.push(message); }}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Page 4." } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    expect(sent).toEqual(["Page 4."]);
    expect(await screen.findByLabelText("Reply")).toHaveProperty("value", "");
  });

  it("opens a related case without treating the link as this case's outcome", () => {
    const opened: string[] = [];
    render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      relatedCases={[{ caseId: "44444444-4444-4444-8444-444444444444", reporterStatus: "Resolved", title: "IT Support Guide" }]}
      onOpenRelated={(caseId) => opened.push(caseId)}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Open IT Support Guide, Resolved" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Related cases" }));
    fireEvent.click(screen.getByRole("button", { name: "Open IT Support Guide, Resolved" }));
    expect(opened).toEqual(["44444444-4444-4444-8444-444444444444"]);
    expect(screen.getByText("Step 3 is wrong.")).toBeTruthy();
  });

  it("collapses audit history for reviewers and keeps its events and pagination", () => {
    const onMoreHistory = vi.fn();
    render(<MaintenanceCaseScreen item={item} history={{
      items: [{ sequence: 1, eventType: "SUBMITTED", message: "Report submitted.", occurredAt: "2026-11-19T00:00:00Z" }],
      nextCursor: "1",
    }} loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()}
      onReassign={vi.fn()} onRetry={vi.fn()} onMoreHistory={onMoreHistory} />);
    const toggle = screen.getByRole("button", { name: "Audit history" });
    const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(panel?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("button", { name: "Load more history" })).toBeNull();
    fireEvent.click(toggle);
    expect(panel?.hasAttribute("inert")).toBe(false);
    expect(screen.getByText("Report submitted.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more history" }));
    expect(onMoreHistory).toHaveBeenCalledOnce();
    fireEvent.click(toggle);
    expect(panel?.hasAttribute("inert")).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more history" })).toBeNull();
  });

  it("offers confirmation only for linked, applicable proof and rechecks it before recording", () => {
    const onConfirmPublication = vi.fn();
    const caseFor = (publicationProof: MaintenanceCase["publicationProof"], publicationLinkVersionId: string | null = null) =>
      <MaintenanceCaseScreen item={{ ...item, publicationProof, publicationLinkVersionId, publicationReady: publicationLinkVersionId !== null }}
        history={{ items: [], nextCursor: null }}
        loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()}
        onReassign={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} onConfirmPublication={onConfirmPublication}
        onLinkPublication={vi.fn()} />;
    const view = render(caseFor({ state: "rejected", outcome: null, publishedVersionId: "v3" }));
    expect(screen.queryByRole("button", { name: "Confirm resolution" })).toBeNull();
    chooseAction("Link a replacement or withdrawal");
    expect(screen.getByText("The latest publication request was rejected. It can't close this case.")).toBeTruthy();
    view.rerender(caseFor({ state: "upcoming", outcome: null, publishedVersionId: "v4" }));
    expect(screen.queryByRole("button", { name: "Confirm resolution" })).toBeNull();
    expect(screen.getByText(/not in effect yet/)).toBeTruthy();
    const applicable = { state: "applicable", outcome: "UPDATED", publishedVersionId: "v4" } as const;
    view.rerender(caseFor(applicable));
    expect(screen.queryByRole("button", { name: "Confirm resolution" })).toBeNull();
    expect(screen.getByRole("button", { name: "Link the published update" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use the published update" })).toBeTruthy();
    view.rerender(caseFor(applicable, "v4"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm resolution" }));
    fireEvent.change(screen.getByLabelText("Reporter explanation"), { target: { value: "Fixed in version 4." } });
    fireEvent.change(screen.getByLabelText("Reviewer rationale"), { target: { value: "Checked version 4." } });
    expect(screen.queryByRole("button", { name: "Use the published update" })).toBeNull();

    view.rerender(caseFor(applicable));
    expect(screen.getByRole("button", { name: "Record published outcome" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Link the applicable publication, or an approved request that produced it/)).toBeTruthy();
    view.rerender(caseFor(applicable, "v4"));
    fireEvent.click(screen.getByRole("button", { name: "Record published outcome" }));
    expect(onConfirmPublication).toHaveBeenCalledWith("Fixed in version 4.", "Checked version 4.");
  });

  it("moves between exact version pairs and jumps to the current pair", () => {
    const moves: string[] = [];
    render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      comparison={{ unavailable: false, rows: [{ kind: "added", text: "Contact the service desk if the client stays offline." }] }}
      versionPair={{ earlierLabel: "Version 3", laterLabel: "Version 4", canPrevious: false, canNext: true, canCompareCurrent: true }}
      onVersionPair={(action) => moves.push(action)}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.getByText("Version 3 to Version 4")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous versions" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next versions" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare with current" }));
    expect(moves).toEqual(["next", "current"]);
    expect(screen.getByText("Contact the service desk if the client stays offline.").closest("li")?.textContent).toContain("+ Added");
  });

  it("shows a failed action inline and keeps the case and typed notes", () => {
    const props = { item, history: { items: [], nextCursor: null }, loading: false, error: "", busy: false,
      onBack: () => undefined, onClaim: () => undefined, onResolve: () => undefined, onReassign: () => undefined,
      onMoreHistory: () => undefined, onRetry: () => undefined };
    const view = render(<MaintenanceCaseScreen {...props} />);
    chooseAction("Close without changes");
    fireEvent.change(screen.getByLabelText("Reporter explanation"), { target: { value: "Step 3 now names the right menu." } });
    fireEvent.change(screen.getByLabelText("Reviewer rationale"), { target: { value: "Checked against the current screens." } });
    view.rerender(<MaintenanceCaseScreen {...props} actionError="This case changed while you were working." />);
    expect(screen.getByRole("alert").textContent).toContain("This case changed while you were working.");
    expect(screen.getByRole("heading", { name: "IT Support Guide" })).toBeTruthy();
    expect(screen.queryByText("That case is unavailable")).toBeNull();
    expect(screen.getByLabelText("Reporter explanation")).toHaveProperty("value", "Step 3 now names the right menu.");
    expect(screen.getByLabelText("Reviewer rationale")).toHaveProperty("value", "Checked against the current screens.");
  });

  it("renders a PDF viewer and Download PDF link when the opened original is a PDF", () => {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:maintenance-pdf");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const pdfBase64 = btoa("%PDF-1.4\n%%EOF\n");
    const view = render(<MaintenanceCaseScreen item={item} history={{ items: [], nextCursor: null }} loading={false} error="" busy={false}
      original={{ unavailable: false, label: "Version 140", mimeType: "application/pdf", pdfBase64 }}
      onOpenReported={() => undefined}
      onBack={() => undefined} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined}
      onMoreHistory={() => undefined} onRetry={() => undefined} />);
    expect(screen.queryByText("This original is unavailable.")).toBeNull();
    const reader = screen.getByTestId("mock-pdf-reader");
    expect(reader.getAttribute("data-base64")).toBe(pdfBase64);
    expect(reader.getAttribute("data-title")).toContain("IT Support Guide");
    const download = screen.getByRole("link", { name: "Download PDF" });
    expect(download.getAttribute("href")).toBe("blob:maintenance-pdf");
    expect(download.getAttribute("download")).toBe("IT Support Guide - Version 140.pdf");
    expect(createUrl).toHaveBeenCalledOnce();
    view.unmount();
    expect(revokeUrl).toHaveBeenCalledWith("blob:maintenance-pdf");
  });

  it("reuses the idempotency key and original revision when retrying an unchanged draft after a lost response", async () => {
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      hasReporter: true, revision: 2 };
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ items: [], nextCursor: null });
    const write = vi.spyOn(maintenance, "postCaseDiscussion")
      .mockRejectedValueOnce(new TypeError("network failed"))
      .mockResolvedValueOnce(activeCase);
    const props = { platform: "web" as const, organizationId: "org", history: null, loading: false, error: "", busy: false,
      onBack: vi.fn(), onClaim: vi.fn(), onResolve: vi.fn(), onReassign: vi.fn(), onMoreHistory: vi.fn(), onRetry: vi.fn() };
    const view = render(<MaintenanceCaseScreen {...props} item={activeCase} />);
    await screen.findByText("No messages yet.");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Checking the updated paragraph." } });
    fireEvent.click(screen.getByRole("button", { name: "Send to reporter" }));
    await screen.findByRole("alert");
    // Background refresh advances the case revision while the same draft awaits retry.
    view.rerender(<MaintenanceCaseScreen {...props} item={{ ...activeCase, revision: 3 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Send to reporter" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]![4]).toBe(write.mock.calls[0]![4]);
    expect(write.mock.calls[1]![3]).toEqual(write.mock.calls[0]![3]);
  });

  it("clears a stored idempotency key after a definitive 409 rejection so retry adopts the refreshed revision", async () => {
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      hasReporter: true, revision: 2 };
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ items: [], nextCursor: null });
    const write = vi.spyOn(maintenance, "postCaseDiscussion")
      .mockRejectedValueOnce(new ApiError(409, "STALE", "stale"))
      .mockResolvedValueOnce({ ...activeCase, revision: 3 });
    const props = { platform: "web" as const, organizationId: "org", history: null, loading: false, error: "", busy: false,
      onBack: vi.fn(), onClaim: vi.fn(), onResolve: vi.fn(), onReassign: vi.fn(), onMoreHistory: vi.fn(), onRetry: vi.fn() };
    const view = render(<MaintenanceCaseScreen {...props} item={activeCase} />);
    await screen.findByText("No messages yet.");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Needs another check." } });
    fireEvent.click(screen.getByRole("button", { name: "Send to reporter" }));
    await screen.findByRole("alert");
    view.rerender(<MaintenanceCaseScreen {...props} item={{ ...activeCase, revision: 3 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Send to reporter" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]![4]).not.toBe(write.mock.calls[0]![4]);
    expect(write.mock.calls[1]![3].expectedRevision).toBe(3);
  });

  it("keeps the reader's scrolled-up transcript window when a disjoint latest page arrives until Jump to latest", async () => {
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      hasReporter: true, revision: 2 };
    const initial = {
      items: [
        { sequence: 1, occurredAt: "2026-12-05T00:00:00Z", author: "Reporter", audience: "REPORTER" as const, mine: false, message: "First message" },
        { sequence: 2, occurredAt: "2026-12-05T00:01:00Z", author: "Reviewer", audience: "REPORTER" as const, mine: true, message: "Second message" },
      ],
      nextCursor: "older-cursor",
    };
    const disjoint = {
      items: [
        { sequence: 30, occurredAt: "2026-12-05T00:30:00Z", author: "Reporter", audience: "REPORTER" as const, mine: false, message: "Latest message thirty" },
        { sequence: 31, occurredAt: "2026-12-05T00:31:00Z", author: "Reporter", audience: "REPORTER" as const, mine: false, message: "Latest message thirty-one" },
      ],
      nextCursor: "gap-cursor",
    };
    vi.spyOn(maintenance, "listCaseActivity")
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(disjoint);
    render(<MaintenanceCaseScreen item={activeCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()}
      onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    await screen.findByText("First message");
    const log = screen.getByRole("log", { name: "Reporter conversation" });
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 0 });
    fireEvent.scroll(log);
    const jumpBefore = await screen.findByRole("button", { name: /Jump to latest/ });
    expect(jumpBefore).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    await waitFor(() => expect(maintenance.listCaseActivity).toHaveBeenCalledTimes(2));
    expect(screen.getByText("First message")).toBeTruthy();
    expect(screen.queryByText("Latest message thirty-one")).toBeNull();
    const jump = screen.getByRole("button", { name: /new message/i });
    fireEvent.click(jump);
    expect(await screen.findByText("Latest message thirty-one")).toBeTruthy();
    expect(screen.queryByText("First message")).toBeNull();
  });

  it("does not re-attach a consumed passage or steal focus when returning to Discussion via View discussion", async () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const activeCase = { ...item, activityAvailable: true as const, discussionAvailable: true as const,
      hasReporter: true, publishedVersionId: versionId, revision: 2 };
    vi.spyOn(maintenance, "postCaseDiscussion").mockResolvedValue(activeCase);
    vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ items: [], nextCursor: null });
    render(<MaintenanceCaseScreen item={activeCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} original={{ unavailable: false, label: "1.0", versionId, text: "Check the old step." }}
      onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()} onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    const source = screen.getByText("Check the old step.");
    const range = document.createRange();
    range.selectNodeContents(source);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.pointerUp(source);
    fireEvent.click(screen.getByRole("button", { name: "Comment on selection" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Review note" }), { target: { value: "Logged note." } });
    fireEvent.click(screen.getByRole("button", { name: "Post review note" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove selection" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Audit history" }));
    fireEvent.click(screen.getByRole("button", { name: "View discussion" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Case activity");
    expect(screen.queryByRole("button", { name: "Remove selection" })).toBeNull();
    window.getSelection()?.removeAllRanges();
  });

  it("does not poll or attach focus refresh listeners for resolved cases", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const resolvedCase = { ...item, reporterStatus: "Resolved" as const, activityAvailable: true as const,
      discussionAvailable: true as const, hasReporter: true, revision: 4 };
    const read = vi.spyOn(maintenance, "listCaseActivity").mockResolvedValue({ items: [], nextCursor: null });
    render(<MaintenanceCaseScreen item={resolvedCase} platform="web" organizationId="org" history={null}
      loading={false} error="" busy={false} onBack={vi.fn()} onClaim={vi.fn()} onResolve={vi.fn()} onReassign={vi.fn()}
      onMoreHistory={vi.fn()} onRetry={vi.fn()} />);
    await screen.findByText("No messages yet.");
    expect(setIntervalSpy.mock.calls.filter(([, delay]) => delay === 12_000)).toHaveLength(0);
    fireEvent(window, new Event("focus"));
    expect(read).toHaveBeenCalledTimes(1);
  });
});

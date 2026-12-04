// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import * as privateApi from "../src/shared/private-workspace-api";
import { AgentPanel } from "../src/app/AgentPanel";
import { AskArdenPage } from "../src/ask-arden/AskArdenPage";
import { installTestDialogs } from "./dialogTestSupport";

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

const answer: api.AskArdenAnswer = { status: "ANSWERED", answer: "Use bin B.", citations: [], conversationId: "chat", revision: 1 };
const panelProps = { platform: "web" as const, organizationId: "org", source: { kind: "company" } as const,
  onClose: () => undefined };
const ask = (panel: HTMLElement, text: string) => {
  fireEvent.change(within(panel).getByRole("textbox", { name: "Ask Arden" }), { target: { value: text } });
  fireEvent.click(within(panel).getByRole("button", { name: "Send message" }));
};

describe("agent panel", () => {
  it("opens a source in the panel's Sources view and keeps Open in document for the reader", async () => {
    const citation = { documentId: "doc-1", versionId: "ver-1", blockId: "b1", page: 3, excerpt: "Sort paper into bin B.",
      title: "Synthetic Waste Guide", version: "2.0", scope: "Company-wide", classification: "INTERNAL" as const };
    vi.spyOn(api, "askArden").mockResolvedValue({ ...answer, answer: "**Paper** goes into bin B.", citations: [citation] });
    const onOpenCitation = vi.fn();
    render(<AgentPanel open {...panelProps} onOpenCitation={onOpenCitation} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    ask(panel, "Where does paper go?");
    expect((await within(panel).findByText("Paper")).tagName).toBe("STRONG");
    fireEvent.click(within(panel).getByRole("button", { name: "View sources" }));
    expect(onOpenCitation).not.toHaveBeenCalled();
    const sources = within(panel).getByRole("complementary", { name: "Sources" });
    fireEvent.click(within(sources).getByRole("button", { name: "Open Synthetic Waste Guide at this passage" }));
    expect(onOpenCitation).toHaveBeenCalledWith(citation);
    fireEvent.click(within(sources).getByRole("button", { name: "Close sources" }));
    expect(within(panel).queryByRole("complementary", { name: "Sources" })).toBeNull();
  });

  it("answers through Ask Arden and keeps the conversation while closed", async () => {
    const send = vi.spyOn(api, "askArden").mockResolvedValue(answer);
    const view = render(<AgentPanel open {...panelProps} />);
    ask(screen.getByRole("complementary", { name: "Ask Arden" }), "Which bin?");
    expect(await screen.findByText("Use bin B.")).toBeTruthy();
    expect(send.mock.calls[0]).toMatchObject(["web", "org", "Which bin?", { }]);
    view.rerender(<AgentPanel open={false} {...panelProps} />);
    expect(view.container.querySelector("#arden-agent-panel")?.getAttribute("data-state")).toBe("closed");
    view.rerender(<AgentPanel open {...panelProps} />);
    expect(screen.getByText("Use bin B.")).toBeTruthy();
    expect(screen.getByText("Which bin?", { selector: "p" })).toBeTruthy();
  });

  it("asks before starting a new chat and clears the thread once confirmed", async () => {
    vi.spyOn(api, "askArden").mockResolvedValue(answer);
    render(<AgentPanel open {...panelProps} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    expect(within(panel).getByRole("button", { name: "New chat" }).hasAttribute("disabled")).toBe(true);
    ask(panel, "Which bin?");
    await screen.findByText("Use bin B.");
    fireEvent.click(within(panel).getByRole("button", { name: "New chat" }));
    const dialog = screen.getByRole("alertdialog", { name: "Start a new chat?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "New chat" }));
    expect(screen.queryByText("Use bin B.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Ask about your knowledge" })).toBeTruthy();
  });

  it("keeps the page and panel composers distinct", () => {
    render(<><AskArdenPage platform="web" organizationId="org" /><AgentPanel open {...panelProps} /></>);
    const prompts = screen.getAllByRole("textbox", { name: "Ask Arden" });
    expect(prompts).toHaveLength(2);
    expect(prompts[0].id).not.toBe(prompts[1].id);
  });

  it("explains that an organization is needed before asking", () => {
    render(<AgentPanel open {...panelProps} organizationId={null} />);
    expect(screen.getByText("Open an organization to ask Arden.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send message" }).hasAttribute("disabled")).toBe(true);
  });

  it("asks only the selected saved private note and shows its cited passage", async () => {
    const company = vi.spyOn(api, "askArden");
    const rate = vi.spyOn(api, "rateAiAnswer");
    const privateRate = vi.spyOn(privateApi, "ratePrivateAnswer").mockResolvedValue({ feedback: "GOOD" });
    const source = { kind: "private-note" as const, id: "note-a", version: 2, title: "Handover notes" };
    const send = vi.spyOn(privateApi, "askPrivateNote").mockResolvedValue({
      status: "ANSWERED", answer: "Return it on Friday.", feedbackToken: "fake-opaque-token", noteCoverage: "PARTIAL", citations: [{ documentId: source.id, versionId: "version-a",
        title: source.title, version: "Version 2", scope: "Private note", classification: "INTERNAL",
        excerpt: "Return the badge on Friday." }],
    });
    render(<AgentPanel open {...panelProps} source={source} />);
    expect(screen.getByText(source.title)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Ask Arden" })).toBeNull();
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    ask(panel, "When do I return the badge?");
    expect(await screen.findByText("Return it on Friday.")).toBeTruthy();
    expect(screen.getByText("Based on selected passages. Other parts of this note were not reviewed.")).toBeTruthy();
    expect(send).toHaveBeenCalledWith("web", "org", source.id, 2, "When do I return the badge?", expect.any(String));
    expect(company).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: "Good response" }));
    expect(await within(panel).findByText("Feedback saved.")).toBeTruthy();
    expect(privateRate).toHaveBeenCalledWith("web", "org", "fake-opaque-token", "GOOD");
    expect(rate).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: "View sources" }));
    expect(screen.getByText("Return the badge on Friday.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /at this passage/ })).toBeNull();
  });

  it("asks for clarification in the same private note session and preserves context on retry", async () => {
    const source = { kind: "private-note" as const, id: "note-a", version: 1, title: "Handover notes" };
    const send = vi.spyOn(privateApi, "askPrivateNote")
      .mockResolvedValueOnce({ status: "CLARIFICATION_REQUIRED", answer: "Which process?", citations: [] })
      .mockRejectedValueOnce(new api.ApiError(503, "Retry later"))
      .mockResolvedValue({ status: "ANSWERED", answer: "Return the badge.", citations: [] });
    const view = render(<AgentPanel open {...panelProps} source={source} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    ask(panel, "How do I do it?");
    await screen.findByText("Which process?");
    expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Good response" })).toBeNull();
    ask(panel, "Badge return.");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Return the badge.");
    expect(send.mock.calls[1][6]).toEqual({ question: "How do I do it?", clarification: "Which process?" });
    expect(send.mock.calls[2]).toEqual(send.mock.calls[1]);
    view.rerender(<AgentPanel open={false} {...panelProps} source={source} />);
    view.rerender(<AgentPanel open {...panelProps} source={source} />);
    ask(screen.getByRole("complementary", { name: "Ask Arden" }), "And the keys?");
    expect(send.mock.calls[3][6]).toBeUndefined();
  });

  it("keeps Company clarification in the current conversation without answer actions", async () => {
    const send = vi.spyOn(api, "askArden")
      .mockResolvedValueOnce({ ...answer, status: "CLARIFICATION_REQUIRED", answer: "Which policy?" })
      .mockResolvedValueOnce({ ...answer, revision: 2 });
    render(<AgentPanel open {...panelProps} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    ask(panel, "How to use?");
    await screen.findByText("Which policy?");
    expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
    ask(panel, "Travel policy.");
    await screen.findByText("Use bin B.");
    expect(send.mock.calls[1][3]).toMatchObject({ conversationId: "chat", expectedRevision: 1 });
  });

  it("ignores late replies after switching notes and clears the transcript after a save", async () => {
    let finish!: (value: api.AskArdenAnswer) => void;
    const send = vi.spyOn(privateApi, "askPrivateNote")
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ status: "ANSWERED", answer: "Second note answer.", citations: [] });
    const first = { kind: "private-note" as const, id: "note-a", version: 1, title: "First note" };
    const second = { kind: "private-note" as const, id: "note-b", version: 1, title: "Second note" };
    const view = render(<AgentPanel open {...panelProps} source={first} />);
    ask(screen.getByRole("complementary", { name: "Ask Arden" }), "First question?");
    view.rerender(<AgentPanel open {...panelProps} source={second} />);
    await act(async () => { finish(answer); });
    expect(screen.queryByText("Use bin B.")).toBeNull();
    expect(screen.queryByText("First question?")).toBeNull();
    ask(screen.getByRole("complementary", { name: "Ask Arden" }), "Second question?");
    expect(await screen.findByText("Second note answer.")).toBeTruthy();
    expect(send.mock.lastCall?.slice(2, 4)).toEqual([second.id, 1]);
    view.rerender(<AgentPanel open {...panelProps} source={{ ...second, version: 2 }} />);
    expect(screen.queryByText("Second note answer.")).toBeNull();
  });

  it("has no question composer or history dropdown in Private when no saved note is selected", () => {
    const company = vi.spyOn(api, "askArden");
    render(<AgentPanel open {...panelProps} source={{ kind: "private-empty", hint: "Open a saved note in Private to ask Arden." }} />);
    expect(screen.getByText("Open a saved note in Private to ask Arden.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Ask Arden" })).toBeNull();
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    expect(company).not.toHaveBeenCalled();
  });

  it("replaces Open Ask Arden with a History dropdown that searches and opens saved Company chats", async () => {
    const summaries: api.AiConversationSummary[] = [
      { id: "conv-mfa", title: "MFA policy discussion", revision: 2, updatedAt: new Date().toISOString() },
      { id: "conv-travel", title: "Travel reimbursement rules", revision: 1, updatedAt: "2026-10-01T09:00:00Z" },
    ];
    const savedChat: api.AiConversation = {
      ...summaries[0]!,
      turns: [
        { id: "turn-1", requestId: "req-1", sequence: 1, question: "Is MFA required?",
          answer: "Yes, MFA is mandatory.", status: "ANSWERED", citations: [] },
        { id: "turn-2", requestId: "req-2", sequence: 2, question: "Any exceptions?",
          answer: "This answer is no longer available.", status: "UNAVAILABLE", citations: [] },
      ],
    };
    const listSpy = vi.spyOn(api, "listAiConversations").mockResolvedValue(summaries);
    const loadSpy = vi.spyOn(api, "loadAiConversation").mockResolvedValue(savedChat);
    const askSpy = vi.spyOn(api, "askArden").mockResolvedValue({
      status: "ANSWERED", answer: "Hardware keys are supported.", citations: [], conversationId: "conv-mfa", revision: 3,
    });

    render(<AgentPanel open {...panelProps} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });

    expect(within(panel).queryByRole("button", { name: "Open Ask Arden" })).toBeNull();
    const trigger = within(panel).getByRole("button", { name: "History" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);
    expect(listSpy).toHaveBeenCalledWith("web", "org");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const popover = within(panel).getByRole("dialog", { name: "Chat history" });
    const search = within(popover).getByRole("searchbox", { name: "Search chat titles" });
    expect(document.activeElement).toBe(search);

    await within(popover).findByRole("button", { name: /^MFA policy discussion/ });
    expect(within(popover).getByRole("button", { name: /^Travel reimbursement rules/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: "mfa" } });
    expect(within(popover).queryByRole("button", { name: /^Travel reimbursement rules/ })).toBeNull();
    fireEvent.click(within(popover).getByRole("button", { name: /^MFA policy discussion/ }));

    expect(loadSpy).toHaveBeenCalledWith("web", "org", "conv-mfa");
    expect(await within(panel).findByText("Yes, MFA is mandatory.")).toBeTruthy();
    expect(within(panel).getByText("Unavailable", { exact: true })).toBeTruthy();
    expect(within(panel).getByText("MFA policy discussion")).toBeTruthy();
    expect(within(panel).queryByRole("dialog", { name: "Chat history" })).toBeNull();

    ask(panel, "Can I use a hardware key?");
    expect(await within(panel).findByText("Hardware keys are supported.")).toBeTruthy();
    expect(askSpy.mock.calls[0]).toMatchObject([
      "web", "org", "Can I use a hardware key?", { conversationId: "conv-mfa", expectedRevision: 2 },
    ]);
  });

  it("handles empty, retryable error, Escape, disabled, and panel-close states for the History dropdown", async () => {
    const listSpy = vi.spyOn(api, "listAiConversations")
      .mockRejectedValueOnce(new api.ApiError(503, "History is unavailable."))
      .mockResolvedValueOnce([]);

    const view = render(<AgentPanel open {...panelProps} organizationId={null} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    expect(within(panel).getByRole("button", { name: "History" }).hasAttribute("disabled")).toBe(true);

    view.rerender(<AgentPanel open {...panelProps} />);
    const trigger = within(panel).getByRole("button", { name: "History" });
    expect(trigger.hasAttribute("disabled")).toBe(false);

    fireEvent.click(trigger);
    const popover = within(panel).getByRole("dialog", { name: "Chat history" });
    expect((await within(popover).findByRole("alert")).textContent).toContain("History is unavailable.");
    fireEvent.click(within(popover).getByRole("button", { name: "Try again" }));
    expect(await within(popover).findByText("No chats yet.")).toBeTruthy();
    expect(listSpy).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(within(popover).getByRole("searchbox", { name: "Search chat titles" }), { key: "Escape" });
    expect(within(panel).queryByRole("dialog", { name: "Chat history" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(within(panel).getByRole("dialog", { name: "Chat history" })).toBeTruthy();
    view.rerender(<AgentPanel open={false} {...panelProps} />);
    view.rerender(<AgentPanel open {...panelProps} />);
    expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull();
  });

  it("cancels an in-flight history load when View sources opens so late responses cannot overwrite the thread", async () => {
    const citation = { documentId: "doc-1", versionId: "ver-1", blockId: "b1", page: 2, excerpt: "Keep receipts for 14 days.",
      title: "Expense Guide", version: "1.0", scope: "Company-wide", classification: "INTERNAL" as const };
    vi.spyOn(api, "askArden").mockResolvedValue({ ...answer, answer: "Submit receipts within 14 days.", citations: [citation] });
    vi.spyOn(api, "listAiConversations").mockResolvedValue([
      { id: "conv-old", title: "Old thread", revision: 1, updatedAt: new Date().toISOString() },
    ]);
    let resolveLoad!: (value: api.AiConversation) => void;
    vi.spyOn(api, "loadAiConversation").mockReturnValue(new Promise((resolve) => { resolveLoad = resolve; }));

    render(<AgentPanel open {...panelProps} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    ask(panel, "Receipt deadline?");
    expect(await within(panel).findByText("Submit receipts within 14 days.")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "History" }));
    fireEvent.click(await within(panel).findByRole("button", { name: /^Old thread/ }));
    // Trigger View sources via click without firing an outside mousedown (mirrors keyboard activation).
    fireEvent.click(within(panel).getByRole("button", { name: "View sources" }));
    expect(within(panel).queryByRole("dialog", { name: "Chat history" })).toBeNull();
    expect(within(panel).getByRole("complementary", { name: "Sources" })).toBeTruthy();

    await act(async () => {
      resolveLoad({
        id: "conv-old", title: "Old thread", revision: 1, updatedAt: new Date().toISOString(),
        turns: [{ id: "t-old", requestId: "r-old", sequence: 1, question: "Old?", answer: "Stale answer.", status: "ANSWERED", citations: [] }],
      });
    });
    expect(within(panel).queryByText("Stale answer.")).toBeNull();
    expect(within(panel).getByText("Submit receipts within 14 days.")).toBeTruthy();
    expect(within(panel).getByRole("complementary", { name: "Sources" })).toBeTruthy();
  });

  it("closes History when sending a question and keeps an in-flight answer alive across panel close", async () => {
    vi.spyOn(api, "listAiConversations").mockResolvedValue([
      { id: "conv-1", title: "Previous chat", revision: 1, updatedAt: new Date().toISOString() },
    ]);
    let resolveAnswer!: (value: api.AskArdenAnswer) => void;
    vi.spyOn(api, "askArden").mockReturnValue(new Promise((resolve) => { resolveAnswer = resolve; }));

    const view = render(<AgentPanel open {...panelProps} />);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    fireEvent.click(within(panel).getByRole("button", { name: "History" }));
    expect(within(panel).getByRole("dialog", { name: "Chat history" })).toBeTruthy();

    // Submit while History is open (e.g., user tabbed to composer and submitted via keyboard).
    ask(panel, "Which bin?");
    expect(within(panel).queryByRole("dialog", { name: "Chat history" })).toBeNull();

    // Closing and reopening the panel while waiting must not strand pending state.
    view.rerender(<AgentPanel open={false} {...panelProps} />);
    view.rerender(<AgentPanel open {...panelProps} />);
    await act(async () => { resolveAnswer(answer); });
    expect(await screen.findByText("Use bin B.")).toBeTruthy();
    expect(screen.queryByText("Working on your question…")).toBeNull();
  });

  it("defers Escape to an open aria-modal overlay instead of swallowing it behind the modal", () => {
    vi.spyOn(api, "listAiConversations").mockResolvedValue([]);
    render(<>
      <AgentPanel open {...panelProps} />
      <div role="dialog" aria-modal="true" aria-label="Notifications"><button type="button">Dismiss</button></div>
    </>);
    const panel = screen.getByRole("complementary", { name: "Ask Arden" });
    fireEvent.click(within(panel).getByRole("button", { name: "History" }));
    expect(within(panel).getByRole("dialog", { name: "Chat history" })).toBeTruthy();

    const modalButton = screen.getByRole("button", { name: "Dismiss" });
    modalButton.focus();
    fireEvent.keyDown(modalButton, { key: "Escape" });
    expect(within(panel).getByRole("dialog", { name: "Chat history" })).toBeTruthy();
    expect(document.activeElement).toBe(modalButton);
  });
});

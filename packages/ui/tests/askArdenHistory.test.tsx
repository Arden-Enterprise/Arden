// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { AskArdenPage } from "../src/ask-arden/AskArdenPage";
import { installTestDialogs } from "./dialogTestSupport";

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });
const summary = { id: "saved", title: "MFA discussion", revision: 1, updatedAt: "2026-11-13T00:00:00Z" };
const saved: api.AiConversation = { ...summary, turns: [{ id: "turn", requestId: "request", sequence: 1,
  question: "Is MFA required?", answer: "This answer is no longer available.", status: "UNAVAILABLE", citations: [] }] };
const prompt = () => screen.getByRole("textbox", { name: "Ask Arden" });
const send = (text: string) => { fireEvent.change(prompt(), { target: { value: text } }); fireEvent.click(screen.getByRole("button", { name: "Send message" })); };

describe("persisted Ask Arden history", () => {
  it("loads owner history, marks withheld answers and continues with the saved revision without a version selector", async () => {
    vi.spyOn(api, "listAiConversations").mockResolvedValue([summary]);
    vi.spyOn(api, "loadAiConversation").mockResolvedValue(saved);
    const ask = vi.spyOn(api, "askArden").mockResolvedValue({ status: "INSUFFICIENT_EVIDENCE", answer: "No guidance.", citations: [],
      conversationId: "saved", revision: 2, turnId: "turn2" });
    render(createElement(AskArdenPage, { platform: "web", organizationId: "org" }));
    fireEvent.click(screen.getByRole("button", { name: "History", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: /^MFA discussion/ }));
    expect(await screen.findByText("Unavailable", { exact: true })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Answer actions" })).toBeNull();
    expect(screen.queryByLabelText("Sources")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Knowledge version scope" })).toBeNull();
    send("What changes next?");
    await screen.findByText("No guidance.");
    expect(screen.queryByText("Not enough information")).toBeNull();
    expect(ask.mock.calls[0]).toMatchObject(["web", "org", "What changes next?", { conversationId: "saved", expectedRevision: 1 }]);
    expect(ask.mock.calls[0]![3]).not.toHaveProperty("versionScope");
  });

  it("restores a saved feedback selection when reopening a conversation", async () => {
    vi.spyOn(api, "listAiConversations").mockResolvedValue([summary]);
    vi.spyOn(api, "loadAiConversation").mockResolvedValue({ ...saved, turns: [{ ...saved.turns[0]!,
      status: "ANSWERED", answer: "Use MFA.", feedback: "BAD" }] });
    render(createElement(AskArdenPage, { platform: "web", organizationId: "org" }));
    fireEvent.click(screen.getByRole("button", { name: "History", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: /^MFA discussion/ }));
    expect((await screen.findByRole("button", { name: "Bad response" })).getAttribute("aria-pressed")).toBe("true");
  });

  it("preserves the request ID for a retry after an uncertain network result", async () => {
    const ask = vi.spyOn(api, "askArden").mockRejectedValueOnce(new api.ApiError(503, "Try again."))
      .mockResolvedValueOnce({ status: "ANSWERED", answer: "Saved answer.", citations: [], conversationId: "saved", revision: 1 });
    render(createElement(AskArdenPage, { platform: "web", organizationId: "org" }));
    send("MFA?");
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t get an answer.");
    expect(screen.queryByText("Not sent")).toBeNull();
    fireEvent.change(prompt(), { target: { value: "An unsent follow-up" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Saved answer.");
    expect(ask.mock.calls[0]![3]).toEqual(ask.mock.calls[1]![3]);
    expect(ask.mock.calls[1]![2]).toBe("MFA?");
    expect((prompt() as HTMLTextAreaElement).value).toBe("An unsent follow-up");
    expect(document.querySelectorAll(".ask-message.is-member")).toHaveLength(1);
  });

  it("ignores late history after switching organizations", async () => {
    let finish!: (items: api.AiConversationSummary[]) => void;
    vi.spyOn(api, "listAiConversations").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(createElement(AskArdenPage, { platform: "web", organizationId: "one" }));
    fireEvent.click(screen.getByRole("button", { name: "History", exact: true }));
    view.rerender(createElement(AskArdenPage, { platform: "web", organizationId: "two" }));
    await act(() => finish([summary]));
    expect(screen.queryByText("MFA discussion")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Knowledge version scope" })).toBeNull();
  });

  it("can close a failed history request without refreshing or losing the unsent prompt", async () => {
    vi.spyOn(api, "listAiConversations").mockRejectedValue(new api.ApiError(503, "History is unavailable."));
    render(createElement(AskArdenPage, { platform: "web", organizationId: "org" }));
    fireEvent.change(prompt(), { target: { value: "Unsent question" } });
    fireEvent.click(screen.getByRole("button", { name: "History", exact: true }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close history" }));
    expect((prompt() as HTMLTextAreaElement).value).toBe("Unsent question");
  });
});

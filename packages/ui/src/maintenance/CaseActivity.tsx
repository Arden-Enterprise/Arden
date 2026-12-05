import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { ApiError } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import type { Platform } from "../shared/types";
import {
  listCaseActivity, postCaseDiscussion, type CaseActivityItem, type CaseActivityPage, type DiscussionAnchor,
  type DiscussionAudience, type MaintenanceCase,
} from "./maintenance-client";

export type CaseActivityView = "discussion" | "audit";
export type DiscussionRequest = { audience: DiscussionAudience; anchor?: DiscussionAnchor };
type LoadedPage = CaseActivityPage & { key: string; animateAfter?: number; deferredLatest?: CaseActivityPage };
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const chatRefreshMs = 12_000;

function mergeRecent(previous: LoadedPage | null, recent: CaseActivityPage, key: string, pinned: boolean): LoadedPage {
  const oldestRecent = recent.items[0]?.sequence;
  const previousEnd = previous?.key === key ? previous.items.at(-1)?.sequence ?? 0 : undefined;
  const recentEnd = recent.items.at(-1)?.sequence ?? 0;
  const animateAfter = previousEnd !== undefined && recentEnd > previousEnd ? previousEnd : previous?.key === key ? previous.animateAfter : undefined;
  if (previous?.key !== key || oldestRecent === undefined) {
    return { ...recent, key, animateAfter };
  }
  if (!previous.items.some(item => item.sequence === oldestRecent)) {
    if (!pinned && previous.items.length > 0 && previousEnd !== undefined && oldestRecent > previousEnd) {
      return { ...previous, deferredLatest: recent };
    }
    return { ...recent, key, animateAfter };
  }
  const earlier = previous.items.filter(item => item.sequence < oldestRecent);
  return { ...recent, key, animateAfter, items: [...earlier, ...recent.items], nextCursor: earlier.length ? previous.nextCursor : recent.nextCursor };
}

function needsCaseReload(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404, 409].includes(error.status);
}

type ChatMessage = Extract<CaseActivityItem, { author: string }>;

function sameVoice(first: ChatMessage | undefined, second: ChatMessage): boolean {
  if (!first || first.audience !== second.audience || first.audience === "OWNER_DEPARTMENT" || first.mine !== second.mine) return false;
  // A case can have successive reviewers. Only group senders whose identity we can establish.
  if (!first.mine && (first.author !== "Reporter" || second.author !== "Reporter")) return false;
  const start = new Date(first.occurredAt);
  const end = new Date(second.occurredAt);
  return Math.abs(end.getTime() - start.getTime()) < 300_000 && day.format(start) === day.format(end);
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
}

function DiscussionMessages({ messages, active, animateAfter, recipientName, transcriptRef, onJump }: {
  messages: ChatMessage[];
  active?: number;
  animateAfter?: number;
  recipientName?: string | null;
  transcriptRef: Ref<HTMLOListElement>;
  onJump?: (sequence: number, anchor: DiscussionAnchor) => void;
}) {
  return <ol ref={transcriptRef} className="maintenance-chat-messages">
    {messages.map((entry, index) => {
      const date = new Date(entry.occurredAt);
      const dateLabel = day.format(date);
      const previous = messages[index - 1];
      const startsDay = !previous || day.format(new Date(previous.occurredAt)) !== dateLabel;
      const chosen = active === entry.sequence;
      const selection = entry.anchor;
      const handoff = entry.audience === "OWNER_DEPARTMENT";
      const first = !sameVoice(previous, entry);
      const last = !sameVoice(messages[index + 1], entry);
      const fresh = animateAfter !== undefined && entry.sequence > animateAfter && index >= messages.length - 3;
      const name = entry.author === "Reporter" && recipientName ? recipientName : entry.author;
      return <li key={entry.sequence} className="maintenance-chat-message" data-mine={entry.mine} data-handoff={handoff}
        data-first={first} data-last={last} data-sequence={entry.sequence}>
        {startsDay && <div className="maintenance-chat-day">{dateLabel}</div>}
        {first && <div className="maintenance-discussion-byline">
          <strong>{handoff ? "Update request to Owner Department" : entry.mine ? "You" : name}</strong>
          <time dateTime={entry.occurredAt}>{time.format(date)}</time>
        </div>}
        {!entry.mine && !handoff && entry.audience !== "REVIEWER" && last && <span className="maintenance-chat-peer" aria-hidden="true">{initials(name)}</span>}
        <article className="maintenance-chat-bubble" data-active={chosen} data-fresh={fresh}
          aria-label={entry.audience === "REVIEWER" ? (entry.mine ? "Your review note" : "Review note from " + name) : entry.mine ? "Your message" : "Message from " + name}>
          <p>{entry.message}</p>
          {selection && <div className="maintenance-comment-anchor">
            {selection.passage && <blockquote>{selection.passage}</blockquote>}
            {onJump ? <button type="button" className="maintenance-text-button maintenance-jump-to-comment" aria-pressed={chosen}
              onClick={() => onJump(entry.sequence, selection)}>
              {selection.page ? "Jump to page " + selection.page : "Jump to passage"}<span aria-hidden="true">↗</span>
            </button> : selection.page && <span>Page {selection.page}</span>}
          </div>}
        </article>
      </li>;
    })}
  </ol>;
}

export function CaseActivity({ platform, organizationId, item, request, selected, onSelect, sectionRef, sectionId, onOpenAnchor, onPreviewAnchor, onStale }: {
  platform: Platform;
  organizationId: string;
  item: MaintenanceCase;
  request: DiscussionRequest | null;
  selected: CaseActivityView;
  onSelect: (view: CaseActivityView) => void;
  sectionRef: Ref<HTMLElement>;
  sectionId: string;
  onOpenAnchor?: (anchor: DiscussionAnchor) => void;
  onPreviewAnchor: (anchor: DiscussionAnchor | undefined) => void;
  onStale?: () => void;
}) {
  const caseId = item.caseId;
  const canAskReporter = item.kind === "reporter" || item.hasReporter === true;
  const feed = item.discussionAvailable ? selected : "audit";
  const [page, setPage] = useState<LoadedPage | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [audienceChoice, setAudience] = useState<DiscussionAudience>(canAskReporter ? "REPORTER" : "REVIEWER");
  const audience = canAskReporter ? audienceChoice : "REVIEWER";
  const channel = feed === "discussion" ? audience : undefined;
  const [anchor, setAnchor] = useState<DiscussionAnchor>();
  const [activeComment, setActiveComment] = useState<number>();
  const [drafts, setDrafts] = useState({ REPORTER: "", REVIEWER: "" });
  const [sending, setSending] = useState(false);
  const [postError, setPostError] = useState("");
  const [atLatest, setAtLatest] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const command = useRef<Partial<Record<DiscussionAudience, { payload: string; revision: number; id: string }>>>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLOListElement>(null);
  const lastLayout = useRef<{ key: string; last: number; deferredEnd?: number; bottom?: number } | null>(null);
  const settle = useRef<Animation | null>(null);
  const preserveScroll = useRef<{ top: number; height: number } | null>(null);
  const pinnedToLatest = useRef(true);
  const generation = useRef(0);
  const stale = useRef(onStale);
  const appliedRequest = useRef<DiscussionRequest | null>(null);
  const pendingFocusRequest = useRef<DiscussionRequest | null>(null);
  const open = item.reporterStatus !== "Resolved";
  const key = JSON.stringify([platform, organizationId, caseId, item.revision, feed, channel]);
  const visible = page?.key === key ? page : null;
  const canWrite = Boolean(item.discussionAvailable && item.revision && open
    && (item.kind === "reporter" || item.canDecide));
  const recipient = visible?.recipient;
  const recipientRole = item.kind === "reporter" ? "Assigned reviewer" : "Reporter";

  useEffect(() => { stale.current = onStale; }, [onStale]);

  useEffect(() => {
    if (!request || !canWrite || appliedRequest.current === request) return;
    appliedRequest.current = request;
    pendingFocusRequest.current = request;
    onSelect("discussion");
    setAudience(request.audience === "REPORTER" && !canAskReporter ? "REVIEWER" : request.audience);
    setAnchor(request.anchor);
    setPostError("");
  }, [request, canWrite, canAskReporter, onSelect]);

  useEffect(() => {
    if (pendingFocusRequest.current && feed === "discussion" && canWrite) {
      pendingFocusRequest.current = null;
      field.current?.focus();
    }
  }, [feed, request, canWrite]);

  useEffect(() => {
    onPreviewAnchor(canWrite && feed === "discussion" ? anchor : undefined);
    return () => onPreviewAnchor(undefined);
  }, [anchor, canWrite, feed, onPreviewAnchor]);

  useLayoutEffect(() => {
    preserveScroll.current = null;
    pinnedToLatest.current = true;
    setAtLatest(true);
    setUnseen(0);
    settle.current?.cancel();
    return () => settle.current?.cancel();
  }, [key]);

  useLayoutEffect(() => {
    const scroll = log.current;
    if (!visible || !scroll) return;
    const old = lastLayout.current;
    const last = visible.items.at(-1)?.sequence ?? 0;
    const deferred = visible.deferredLatest;
    const deferredEnd = deferred?.items.at(-1)?.sequence ?? last;
    const previousKnownEnd = old?.key === visible.key ? (old.deferredEnd ?? old.last) : undefined;
    const arrival = old?.key === visible.key && last > old.last;
    const deferredArrival = Boolean(deferred && previousKnownEnd !== undefined && deferredEnd > previousKnownEnd);
    const list = transcript.current;
    const bottomOf = (sequence: number) => {
      const row = list?.querySelector('[data-sequence="' + sequence + '"]');
      return row ? row.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top : undefined;
    };
    lastLayout.current = { key: visible.key, last, deferredEnd };
    const restore = preserveScroll.current;
    if (restore) {
      scroll.scrollTop = restore.top + scroll.scrollHeight - restore.height;
      preserveScroll.current = null;
      return;
    }
    if (!pinnedToLatest.current) {
      if (arrival) setUnseen(count => count + visible.items.filter(entry => entry.sequence > old.last).length);
      else if (deferredArrival && deferred) {
        setUnseen(count => count + Math.max(deferred.items.filter(entry => entry.sequence > previousKnownEnd!).length, 1));
      }
      return;
    }
    const start = scroll.scrollTop;
    if (arrival) settle.current?.cancel();
    scroll.scrollTop = scroll.scrollHeight;
    const previousBottom = arrival ? bottomOf(old.last) : undefined;
    const scrollTravel = scroll.scrollTop - start;
    const distance = scrollTravel > 0 ? scrollTravel : old?.bottom !== undefined && previousBottom !== undefined ? old.bottom - previousBottom : 0;
    lastLayout.current.bottom = bottomOf(last);
    if (arrival && distance > 0 && distance < scroll.clientHeight && list?.animate
      && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      settle.current = list.animate([
        { transform: "translateY(" + distance + "px)" }, { transform: "translateY(0)" },
      ], { duration: 320, easing: "cubic-bezier(.2, .8, .2, 1)" });
    }
  }, [visible]);

  useLayoutEffect(() => {
    const input = field.current;
    if (channel && input) {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 112) + "px";
    }
  }, [channel, drafts]);

  useEffect(() => {
    const scroller = log.current;
    const content = transcript.current;
    if (!channel || !scroller || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinnedToLatest.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  }, [channel]);

  useEffect(() => {
    const current = ++generation.current;
    let loading = false;
    setLoadError("");
    setLoadingMore(false);
    async function loadLatest() {
      if (loading) return;
      loading = true;
      try {
        const result = await listCaseActivity(platform, organizationId, caseId, feed, undefined, channel);
        if (current !== generation.current) return;
        setLoadError("");
        setPage(previous => channel ? mergeRecent(previous, result, key, pinnedToLatest.current) : { ...result, key });
      } catch (error) {
        if (current !== generation.current) return;
        setLoadError("Couldn’t load case activity.");
        if (needsCaseReload(error)) {
          setPage(null);
          stale.current?.();
        }
      } finally { loading = false; }
    }
    void loadLatest();
    const tick = () => { if (!document.hidden) void loadLatest(); };
    const timer = channel === "REPORTER" && open ? window.setInterval(tick, chatRefreshMs) : undefined;
    if (timer !== undefined) window.addEventListener("focus", tick);
    return () => {
      generation.current += 1;
      if (timer !== undefined) {
        window.clearInterval(timer);
        window.removeEventListener("focus", tick);
      }
    };
  }, [key, refresh, platform, organizationId, caseId, feed, channel, open]);

  async function loadMore() {
    const cursor = visible?.nextCursor;
    if (!cursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    setLoadError("");
    try {
      const result = await listCaseActivity(platform, organizationId, caseId, feed, cursor, channel);
      if (current !== generation.current) return;
      const scroll = log.current;
      if (channel && scroll) preserveScroll.current = { top: scroll.scrollTop, height: scroll.scrollHeight };
      setPage(previous => {
        if (!previous || previous.key !== key || previous.nextCursor !== cursor) return previous;
        return { ...previous, nextCursor: result.nextCursor,
          items: channel ? [...result.items, ...previous.items] : [...previous.items, ...result.items] };
      });
    } catch (error) {
      if (current !== generation.current) return;
      setLoadError("Couldn’t load more activity.");
      if (needsCaseReload(error)) { setPage(null); stale.current?.(); }
    } finally {
      if (current === generation.current) setLoadingMore(false);
    }
  }

  function goToLatest() {
    preserveScroll.current = null;
    pinnedToLatest.current = true;
    setAtLatest(true);
    setUnseen(0);
    setPage(previous => previous?.key === key && previous.deferredLatest
      ? { ...previous.deferredLatest, key, animateAfter: previous.items.at(-1)?.sequence }
      : previous);
    const scroll = log.current;
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = drafts[audience].trim();
    if (!canWrite || !message || sending || !item.revision) return;
    const payload = JSON.stringify([organizationId, caseId, audience, message, anchor ?? null]);
    const pending = command.current[audience];
    const reused = pending?.payload === payload ? pending : undefined;
    const expectedRevision = reused ? reused.revision : item.revision;
    const id = reused ? reused.id : crypto.randomUUID();
    const input = { expectedRevision, audience, message, ...(anchor ? { anchor } : {}) };
    command.current[audience] = { payload, revision: expectedRevision, id };
    setSending(true);
    setPostError("");
    try {
      await postCaseDiscussion(platform, organizationId, caseId, input, id);
      delete command.current[audience];
      setDrafts(current => ({ ...current, [audience]: "" }));
      setAnchor(current => current === anchor ? undefined : current);
      goToLatest();
      setRefresh(current => current + 1);
      field.current?.focus({ preventScroll: true });
    } catch (error) {
      if (error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) {
        delete command.current[audience];
      }
      setPostError(error instanceof ApiError && error.status === 400
        ? "The selection couldn’t be verified. Update or remove it and try again."
        : audience === "REVIEWER"
          ? "Couldn’t save your review note. Your draft is ready to retry."
          : "Couldn’t send your message. Your draft is ready to retry.");
      if (needsCaseReload(error)) stale.current?.();
    } finally { setSending(false); }
  }

  const chatMessages = visible?.items.filter((entry): entry is ChatMessage => "audience" in entry) ?? [];
  return <section ref={sectionRef} id={sectionId} tabIndex={-1} className="maintenance-rail-section maintenance-activity" aria-label="Case activity">
    <div className="maintenance-activity-toolbar">
      <div className="island-seg" role="group" aria-label="Case activity views">
        {item.discussionAvailable && <button type="button" aria-pressed={feed === "discussion"}
          onClick={() => onSelect("discussion")}>{canAskReporter ? "Discussion" : "Review notes"}</button>}
        <button type="button" aria-pressed={feed === "audit"} onClick={() => onSelect("audit")}>Audit history</button>
      </div>
      <button type="button" className="maintenance-text-button maintenance-activity-refresh" onClick={() => setRefresh(current => current + 1)}
        aria-label={channel === "REVIEWER" ? "Refresh review notes" : channel ? "Refresh messages" : "Refresh audit history"}><Icon name="refresh" size={14} /></button>
    </div>
    {channel ? <>
      {item.kind === "assigned" && canAskReporter && <div className="maintenance-chat-channels" data-channel={channel} role="group" aria-label="Discussion audience">
        <button type="button" className="maintenance-text-button" aria-pressed={channel === "REPORTER"} disabled={sending}
          onClick={() => { setAudience("REPORTER"); setPostError(""); }}><Icon name="chat" size={13} />Reporter chat</button>
        <button type="button" className="maintenance-text-button" aria-pressed={channel === "REVIEWER"} disabled={sending}
          onClick={() => { setAudience("REVIEWER"); setPostError(""); }}><Icon name="lock" size={13} />Reviewer notes</button>
      </div>}
      <div className="maintenance-chat" data-channel={channel}>
        <header className="maintenance-chat-recipient" id={sectionId + "-recipient"}>
          <span className="maintenance-chat-recipient-icon" aria-hidden="true">{recipient?.displayName
            ? initials(recipient.displayName)
            : <Icon name={channel === "REPORTER" ? "chat" : "lock"} size={15} />}</span>
          <div key={channel}>
            <strong>{channel === "REVIEWER" ? "Private review notes" : recipient?.displayName ? "To " + recipient.displayName : "To " + recipientRole.toLowerCase()}</strong>
            <small>{channel === "REVIEWER" ? "Visible to the assigned reviewer"
              : recipient?.assigned === false ? "Waiting for a reviewer"
              : recipient?.displayName ? recipient.role : "Visible to the reporter and assigned reviewer"}</small>
          </div>
        </header>
        {loadError && <p className="field-error maintenance-chat-status" role="alert">{loadError}</p>}
        <div className="maintenance-chat-viewport">
        <div ref={log} className="maintenance-chat-log" role="log" tabIndex={0} aria-label={channel === "REPORTER" ? "Reporter conversation" : "Private review notes"}
          aria-relevant="additions" onScroll={event => {
            const panel = event.currentTarget;
            const latest = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 36;
            pinnedToLatest.current = latest;
            setAtLatest(latest);
            if (latest) {
              setUnseen(0);
              setPage(previous => previous?.key === key && previous.deferredLatest
                ? { ...previous.deferredLatest, key, animateAfter: previous.items.at(-1)?.sequence }
                : previous);
            }
          }}>
          {visible?.nextCursor && <button type="button" className="maintenance-text-button maintenance-chat-older" disabled={loadingMore}
            onClick={() => void loadMore()}>{loadingMore ? "Loading…" : channel === "REVIEWER" ? "Older notes" : "Older messages"}</button>}
          {!visible && !loadError && <p className="maintenance-chat-empty" role="status">{channel === "REVIEWER" ? "Loading notes…" : "Loading messages…"}</p>}
          {visible && chatMessages.length === 0 && <p className="maintenance-chat-empty">
            <Icon name={channel === "REPORTER" ? "chat" : "edit"} size={19} />
            {channel === "REPORTER" ? "No messages yet." : "No review notes yet."}
          </p>}
          <div className="maintenance-chat-track"><DiscussionMessages messages={chatMessages} active={activeComment} transcriptRef={transcript}
            recipientName={recipientRole === "Reporter" ? recipient?.displayName : undefined} animateAfter={visible?.animateAfter}
            onJump={onOpenAnchor ? (sequence, selection) => {
            setActiveComment(sequence);
            onPreviewAnchor(undefined);
            onOpenAnchor(selection);
          } : undefined} /></div>
        </div>
        {!atLatest && <button type="button" className="maintenance-text-button maintenance-chat-latest" onClick={goToLatest}>
          <Icon name="arrow-down" size={12} />{unseen > 0 ? unseen + (unseen === 1 ? " new message" : " new messages") : "Jump to latest"}
        </button>}
        </div>
        {canWrite && <form className="maintenance-chat-composer" aria-describedby={sectionId + "-recipient"} onSubmit={event => void send(event)}>
          {anchor && <blockquote className="maintenance-comment-anchor">
            {anchor.page && <span>Page {anchor.page} </span>}{anchor.passage}
            <button type="button" className="maintenance-text-button" onClick={() => setAnchor(undefined)} disabled={sending}>Remove selection</button>
          </blockquote>}
          <div className="maintenance-chat-input">
            <textarea ref={field} value={drafts[audience]} maxLength={2000} readOnly={sending} rows={1}
              aria-label={channel === "REPORTER" ? "Message" : "Review note"}
              aria-describedby={sectionId + "-recipient"}
              placeholder={channel === "REPORTER" ? "Write a message…" : "Add a private note…"}
              onChange={event => setDrafts(previous => ({ ...previous, [audience]: event.target.value }))}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button type="submit" className="primary-button maintenance-chat-send" data-sending={sending}
              aria-label={channel === "REVIEWER" ? "Post review note" : item.kind === "reporter" ? "Send to reviewer" : "Send to reporter"}
              disabled={sending || !drafts[audience].trim()} aria-busy={sending || undefined}>
              <Icon name={sending ? "refresh" : "arrow-up"} size={16} />
            </button>
          </div>
          {postError && <p className="field-error" role="alert">{postError}</p>}
        </form>}
      </div>
    </> : <>
      {!visible && !loadError && <p className="maintenance-rail-copy" role="status">Loading audit history…</p>}
      {loadError && <p className="field-error" role="alert">{loadError}</p>}
      {visible?.items.length === 0 && <p className="maintenance-rail-copy">No audit events yet.</p>}
      {visible && visible.items.length > 0 && <ol className="maintenance-timeline">
        {visible.items.map(entry => !("audience" in entry) && <li key={entry.sequence}>
          <span className="maintenance-timeline-dot" aria-hidden="true" />
          <span className="maintenance-activity-label">{entry.actor}</span>
          <p>{entry.message}</p>
          <time dateTime={entry.occurredAt}>{day.format(new Date(entry.occurredAt))} · {time.format(new Date(entry.occurredAt))}</time>
        </li>)}
      </ol>}
      {visible?.nextCursor && <button type="button" className="maintenance-text-button" disabled={loadingMore}
        onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more"}</button>}
    </>}
  </section>;
}

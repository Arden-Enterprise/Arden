import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  ApiError,
  cancelOrganizationDeletion,
  getOrganizationDeletionPreview,
  getOrganizationDeletionState,
  listOrganizationDeletionReceipts,
  retryOrganizationDeletion,
  type OrganizationDeletionReceipt,
  scheduleOrganizationDeletion,
  type OrganizationDeletionPreview,
  type OrganizationDeletionState,
  type RootOrganization,
} from "../shared/api-client";
import type { Platform } from "../shared/types";

/** ADR 0044 / F02-DEL: Root's organization-deletion lifecycle in the Organizations screen. */

export const deletionStatuses = new Set(["PENDING_DELETION", "PURGING"]);
const reasonMaxLength = 500;

/** The exact instant with its time zone, never only a rounded countdown. */
export function formatDeadline(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit",
    minute: "2-digit", timeZoneName: "short" }).format(new Date(value));
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}

const initialFocusSelector = "[data-autofocus], input, button:not(:disabled)";

/**
 * Keeps keyboard focus inside an open dialog and returns it to the opener on close. While the dialog shows only a
 * loading message, the dialog itself holds focus; focus moves to its first control once the controls arrive.
 */
function useDialogFocus(onEscape: () => void, canEscape: boolean) {
  const dialog = useRef<HTMLFormElement & HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    if (!element) return undefined;
    const focusFirst = () => {
      const first = element.querySelector<HTMLElement>(initialFocusSelector);
      if (first) { first.focus(); return true; }
      return false;
    };
    if (!focusFirst()) element.focus();
    const observer = new MutationObserver(() => {
      if (document.activeElement === element && focusFirst()) observer.disconnect();
    });
    observer.observe(element, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (canEscape) onEscape();
      return;
    }
    if (event.key !== "Tab" || !dialog.current) return;
    const focusable = [...dialog.current.querySelectorAll<HTMLElement>(
      "input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [href]")];
    if (!focusable.length) return;
    const first = focusable[0]!, last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  return { dialog, onKeyDown };
}

/** A labelled per-organization Actions menu; lifecycle actions stay available without opening content. */
export function OrganizationActions({ organization, onDelete, onViewDeletion }: { organization: RootOrganization;
  onDelete: () => void; onViewDeletion: () => void }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const pending = deletionStatuses.has(organization.status);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node) && event.target !== button.current) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  // The menu item disappears with the menu, so the persistent Actions button becomes the dialog's opener.
  const choose = (action: () => void) => { setOpen(false); button.current?.focus(); action(); };
  return <span className="root-org-actions">
    <button ref={button} type="button" className="root-org-more" aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? menuId : undefined} aria-label={`Actions for ${organization.name}`}
      onClick={() => setOpen((value) => !value)}>Actions</button>
    {open && <div ref={menu} id={menuId} role="menu" aria-label={`Actions for ${organization.name}`}
      className="root-org-menu" onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") { setOpen(false); button.current?.focus(); }
      }}>
      {pending
        ? <button type="button" role="menuitem" onClick={() => choose(onViewDeletion)}>View deletion</button>
        : <button type="button" role="menuitem" className="is-danger" onClick={() => choose(onDelete)}>Delete organization</button>}
    </div>}
  </span>;
}

function unavailableReason(preview: OrganizationDeletionPreview): string {
  return preview.scheduling.available === false && preview.scheduling.reason === "MAIL_NOT_CONFIGURED"
    ? "Deletion can’t be scheduled on this installation: members are told by email, and email isn’t configured."
    : "Deletion can’t be scheduled on this installation yet: the cleanup that erases the organization after the "
      + "recovery window isn’t available.";
}

/** Aggregate delivery of the scheduling emails; never names or addresses. */
function noticeSummary(notices: NonNullable<OrganizationDeletionState["notices"]>): string {
  const total = notices.queued + notices.accepted + notices.failed;
  if (total === 0) return "No members to email";
  const parts = [`${notices.accepted} of ${total} sent`];
  if (notices.queued) parts.push(`${notices.queued} waiting`);
  if (notices.failed) parts.push(`${notices.failed} not sent`);
  return parts.join(" · ");
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof ApiError && cause.message ? cause.message : fallback;
}

function ImpactList({ preview }: { preview: OrganizationDeletionPreview }) {
  const items: Array<[number, string, string]> = [
    [preview.impact.memberCount, "member", "members"],
    [preview.impact.departmentCount, "department", "departments"],
    [preview.impact.documentCount, "company document", "company documents"],
    [preview.impact.publishedVersionCount, "published version", "published versions"],
    [preview.impact.privateItemCount, "private item", "private items"],
    [preview.impact.pendingReviewCount, "pending review", "pending reviews"],
    [preview.impact.activeIndexJobCount, "publication in preparation", "publications in preparation"],
    [preview.impact.conversationCount, "Ask Arden conversation", "Ask Arden conversations"],
    [preview.impact.pendingInvitationCount, "pending invitation", "pending invitations"],
  ];
  return <ul className="root-deletion-impact" aria-label="What will be deleted">
    {items.map(([count, one, many]) => <li key={one}>{plural(count, one, many)}</li>)}
  </ul>;
}

function Dialog({ titleId, onClose, canClose, children, onSubmit }: { titleId: string; onClose: () => void;
  canClose: boolean; children: ReactNode; onSubmit?: (event: FormEvent<HTMLFormElement>) => void }) {
  const { dialog, onKeyDown } = useDialogFocus(onClose, canClose);
  return <div className="root-overlay">
    <form ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      className="root-confirm root-deletion" onKeyDown={onKeyDown} onSubmit={onSubmit ?? ((event) => event.preventDefault())}>
      {children}
    </form>
  </div>;
}

type Outcome = { kind: "idle" } | { kind: "error"; message: string } | { kind: "uncertain" };

export function DeleteOrganizationDialog({ platform, organization, onClose, onScheduled }: { platform: Platform;
  organization: RootOrganization; onClose: () => void; onScheduled: () => Promise<void> | void }) {
  const titleId = useId();
  const [preview, setPreview] = useState<OrganizationDeletionPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmationName, setConfirmationName] = useState("");
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  // One key per confirmation: retrying an uncertain result returns the original operation instead of a new one.
  const idempotencyKey = useRef(newIdempotencyKey());

  const loadPreview = useCallback(async () => {
    setPreviewError(null);
    try { setPreview(await getOrganizationDeletionPreview(platform, organization.id)); }
    catch (cause) { setPreviewError(errorMessage(cause, "Couldn’t load what would be deleted.")); }
  }, [platform, organization.id]);
  useEffect(() => { void loadPreview(); }, [loadPreview]);

  const available = preview?.scheduling.available === true;
  const nameMatches = preview !== null && confirmationName.trim() === preview.organization.name;
  const ready = available && nameMatches && reason.trim().length > 0 && reason.trim().length <= reasonMaxLength
    && acknowledged && password.length > 0 && !submitting;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!preview || !ready) return;
    setSubmitting(true);
    setOutcome({ kind: "idle" });
    try {
      await scheduleOrganizationDeletion(platform, organization.id, { confirmationName: confirmationName.trim(),
        reason: reason.trim(), password, acknowledgePrivateItems: true, expectedRevision: preview.revision },
      idempotencyKey.current);
      setPassword("");
      await onScheduled();
    } catch (cause) {
      setPassword("");
      setSubmitting(false);
      if (cause instanceof ApiError && cause.status === 0) { setOutcome({ kind: "uncertain" }); return; }
      if (cause instanceof ApiError && cause.code === "STALE_REVISION") {
        idempotencyKey.current = newIdempotencyKey();
        setOutcome({ kind: "error", message: cause.message });
        await loadPreview();
        return;
      }
      setOutcome({ kind: "error", message: errorMessage(cause, "Couldn’t schedule the deletion.") });
    }
  };

  return <Dialog titleId={titleId} onClose={onClose} canClose={!submitting} onSubmit={submit}>
    <h2 id={titleId}>Delete organization</h2>
    {preview === null ? previewError
      ? <section className="root-deletion-state"><p role="alert" className="system-console-error">{previewError}</p>
        <span className="root-deletion-actions"><button type="button" onClick={onClose}>Close</button>
          <button type="button" onClick={() => void loadPreview()}>Try again</button></span></section>
      : <p role="status">Checking what would be deleted…</p>
      : <>
        <p className="root-deletion-identity"><strong>{preview.organization.name}</strong>
          <small>Organization ID {preview.organization.id}</small></p>
        <p>Everyone loses access as soon as you confirm. You can cancel for {preview.recoveryWindowHours / 24} days;
          after that, everything below is erased for good. Accounts that belong to other organizations keep working.</p>
        <ImpactList preview={preview} />
        <p className="root-deletion-warning">Private items are deleted too. Nobody, including you, can open or export them
          once deletion is scheduled. Ask members to download anything they need before you continue.</p>
        {!available && <p role="status" className="root-deletion-unavailable">{unavailableReason(preview)}</p>}
        <fieldset className="root-deletion-fields" disabled={!available || submitting}>
          <label>Type <strong>{preview.organization.name}</strong> to confirm
            <input value={confirmationName} onChange={(event) => setConfirmationName(event.target.value)}
              autoComplete="off" spellCheck={false} maxLength={200} aria-invalid={confirmationName !== "" && !nameMatches} />
          </label>
          <label>Reason
            <textarea value={reason} maxLength={reasonMaxLength} rows={2}
              onChange={(event) => setReason(event.target.value)} />
            <small>{reason.trim().length}/{reasonMaxLength}. Kept only until the organization is erased.</small>
          </label>
          <label className="root-deletion-check"><input type="checkbox" checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)} />
            I understand that members’ private items in this organization are deleted too.</label>
          <label>Your Root password
            <input type="password" value={password} autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)} />
          </label>
        </fieldset>
        {outcome.kind === "error" && <p role="alert" className="system-console-error">{outcome.message}</p>}
        {outcome.kind === "uncertain" && <p role="alert" className="system-console-error">We couldn’t confirm whether
          deletion was scheduled. Enter your password and submit again: the same request is checked, not repeated.</p>}
        <span className="root-deletion-actions">
          <button type="button" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="submit" className="is-danger" disabled={!ready}>{submitting ? "Scheduling…" : "Delete organization"}</button>
        </span>
      </>}
  </Dialog>;
}

const purgeStageLabels: Record<string, string> = {
  FENCE: "Removing search and AI index data",
  FILES: "Removing stored files",
  FINALIZE: "Finalizing deletion",
  RETRYING: "Cleanup paused. Arden will try again automatically.",
  FAILED: "Cleanup paused after several attempts. You can retry.",
};

function ReceiptDetails({ receipt }: { receipt: OrganizationDeletionReceipt }) {
  return <dl className="root-deletion-facts">
    <dt>Organization ID</dt><dd>{receipt.organizationId}</dd>
    <dt>Operation ID</dt><dd>{receipt.operationId}</dd>
    <dt>Operational deletion completed</dt><dd>{formatDeadline(receipt.completedAt)}</dd>
    <dt>Last backup expires by</dt><dd>{formatDeadline(receipt.backupExpiresAt)}</dd>
  </dl>;
}

export function DeletionReceiptsDialog({ platform, onClose }: { platform: Platform; onClose: () => void }) {
  const titleId = useId();
  const [receipts, setReceipts] = useState<OrganizationDeletionReceipt[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void listOrganizationDeletionReceipts(platform).then(
      items => { if (current) setReceipts(items); },
      () => { if (current) setLoadError(true); },
    );
    return () => { current = false; };
  }, [platform, attempt]);
  return <Dialog titleId={titleId} onClose={onClose} canClose>
    <h2 id={titleId}>Deletion receipts</h2>
    {loadError ? <p role="alert" className="system-console-error">Could not load deletion receipts.</p>
      : receipts === null ? <p role="status">Loading deletion receipts…</p>
        : receipts.length === 0 ? <p>There are no retained deletion receipts.</p>
          : receipts.map(receipt => <details key={receipt.operationId} className="root-deletion-state">
            <summary>{formatDeadline(receipt.completedAt)} · {receipt.organizationId.slice(0, 8)}</summary>
            <ReceiptDetails receipt={receipt} />
          </details>)}
    <span className="root-deletion-actions">
      <button type="button" onClick={onClose}>Close</button>
      {loadError && <button type="button" onClick={() => {
        setLoadError(false); setAttempt(previous => previous + 1);
      }}>Try again</button>}
    </span>
  </Dialog>;
}

export function DeletionStatusDialog({ platform, organization, onClose, onCancelled }: { platform: Platform;
  organization: RootOrganization; onClose: () => void; onCancelled: () => Promise<void> | void }) {
  const titleId = useId();
  const [state, setState] = useState<OrganizationDeletionState | null>(null);
  const [receipt, setReceipt] = useState<OrganizationDeletionReceipt | null>(null);
  const loadSequence = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });

  const load = useCallback(async (): Promise<OrganizationDeletionState | null> => {
    const sequence = ++loadSequence.current;
    setLoadError(null);
    try {
      const loaded = await getOrganizationDeletionState(platform, organization.id);
      if (sequence !== loadSequence.current) return null;
      setState(loaded);
      return loaded;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        const receipts = await listOrganizationDeletionReceipts(platform).catch(() => []);
        if (sequence !== loadSequence.current) return null;
        const completed = receipts.find(item => item.organizationId === organization.id);
        if (completed) { setReceipt(completed); return null; }
      }
      if (sequence !== loadSequence.current) return null;
      setLoadError(errorMessage(cause, "Couldn’t load the deletion status."));
      return null;
    }
  }, [platform, organization.id]);
  useEffect(() => {
    void load();
    return () => { loadSequence.current++; };
  }, [load]);
  useEffect(() => {
    if (!state?.operation || receipt || submitting) return;
    const poll = window.setTimeout(() => { void load(); }, 5_000);
    return () => window.clearTimeout(poll);
  }, [state, receipt, submitting, load]);

  const operation = state?.operation ?? null;
  const canRetry = operation?.stage === "FAILED";
  const due = operation !== null && !operation.canCancel && state?.organization.status === "PENDING_DELETION";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!operation || (!operation.canCancel && !canRetry) || !password || submitting) return;
    setSubmitting(true);
    setOutcome({ kind: "idle" });
    try {
      if (canRetry) {
        await retryOrganizationDeletion(platform, organization.id, operation.id, password);
        setPassword("");
        await load();
        setSubmitting(false);
        return;
      }
      await cancelOrganizationDeletion(platform, organization.id, operation.id, password);
      setPassword("");
      await onCancelled();
    } catch (cause) {
      setPassword("");
      setSubmitting(false);
      if (cause instanceof ApiError && cause.status === 0) {
        const reloaded = await load();
        // The cancellation committed although its response was lost: refresh the list like a confirmed cancel.
        if (canRetry && reloaded?.operation?.stage !== "FAILED" && reloaded) return;
        if (!canRetry && reloaded && !deletionStatuses.has(reloaded.organization.status)) { await onCancelled(); return; }
        setOutcome({ kind: "uncertain" });
        return;
      }
      setOutcome({ kind: "error", message: errorMessage(cause, canRetry ? "Could not retry cleanup." : "Couldn’t cancel the deletion.") });
      await load();
    }
  };

  return <Dialog titleId={titleId} onClose={onClose} canClose={!submitting} onSubmit={submit}>
    <h2 id={titleId}>Deletion of {organization.name}</h2>
    {receipt ? <>
      <ReceiptDetails receipt={receipt} />
      <span className="root-deletion-actions"><button type="button" onClick={() => void onCancelled()}>Done</button></span>
    </> : state === null ? loadError
      ? <section className="root-deletion-state"><p role="alert" className="system-console-error">{loadError}</p>
        <span className="root-deletion-actions"><button type="button" onClick={onClose}>Close</button>
          <button type="button" onClick={() => void load()}>Try again</button></span></section>
      : <p role="status">Loading the deletion status…</p>
      : operation === null ? <>
        <p>This organization has no deletion in progress.</p>
        <span className="root-deletion-actions"><button type="button" onClick={onClose}>Close</button></span>
      </> : <>
        <dl className="root-deletion-facts">
          <dt>Status</dt><dd>{state.organization.status === "PURGING"
            ? (purgeStageLabels[operation.stage ?? ""] ?? "Deleting")
            : due ? "Deletion due — cleanup hasn’t started yet" : "Scheduled. Members cannot open it."}</dd>
          <dt>Requested</dt><dd>{formatDeadline(operation.requestedAt)}</dd>
          <dt>{due || state.organization.status === "PURGING" ? "Recovery window ended" : "Erased after"}</dt>
          <dd>{formatDeadline(operation.deleteAfter)}</dd>
          {operation.canCancel && <><dt>If cancelled</dt><dd>Returns to {operation.previousStatus.toLowerCase()}; revoked invitations stay revoked.</dd></>}
          {state.notices && <><dt>Member emails</dt><dd>{noticeSummary(state.notices)}</dd></>}
        </dl>
        {canRetry && <p>This resumes the same deletion. Access will stay closed.</p>}
        {loadError && <p role="alert" className="system-console-error">{loadError}</p>}
        {(operation.canCancel || canRetry) ? <fieldset className="root-deletion-fields" disabled={submitting}>
          <label>Your Root password
            <input type="password" value={password} autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)} />
          </label>
        </fieldset> : <p>The 30-day recovery window has ended, so deletion can no longer be cancelled.</p>}
        {outcome.kind === "error" && <p role="alert" className="system-console-error">{outcome.message}</p>}
        {outcome.kind === "uncertain" && <p role="alert" className="system-console-error">We couldn’t confirm the
          {canRetry ? "retry" : "cancellation"}. Check the current status before trying again.</p>}
        <span className="root-deletion-actions">
          <button type="button" onClick={onClose} disabled={submitting}>Close</button>
          {(operation.canCancel || canRetry) && <button type="submit" className="is-primary" disabled={!password || submitting}>
            {canRetry ? (submitting ? "Retrying…" : "Retry cleanup") : (submitting ? "Cancelling…" : "Cancel deletion")}
          </button>}
        </span>
      </>}
  </Dialog>;
}

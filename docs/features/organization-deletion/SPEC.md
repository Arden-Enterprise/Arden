# F02-DEL: Organization deletion

- Spec revision/date: 8 / 2026-12-06; product approval recorded 2026-12-01; retention, audit and AI-topology follow-up decided 2026-12-02.
- Decision state: **accepted product workflow; proposed engineering design**. Proposed protocol details below are not accepted guarantees; the retention values are decided.
- Originator: requesting maintainer asked for an organization-deletion flow based on current staging and comparable knowledge systems; the coding agent proposed the workflow.
- Decision owner: requesting maintainer; personal identity is not inferred from Git configuration.
- Record author: coding agent.
- Approval: on 2026-12-01, after reviewing the Root-only, 30-day deletion proposal and its private-data, account and backup consequences, the requester accepted it and requested a specification and implementation plan. This authorizes documentation, not implementation, publication or operation of deletion.
- Intended audience: public-safe product and engineering contract; no customer data or private operational settings.
- Source baseline: Arden staging `41b5a79e0fadabbe3bb8f1e1b8f9196250999377`; fetched main `fdaba40c25eb889c8c1da29f7bb4786810d0135a` has the same source tree. Migrations `0001`–`0108`; the 54-table contraction baseline is historical and `0103` additionally creates `uploaded_pdf`. The current schema-recovery verifier expects 55 tables across `arden`/`arden_system`. Inventory the actual current schema before implementing purge rather than assuming the old count; no new table is proposed here.
- Related work: ARD-89 is named by the [Root workspace spec](../root-workspace/SPEC.md) for the deferred suspend/archive/restore commands. The maintainer decided on 2026-12-02 that this deletion work needs no Linear tracking.
- Governing decision: [ADR 0044](../../decisions/0044-organization-deletion-and-retention.md), extending [ADR 0041](../../decisions/0041-root-and-iam-administration.md).
- Owning group: [F02 organizations and membership](../../product/identity-and-access.md#f02-organizations-and-membership). This is its detailed deletion specification, not a second membership contract. Delivery tasks: [PLAN.md](PLAN.md).

## Problem and goal

Root can create organizations and see their status, but cannot safely retire an organization and erase its knowledge. A database-row delete alone would leave files or AI derivatives, break references, and offer no reliable cancellation or failure recovery.

Root needs one explicit workflow that identifies the affected organization, closes access, allows a 30-day change of mind, and reports completion only after the organization's operational data has been erased. Other organizations and installation identities must keep working.

## Current implementation and decision comparison

At the source baseline:

- `organization.status` permits `ACTIVE`, `SUSPENDED`, `ARCHIVED`.
- Organizations cards show suspended/archived organizations but do not open them. The Root workspace explicitly deferred suspend/archive/restore commands (G9).
- Root's normal organization gateway provisions a hidden membership only for an active organization. It cannot serve cancellation after an organization stops being active.
- Account identity and organization membership are separate. A private workspace belongs to one membership within an organization.
- Content storage and the Python/Chroma runtime are separate from domain PostgreSQL. Existing private-trash erasure provides a retry pattern, not a complete organization-purge implementation.

| Earlier contract | Accepted addition | Consequence |
| --- | --- | --- |
| Lifecycle commands deferred in Root workspace G9 | Root may schedule/cancel organization deletion | Adds a separately specified lifecycle capability; does not ship suspend/archive/restore commands |
| Three organization statuses; no deletion path | Pending deletion, irreversible purge, terminal deletion receipt | Requires forward migrations, all-path access checks and new Root lifecycle endpoints |
| Private originals remain owner-private | Entire-org deletion includes originals in that org | Deletion grants no private-content read/export capability |
| Backup/retention policy unresolved | Thirty-day operational recovery window; org audit erased with the org; receipt and backups kept 6 months | Operators must configure backup/replica expiry and receipt cleanup before scheduling is enabled |

The maintainer's approval follows the comparison and consequences described in the preceding design discussion. Original Root-workspace decision owner: requesting maintainer, as recorded in that spec. Team consultation on this addition is not recorded; no teammate agreement is inferred. Suspend/archive/restore remains deferred under G9.

## Scope and actors

In scope: preview, confirmation, scheduling, immediate server-side access denial, notices, cancellation, automatic purge, retry/status, a minimal installation receipt, and shared web/Windows behavior.

| Actor | Capability |
| --- | --- |
| Installation Root | Preview, schedule, inspect lifecycle status, cancel before the deadline, retry failed cleanup and read the receipt |
| Organization admin, including all five permissions | No deletion/cancellation/retry authority; receives the member notice |
| Member/reviewer | No lifecycle authority; loses org access and receives the notice |
| Core purge worker | Executes only a previously authorized due operation through narrow reviewed routines; cannot schedule deletion or expose private content |
| Python AI service | Removes scoped AI derivatives and acknowledges fencing/drain/purge; receives no Arden PostgreSQL credentials |

Root is the installation actor in ADR 0041, not the host operating-system root account. Deletion does not use review approval and does not introduce a second Root or a new IAM permission.

Out of scope: implementation in this documentation change; new standalone personal spaces; organization transfer/merge; export-all or backup download; immediate/force-delete; changing the 30-day deadline; deleting login identities; deleting original Jira/GitHub records; recall of downloaded content; guaranteed erasure from backups or external model-provider systems; suspend/archive/restore commands.

## User stories

1. As Root, I can identify the organization by name and stable ID before taking an irreversible action.
2. As Root, I can see aggregate impact and pending work without inspecting another person's private material.
3. As a member, I am explicitly told that private items in this organization are also affected.
4. As Root, I confirm the name, reason and my current password so an old session alone cannot schedule deletion.
5. As a member/reviewer, I cannot continue reading, editing or publishing after deletion is scheduled.
6. As Root, I can cancel within the window and recover the previous organization state without restoring revoked authority.
7. As Root, I can distinguish waiting, active cleanup, failed cleanup and completed operational deletion.
8. As a user belonging to other organizations, I keep my login and those memberships.
9. As Root, I can delete the last organization without deleting the installation Root.
10. As an operator, I can restart or retry cleanup without losing its progress, widening access or duplicating an operation.
11. As an operator, I have explicit backup-restoration obligations that prevent an old backup from silently reactivating a deleted organization.

## State and timing contract

`PENDING_DELETION` and `PURGING` are proposed database status additions. `DELETED` is a terminal API/receipt state after the organization row is removed, not a required permanent tenant row. Cleanup failure is a retryable substate of `PURGING`, never a return to active access.

```mermaid
stateDiagram-v2
    state "Active, Suspended or Archived" as Previous
    [*] --> Previous
    Previous --> PENDING_DELETION: Root confirms
    PENDING_DELETION --> Previous: Root cancels before deleteAfter
    PENDING_DELETION --> PURGING: deadline reached and worker claims
    PURGING --> PURGING: bounded cleanup / retry after failure
    PURGING --> DELETED: all stores verified and receipt committed
    DELETED --> [*]
```

- The scheduling transaction's database time is authoritative. `deleteAfter = requestedAt + 30 × 24 hours`. Persist UTC instants; UI/email show the exact deadline and timezone, not only a rounded countdown.
- There is no countdown reset on refresh, retry, service restart, Root sign-out or password recovery. A genuinely new request after cancellation gets a new operation ID and deadline.
- Cancellation requires `now < deleteAfter` and `PENDING_DELETION`. At/after the deadline it is refused even if the worker is late. The UI says “Deletion due” until cleanup is claimed; it does not imply physical deletion already happened.
- Scheduling, cancellation and worker claim serialize on the organization's lifecycle row/version. At most one active operation exists. Concurrent cancellation/claim cannot both succeed.
- Cancellation restores the saved `ACTIVE`, `SUSPENDED` or `ARCHIVED` status. It does not reactivate separately disabled accounts, memberships, grants or departments.
- A purge failure keeps the organization unavailable. Retry resumes the same operation/stage; it never shortens the window or enables access.

## Complete user paths and UI contract

### Preview and preparation

Root opens Organizations → the organization's labelled Actions menu → Delete organization. Unlike Open, lifecycle actions are available for existing suspended/archived organizations. Their content remains closed. Do not alter the currently implemented status behavior until the lifecycle slice is enabled.

Preview identifies name and org ID, current state, ordinary members (excluding hidden Root), departments, publications/versions, shared drafts, private items, pending reviews, index/AI work and outstanding notifications. Counts are aggregate, organization-scoped, and advisory: confirmation covers all data in the organization, including writes committed since preview. Private titles, bodies, filenames and per-owner inventories are excluded. Unknown/failed counts show unavailable, never zero. A failed required preview disables confirmation.

Explain how to keep data using actually available authorized download/export paths before scheduling; do not invent an export-all feature or require Root to read member-private data. Once scheduled, there is no member recovery/export access. A longer member-offboarding/export period would be a separate product change.

### Confirmation and scheduling

Use a dedicated confirmation dialog/sheet with organization identity, complete scope, immediate loss of access, 30-day deadline semantics, and who will be notified. Require exact current organization name after surrounding-whitespace trimming, a non-empty bounded reason, current Root password and explicit acknowledgement that private items are included. Bind to the org ID and lifecycle revision, not name alone; names may repeat. Never put password or request body into logs, audit, URLs or browser persistence.

Verify the current isolated Root session and password using the existing system-auth boundary, rate limiting and password-work limits. A recovered/expired/revoked session, wrong password, bad confirmation, stale revision or failed audit prevents the state transition. A dropped response is reconciled through status/idempotency, not a blind new request.

The transaction persists the operation, previous state and deadline, records the Root action and enqueues lifecycle notices. After commit, all ordinary content access is denied for this org, including Root content routes. Root returns to Organizations and sees status, deadline, notice delivery state and Cancel deletion. Other organizations remain usable. Do not globally sign the member out of a shared identity provider.

### Notices and unavailable workspaces

Notify active ordinary members at scheduling, including Organization admins, through email or another implemented channel that remains usable after lockout. The hidden Root membership is not an email destination. People with only a pending invitation are not notified; their tokens are revoked. If no external mail transport is configured, the preview reports scheduling as unavailable rather than scheduling without notices. Root sees progress in the lifecycle view. Email carries only necessary organization identity, action, date/deadline and an ordinary sign-in URL; no document metadata, private counts, confirmation secrets or bearer authority.

Durable queue creation is part of the state transaction. Mail transport failure after commit does not undo the lock or claim that mail was delivered. Record pending/accepted-by-transport/failed delivery honestly and retry with a deduplication key per operation, transition and recipient. Inbox/Realtime alone is insufficient because member access is closed. SMTP acceptance is not mailbox receipt; do not promise exactly-once email delivery. Stale queued notices must check the current operation before sending, so cancellation cannot be followed by a misleading “scheduled” notice without its cancellation context.

Member sessions retain the ability to sign in, switch to other available orgs, or see a no-available-workspace state. A stale/deep-linked workspace shows a neutral unavailable message, clears org-scoped rendered data and subscriptions, and offers workspace selection. It must not expose deletion details to an unrelated or former member. Root sessions return to Organizations with the lifecycle card, retaining no old content screen.

### Cancellation

Root opens lifecycle status → Cancel deletion → confirms with current password. On success restore the saved organization state and enqueue a cancellation notice to the scheduling recipients who remain valid recipients. Invitation tokens revoked by scheduling stay revoked; new invitations require a deliberate action. Paused work is revalidated against current membership, grant, snapshot and expiration rules before resumption. Unknown in-flight outcomes are reconciled; no automatic replay of external/model actions or publication approvals.

Private-trash items and source publications may have independent retention/expiry rules. The cancellation guarantee covers data retained at scheduling; background retention must not erase those retained objects during the pending window. On cancellation, resume ordinary retention from the original trash/expiry timestamps; do not silently extend content validity or reset trash age. Previously erased content is not recreated.

### Purge, failure and completion

At the deadline a worker claims the operation. Root sees the current named stage and progress where measured, never a fabricated percentage. Cancel is unavailable. A stage timeout, unknown AI outcome, inaccessible storage or missing policy shows “Deletion not complete” with a safe stage/error code and retry state. Repeated retries are bounded with backoff and operator visibility; they are not a reason to mark completion.

Only after all operational stores pass verification may the final transaction delete remaining tenant rows and write an installation-level completion receipt. Receipt status survives reload and deletion of the org itself. Recreating a similar name is a new organization with a new ID, not restoration. After deleting the last org, Root sees the normal empty Organizations screen and Create organization.

### Presentation and platform states

Use the existing Island tokens and shared web/desktop components. Use text labels with semantic status colors; destructive confirmation has a visible scope explanation, not only a red icon. Show loading, preview failure, empty org, long/repeated names, wrong password, throttling, stale/conflict, disconnected/revoked session, unknown request outcome, pending/due/purging/failed/completed, and cancellation success/refusal.

Dialogs have labelled controls, contained keyboard focus, inline announced errors and focus return. Escape cancels an unsent form; a submitted/uncertain request is reconciled before offering another submission. Navigation must respect unrelated unsaved work. Verify keyboard use, reduced motion, zoom and 1440/1024/768-pixel layouts on web and Windows desktop; never expose system cookies/passwords to the renderer.

## Data ownership and deletion scope

| Data | Required handling |
| --- | --- |
| Company documents, immutable snapshots, publication history, reviews and maintenance cases | Erase all org-owned records after the window; no individual review outcome or withdrawal is fabricated |
| Private workspace, folders, notes/PDF versions, uploaded originals and separate contribution copies | Erase org-owned records and their stored objects, including trash/archive; deletion does not grant Root a read/export path |
| Search, graph relationships, chunks, embeddings, candidate/failed/retired generations, summaries, conversations, turns, citations and typed surfaces | Deny access immediately; remove all org derivatives, not only currently active generations |
| Departments, memberships (including hidden Root), role assignments, org-owned roles/scopes, reviewer/reader/direct-share grants and invitations | Remove org-owned relationships and tokens; preserve global system role/permission definitions |
| Notification envelopes/outbox, per-org usage/settings and audit history (`arden.audit_event`) | Remove tenant data in dependency order, including the org's audit history; only the allowlisted installation lifecycle receipt survives, for 6 months |
| Shared account/Supabase identity and installation Root, auth sessions, throttle and configuration | Preserve; deleting membership does not delete identity, global credentials or unrelated organizations |
| Reused storage objects | Delete only when the complete reference check proves no surviving tenant or copy uses the object; never erase a volume or a broad directory |
| Backups, replicas and operator snapshots | Expire within 6 months; the org's data leaves the last backup no later than 6 months after completion. No instant backup erasure |
| Prior downloads and external provider retention | Outside Arden's control; no downstream recall or external-source deletion promise |

No hidden transfer of private items to Root or another organization. Private items are organization-scoped under the current product; standalone preservation would need its own accepted contract.

## Server, worker and storage invariants

1. **One access predicate.** Core/RLS require an available organization for member and Root content access. Apply it to reads/writes, uploads/downloads, exports, search/graph counts, AI context/results/history, invitations, review, activation and delayed work. New lifecycle endpoints are narrowly authorized exceptions, never content bypasses.
2. **Commit boundary.** Work that began earlier rechecks before protected response emission and canonical mutation/activation. Serialize conflicting canonical writes with scheduling so they finish before the lock transition or are refused afterward. Already delivered bytes cannot be recalled; connected clients clear scoped UI/cache on learning the revocation. Offline/cache limits stay explicit.
3. **Reversible window.** Do not destructively purge org data while pending. Fence/pause ordinary work, including private-trash retention, without losing its original deadlines or immutable review history. Non-lifecycle notices cannot continue disclosing content while locked.
4. **No late resurrection.** Before purging derivatives, stop new dispatch and establish an acknowledged drain/write fence for every writer, including AI candidate writes that timed out at Core. A lease timeout, one empty Chroma query or final Core activation denial alone is insufficient proof of physical erasure. The fence must survive AI/Core restart. Version 1 supports exactly one AI service replica; any other topology keeps scheduling disabled. Keep the operation incomplete until that protocol is proven and acknowledged. The local AI fence requires a single persistent writer volume and the installation readiness checks before rollout.
5. **Durable cleanup.** Persist operation, lease, stage, bounded cursor and pending object references before removing the rows needed to find them. Remove objects in validated bounded batches; missing objects are idempotent success, inaccessible objects are failures. Do not lose the ability to retry after a process dies between object removal and SQL commit. Storage reference checks include any retained copy outside the deleted scope.
6. **Ownership-safe SQL.** Use the current migration dependency inventory and cyclic constraints, delete in verified order, and protect global identities/system roles. Use a dedicated non-bypass worker login with EXECUTE on reviewed lifecycle routines, not arbitrary table reads/deletes. Keep FORCE RLS and trusted SECURITY DEFINER owners; test after the full DDL ownership handoff.
7. **Finalization.** Verify database/file/index completion and commit the minimal completion receipt in the transaction that removes the org. If receipt persistence fails, finalization fails and resumes from durable progress. Query terminal status through installation identity, not a deleted membership.

## Engineering contract

Migration `0111` implements the lifecycle fields, preview, status, schedule and cancel routes. Local migration `0119` adds the worker, Root retry, and installation-level receipt routes.

### Root lifecycle API

Explicit routes under the isolated Root session are required; do not pass them through the existing active-org membership forward. Use existing origin/session validation, audit/error conventions and validated typed clients. Member sessions never reach them.

| Proposed route | Result / inputs |
| --- | --- |
| `GET /api/v1/root/organizations/:id/deletion-preview` | Safe aggregate impact, current lifecycle revision, eligibility, retention-policy readiness and confirmation copy |
| `GET /api/v1/root/organizations/:id/deletion` | Current operation, state, previous status, UTC deadline, stage, notice/error/retry state and cancellation eligibility; no content |
| `POST /api/v1/root/organizations/:id/deletion` | Name, reason, current password, private-data acknowledgement and expected revision; `Idempotency-Key`; returns committed operation/deadline |
| `POST /api/v1/root/organizations/:id/deletion/cancel` | Operation ID, current password, expected revision and idempotency key; restores the saved state only before the deadline |
| `POST /api/v1/root/organizations/:id/deletion/retry` | Same-operation retry of failed due cleanup; Root confirmation; no new deadline or force-delete |
| `GET /api/v1/root/organization-deletion-receipts` | Latest 100 retained installation receipts |
| `GET /api/v1/root/organization-deletion-receipts/:operationId` | Installation-level minimal status after tenant removal |

Suggested results: `202` for committed scheduling/retry; `200` for preview/status/cancellation/receipt; `400` for invalid confirmation; current auth convention for absent/invalid credentials; `404` for unavailable scope; `409` for stale revision, incompatible idempotency reuse or cancellation too late; `429` for throttling; `503` for unavailable required capability. A transport timeout is an uncertain outcome, not proof of rollback. Replays return the original operation without persisting a password or its digest. No endpoint may accept client-selected file paths, SQL table names or arbitrary cleanup IDs.

### Minimal schema direction

No new PostgreSQL table is planned. Extend `organization` with proposed fields:

| Field | Purpose |
| --- | --- |
| `deletion_operation_id` (nullable unique UUID) | Stable identity of the one active operation |
| `deletion_requested_at`, `delete_after` (nullable timestamptz) | Authoritative request time and immutable deadline |
| `deletion_previous_status` (nullable text) | Exact state to restore on cancellation |
| `deletion_requested_by_id` (nullable UUID) | Installation actor, independent of a hidden membership. Implemented without a cross-schema foreign key so `arden` and `arden_system` keep separate restore boundaries; the routine validates the active Root |
| `deletion_reason` (nullable bounded text) | Operational reason; removed with tenant data, not copied into permanent receipts |
| `deletion_progress` (bounded versioned JSONB, at most 8 KiB) | Stage/cursor, lease, attempts, safe failure code, idempotency metadata and bounded pending-object batch; never content or passwords |

Enforce the state/field combinations, immutable deadline, one-operation concurrency and complete clearing after cancellation. Keep the normal lifecycle revision based on an atomic row/version comparison; impact counts are not a frozen data snapshot. Existing rows stay unchanged by migration/backfill. Derive terminal status from existing `arden_system.administration_event.details` (renamed by `0092`), with allowlisted operation/org IDs, actor, timestamps, stage and outcome. `target_id` keeps its administrator meaning; do not put an org ID in that FK. Receipt uniqueness/finalization must be serialized and tested. Allowlisted transition events preserve safe replay identity/result metadata after cancellation clears the active journal, so a lost response can be reconciled and an old schedule request cannot create a new operation. Passwords and their digests are excluded.

Reuse existing notification/outbox storage for typed lifecycle delivery if it can preserve durable email, revocation and bounded fan-out without widening the current dispatcher's capabilities. This needs an implementation design and matching ERD update if those tables change; today's Realtime outbox is not already an email queue. Do not smuggle email work into invitation tokens or audit rows. A new table requires the repository's minimality justification and an explicit spec amendment.

### Lifecycle notice delivery

Slice 2 (migration `0113`) implements notices with the existing storage; no table or column is added.

- **Envelope.** `notification` accepts two types, `ORGANIZATION_DELETION_SCHEDULED` and `ORGANIZATION_DELETION_CANCELLED`, with resource type `ORGANIZATION_DELETION` and the operation id as resource. They hold no content. The email is rendered at send time from the organization name, the deadline and the recipient's account. The existing `(event_key, recipient_id)` key, with `event_key = organization-deletion:<operation>:<transition>`, deduplicates per operation, transition and recipient.
- **Enqueue.** An `AFTER UPDATE OF status` trigger on `organization` writes one notification and one `notification_outbox` row per recipient in the scheduling or cancelling transaction, so a failed enqueue rolls the transition back. Scheduling recipients are active memberships with an active account, Organization admins included. The hidden Root membership, suspended or departed members and pending invitees are excluded.
- **Cancellation.** Scheduling notices still `PENDING` become `FAILED`/`NOTICE_SUPERSEDED`. A cancellation notice goes only to recipients whose scheduling notice was sent or in flight and who are still active members.
- **Delivery.** `OrganizationLifecycleNoticeWorker` runs as `arden_notification_worker` and calls three reviewed definers: claim, complete and fail. These serve lifecycle envelopes only, including for a locked organization, while the worker's ordinary access to a locked organization's outbox stays closed. A claim rechecks that the envelope still applies: the same pending operation for a scheduling notice, a reopened organization for a cancellation, and an active recipient. A stale envelope is closed as `NOTICE_STALE` without sending. The Realtime broadcaster skips both types (the worker gains only `SELECT (event_type)` on `notification` for this), and the member inbox does not list them.
- **Truthful status.** The worker leases and sends one notice at a time, so a send never outlives its 180-second lease. The cancellation email says only that deletion was cancelled and the organization returns to its earlier state, because that state may be suspended or archived. Delivery is at least once, so a crash after the mail server accepted a message can repeat it. `SENT` means accepted by the mail server, not received. Transport failures retry with bounded backoff (1 minute doubling to 60 minutes, eight attempts) and record bounded codes such as `SMTP_421`, never transport text or addresses. Mail failure after commit never unlocks the organization. Root's status shows aggregate counts for the current operation: sent, waiting and not sent.
- **Availability.** Scheduling is available only when the lifecycle email worker can run: SMTP, the notification worker login and the public web origin. Otherwise preview reports `MAIL_NOT_CONFIGURED` and scheduling answers `503`. Production scheduling also stays off until purge and the AI fence exist.

The [Flow 1 ERD](../../product/flows/erd/flow-1-identity-access.mmd) shows the fields added by `0111`; the [Flow 4 ERD](../../product/flows/erd/flow-4-maintenance-notifications.mmd) notes the `0113` notification types. Later slices allocate migration numbers against refreshed staging.

### AI and storage interfaces

Core owns access denial, operation state, eligibility, scheduling and finalization. Python owns Chroma erasure. Propose a versioned authenticated internal fence/drain/purge/verify contract bound to environment, org ID and deletion operation, with idempotent acknowledgement and a startup/restart rule. It must erase orphan candidates too and cannot make an inference/provider call merely to delete vectors. Existing generation APIs stay compatible during rollout. No client may call it, and AI gets no Core database credential. Version 1 persists the fenced org/operation list on the single AI replica's volume, reads it at startup and checks it before every Chroma write. The exact storage format remains engineering work before enabling scheduling.

## Audit, retention and recovery

Decided by the maintainer on 2026-12-02:

- The accepted 30 days is the **operational recovery window**, not a backup expiry or audit retention period.
- **Org audit history** (`arden.audit_event`) is erased with the org during purge. No per-org audit survives deletion.
- **Deletion receipt:** kept in `arden_system.administration_event` for **6 months** after completion, then removed by a bounded cleanup.
- **Backups and replicas:** must expire within **6 months**. The operator configures this; scheduling stays disabled until the deployment advertises that backup expiry and receipt cleanup are configured and the purge capabilities are verified.
- The deletion reason is bounded and content-free by guidance, remains restricted operational data while the org exists, and is excluded from retained completion receipts. Passwords, titles, bodies, email recipient lists, storage keys and raw prompts never enter lifecycle audit.
- Backups may still contain org data until their documented expiry. A completion receipt says operational deletion complete and states the date by which the last backup containing the org expires (completion + 6 months). It does not say every historical copy is erased.
- Restore into an isolated target, reconcile against a deletion ledger newer than the backup, and deny/reapply deletion for affected orgs before any API, worker or AI service serves them. Losing that ledger or having an unknown AI write outcome blocks reopening; it does not reactivate tenants.
- Existing downloaded/exported data and provider retention cannot be revoked by deleting the org. This feature does not add external provider erasure promises.

## Purge implementation on staging base dbf4f701

Migration `0119` claims only due operations and gives a separate worker role narrowly scoped
execution grants. Each claim leases one stage or a batch of up to 32 file references. The
organization journal holds the lease, stage, cursor and retry state. A stale lease cannot advance
the journal. File removal validates the existing private-object URI, treats an absent object as
success, and preserves references owned by another organization. Five consecutive failures pause
the current stage until Root retries. Cleanup closes the organization until finalization.

| Data | Tenant scope and cleanup |
| --- | --- |
| Identity and access | Organization ID on invitations, role, department, access scope, reviewer grant and membership; membership join for assignments, department memberships and private workspaces. Global account, permission, anonymous private AI vote and price definitions survive. |
| Private files | Versions join through the private item and workspace to the membership. Inspect both `file_uri` and `text_uri`, including trash and sealed versions. Shared and converted PDFs are included through the same reference inventory. |
| Governance and knowledge | Organization ID on drafts, review submissions, current publication, indexes, inspections and history-bearing relations; verify publication and working-version ownership through the document. Legacy review rows use the submitter's membership when their stored organization is absent. |
| AI and collaboration | Organization ID on conversation, turn, display source, evidence, answer history/feedback, usage, maintenance case/event/analysis/link/intake, notification and outbox. Chroma uses the organization UUID in chunk metadata for all generations, including orphans. |
| Audit and completion | Delete tenant audit and organization-scoped installation events. In the same transaction, remove the organization and insert one minimal installation receipt. Receipt expiry is six calendar months in UTC and the worker cleans expired receipts in bounded batches. |

The PostgreSQL file view runs with invoker privileges so its worker definer still sees the full
inventory after the DDL ownership handoff. Four existing foreign keys keep their ordinary immediate
checks and defer only during finalization. Narrow delete exceptions in the immutability guards
require the trusted executor and match the row to the already locked organization. RLS stays enabled.

`GET/POST /v1/organization-purge` uses the existing service bearer token and deployment
environment. The single Python writer process locks its persistent SQLite volume at startup. It
records Chroma mutations before dispatch and commits a fence before awaiting admitted writers.
An uncertain mutation leaves a durable marker and blocks completion. An authenticated purge
removes and verifies only the matching Chroma records without embedding. Core records the
installation's recovery ledger before starting irreversible cleanup. The [operations procedure](../../engineering/operations.md#organization-deletion-adr-0044)
defines how to reconcile a backup and how uncertainty keeps the restored target closed.

Root can open **Deletion → Deletion receipts** after the organization card disappears. The
operation dialog displays file/index stages, automatic retry, paused cleanup, and a terminal
receipt with the backup expiry date. Retry uses the same operation and the existing Root
password/session boundary. Core rechecks the tenant state before emitting successful organization
responses, and the existing live session refresh clears the selected workspace when access ends.

## Acceptance and evidence

Revision 3 records slice 1 on branch `feat/organization-deletion` (not merged or deployed). The evidence column names the checks actually run; any path not named there is still open. Implementation owner is to be assigned by the requesting maintainer.

### Slice 1 evidence (2026-12-02)

Scheduling is refused by the server (`503 DELETION_SCHEDULING_UNAVAILABLE`, preview `scheduling.available: false`) unless the app is built with `organizationDeletion.schedulingEnabled`, which only tests set. It stays off until purge, notices and the AI fence exist.

| ID | Slice 1 status | Evidence |
| --- | --- | --- |
| AC1 | Implemented | `organization-deletion.integration.test.ts` (runtime and full Organization admin refused; non-Root id refused; direct runtime UPDATE changes nothing); route tests for missing Root session |
| AC2 | Implemented, browser pending | Aggregate-only preview routine and route; `rootOrganizationDeletion.test.tsx` (counts, private warning, preview failure and retry, unavailable scheduling). No browser or Windows walkthrough yet |
| AC3 | Implemented except origin/CSRF review | Wrong or case-changed name, blank/long reason, stale revision, bad key (real PostgreSQL); missing acknowledgement, wrong password, throttle, busy limiter, ended session (route and `confirmation.test.ts`); a session revoked after password confirmation cannot commit, because schedule and cancel recheck it in their transaction (real PostgreSQL). Root routes use the existing system-session cookie checks; no new origin check was added |
| AC4 | Implemented | Exact 720-hour deadline; replay returns the same operation (also after cancel); a key reused for another org is refused; three concurrent requests create one operation. Slice 2: notices are enqueued in the scheduling transaction, and a replay creates none |
| AC5 | Partly | Restrictive membership policy: member list, drafts, IAM administration and Root provisioning all closed while pending. Connected clients clearing scoped state and the member unavailable screen are not built |
| AC6 | Partly | Index claim skips locked orgs; a running job's activation is refused and requeued without using an attempt, also when cancellation lands between the refusal and the requeue; trash retention and notice delivery paused and resumed after cancel. Core repository contexts hold `FOR KEY SHARE`; other stores rely on the membership policy without that lock. AI-service work is not fenced yet |
| AC7 | Implemented | Cancel restores ACTIVE and ARCHIVED, keeps revoked invitations revoked, replay is idempotent, wrong operation refused; audit events exclude the reason |
| AC8 | Partly | Cancellation and the trigger refuse at/after the deadline (clock moved in fixtures), using `clock_timestamp()` so a cancellation whose lock wait crosses the deadline is refused (real PostgreSQL); PURGING before the deadline refused. Worker claim does not exist yet |
| AC9 | Implemented, synthetic mail only | Slice 2 (`0113`): `lifecycle-notices.integration.test.ts` on real PostgreSQL. It covers recipients (Organization admin included; hidden Root, suspended member and invitee excluded), delivery while locked, a transport failure that retries with `SMTP_421` and no transport text, superseded unsent notices and a cancellation notice only to the member who was told, a stale recipient closed without sending, no second envelope on replay, inbox exclusion, and the worker reaching envelopes only through the definers. Route tests cover `MAIL_NOT_CONFIGURED`; `organization-lifecycle-email.test.ts` covers content-free rendering. No real SMTP server or member mailbox was used |
| AC10-AC13, AC16 | Not started | Purge, AI erasure, receipt and restore rehearsal are later slices |
| AC14 | Partly | Shared UI tests for menu, dialogs, uncertain result, stale revision, due state. No browser/Windows, zoom or viewport check yet |
| AC15 | Partly | Full ownership handoff (`migration-owner.py --full-schema`), schema-recovery rehearsal and the full API suite (867 passed, 1 skipped, after merging staging `219b607`) ran on disposable PostgreSQL 17. Mixed Core/AI versions are not relevant until the AI slice |

| ID | Observable acceptance case | Verification seam / remaining owner |
| --- | --- | --- |
| F02-DEL-AC1 | Only a current Root session can preview/schedule/cancel/retry/read receipts; members and fully privileged Organization admins fail through HTTP and direct database execution | Root routes + real-role PostgreSQL; Core owner |
| F02-DEL-AC2 | Preview identifies the exact org and truthful aggregate counts, handles unavailable/empty data, and never exposes private metadata | API + rendered shared UI; Core/UI owners |
| F02-DEL-AC3 | Wrong password/name, missing acknowledgement/reason, revoked/recovered session, stale revision, CSRF/origin failure, throttle and failed audit leave the org unchanged | Root API/system-auth + PostgreSQL; Core owner |
| F02-DEL-AC4 | Success atomically stores one operation, original status and exact 30-day deadline with audit/notices; replay, duplicate click, two tabs and lost response create no extra operation | Root API + concurrent PostgreSQL; Core owner |
| F02-DEL-AC5 | Stale member/IAM/Root content links, files, shares, private workspace, uploads, search/graph counts and citations/history deny subsequent protected access after scheduling | Real API/RLS across surfaces, connected browser/desktop; Core/UI owners |
| F02-DEL-AC6 | Review, activation, retention, notification and AI work racing with scheduling cannot mutate/reveal locked content; pending objects are not erased during the recovery window | Worker/API integration with controlled concurrency; Core/AI owners |
| F02-DEL-AC7 | Before deadline, cancellation restores each original status without widening pre-existing grants; revoked invitation tokens stay invalid and expired work is revalidated | Clock-controlled API + PostgreSQL; Core owner |
| F02-DEL-AC8 | Exact deadline, simultaneous cancel/claim, delayed worker and retry cannot bypass the window or restore a purging org | Clock-controlled concurrent PostgreSQL; Core owner |
| F02-DEL-AC9 | Scheduling/cancel notices reach the durable external-channel queue, exclude hidden Root and pending invitees, deduplicate retries, handle stale delivery and truthfully report mail failures; missing mail transport makes scheduling unavailable | Outbox/email contract + gated synthetic SMTP; Core owner |
| F02-DEL-AC10 | All canonical/derived/private/trash/history objects in scope are erased; identities, system roles, other orgs and referenced surviving files remain | Two-org real PostgreSQL + isolated filesystem + disposable Chroma; Core/AI owners |
| F02-DEL-AC11 | Every cleanup-stage failure, timeout, duplicate worker claim and crash before/after external removal resumes safely, never loses pending refs or falsely completes | Worker integration with injected crash points; Core owner |
| F02-DEL-AC12 | Late/timed-out AI writes and restarts of the single supported AI replica remain fenced; other topologies refuse scheduling; all candidate/retired/orphan vectors are removed and verified | Python/Core protocol + disposable Chroma; AI/Core owners |
| F02-DEL-AC13 | Finalization and minimal receipt are atomic; status survives org deletion; last-org deletion preserves Root/setup and accounts see other/no workspaces | PostgreSQL + Root/member shell tests; Core/UI owners |
| F02-DEL-AC14 | Loading/error/denied/uncertain/due/failed/completed states, repeated/long names, keyboard/focus, zoom, reduced motion and supported sizes behave consistently | Shared UI tests and actual web/Windows walkthrough; UI owner |
| F02-DEL-AC15 | Full ownership handoff, old-client behavior, additive migrations and mixed Core/AI version refusal preserve access isolation and disable unavailable scheduling | Disposable migration/role rehearsal + contract compatibility; Core/AI/operator owners |
| F02-DEL-AC16 | Org audit history is erased; receipts are removed after 6 months; backups are configured to expire within 6 months; restoration with a newer deletion ledger cannot serve or reindex the deleted org; unconfigured expiry disables scheduling | Isolated restore rehearsal; accountable maintainer/operator |

## Delivery, decisions and history

- 2026-12-02, revision 1: records the product proposal accepted on 2026-12-01, source comparison, proposed engineering design, acceptance and [implementation plan](PLAN.md). No feature code, migration or deployment is delivered.
- Rejected product alternatives: immediate cascade-delete (no recovery or cross-store completion); archive-only (retains data rather than deleting); IAM deletion (widens ADR 0041); support-only deletion (unnecessary mandatory dependency for self-hosted Root).
- 2026-12-02, revision 7: merged with staging `d11aa99`, which took migration `0112` (Flow 4 governance and case links). Lifecycle notices moved to migration `0113` without behavior changes.
- 2026-12-02, revision 6: slice 2 implemented on `feat/organization-deletion-notices` (migration `0113`): lifecycle notices as email-only envelopes in the existing notification storage, a dedicated worker through reviewed definers, and Root's aggregate delivery counts. The engineering prerequisite "typed durable external notices using existing storage" is resolved by the design under [Lifecycle notice delivery](#lifecycle-notice-delivery).
- 2026-12-02, revision 5: merged with staging `219b607`, which took migration `0110` (workspace PDF unification) and dropped `uploaded_pdf`. This work moved to migration `0111`; the preview no longer reports a separate uploaded-PDF count, because those files are now private items and already counted there.
- 2026-12-02, revision 4: merged with staging `a4a3619`, which had already taken migration `0109` (self-approval) and ADR number `0042` (workspace publishing). This work moved to migration `0110` and ADR `0044` without behavior changes.
- 2026-12-02, revision 3: slice 1 implemented on `feat/organization-deletion` (migration `0111`, Root lifecycle routes, shared UI). Field `deletion_progress_json` is named `deletion_progress` to match the post-`0092` naming, and the requester id has no cross-schema foreign key.
- 2026-12-02, revision 2: the maintainer decided that the org's audit history is erased with the org, the receipt and backups are kept 6 months, and no Linear tracking is needed. The maintainer also confirmed the coding agent's proposals the same day: v1 supports a single AI replica; pending invitees are not notified; missing mail transport disables scheduling; the 30-day window is never shortened, including on staging (tests use controlled clocks).
- 2026-12-06, revision 8: the purge slice adds migration `0119`, the single-replica AI fence, file-reference checks, the Root retry and receipt screens, and recovery-ledger reconciliation. See the [purge implementation](#purge-implementation-on-staging-base-dbf4f701) and [verification evidence](PLAN.md#resume-checkpoint).

### Resume checkpoint

- The local purge implementation targets staging `dbf4f701` on `feat/organization-deletion-purge`. The inspected main baseline is `fdaba40c`.
- The maintainer authorized opening the feature PR into staging. The [plan](PLAN.md#resume-checkpoint) records local verification and the remaining rollout checks.
- Before enabling scheduling, verify the target installation's six-month backup expiry, restore reconciliation, configured mail transport and AI topology. Interactive web/Windows walkthroughs and representative demo-load timing remain outstanding. Merge and deployment require their own authorization.

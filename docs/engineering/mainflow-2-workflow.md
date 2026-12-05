# Mainflow 2 — current workflow and verification boundary

This is the current Flow 2 contract: how an organization member turns knowledge into a reviewed, published snapshot. It describes what the code on this branch does, and names what the decisions describe but the code does not yet implement.

Earlier `mainflow-2-group-0.md`, `mainflow-2-group-1-create.md` and `mainflow-2-group-2-review-queue.md` document incremental slices. Their statements about absent routes and the ARD-29 worktree are historical. Indexing and activation after approval belong to Mainflow 3; see the [Mainflow 3 Phase 0 contract](mainflow-3-phase-0-contract.md).

Governing decisions:

| Decision | What it governs |
|---|---|
| [0010](../decisions/0010-audiences-and-system-administration.md) | Audiences are readership only. |
| [0011](../decisions/0011-permission-aware-publication-and-semantic-documents.md) | Approve/Reject only; Organization Admin authority; preparation before activation. |
| [0013](../decisions/0013-audience-breadth-review-levels.md) | Authors no longer classify. |
| [0014](../decisions/0014-author-owns-shared-drafts.md) | The uploader's primary department owns the draft. |
| [0015](../decisions/0015-organization-wide-reviewer-grants.md) | Department and organization reviewer grants. |

All routes below are under `/api/v1/organizations/:organizationId/knowledge` and require an authenticated, active member of that organization.

## 1. Actors

| Actor | Can do |
|---|---|
| **Author** | Owns their working drafts and their submission history. Cannot read another author's draft. |
| **Department reviewer** | Holds an active `DEPARTMENT` reviewer grant for one department. Decides department- and group-only snapshots owned by that department, never their own ([decision 0043](../decisions/0043-self-approval-permission.md) removes the 0033 self-approval). |
| **Organization reviewer** | Holds an active `ORGANIZATION` reviewer grant. Decides snapshots readable by the whole organization, from any department, never their own (decision 0043). |
| **Organization admin and Root** | Organization admins create and deactivate grants for other members (Reviewer grants permission), never for themselves (0041 B2, `403 REVIEWER_GRANT_SELF`). Under [decision 0041](../decisions/0041-root-and-iam-administration.md) an Organization admin decides submissions only with a matching grant, like any reviewer; only the installation Root decides without a grant, in every department. [Decision 0048](../decisions/0048-iam-review-all-submissions.md) adds the Root-toggled Review all submissions permission (off by default): an Organization admin holding it decides other people's submissions in every department without a grant, as Root does, and acts as every reviewer grant for published documents (responsible view, renewal, Flow 4 maintenance, Graph monitor). Under [decision 0043](../decisions/0043-self-approval-permission.md) (replacing B1) Root decides its own submissions, and an Organization admin decides their own, of any request type and without a grant, only while Root has enabled their Self-approval permission (off by default). Otherwise their own submissions are absent from their queue. Every self-decision is audited `selfApproved: true` and not shown in the UI. Admin status grants no published-content readership by itself; Root reads every publication. |
| **Reader** | Any member whose current audience membership admits them to the active publication. |

## 2. Lifecycle

```text
working draft (versions 1, 2, 3 …; stays editable)
   └─ submit ─▶ submission PENDING_REVIEW   (one open submission per draft)
                  ├─ reject  ─▶ REJECTED                (never published; author may submit again)
                  └─ approve ─▶ APPROVED / PREPARING
                                   ├─ index ready ─▶ APPROVED / ACTIVE      (becomes the current publication)
                                   ├─ index fails ─▶ APPROVED / FAILED      (current publication unchanged)
                                   └─ newer snapshot already published ─▶ APPROVED / SUPERSEDED
```

- Submission `status` is `PENDING_REVIEW`, `APPROVED`, `REJECTED` or `WITHDRAWN`. No route currently produces `WITHDRAWN`; see §11.
- `publication_state` is `NONE` until approval, then `PREPARING`, `ACTIVE`, `FAILED` or `SUPERSEDED`.
- Activation is monotonic (migration 0021): an older delayed index job cannot replace a newer published snapshot. The previous active submission becomes `SUPERSEDED` when a newer one activates.

## 3. Authoring

### Listing the author's work

`GET /drafts` and `GET /submissions` return recent items first under the current membership's access rules. Each request accepts `limit` from 1 through 100 and an opaque `cursor` from the previous response. Without a limit the API returns up to 100 items. If there are further authorized items, the response includes `nextCursor`. Web and Electron follow the cursor before filtering and showing 10 results per page.

### Creating a shared draft

There are three ways to create a draft. Each requires a UUID `Idempotency-Key` header. Replaying the same key with the same request returns the existing draft (200); the same key with a different request returns 409 `IDEMPOTENCY_CONFLICT`.

| Route | Creates | Notes |
|---|---|---|
| `POST /drafts/new` | A draft written in Arden's editor | Title (at most 200 code points; the UI limits it to 160) and a Semantic Document body (at most 100 000 bytes, see [semantic-document-v1.md](semantic-document-v1.md)). |
| `POST /drafts/pdf` | A draft from an uploaded PDF | Base64 PDF, at most 5 MB, must start with `%PDF-`. The original file is kept for review and download; it is not converted into editable text, and its body cannot be edited later. |
| `POST /drafts` | **Contribute a copy** of one saved private-note version | Only the note's owner may copy it. The private original and its protected object stay private and unchanged. Unsupported note versions return 409 `SOURCE_NOT_SUPPORTED`. |

`classification` is optional on all three routes and defaults to `INTERNAL` (0013). The UI never sends it.

### Editing and sharing settings

- `GET /drafts` lists only the actor's drafts. `GET /drafts/:id` reopens one.
## Workspace PDFs and direct sharing

**My Workspace** manages private Notes and PDF originals in one inventory. **Publishing** manages working drafts and opens the exact reviewed submission. Creating a draft copies the selected personal item into a separate working object.

The compatibility `/knowledge/uploaded-pdfs` routes used by Root and released clients keep their existing request and response shapes. They now list, create, read, rename and remove workspace PDF records. `POST /knowledge/drafts/pdf` still accepts exactly one of `pdfBase64` and `uploadedPdfId`. Existing direct shares that pin a PDF remain readable under the same share ID. New shares from My Workspace follow the saved current file. A share never grants access to the owner's workspace.

Migration `0110_unify_workspace_pdfs.sql` is operator-class. Before switching images, quiesce the old API and other database writers. Back up and restore the selected database, migration ledger and private objects together. Rehearse `0110` against the restore with the reviewed operator identity. The migration preserves existing IDs and file references and uses the ownership established by `0107`. It drops `uploaded_pdf` after transferring documents and grants. Confirm the existing owner and restricted EXECUTE grant of `list_shared_company_files` before reopening traffic.

Installations upgrading from before `0107` must run the protected PDF detachment first. On an isolated restore use `pnpm --filter @arden/api db:detach-uploaded-pdfs --local <expected-db>`. On a shared environment use `node dist/db/detach-uploaded-pdfs.js --shared <expected-db>` with the verified migration connection and mounted private storage. The command copies each referenced file before `0107` removes its temporary working-version link.

After applying `0110`, activate the matching API, then verify both owner and recipient paths. Compare object checksums, confirm an unrelated member cannot see the PDF, test that a pinned share still shows the original bytes after replacement, and check that working, submitted and published copies still open after the original is trashed. If the cutover fails after committing, use an approved forward fix or restore the verified backup before restarting the old API. The previous image expects the retired table.

- `GET/POST /drafts/:id/shares` lists or grants direct viewing of an owned PDF to active members of the organization. `POST /drafts/:id/shares/:shareId/revoke` and `POST /drafts/:id/shares/revoke-all` remove access. The grant pins the sealed working version and saved title. Recipients use `/api/v1/organizations/:organizationId/shared-with-me`. Direct shares use the organization's sharing rules and do not create a review request, a reader policy or an indexing run.
- `POST /drafts/:id/delete` requires the draft's current `If-Match` revision. It archives eligible drafts and ends access through their direct share links. Pending or approved submissions block deletion. The author can still open the exact snapshot attached to a retained submission.
  - Desktop IPC accepts only the bodyless POST with a revision and no idempotency key, query or custom timeout. Migration `0101_delete_unfinished_drafts.sql` supplies draft disposal; the superseded PR #141 migration `0097_delete_unfinished_drafts.sql` must not be applied alongside it.
- `GET /drafts/:id/versions` lists the author's saved content-version IDs, numbers, MIME types and save times. `GET /drafts/:id/versions/:versionId` reads one immutable saved body or PDF for a read-only History preview. Both routes return 404 for another member or organization and `Cache-Control: no-store`; content URI/hash remain server-side. These version records do not snapshot the draft's mutable title or classification. Under [decision 0040](../decisions/0040-published-version-history-and-update-review-diff.md) (migration `0093`), a save overwrites the document's one open `working_version` (`version_no` and the ETag still advance) instead of adding a row; submitting seals that version, and the next save after the request ends opens a new one. A content object a save replaced is erased after commit unless a sealed version or submission still uses it. The web and desktop editor saves automatically about a second after the author stops editing and has no Save button; Submit saves pending changes first, and Back saves before leaving.
- `PATCH /drafts/:id` saves a new immutable version.
  - It requires `If-Match: "<current version>"`: missing → 428 `PRECONDITION_REQUIRED`; stale → 412 `VERSION_CONFLICT`.
  - A PDF draft's body cannot be edited (400).
  - Invalid metadata returns 400 `INVALID_METADATA`.
- The author chooses **Target Readers**: everyone in the organization, one department, or selected members. Core validates the reader selection and determines the review scope. [Decision 0039](../decisions/0039-remove-reader-group-management.md) retired audience groups.
- **Ownership (0014):** the author owns the draft. Its responsible department is the author's active **primary department**, set by the server on every save.
  - A client may omit the field or repeat that value. Any other department is rejected.
  - The UI shows "Owned by you · reviewed by {department}" instead of a department picker.
- `GET /options` returns:
  - the available departments;
  - `primaryDepartmentId`;
  - `organizationReviewerAvailable` — only whether an active organization reviewer exists, never who.
- The working draft stays editable while a submission is pending. The frozen submission does not change.

### Target Readers rollout (historical notes)

These notes record the transitional API and database used before the schema cutover. Current authoring, review, and publication use Target Readers as described in the [product contract](../product/knowledge-lifecycle.md).

- **Provenance:** Flow 2 task list (team planning artifact, exported 2026-11-10; BM04 RF-03/RF-04), tasks T1.1, T1.3 and T1.4, requested by the maintainer for implementation. Accountable decision owner: unknown; confirmation needed. Decision state: proposed for the audience replacement (T1.2/T1.6 still need an informed decision against [0010](../decisions/0010-audiences-and-system-administration.md)); the additive slice below is implemented.
- **Modes:** `ORGANIZATION` (every active member), `DEPARTMENT` (active members whose current department — an active department membership in an active department — matches), `SELECTED_MEMBERS` (1–100 distinct active members of the same organization; one reader since [decision 0049](../decisions/0049-single-selected-reader.md)).
- **Save:** `PATCH /drafts/:id` accepts optional `targetReaders: { mode, departmentId?, memberIds? }`. Absent keeps the saved readers. Present must pass `TargetReaderPolicy.validateSelection`; otherwise 400 `INVALID_TARGET_READERS` with `error.field` (`targetReaders.mode`, `.departmentId` or `.memberIds`) and no new version. A valid save stores a new immutable `reader_selection` (revision + 1); reads return `targetReaders` with members in the author's order.
- **Submit** freezes the draft selection as `shared_submission.proposed_selection_id` (returned as `proposedTargetReaders`). The snapshot trigger keeps it immutable.
- **Approve with approved readers (T2.1, migration 0025):** `POST /reviews/:id/decisions` accepts optional `approvedReaders: { mode, departmentId?, memberIds? }`.
  - Absent: the approved readers (A) are a copy of the proposed readers (P), stored as their own `reader_selection` row.
  - A may keep or narrow P, never widen it. ORGANIZATION → any valid mode; DEPARTMENT d → DEPARTMENT d, or 1–100 members whose current department is d at decision time; SELECTED_MEMBERS S → a subset of S with at least 1 member (decision 0049). Otherwise 409 `READERS_WIDENED`.
  - A must also pass `validateSelection`; otherwise 400 `INVALID_READERS` with `error.field` (`approvedReaders.*`). REJECT with readers → 400 `INVALID_REQUEST`. A legacy submission without P approves as before; readers on it → 400 `READERS_NOT_SUPPORTED`.
  - Reader checks run after snapshot and reviewer authorization in the same locked transaction, so an unauthorized caller gets 404. Replays compare readers as a set; the same key with different readers → 409 `REVIEW_CONFLICT`.
  - The decision row carries `approved_selection_id`; the approval UPDATE copies it to the submission exactly once (trigger-enforced). The audit event adds `proposedReaders`, `approvedReaders` (mode, department, member count) and `narrowed`.
  - `GET /reviews/:id` returns `proposedReaders` (`mode`, `department {id,name}`, `members [{membershipId, displayName}]`) for authorized reviewers. Submissions return `approvedTargetReaders`.
  - Open question: a member approved under DEPARTMENT d → SELECTED_MEMBERS stays a reader if they later leave d, because A is a frozen list. Decision owner: unknown; confirmation needed.
- **Legacy audiences → Target Readers (T1.2, migration 0028):** a forward-only backfill gives every current publication without readers a selection that admits nobody its legacy audience does not admit today. ALL_MEMBERS at organization scope → ORGANIZATION; a department scope whose current members all hold the department audience → DEPARTMENT; anything else (groups, partial departments, mixed audiences) → SELECTED_MEMBERS frozen to the exact current readers (2–100). A publication read by fewer than 2 (including nobody) or more than 100 members that fits no mode stays on the audience path and is reported as `UNMAPPED`. The migration raises a NOTICE with the before/after reader counts per publication and fails if any mapped publication would gain a reader. `SELECT * FROM arden.migrate_publication_readers(false)` prints the same report at any time (operator role only). Audience tables, columns and policies stay until T1.6.
  - **Authority after cutover:** once a publication has Target Readers, that selection is the source of read entitlement. Removing someone from an old Audience does not revoke their Target Readers entitlement; adding someone to that Audience does not add them to a frozen selected-member list. Revoke through a governed Target Readers change or suspend organization membership. Current account/organization/membership and applicable department checks still apply. Publications reported as `UNMAPPED` retain the legacy audience path.
  - **Decision provenance:** on 2026-11-12 the requesting maintainer explicitly chose Target Readers authority after comparing it with the earlier dual-check contract, including the lost legacy-Audience revocation effect. This supersedes the earlier T1.2 statement that both readership policies must admit every mapped reader, and refines [0010](../decisions/0010-audiences-and-system-administration.md) for mapped publications as recorded in [0020](../decisions/0020-knowledge-management-catalog.md). Separate consultation with the earlier author is not established. Physical removal of the legacy schema remains separate work; keeping it does not make it a second entitlement source. The operator report remains useful for initial mapping/legacy comparisons, not an ongoing Target Readers authorization audit.
- Audience readiness rules for submit are unchanged in this slice.

### Contribution metadata (Flow 2 T3.1, migration 0027)

- **Integration status:** this section describes retained compatibility storage. [KM-v1](../product/graph-ai-and-work.md#knowledge-management-refinement-km-v1-accepted-12-november-2026) owns the standardized form: fixed Type (including Lessons Learned), one Topic and conditional Change Note. The legacy General category is not a canonical Type, and Keywords do not return to the form.
- **Provenance:** Flow 2 task list T3.1 (BM04 RF-03), requested by the maintainer on 2026-11-11. The task does not name the categories; the maintainer confirmed on 2026-11-12 the five defaults proposed in the task conversation: Policy, Procedure, Guide, Reference and General (the default).
- `document_category`: every organization has the five defaults, seeded by a trigger on organization creation and backfilled for existing organizations. A category is a browse/filter label and grants no access. Members read only their organization's categories.
- `shared_draft` gains `category_id`, `keywords` (at most 20 distinct entries of 1–50 characters) and `change_description` (≤ 2000 characters). They are nullable working fields so Save draft accepts an incomplete form; T3.2 validates them on Submit. Existing documents got their organization's default category.
- `shared_submission` gains frozen copies of the same three fields, part of the immutable snapshot tuple.
- `document_relationship` links two documents (`RELATED`, `REFERENCES`, `SUPERSEDES`) of the same organization; composite foreign keys make a cross-organization link impossible, and only the source document's author can add or remove a link. The API and screens for these fields are T3.2/T3.3.

## 4. Submitting

- `POST /drafts/:id/submit` requires `If-Match` and an `Idempotency-Key`. It freezes the exact current version:
  - content URI and hash, MIME type and title;
  - responsible department, review scope, and proposed Target Readers;
  - the legacy classification value;
  - `review_rule = GRANT_SCOPE`.
- Submission is ready only when:
  - the author has an active primary department, and it equals the stored responsible department;
  - a target scope is set;
  - a valid, enforceable Target Readers selection is set.
- A draft that is not ready returns 409 `DRAFT_NOT_READY`. Another open submission, or an already-submitted version, returns 409 `SUBMISSION_CONFLICT`.
- `GET /submissions` lists the actor's own submissions. Release Document → My Contributions uses it for status and history.
- **Withdraw (T5.1, FR-DOC-06, migration 0029):** `POST /submissions/:id/withdraw` lets the author withdraw their own `PENDING_REVIEW` submission. It becomes `WITHDRAWN`, leaves every review queue and frees the document for a new submission; the draft is kept. Another member's or an unknown submission → 404 `RESOURCE_NOT_AVAILABLE`; a decided one → 409 `SUBMISSION_NOT_PENDING`; repeating a completed withdrawal returns it again (200). A trigger makes `WITHDRAWN` reachable only from `PENDING_REVIEW` and final; an RLS policy lets only the submitting author make that change.

### Reader-change and withdrawal requests (T6.1/T6.2, migrations 0034–0035)

- **Request (T6.1):** `POST /documents/:documentId/change-requests` with an `Idempotency-Key` and `{ type: "READER_CHANGE" | "WITHDRAWAL", reason, targetReaders? }` lets the author of a published document ask to change its readers or to withdraw it. The reason is required (1–1000 characters). `READER_CHANGE` requires `targetReaders` (validated like a draft save; 400 `INVALID_TARGET_READERS` with `error.field`); `WITHDRAWAL` refuses them (400 `INVALID_REQUEST`). A document without a current publication → 409 `DOCUMENT_NOT_PUBLISHED`; another pending request or submission for the document → 409 `SUBMISSION_CONFLICT`; another member or an unknown document → 404. The same key replays the request (200).
- The request is a `shared_submission` with `request_type`, `request_reason` and `target_published_version_id`. It repeats the current publication's frozen snapshot and KM-v1 metadata (not the working draft's), so it routes to the same reviewers; new readers are its proposed readers. A trigger verifies the requester is the author and the snapshot is the current publication's. While it is pending, the current version and readers do not change. It appears in the review queue with `requestType`; submissions and reviews return `requestType` and `requestReason`. The author can withdraw it (T5.1).
- **Approval (T6.2):** the same `POST /reviews/:id/decisions` route. A reader change is approved with its proposed readers kept or narrowed as in T2.1 (`approvedReaders`); the approved readers then become the readers of the current publication (same version and content) on the next request. An approved withdrawal deletes the current pointer, so the document leaves the library, document detail, search, Ask Arden sources and citation rechecks on the next request; the released submission's `publicationState` becomes `WITHDRAWN`; versions stay for history. There is no restore: publishing again is a new content submission, which the 0021 high-water mark still orders. The request itself ends `APPROVED` with `publicationState` `NONE`. Approval returns 409 `PUBLICATION_CHANGED` when the request no longer names the current publication or, for a withdrawal, while a newer approved version is still being prepared; the reviewer can still reject. The database applies the change in the decision transaction through the reviewed SECURITY DEFINER `apply_publication_change` (activation lock; a stale or repeated application is refused with 40001). The decision audit event adds `requestType` and `publishedVersionId`.
- **Share notifications (F21-AC10, migration 0043):** after approval changes the reader selection on an existing publication, PostgreSQL writes one notification and outbox row per active recipient allowed by both the frozen audience and approved Target Readers, excluding the requester. `SELECTED_MEMBERS` produces `DOCUMENT_SHARED_PERSONAL`; `DEPARTMENT` or `ORGANIZATION` produces `DOCUMENT_SHARED_GROUP`. The notice names the requester and publication title, and contains no document body/excerpt. Publication activation keeps its separate `PUBLICATION_ACTIVE` event. A future Share button should submit the corresponding reviewer-approved reader selection; the button itself is not part of this notification change.
- Provenance: Flow 2 task list T6.1/T6.2 and SDD S-16, requested by the maintainer on 2026-11-12 and 2026-11-14. Only the author can request in this slice; the SDD also names the responsible reviewer, and the Org Admin and responsible-reviewer path is T6.3 (decision 0023 and the author retry, §7). Screens: T2.2 and T6.4 below.

- **Read access in Reviews (T2.2).** The decision island shows the proposed readers below Submitted details. Approving them sends no `approvedReaders`. **Edit** opens the eligible choices. An organization proposal can be limited to one department or selected members. A department proposal can be limited to its active members, including secondary memberships, via a directory lookup tied to the assigned review. A selected-member proposal can be limited to a subset of at least one, with no edit control when only one was submitted (decision 0049). **Apply** uses the edited readers for the pending approval. **Cancel** or Escape keeps the previous selection. **Reset** appears after a change has been applied and restores the proposed readers on Apply. Approve is disabled while the editor is open. Confirmation highlights who can read after publication or after a reader change. It shows the original request only when the reviewer has applied a narrower scope. Open a selected-member summary to see the names in a centered modal. Hover or focus a tag to see the email. Remove members from the approved list with the control next to each name, then Apply. Cancel keeps the previous selection. The original request stays read-only. The server enforces the subset and reuses the decision's idempotency key only for the same action and readers. Withdrawal requests have no reader controls. Legacy submissions show a read-only scope when available.
- **Author request screen (T6.4):** in My Contributions, a document with a current publication (`publicationState: ACTIVE`) and no open request offers **Change readers** and **Withdraw document**. Each opens a dialog that states the effect (nothing changes until a reviewer approves; an approved withdrawal removes the document from Library and AI answers, versions stay in history), requires a reason (≤ 1000 characters) and, for a reader change, new Target Readers. It sends `POST /documents/:documentId/change-requests` with one idempotency key per unchanged input, so a retry after an uncertain response does not create a second request. While the request is pending the detail island shows "Request: Reader change/Withdrawal · awaiting review", and **Withdraw request** (T5.1) cancels it with request-specific copy. The desktop main process allowlists this route only as POST with a body and an idempotency key.
- Evidence: `packages/ui/tests/flow2ReaderChanges.test.tsx` (narrowing, incomplete selections, server refusal, withdrawal and legacy cases; request validation, idempotent retry, cancel and hidden states), `apiClient.test.ts` (request bodies/headers) and `apps/desktop/src/main/apiRequestPolicy.test.ts`. Not yet exercised against a running API and PostgreSQL or in Electron.

Review UI safety: the pending queue labels reader-change/withdrawal requests. The decision pane
shows their request type and reason, and confirmation/success copy describes the actual effect
(replace readers or remove from Library/AI), never preparation of a new version. Cancel sends
no decision. This corrects presentation of existing approved T6.2 behavior; it adds no new
request-management capability or permission. `reviewRequest.test.tsx` exercises the real page
with synthetic API boundaries for all three request types.

### Retired Audience and Team/Project API fields

Draft, submission, review, publication, and reviewer-grant responses omit `audienceIds`, `teamTag`, and `projectTag`. Draft updates (including PDF replacement) and reviewer-grant creation reject these keys with `400 INVALID_REQUEST` even when the value is null or an empty array. Validation happens before the write. A draft update without `targetReaders` preserves the saved selection.

Release the updated Web and Core together. Before enabling the strict contract, verify that supported installed Electron versions and other consumers send the current payloads. The fields were already removed from PostgreSQL in the 54-table cutover.

## 5. Reviewer grants (Organization Admin)

- `GET /reviewer-grants` lists the organization's grants (Organization Admin holding the Reviewer grants IAM permission, decision 0041 C1; the same permission gates creation and deactivation).
- `POST /reviewer-grants` creates one:
  - `scope` is `DEPARTMENT` (default) or `ORGANIZATION`.
  - `departmentId` is required for Department scope and forbidden for Organization scope (400 otherwise).
  - `validUntil` is optional.
  - `classifications` and `level` are optional legacy fields: new grants store all classifications and `STANDARD`, and the product no longer shows levels.
  - A grant for the requesting admin's own membership returns 403 `REVIEWER_GRANT_SELF` (decision 0041 B2); migration `0095` refuses such an insert in the database too. Existing grants are unchanged.
  - A second effective grant with the same reviewer, scope, department and legacy classification/level coverage returns 409 `REVIEWER_GRANT_EXISTS`. Migration `0031` deactivates earlier exact duplicates, keeps the oldest grant, and records an audit event; distinct legacy classification/level coverage remains available for frozen pending submissions. Apply it only through the reviewed migration path after a disposable database rehearsal.
- `POST /reviewer-grants/:grantId/deactivate` deactivates a grant (204).
- Every queue, detail and decision request rechecks the reviewer's current membership and grant.

## 6. Review

| Frozen readers of the snapshot | Who may decide |
|---|---|
| Department audience, or groups only (including groups spanning several departments) | An active `DEPARTMENT` grant for the responsible department |
| Includes the organization audience | An active `ORGANIZATION` grant |
| Any snapshot except their own | Root (decision 0041). An Organization admin needs the matching grant above, like any reviewer. |

- Scopes are disjoint (0015). An organization grant does not decide department or group snapshots, and a department grant does not decide new organization-wide snapshots.
- Group composition never changes who reviews.
- The grant must match the review scope and be within its validity window. Under decision 0043 nobody decides their own submission (the request's submitter) with a grant: only Root and an Organization admin with Self-approval decide their own, without one. A requester therefore decides their own on-behalf renewal only as Root or as an Organization admin with Self-approval. Renewals asked on behalf of an active author are decided by that author alone for 3 days or until expiry (decision 0032), then by matching reviewers and Root; an Organization admin decides other people's requests only with a matching grant or Review all submissions (decision 0048). PostgreSQL checks this authority for every decision, with or without a snapshot (migrations `0100`, `0109` and `0116`).
- **Transition:** submissions that existed before migration 0022 carry `review_rule = LEGACY`.
  - A legacy organization-wide submission may also be decided by a Department grant for the responsible department with level `SPECIALIST` or `SENIOR`.
  - Legacy `CONFIDENTIAL` and `RESTRICTED` values keep their classification checks; `RESTRICTED` still needs `SPECIALIST` or `SENIOR`.
- `GET /reviews` returns metadata (not protected text) for pending submissions the actor may decide. Root sees every pending submission in the organization, its own included (the Root workspace groups them by department); an Organization admin sees those its grants cover, or every other member's when it holds Review all submissions, plus its own when it holds Self-approval (decisions 0041, 0043 and 0048). Nobody else sees their own submission in the queue.
  - `items` also carry `versionNo` and `authorName`; `decided` lists the submissions this reviewer approved or rejected (newest first, up to 100, read-only) for the REV-02 Reviews list.
  - If the frozen audiences are no longer enforceable, the item is `approvalBlocked`: rejection remains possible, approval does not.
  - The Reviews client shows the board when this request completes. It loads department labels separately and refreshes the queue after a decision. Home publications/catalog and the author's contribution history load on their own screens, outside the review board's loading path.
- `GET /reviews/:submissionId` reauthorizes, loads the exact frozen content, and reauthorizes again before responding.
- `POST /reviews/:submissionId/decisions`:
  - **Request:** `action` (`APPROVE` or `REJECT`), `expectedSnapshotVersionId`, `expectedContentHash`, an optional `comment`, and a UUID `Idempotency-Key`.
  - **Rejection:** requires a comment (400 `COMMENT_REQUIRED`). It is recorded and never publishes.
  - **Approval:** locks the submission, rechecks authority and audience, records the immutable decision and audit event, and moves the snapshot to `PREPARING`. It does not replace the current publication.
  - **Errors:** a stale snapshot or changed submission returns 409. An unauthorized actor gets 404 without learning that the submission exists.
  - There is no "request revision" outcome (0011).
- The author may keep editing the working draft throughout review. They can submit a new snapshot once the open submission closes.

## 7. Publication preparation and activation

Approval hands the exact snapshot to the Mainflow 3 indexing pipeline (migrations 0019 and 0021).

- When a complete index generation is ready, it atomically becomes the current publication (`knowledge_current_publication`) and the submission becomes `ACTIVE`.
- A failed generation leaves the current publication unchanged (`FAILED`).
- A generation older than an already-published snapshot is `SUPERSEDED`.
- There is no human publisher role.

### Governance: catalog, inspection, withdrawal and reports (T6.3, decisions 0023/0024, migrations 0037/0038)

- **Catalog.** `GET /governance/publications` (Organization Admin only, 404 otherwise) lists each current publication with metadata only:
  - title, responsible department, sharing kind, version, publication date;
  - the number of open reports;
  - `readable` when the Admin already reads it.

  It shows no reader count, names or content.
- **Inspection.**
  - `POST /governance/publications/:documentId/inspections` with `{reason}` (1–1000 characters) records `KNOWLEDGE_GOVERNANCE_INSPECTION_OPENED` with the reason, then returns `inspectionId`.
  - A reader Admin gets 409 `ALREADY_A_READER` and uses the Library.
  - `GET /governance/inspections/:inspectionId` serves the content and reader names while the inspection is live: same Admin, still Organization Admin, under 15 minutes idle and 2 hours total, same current version. Otherwise it returns 404 `INSPECTION_ENDED`.
- **Responsible view.**
  - `GET /documents/:documentId/responsible-view` serves the current publication, read-only and without reader names, to the reviewer with the current grant for its scope. That is an Organization grant for organization-wide readers, otherwise a Department grant for the responsible department.
  - The author is excluded.
- **Direct withdrawal.**
  - `POST /documents/:documentId/withdrawal` with `{reason}`, only by a current Organization Admin in this organization (0024). Matching reviewer grants do not authorize this endpoint. It removes the current pointer and marks the released submission `WITHDRAWN` with `withdrawal {by: ORGANIZATION_ADMIN, reason, at}`. Historical reviewer provenance remains readable.
  - It closes the document's open reports and writes `KNOWLEDGE_PUBLICATION_WITHDRAWN`.
  - It is refused with 409 `NEWER_VERSION_PREPARING` while a newer approved version is preparing; otherwise not found.
- **Reports.**
  - `POST /published/:publishedVersionId/reports` with `{message}`, by a member who reads the current publication; the insert policy rechecks this. A second open report from the same member is 409 `ALREADY_REPORTED`.
  - `GET /reports` lists open reports to the responsible reviewers and all of them to Organization Admins.
  - `POST /reports/:reportId/dismiss` closes a report with an audit event.
- **No inspection notifications** are sent in this release, explicitly deferred by decision 0024. Audit is still mandatory and is not notification delivery. Existing report visibility/dismissal and author withdrawal-request review remain unchanged.

### Retrying a failed preparation (T6.3 retry, migration 0036)

- **Automatic retries** cover about 15 minutes: 6 attempts with a backoff of 30 s doubling to 8 min (capped at 15 min). Before 0036 they covered about 15 seconds (3 attempts, 5 s and 10 s), so a short Arden-AI restart left approvals `FAILED`. Jobs created before 0036 keep their own budget of 3.
- **Failure kind.** The terminal failure code is copied to `shared_submission.publication_failure_code` and shown to the author as one kind (`knowledge_publication_failure_kind`):
  - `TEMPORARY`: `AI_SERVICE_UNAVAILABLE`, HTTP 408/429/5xx from Arden-AI, `INDEXING_UNEXPECTED_FAILURE`, `INDEXING_LEASE_EXHAUSTED`.
  - `CONTENT`: HTTP 400/413/415/422 from Arden-AI, `AI_MANIFEST_TOO_LARGE`. The author fixes the file and submits again.
  - `SYSTEM`: everything else, including invalid AI output and `SNAPSHOT_INTEGRITY_FAILURE`. Trying again cannot help.
- **Author retry.** `POST /submissions/:submissionId/publication-retry` (no body, no idempotency key: idempotent by state) restarts preparation of the same immutable snapshot for its submitting author, as an active member, only after a `TEMPORARY` failure. It resets the generation and job (fresh budget of 6) and the submission to `PREPARING`, writes `KNOWLEDGE_PUBLICATION_RETRIED`, and needs no new review. A repeat while preparing is a no-op. Another member's or an unknown submission is 404; other outcomes are 409 `PUBLICATION_NOT_FAILED`, `PUBLICATION_NOT_RETRYABLE` or `PUBLICATION_SUPERSEDED` (this snapshot or a newer one of the document already has a published version, the 0021 high-water mark). Activation still goes through `complete_knowledge_index_job`.
- **Screen.** My Contributions shows "Not published" with the kind's explanation for a `FAILED` approved version, and **Try again** only for `TEMPORARY`.
- **Not included:** an operator bulk requeue after an outage and Organization Admin retry (Organization Admin cannot see another member's unpublished submission under decision 0010).

## 8. Reading published knowledge

- `GET /published` returns only current active publications. Under ADR 0040, `GET /documents/:documentId/versions` lists published versions newest first, excluding withdrawn publications and requiring readership of both each listed version and the current publication. `GET /published/:id` can also return a superseded version under those two reader checks, with `earlier: true` and `currentPublishedVersionId`; it rechecks authorization after protected content loading. All responses remain `Cache-Control: no-store`. Historical reading does not grant AI, citation, report, Graph or download eligibility.
- `GET /reviews/:submissionId/changes` uses the pending-review authorization contract and the base publication recorded atomically at content submission. `FIRST_PUBLICATION`, `NOT_RECORDED`, `AVAILABLE` and `UNAVAILABLE` are distinct results; `UNAVAILABLE` identifies `NO_TEXT` or `TOO_LARGE` and offers the originals without implying there are no changes. The matching reviewer may inspect the recorded base only within this review, even without ordinary reader access. PDFs compare extracted text in Core and display both originals; no OCR or AI processing is introduced.
- **Readership follows the publication's approved Target Readers (0039).** Core and PostgreSQL policies check the reader selection and current membership. Any reviewer or Organization Admin using the normal reading routes must also qualify under that selection.
- Only current active publications are eligible for Search and Ask Arden (Mainflow 3).
- Unreadable and missing documents return the same 404 `RESOURCE_NOT_AVAILABLE`. Ask Arden also rechecks sources after generation. Publication responses expose the reader mode and department ID, with selected member identities kept private.

## 9. Error responses (current codes)

| Condition | Response |
|---|---|
| Missing or foreign resource, or unauthorized actor | 404 `RESOURCE_NOT_AVAILABLE`, without revealing existence |
| Missing `If-Match` | 428 `PRECONDITION_REQUIRED` |
| Stale draft version on save | 412 `VERSION_CONFLICT` |
| Same idempotency key, different request | 409 `IDEMPOTENCY_CONFLICT` |
| Draft not ready to submit | 409 `DRAFT_NOT_READY` |
| Open submission exists, or version already submitted | 409 `SUBMISSION_CONFLICT` |
| Stale snapshot or changed submission on decision | 409 `REVIEW_CONFLICT` or the denial reason |
| Reject without a comment | 400 `COMMENT_REQUIRED` |
| Invalid metadata, PDF or Semantic Document | 400 `INVALID_METADATA` / `INVALID_PDF` / `INVALID_DOCUMENT` |
| Invalid Target Readers on draft save | 400 `INVALID_TARGET_READERS` with `error.field` |
| Invalid approved readers / readers on a reject / readers on a legacy submission | 400 `INVALID_READERS` (with `error.field`) / `INVALID_REQUEST` / `READERS_NOT_SUPPORTED` |
| Approved readers wider than proposed | 409 `READERS_WIDENED` |
| Withdrawing a submission that is no longer pending | 409 `SUBMISSION_NOT_PENDING` |
| Change request for a document that is not published | 409 `DOCUMENT_NOT_PUBLISHED` |
| Approving a change request whose publication is no longer current, or a withdrawal while a newer version is prepared | 409 `PUBLICATION_CHANGED` |
| Request body fails schema validation | 400 `INVALID_REQUEST` ("The request is invalid.") |

The [Mainflow 3 error taxonomy](mainflow-3-phase-0-contract.md#error-taxonomy) is the target. Some current codes still differ: `SUBMISSION_CONFLICT` rather than `OPEN_RELEASE_CANDIDATE_EXISTS`, and 412 rather than 409 for a stale save.

## 10. Audit events

- **Drafts:** `SHARED_DRAFT_CREATED`, `SHARED_DRAFT_UPDATED`.
- **Submissions and decisions:** `KNOWLEDGE_SUBMITTED`, `KNOWLEDGE_SUBMISSION_WITHDRAWN`, `KNOWLEDGE_CHANGE_REQUESTED` (with `requestType`), `KNOWLEDGE_REVIEW_DECIDED` (with `requestType` for change requests) (with `selfApproved` for a self-decision: by Root or an Organization admin with Self-approval under 0043; older rows may record a reviewer self-decision under 0033 or an Organization Admin self-decision from before 0041 B1).
- **Grants:** `REVIEWER_GRANT_CREATED` (including scope), `REVIEWER_GRANT_DEACTIVATED`.
- **Activation:** `KNOWLEDGE_INDEX_ACTIVATED`, written by the indexing pipeline.

## 11. Described by decisions, not yet implemented

- **Organization Admin cancel of a pending submission.** Out of scope by decision 0023: reviewers reject and authors withdraw (T5.1). Ownership transfer when an author leaves is future work.
- **Notifications** for inspections, withdrawals and reports (decision 0023 records them in audit and the report list only), and an audit viewer screen.
- **Operator retry of `FAILED` preparations.** The author can retry a temporary failure (§7, 0036); there is no operator bulk requeue after an outage.
- **Notifications** to reviewers or authors. None are sent; queues and lists are pulled.
- **Schema contraction.** The `classification` and grant `level` columns remain. The SQL reviewer-eligibility function is broader than the TypeScript policy until then (0015).

## 12. Screens

| Screen | Purpose |
|---|---|
| **Release Document → New submission** | Choose a PDF or write in Arden, fill in the document details, then save a draft or submit for review. |
| **Private Notes → Contribute a copy** | Copy one saved note version into a shared draft and open its editor. |
| **Draft editor** | Edit the content and document details, including Read access. Edits autosave. On submit, review receives the exact saved revision. |
| **Release Document → My Contributions** | Open the author's drafts and see status, reviewer notes, and history. Pending submissions can be withdrawn. Current publications have reader-change and withdrawal request actions. Temporary publication failures offer Retry. |
| **Reviews** | Reported problems for documents in the reviewer's scope (view, withdraw with a reason, dismiss; hidden when there are none), then the queue, frozen document and decision island with an editable Read access section (T2.2) and a pinned Approve/Reject footer. Confirmation happens in place. |
| **Document reader** | "Report a problem" with a required description (decision 0023). |
| **Administration → Documents** | Organization Admin catalog (metadata only), reported problems, Inspect with a reason, Withdraw with a reason (decision 0023). |
| **Home** | Browse document types and Handbooks, open Newly published, or find publications under Shared with me and Other documents. |
| **Knowledge Base** | Search and filter current Organization publications, then open them in the reader (formerly Master List; `/master-list` aliases retained). |
| **Administration → Reviewer access** | Create a "One department" or "Whole organization" grant, list grants, revoke. |

Web and desktop share these screens. The desktop main process allowlists these routes and keeps session tokens outside the renderer.

## 13. Migrations and verification

The migration ledger is `apps/api/migrations`. Flow 2 relies on:

| Migration | Purpose |
|---|---|
| `0009_mainflow_2_authoring.sql` | Authoring. |
| `0010_mainflow_2_submission_review.sql` | Submission and review. |
| `0016_fix_flow2_cross_actor_validation.sql` | Forward fix for cross-actor validation. |
| `0017_audience_and_instance_admin_foundation.sql` | Audiences and their legacy bridge. |
| `0019` / `0021` | Preparation and monotonic activation. |
| `0022_organization_reviewer_grants.sql` | Grant scope and the frozen `review_rule`. |
| `0024_target_reader_selection.sql` | Target Readers: `reader_selection`, `selected_reader`, draft/submission selection columns, RLS and freeze triggers (operator-class). |
| `0025_review_approved_readers.sql` | Approved readers on the decision and submission, publication `reader_selection_id`, restrictive read policy, reviewer reader directory (operator-class). |
| `0026_review_list_authors.sql` | Reviewer-only submitter display names for the Reviews list (REV-02); 19 postgres-owned SECURITY DEFINER routines in total (operator-class). |
| `0027_document_category_relationships.sql` | Categories (five defaults per organization), document keywords/change description, frozen submission copies, `document_relationship`; adds the `seed_document_categories` trigger, 20 postgres-owned SECURITY DEFINER routines in total (operator-class, trusted superuser/BYPASSRLS only). |
| `0028_audience_to_target_readers.sql` | Forward-only backfill of current publications from legacy audiences to Target Readers, with the operator report function (operator-class, trusted superuser/BYPASSRLS only). |
| `0029_withdraw_pending_submission.sql` | Author withdrawal policy and the `PENDING_REVIEW → WITHDRAWN` (final) trigger (operator-class). |
| `0034_publication_change_requests.sql` | `request_type`, `request_reason`, `target_published_version_id`; change requests copy the published version's KM-v1 metadata; replaces two reviewed SECURITY DEFINER validators (operator-class, trusted superuser). |
| `0035_apply_publication_change_requests.sql` | Applies approved reader-change and withdrawal requests (`apply_publication_change`, 24 postgres-owned SECURITY DEFINER routines including Reader AI), `WITHDRAWN` release state, updated decision outcome check (operator-class, trusted superuser). |
| `0037_publication_governance.sql` | Decision 0023: `governance_inspection`, `publication_report` (reader insert policy), withdrawal provenance on `shared_submission`, `governance_current_publication` view, seven routines (catalog, inspection open/use, responsible view, direct withdrawal, report list/dismiss; 32 postgres-owned SECURITY DEFINER routines) (operator-class, trusted superuser). |
| `0036_publication_preparation_retry.sql` | Longer automatic backoff (6 attempts, new jobs; the approval insert policy follows), `publication_failure_code` with its trigger and backfill, `knowledge_publication_failure_kind`, author-only `retry_knowledge_publication` (25 postgres-owned SECURITY DEFINER routines), replaced `fail_knowledge_index_job` (operator-class, trusted superuser). |
| `0038_admin_only_direct_withdrawal.sql` | Decision 0024: forward replacement of `withdraw_publication_directly`; only current Organization Admin may withdraw directly, with reason/audit and Admin provenance. Reviewer read/report handling and reviewed author requests are unchanged. No new trusted function (32 total); operator-class. |
| `0039_in_app_notifications.sql` | Decision 0025: durable inbox/read state, source-transaction triggers and an outbox for authorization-filtered notification events. Adds `notify_arden_notification` (33 postgres-owned SECURITY DEFINER routines total) and a non-bypass worker role with column-limited outbox updates; operator-class. Realtime transports only opaque IDs and is configured separately. |
| `0061_document_share_notifications.sql` | F21-AC10: approved `READER_CHANGE` on an existing publication notifies active approved recipients who pass the frozen audience; `SELECTED_MEMBERS` emits `DOCUMENT_SHARED_PERSONAL`, and `DEPARTMENT`/`ORGANIZATION` emit `DOCUMENT_SHARED_GROUP`. Activation has no share event. Message includes requester name and publication title without body/excerpt; Core rechecks current access before returning details. Adds `notify_arden_publication_share` (35 routines in the current 0001–0043 owner inventory); operator-class. |
| `0068_expired_document_renewal.sql` | Decision 0032: expired publications stay current but leave reader listings and AI; `RENEWAL` change requests (author any time; responsible reviewer or Organization Admin on the author's behalf from 7 days before expiry, or at once for an inactive author) change only Valid until after an authorized decision; idempotent 30/7-day in-app reminders; active-author display names for Home. Decision 0033: removes the submitter exclusion from review decisions (grant still required) and adds the author's priority window for on-behalf renewals (`author_decides_until`, SQLSTATE `AR032`, `decide_on_behalf_renewal`). Change requests (`READER_CHANGE`, `WITHDRAWAL`, `RENEWAL`) check their target through `publication_change_target_state`, so a covering reviewer need not be a reader and does not become one. Replaces 6 and adds 6 reviewed definer routines (53 in the owner inventory); operator-class. |
| `0071_system_console_least_privilege.sql` | F06: separate manager capability, current-account/no-membership checks, transactional membership exclusion, versioned AI usage/price data, minimal answer feedback, referenced content bytes and aggregate-only System Console reports. Adds four SECURITY DEFINER routines; operator-class. |
| `0072_system_admin_isolated_identity.sql` | F06-AC8: isolated `arden_system` schema and `arden_system_auth` non-bypass role for System Admin first-time setup and sign-in, completely separate from Supabase Auth and `arden.user_account`; operator-class. |
| `0073_grant_draft_version_size_update.sql` | Column `UPDATE` grant on `draft_version.content_size_bytes` for the runtime role so referenced storage bytes are recorded on save; operator-class. |
| `0074_system_admin_isolated_lifecycle.sql` | Decision 0010 (2026-11-27): setup closes on the first isolated administrator only; server-side System Admin sessions and shared attempt throttling; administrator lifecycle on `arden_system`; drops runtime-callable `arden.system_console_report` for the `arden_system_auth`-only `arden_system.console_report` (paged contributions/quality, literal search, Private Notes feedback, one source per rating); wall-clock lease check for index usage. 44 baseline/share routines plus 13 Flow 4 signatures (57 total) in the 0001–0074 `arden` owner inventory; three superuser-owned `arden_system` routines; operator-class. |
| `0093_working_version_live_draft.sql` | Decision 0040 rule 1: `working_version.sealed_at`; existing history is sealed; `protect_working_version()` (invoker) replaces the blanket immutability function behind `trg_shared_draft_version_immutable` and policy `flow2_working_version_author_update` lets only the active author overwrite an open, unsubmitted version or seal it; column `UPDATE` grants and a `file_uri` index. No `SECURITY DEFINER` change; operator-class. |
| `0094` | Decision 0040 rules 4–6: a same-organization frozen `base_published_version_id` and a recorded marker distinguish update bases, first publications and legacy submissions. Narrow history reading requires both frozen reader checks; review-scoped base access requires the submission's matching reviewer authority. Operator-class; full-chain and post-ownership runtime verification are release gates. |
| `0095` | Decision 0041 B1/B2: `validate_review_decision` refuses an Organization Admin deciding their own submission of any request type (`23514`); a new insert trigger refuses a reviewer grant whose reviewer is its granter. Replaces one reviewed definer body, adds no definer and no table; existing grants and decisions are unchanged. Operator-class. |
| `0109` | Decision 0043: `validate_review_decision` refuses an own-submission decision (`23514`, "A member cannot decide their own submission") unless the actor is Root or an Organization admin holding the new `IAM_SELF_APPROVAL` role, who need no grant for it; `set_iam_admin_permissions` accepts the role; the Root workspace pending count includes Root's own submissions. No table, no new definer. |
| `0117` | Decision 0049: `check_reader_selection_size` accepts 1–100 readers for a `SELECTED_MEMBERS` policy (was 2–100) and still refuses zero at commit (`23514`). `CREATE OR REPLACE` keeps the definer's owner and grants; no table, no data change. Operator-class. |
| `0116` | Decision 0048: seeds the `IAM_REVIEW_ALL` system role; `actor_has_review_scope`, `governance_is_responsible_reviewer`, `maintenance_reviewer_covers` and the routines built on them also pass for an active Organization admin (ORG_ADMIN marker) holding it, through the invoker helper `iam_review_all_held`; own submissions are still refused first by `validate_review_decision`; `set_iam_admin_permissions` accepts the role. No table, no new definer. |

Run migrations before starting an API build that depends on them. The 0022 code reads `reviewer_grant.scope` and `shared_submission.review_rule`. The 0024 code reads `shared_draft.draft_selection_id`, the submission selection columns and `publication_reader_selection_id()`.

**Target Readers evidence (0024):** `src/target-readers/policy.test.ts` and the T1.3/T1.4 request tests in `src/app.test.ts` run without a database. `src/target-readers/target-readers.integration.test.ts` and the Target Readers step in `src/db/repository.integration.test.ts` need `ARDEN_TEST_DATABASE_URL`. On 2026-11-11 they ran on a disposable local PostgreSQL 17 (Docker) after a clean apply of 0001–0025 and the CI ownership handoff: full API suite 234 passed (only the real-Supabase auth test skipped), five consecutive runs. Migration 0024 has not been rehearsed on a staging copy.

**Approved readers evidence (0025):** `src/target-readers/narrowing.test.ts`, the T2.1 cases in `src/knowledge/review-decision.test.ts` and the T2.1 request tests in `src/app.test.ts` run without a database. The T2.1 scenario in `src/db/repository.integration.test.ts` (widening refused with no decision/audit rows, narrowing, as-proposed copy, replay, legacy path, immutability, reviewer directory, activation and RLS/API reading) needs `ARDEN_TEST_DATABASE_URL`; it passed in the 2026-11-11 local PostgreSQL run above, and an end-to-end smoke through the running API (draft readers → submit → narrowed approval) passed. Not rehearsed on a staging copy. 0024/0025 add postgres-owned `SECURITY DEFINER` functions (18 in total); migration 0039 brought the inventory to 33 and migration 0043 brought it to 35 routines for 0001–0043. Migrations 0061–0062 extend the later repair inventory to 52 routines through 0001–0062; see the current [operations owner-handoff procedure](operations.md#database-ownership-is-an-execution-contract). An operator still reviews the target and rehearses before use.

**Categories, backfill and withdrawal evidence (0027–0029):** `src/target-readers/target-readers.integration.test.ts` covers T3.1 (five defaults for an organization created by the runtime role, no pre-0027 document without a category, member-only category reads, keyword rules, cross-organization category/link refusal, author-only links), T1.2 (dry run, apply and re-report of organization, department, partial-department, one-member group and empty audiences with zero wider readers; operator-only function) and T5.1 (author-only withdrawal, replay, audit, 409 for an approved submission, final state, no reviewer withdrawal). `src/app.test.ts` and `packages/ui/tests/withdrawSubmission.test.ts` cover the route and the My Contributions button. On 2026-11-11 the full API suite passed on the disposable local PostgreSQL 17 after applying 0027–0029 (244 passed, Supabase auth skipped; an earlier run hit the existing 5-second timeout once in the activation scenario under parallel load). 0027–0029 were also applied to the local anonymized staging sample (3 organizations → 15 categories, all 12 drafts categorized; it has no current publications, so 0028 mapped nothing there). Not rehearsed on a real staging copy; the repair script still lists 12 functions.

**Change-request evidence (0034–0035):** the T6.1/T6.2 cases in `src/knowledge/review-decision.test.ts` and the change-request route test in `src/app.test.ts` run without a database. `src/target-readers/target-readers.integration.test.ts` covers requests (not published, another member, reason/readers rules, replay, conflict, unchanged pointer, queue type, rejection, integrity trigger) and approvals (withdrawal removes the pointer and hides the document, released submission `WITHDRAWN`, audit type, repeated application refused, republishing as a new submission; reader change applies new readers to the same version; stale request refused). Reconciled with staging Reader AI 0032, preserving applied history; new directory/change migrations are 0033–0035. Direct calls to `apply_publication_change` are refused outside the review trigger, including replay of an older approved selection after later narrowing. Full-chain CI and staging-copy rehearsal remain release gates, not inferred from unit tests.

**Governance evidence (0037):**
- **Without a database:**
  - the decision 0023 route tests in `src/app.test.ts`;
  - `packages/ui/tests/publicationGovernance.test.tsx`;
  - the withdrawal notice cases in `flow2ReaderChanges.test.tsx`;
  - the desktop allowlist test.
- **On a real database,** the decision 0023 cases in `src/target-readers/target-readers.integration.test.ts` cover:
  - the catalog only for Organization Admins;
  - inspection reason, audit, other-user denial, idle and absolute expiry, and no direct table access;
  - responsible scope: a wrong department, a Department grant against an organization-wide publication, and an Organization grant;
  - withdrawal by reviewer and Admin, with provenance for the author and audit;
  - reports: reader-only, one open report, hidden from members, dismissal, and closure on withdrawal.
- **Run on 2026-11-16:** a clean 0001–0037 apply and the full API suite (445 passed, Supabase auth skipped, 30-second timeout) on a disposable local PostgreSQL 17. A synthetic browser preview of Administration → Documents passed at desktop and 375 px widths.
- **CI follow-up, 2026-11-17:** at PR #52 head `bdfad94`, run [44090300677](https://github.com/Arden-Enterprise/Arden/actions/runs/44090300677) passes the disposable PostgreSQL job: schema recovery, full-chain apply/no-op repeat, actual ownership handoff and 445 API tests (one provider-gated skip). The governance view now uses caller execution context without direct runtime access or relaxed RLS. Reviewer-grant fixtures clean up even after failed assertions. This run's OS jobs fail the separate immutable-history comparison after a branch migration edit; it is not an all-green CI claim.
- **Reports panel regression coverage:** requests settling after unmount are ignored, as are superseded refresh successes and failures. A stale response must not restore dismissed reports or erase a newer list. The related UI tests control promise completion rather than sleeping.
- **Still not run:** the full local API with sign-in, Electron, and a staging-copy rehearsal. The later 0024 refinement below resolves the policy; its exact-head verification and target-specific operator migration evidence remain separate.

**Admin-only refinement (0024 / 0038):** the maintainer resolved withdrawal authority
to Admin-only and accepted no inspection notification for this release on 17
November. GWD-01–04 in ADR 0024 supersede the earlier direct-reviewer-withdrawal
cases above. Real database tests now require Department/Organization reviewer and
spoofed Admin-setting denial without changing pointer/reports/audit, Admin success,
and Admin provenance for an actor who also has a reviewer grant. UI tests retain
View/Dismiss for reviewers and require reason/confirmation for Admin Withdraw.
Exact-head verification and target-specific operator apply remain separate gates.

**Retry evidence (0036):** the route test in `src/app.test.ts`, the T6.3 cases in `packages/ui/tests/flow2ReaderChanges.test.tsx` and the desktop allowlist test run without a database. `src/target-readers/target-readers.integration.test.ts` covers the backoff (about 30 s after the first failure), the 6-attempt default, the failure kind for temporary, content and integrity codes, the lease-exhausted path, author-only retry (another member, a reviewer and another organization get not-found), state reset, one audit event, a no-op repeat, refusal of content/system failures, a pending submission and an already published snapshot, and that the runtime cannot write the failure code or the job. On 2026-11-16 a clean 0001–0036 apply and a repeated no-op apply passed on a disposable local PostgreSQL 17 (Docker, the CI image), and the full API suite passed (437, Supabase auth skipped) with a 30-second test timeout. With the default 5 seconds the Target Readers file timed out when run after the other files on this machine, while it passed alone; the CI ownership handoff and the schema-recovery rehearsal were not run locally. Not rehearsed on a staging copy.

**Evidence obtained:**
- API unit and request tests cover:
  - the review policy, including disjoint scopes, the legacy transition, fail-closed breadth and Organization Admin authority;
  - responsible-department derivation;
  - optional classification;
  - grant-scope validation.
- UI tests cover the reader-selection, owner and grant-coverage helpers.
- On 2026-10-16, migration 0016 and the cross-member approve/publish transaction were exercised in one rollback-only transaction on the `dev-3` database under `arden_runtime`. Migration 0016 was then applied to the `dev-3` ledger. Staging and production were not changed.

**Not obtained:**
- The repository integration suite runs only with `ARDEN_TEST_DATABASE_URL` pointing to an `arden_test_*` database. It has not run against migrations 0020–0022, so the following are unverified on PostgreSQL:
  - the grant-scope cases;
  - the primary-department query;
  - the organization-wide detection.
- Clean-install and populated-upgrade rehearsal of 0022 remains outstanding. Do not use a shared Coolify Supabase instance as a disposable test database.
- End-to-end browser and desktop flows on a live slot have not been recorded for 0014 and 0015.

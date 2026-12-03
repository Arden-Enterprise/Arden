# Flow 4 execution tasks

One implementation owner coordinates the Arden worktree and the later Arden-AI slice. Start at T-11 and follow the linked runtime plan. Keep checkpoints by task and proof. Preserve the original T-01–T-10 entries as the first local pass. [Earlier chronology and suggested commit order](../../superpowers/plans/2026-11-17-flow-4-maintenance-cursor.md#three-week-history-and-commit-order)

## UI workflow for all slices

Load `frontend-ui-engineering` for any UI work. Use Impeccable's Operate guidance for the document-first layout. Read [Arden's design system](../../../DESIGN.md) and the Arden Flow Design skill (a local agent skill, not part of this repository). Use Save.design for read-only component research when a local pattern is missing. Use generic queries and translate useful patterns into existing components and semantic tokens. Record a short screen contract with its step IDs, primary action, permissions, states and responsive rules.

Reuse the Island workspace, shared reader, existing dialog/toast primitives, table and status styles. Keep title and exact version visible, and give the document the main reading area. Show the next action alongside it. Stack the panes on small screens. Use green and coral with **+ Added** and **− Removed** labels. Preserve predictable keyboard and focus behavior, and distinguish loading, empty, unavailable, error, stale and permission states. Keep display components separate from data fetching and permission decisions. Use the acceptance matrix for web and Electron.

## T-11 — Prove the manual path on the real stack

With disposable PostgreSQL, prove report, claim, reassignment, **No change needed** and authorized history in signed-in hosts. Covers AC-01–AC-04 and the manual AC-08 checks through V-01–V-04 and V-08. [Runtime Task 1](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-1--establish-an-isolated-runtime-and-prove-the-wired-path)

## T-12 — Rehearse legacy import and closed history

After T-11's isolated database baseline, prove one writer, durable import, the older-client duplicate rule and read-only **Closed** history under Q24–Q25. Covers AC-03 and AC-10 through V-03 and V-10. [Runtime Task 2](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-2--complete-report-cutover-and-retained-history)

## T-13 — Connect case conversation and unread history

After T-11's actor and projection checks, connect questions, replies and safe history in both case mounts. Covers AC-03, AC-04 and the conversation portion of AC-06 through V-03, V-04 and V-06. [Runtime Task 3](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-3--connect-case-actions-questions-replies-and-unread-history)

## T-14 — Compare stored versions

After T-11 and the shared case setup in T-13, prove exact-version reading, chronological changes and fallback through web and Electron. Covers AC-03, AC-05 and AC-08 through V-03, V-05 and V-08. [Runtime Task 4](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-4--make-exact-source-reading-and-chronological-comparison-real)

## T-15 — Link and confirm the actual publication outcome

After T-13 and T-14, prove the exact Flow 2 correction or withdrawal and its independent human confirmation. Covers AC-03, AC-04 and AC-06 through V-03, V-04 and V-06. [Runtime Task 5](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-5--connect-flow-2-handoff-and-exact-publication-proof)

## T-16 — Connect recurrence and related cases

After T-13 and T-15, link a new report to a resolved case and prove both cases retain their own outcomes. Covers AC-03 and AC-09 through V-03 and V-09. [Runtime Task 6](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-6--surface-related-cases-and-prove-independent-resolution)

## T-17 — Run bounded analysis through the case screen

After T-14's exact-source path, prove durable analysis, exact citations, cancellation, retry and late-result denial using the paired contract and controlled adapter. Cover AC-03, AC-04, AC-07 and AC-08 through V-03, V-04, V-07 and V-08. [Runtime Task 7](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-7--make-analysis-durable-and-connect-findings)

## T-18 — Verify and return the whole journey

After T-11–T-17, capture signed-in browser and Electron acceptance with synthetic data. Track the separately authorized live provider result as its own release gate. Return evidence for AC-01–AC-10 through V-01–V-11. [Runtime Task 8](../../superpowers/plans/2026-11-19-flow-4-runtime-integration.md#task-8--run-the-signed-in-journey-and-return-evidence)

---

## 2026-12-02 Revision Slices (ADR 0045, ADR 0046 & ADR 0047)

Execution sequencing, target file lists, migration inventories, and verification commands live in [PLAN.md](PLAN.md). All slices below preserved the **54-table baseline** (**0 new tables**, **0 new PostgreSQL extensions**), shipped on top of merged [ADR 0042](../../decisions/0042-workspace-publishing.md) (`a5fce7d`, `0110`) and [ADR 0043](../../decisions/0043-self-approval-permission.md) (PR `#157`, `a4a3619`, `0109`), and are merged and live on `staging` (`21629260`, Arden-AI `4e8d1e7`; see [STATUS.md](STATUS.md)).

## T-19 — Flow 4 Root/IAM governance, real expiry, RLS hardening & pagination *(Done — PR `#163`, `d11aa99`, migration `0112`)*

- **Blocked by:** None (completed in Batch 1).
- **What it delivers:** Full Root Flow 4 Maintenance authority in `Root Workspace → Reviews → Maintenance` (ADR 0041 B4 author notice on any other author's content opening, `maintenance-case` & `reported-case` direct case-detail routing), `IAM_DOCUMENT_GOVERNANCE` triage/reassignment-only enforcement + Root escalation only when no reviewer or governance admin exists, [ADR 0043](../../decisions/0043-self-approval-permission.md)-aligned self-decision split (`audit_event` `selfApproved: true`, zero UI label, remedy-author `UPDATED` block, `canReview` = `IAM_DOCUMENT_GOVERNANCE || IAM_SELF_APPROVAL || activeReviewerGrant`), UTC-inclusive expiry refusal on intake + `maintenance_publication_proof` + mid-case expiry preserving reporter access + `decideNoChange()` guard on `NO_CHANGE_NEEDED`, disambiguated open-case counts (`'Submitted'`/`'In Progress'` across both origins), tightened RLS (`maintenance_case_update` claim-steal fix, `case_event` pre-claim isolation, `case_analysis` active-grant recheck, `case_link`), batched/cursor-paginated `listCases` (`cursor`/`limit` allowlisted in Electron), `anchor_page`/`anchor_passage` projection, and retirement of no-op `POST /maintenance/imports`.
- **Covers:** `AC-11`, `AC-12`, `AC-15` (governance/RLS/pagination/import portion), `RW-AC12`.
- **Verify:** Real PostgreSQL 17 integration suite (post-ownership handoff under `arden_runtime`), API unit/HTTP tests, Desktop `apiRequestPolicy.ts` tests, and Root + Member UI tests — passed in CI on PR `#163`.

## T-20 — Flow 4 public version labels, Core PDF diff & ADR 0037 AI `/v3` contract *(Done — PR `#163`, `d11aa99`, migration `0112`)*

- **Blocked by:** `T-19` (completed in Batch 1).
- **What it delivers:** Public author version labels + dates (`VH-08`, zero internal `Version N`), Core-local bounded PDF text diff (`200k` cap, zero AI calls) + side-by-side originals in `Version changes`, versioned `/v3/maintenance-analyses` (preserving `/v2` intact) registered in `services/ai/schemas/parity-manifest.json`, per-org AI opt-in enforcement, `usageEvents` telemetry, bounded `20k` evidence + problem/anchor/instructions + verified quote retention, in-process Core background worker polling, and Desktop `apiRequestPolicy.ts` updates (`compare` `24 MiB` + `45s`, Root-forwarded main-owned timeouts).
- **Covers:** `AC-13`.
- **Verify:** `services/ai` contract & parity tests, API analysis unit/HTTP tests, Desktop timeout/limit policy tests (Member & Root), and Web/Electron `Version changes` UI tests — passed in CI on PR `#163`.

## T-21 — Hybrid similar Maintenance case linking *(Done — PR `#163`, `d11aa99`, migration `0112`)*

- **Blocked by:** `T-19` / `T-20` (completed in Batch 1).
- **What it delivers:** In-place `case_link` columns (`link_origin`, `state`, `similarity_score`, `confirmed_by_id`/`confirmed_at`, `dismissed_by_id`/`dismissed_at`, `UPDATE` grant/writer, `state = 'ACTIVE'` filtering on existing reads), `case_event.event_type` `'LINK_UPDATED'`, `ai_usage.operation` `'MAINTENANCE_SIMILARITY'`, reviewed `SECURITY DEFINER` sync intake matcher (`maintenance_auto_link_similar_cases` using `to_tsvector` + token/anchor overlap on same `document_id`, `review_department_id`, `maintenance_version_reader_mode`, and `pv.classification`, registered in `security-definer-owner-repair.sql`), scope-pre-filtered on-demand suggestions (Core + opt-in `services/ai/`), 1-click Confirm / pair-level Dismiss + manual re-link `UPDATE` in Related Cases rail, Desktop route allowlist, and strict reporter invisibility.
- **Covers:** `AC-14`.
- **Verify:** Real PostgreSQL 17 cross-classification/cross-scope isolation & pair-dismissal/re-link tests, `services/ai` similarity contract tests, Desktop IPC tests, and Related Cases UI tests — passed in CI on PR `#163`.

### Checkpoint A (after T-19–T-21)
- [x] Flow 4 PostgreSQL 17 ownership-handoff suite, `services/ai` parity checks, Desktop IPC tests, Web & Electron builds passed in CI and merged to `staging` (PR `#163`, `d11aa99`).
- [ ] Signed-in Web + Electron interactive walkthrough of Root + Member Maintenance on live staging.

## T-22 — Department-maintained published documents, provenance & F4-05b handoff *(Done — PR `#165`, `1c9d407`, migration `0114`)*

- **Blocked by:** `T-19` (completed in Batch 2).
- **What it delivers:** In-place `company_document` `active_editor_id`/`active_editor_updated_at` (`GRANT UPDATE`), Target-Readers-gated (`actor_in_reader_selection`) active Owner Department update drafting (`Update document` / `Publishing → Department`), Core `policy.ts` + `repository.ts` acting-member & secondary-department fixes, single-editor write guard + `discardUpdateDraft` reset (respecting `0093`/`0101`, 24h TTL / inactive / departed auto-release, `IAM_DOCUMENT_GOVERNANCE` discard-only), sticky `owner_department_id` + audited `transferOwnerDepartment` (blocked during `PENDING_REVIEW`, updates live views/routing, archived-department recovery), `RENEWAL`/`READER_CHANGE`/`WITHDRAWAL` alignment on current `published_version.author_id`, `protect_published_version_content` `author_id` lock, reviewed `SECURITY DEFINER` active-contributor lookup helper (`security-definer-owner-repair.sql`), Document Information & Version History provenance (`"Root"`, `"—"`, zero reviewer identities), Desktop allowlists, and F4-05b Owner Department handoff + searchable Flow 4 pickers.
- **Covers:** `F07-AC11`, `F08-AC8`, `F09-AC7` (self-approval `submitted_by_id`), `AC-15` (handoff & pickers).
- **Verify:** Real PostgreSQL 17 RLS/trigger integration tests, API/Desktop IPC tests, and Web/Electron UI tests — passed in CI on PR `#165` (`0114` rehearsed, applied, and verified live on staging).

## T-23 — Knowledge Graph provenance, Author/Contributor filter & opt-in `People` overlay *(Done — PR `#165`, `1c9d407`, migration `0114`)*

- **Blocked by:** `T-22` (completed in Batch 2).
- **What it delivers:** Unified provenance DTO on `GraphDocumentNode` (`authorDisplayName`, `originalAuthorId`/`originalAuthorDisplayName`, `contributors`, `canUpdate`; departed IDs strictly `null`), rendering in Graph floating toolbar and Outline view, Author/Contributor filter (`contributorId` allowlisted in Electron for `> 500` server narrowing), bounded opt-in **`People`** overlay toggle (off by default, active members only, ELK `250`/`500` cap, Outline parity), and aligned Target-Readers-gated Monitor Mode counts.
- **Covers:** `F12-KG-AC7`, `F12-KG-AC8` (Graph provenance/Monitor portion).
- **Verify:** Graph PostgreSQL 17 integration tests, layout/Outline unit tests, Desktop IPC tests — passed in CI on PR `#165`.

## T-24 — AI-generated, user-editable Document summary & `Key takeaways` alignment *(Done — PR `#171`, `4e8d1e7`, 0 migrations)*

- **Blocked by:** `T-22` (completed in Batch 3).
- **What it delivers:** Optional `metadata.summary` (max 600 code points enforced in domain, UI, Ajv, and DB), `POST .../drafts/:draftId/summary-draft` → `services/ai/` `/v1/draft-summaries` (registered in `parity-manifest.json`, fail-closed `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` opt-in, `ai_usage.operation = 'DRAFT_SUMMARY'`, `409 DRAFT_CHANGED` stale guard, `NO_TEXT`/`TOO_LARGE` fallback, Electron `45s` allowlist), `RootPdfSubmissionForm` Cancel-discard & Change-PDF handling when auto-saving before AI extraction, freezing through Flow 2 review under ADR 0011, review summary diff, canonical Document summary display + `Edit summary` in Document Information, and renaming `Arden AI (Ctrl J)`'s Summary tab to **`Key takeaways`** (`Reader AI breakdown`).
- **Covers:** `F07-AC12`, `F09-AC7` (summary diff), `F10-AC8`.
- **Verify:** `services/ai` summary contract/telemetry tests, Flow 2 submission/immutability integration tests, Desktop IPC tests, and UI tests — passed in CI on PR `#171` (Core & AI live on staging; `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` remains unset/fail-closed until opted in per org).

## T-25 — Workspace button & navigation consolidation *(Done — PR `#171`, `4e8d1e7`, 0 migrations)*

- **Blocked by:** `T-19` (completed in Batch 3); builds directly on [ADR 0042](../../decisions/0042-workspace-publishing.md).
- **What it delivers:** Single **`Report an issue`** action everywhere (removing standalone `Start review`), single global **Ask Arden** entry via Topbar toggle (removing Sidebar `Ask Arden`), merged **`Home`** (`Browse` / `All documents` / `Shared with me` / `My reports`, removing separate `Master List` nav item), removal of fallback `Manage handbooks`, duplicate `Closed reports` in `Reviews → Publications`, and repetitive per-row `View in Graph` icon on register rows, plus backwards-compatible redirects for `/master-list`, `/ask`, and legacy Release routes.
- **Covers:** `F10-AC9`, `AC-15` (UI cleanup), `F12-KG-AC8` (register row cleanup).
- **Verify:** Workspace routing, navigation, keyboard accessibility, and Electron route-state tests — passed in CI on PR `#171`.

### Checkpoint B (after T-22–T-25)
- [x] Full workspace build, PostgreSQL 17 integration suite, `services/ai` parity & unit suite, Desktop `apiRequestPolicy` tests, and UI suites passed across PRs `#163`, `#165`, `#171`; all 3 batches are merged and live on `staging` (`21629260`, AI `4e8d1e7`).
- [ ] Signed-in Web + Electron interactive walkthrough across all 5 branches on live staging, optional `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` org opt-in, and production (`main`) promotion.

## Earlier local implementation pass

The following entries describe the original slice intentions. Read [Status](STATUS.md) for what those slices actually proved.

## T-01 — Reconcile the working baseline

- **Blocked by** — None for inspection and local disposable preparation. Shared migration disposition depends on verified target ledgers.
- **Outcome** — Cursor can explain both report paths, identify the exact integration base and demonstrate the overlap in the inventory. Produces a safe local candidate and a reviewable plan for any ledger exception.
- **Start here** — Record `git status --short --branch` and `git rev-parse HEAD`. Check current main and staging refs, compare migration manifests, inspect the two report paths and the existing maintenance checks. Preserve the dirty worktree. Follow the repository's integration method on a task-owned branch or worktree when authorized. Preserve staging SQL bytes, migration policy and routine ownership. The feature's conflicting migration may receive the next free ID only once the shared ledger condition is established. Resolve conflict pairs in the API registration, repository, shared knowledge UI and desktop allowlist. Prepare clean and staging-era disposable PostgreSQL verification.
- **Accept and prove** — AC-06, AC-10 through V-06 preservation checks and V-10 baseline checks.

## T-02 — Prove the first human case and role projections

- **Blocked by** — T-01 local baseline. The existing local manual path can be investigated while a cutover decision is pending.
- **Outcome** — An allowed reader reports the exact version and sees a case ID. An eligible non-author reviewer claims it. An Admin can resolve an assignment exception.
- **Work** — Finish page or passage capture and scoped **Start review**. Prove command replay and independent reports against PostgreSQL, including concurrent retries. Reuse canonical Department versus Organization policies and a narrow exact-source resolver where caller RLS hides the necessary routing facts. Complete claim race recovery, grant loss and the eligible-reviewer picker. Fix list, detail and history projection together so minimal reporter visibility is enforced before serialization. Clear stale client state. Show the pinned source only through case-authorized reading.
- **Accept and prove** — AC-01, AC-02, AC-03 through V-01, V-02, V-03.

## T-03 — Carry forward legacy reports and switch intake

- **Blocked by** — T-01 and T-02. Implement the affected compatibility paths after the pending cutover decisions in [Architecture](ARCHITECTURE.md#risks-requiring-a-repository-check-or-decision) are resolved.
- **Outcome** — One reader action goes to Maintenance after local cutover. Existing open work, legacy history and assignment exceptions reconcile without duplicate cases or import alerts.
- **Work** — Use one writer boundary for old/new calls and a durable import mapping. Exercise before/after requests, retries, changed payload and closure races. Preserve source records and audit through an authorized history read path. Keep mapped records out of independent legacy triage. Preserve direct Admin and reviewed author withdrawal behavior. Keep eligible imports pinned to the old version with an accurate provenance event. Close out manifest, role/ownership, access and upgrade evidence.
- **Accept and prove** — AC-03, AC-10 through V-03, V-10.

## T-04 — Make progress and audit history visible

- **Blocked by** — T-02. T-03 import cases join this slice when its contract is ready.
- **Outcome** — **My reports** and **Reviews → Maintenance** show authorized unread updates. Reporter and reviewer histories visibly differ by permission.
- **Work** — Finish event and inbox reads, stable pagination, audience filtering and permission-checked links. Keep logical event/recipient deduplication under real runtime roles. Record safe explanations and show clear empty, loading and unavailable states. Exercise read/open after grant or source changes and clear previously rendered data. Match the [audit sequence](../../product/flows/flow-4-sequences.md#audit-storage-and-display-sequence).
- **Accept and prove** — AC-03, AC-04, AC-08 through V-03, V-04, V-08.

## T-05 — Compare exact versions in chronological order

- **Blocked by** — T-02 exact-source reading and projections.
- **Outcome** — Start at v3, see the fix in v4 and spot a recurrence in v5. Jump to the applicable current version and open either exact source.
- **Work** — Implement the case timeline and deterministic diff with stable anchors, bounded text, labeled changes, collapsed context and a manual original view. Check both source grants at fetch, compute and response. Keep the active pair stable when a newer version appears. Exercise hidden intermediates, upcoming versions, revocation and scan-only sources. Use a unified diff on mobile and appropriate optional side-by-side originals on desktop.
- **Accept and prove** — AC-03, AC-05, AC-08 through V-03, V-05, V-08.

## T-06 — Complete the manual decision and information loop

- **Blocked by** — T-02 and T-04.
- **Outcome** — A reviewer asks a question, sees an allowed reply and resolves **No change needed** with a safe explanation.
- **Work** — Add participant-scoped messages, actionable updates and separate reporter explanation/reviewer rationale. Keep the case in progress during information gathering. Recheck authority and revision before the human decision. Persist state and events atomically.
- **Accept and prove** — AC-03, AC-04, AC-06 through V-03, V-04, V-06.

## T-07 — Link Flow 2 and confirm an actual outcome

- **Blocked by** — T-01, T-05, T-06.
- **Outcome** — An author submits the linked request in **My Contributions**. The case stays open while publication is pending, then a reviewer verifies and confirms the actual correction or withdrawal. An already applicable exact same-document fix is also usable.
- **Work** — Add update and withdrawal remedies, exact Flow 2 links, authorized ownership exception when the author cannot act, and publication proof with a current revision check at closure. Preserve index-ready activation and applicability, including legacy scheduled versions. Show and exercise unavailable, pending, rejected, failed, upcoming or superseded evidence.
- **Accept and prove** — AC-03, AC-04, AC-06 through V-03, V-04, V-06.

## T-08 — Link recurrence without reopening prior work

- **Blocked by** — T-05 and T-07.
- **Outcome** — A new report about v5 links to the previous resolved case. Recipients see authorized context and each case has its own decision.
- **Work** — Add typed, permission-checked link handling and a reviewer-facing relationship display. Verify independent owner, status, history and explanations for both cases, including shared applicable Flow 2 evidence.
- **Accept and prove** — AC-03, AC-09 through V-03, V-09.

## T-09 — Add one bounded AI investigation

- **Blocked by** — T-05 and T-07. Confirm paired service contract and environment before a live provider check.
- **Outcome** — A reviewer selects the exact evidence, starts one analysis, opens a validated citation, and can cancel, retry or continue manually.
- **Work** — Inspect both repos and agree on a strict, versioned caller/service contract with paired fixtures and finite bounds. Connect the Core run, lease, attempt and assignment/access fences to Arden-AI. Keep canceled, stale, unauthorized or invalid output out of committed findings. Add evidence selection, queue/running/result/error UI and explicit rerun. Test first with fake providers and synthetic documents.
- **Accept and prove** — AC-03, AC-04, AC-07, AC-08 through V-03, V-04, V-07, V-08.

## T-10 — Prove the full journey and return evidence

- **Blocked by** — T-03 through T-09.
- **Outcome** — One signed-in walkthrough demonstrates report, claim, compare, investigate, publication handoff, human confirmation, reporter update and reviewer audit, with a separate recurrence. Existing Flow 2 behavior also has evidence.
- **Work** — Run required project checks, real PostgreSQL and signed-in browser and Electron scenarios. Record approved fixture setup, safe screenshots and actual results by acceptance ID. Reconcile each changed flow step and diagram with source and tests. Leave [Status](STATUS.md) ready for the planner and coordinate the existing repository handoff procedure.
- **Accept and prove** — AC-01 through AC-10 through V-11 and the referenced V-01 through V-10 evidence.

# Implementation status and rollout boundaries

**Maintenance correction lifecycle** · [F4-05 through F4-07](../product/flows/flow-4-maintenance.md#f4-05-and-f4-06--decide-hand-off-and-close) and [ADR 0051](../decisions/0051-tracked-maintenance-corrections.md) use migration `0121` for task ownership, immutable replacement binding, gated resolution and transition notices. The operator migration and staging release receipt are separate rollout steps.

## Session, Reviews and Maintenance freshness — 5 December 2026

`feat/workspace-live-updates`, based on staging `a947f6d`, adds notification/reconnect invalidation and 15-second visible reconciliation for session department/roles, pending-publication count (including outside Reviews), the Reviews board/detail, and visible Maintenance lists/cases/analysis. Root IAM writes add a recipient-only data-free `session-changed` hint with additive desktop IPC. Core remains authoritative; no schema, new infrastructure or dependency changes. Owning acceptance: F01-LIVE, F09-LIVE, KM-LIVE. PR evidence records executed checks; live multi-session Realtime/provider/native acceptance, staging merge and deployment are not implied.

## Flow 4 governance alignment, department provenance, document summary & navigation consolidation (ADRs 0045–0047) — 3 December 2026

All three implementation batches (`T-19`–`T-25`) from [PLAN.md](../features/knowledge-maintenance/PLAN.md) were implemented, verified in GitHub CI, squash-merged into `staging`, and deployed live on staging (`https://staging.ardenai.tech`; Core verified at `969601d` and subsequently updated on staging to `21629260`, Arden-AI live at `4e8d1e7`), preserving the **54-table schema baseline** (`0` new tables, `0` new PostgreSQL extensions):

- **Batch 1 (`T-19`–`T-21`, [ADR 0046](../decisions/0046-flow4-governance-alignment-and-hybrid-case-linking.md)):** Merged in PR `#163` (`d11aa99`, migration `0112_flow4_governance_expiry_and_case_links.sql`; 10/10 CI checks green, 23 Greptile + CodeRabbit review threads resolved). Ships Root/IAM Flow 4 governance, ADR 0043 self-decision parity, UTC-inclusive expiry enforcement, Flow 4 RLS hardening & batched cursor pagination, Core bounded PDF text diff & `VH-08` public version labels, `/v3/maintenance-analyses` + background worker + Desktop Root timeouts, hybrid `case_link` similar-case linking + `/v1/maintenance-similarities`, and retirement of `POST /maintenance/imports`.
- **Batch 2 (`T-22`–`T-23`, [ADR 0045](../decisions/0045-department-maintained-documents-and-provenance.md)):** Merged in PR `#165` (`1c9d407`, migration `0114_department_maintained_documents_and_provenance.sql`; 8/8 CI checks green, 12 Greptile + CodeRabbit review threads resolved). Ships Target-Readers-gated department-maintained published documents, single-editor lock & `discardUpdateDraft` reset, sticky Owner Department & audited transfer, `RENEWAL`/`READER_CHANGE`/`WITHDRAWAL` parity, F4-05b Owner Department handoff & searchable Flow 4 pickers, multi-contributor provenance in Document Info & Version History, and Knowledge Graph provenance + Author/Contributor filter + bounded opt-in `People` overlay. Migration `0114` was rehearsed on a disposable staging DB clone, backed up (`staging-0114-live-20261203T025041Z-7754a0f1`), applied atomically on staging with `78` `arden` and `15` `arden_system` `SECURITY DEFINER` routines verified under `postgres` plus `valid_migration_role_probe = True`, and activated via GitHub Actions `Deploy verified app release`.
- **Batch 3 (`T-24`–`T-25`, [ADR 0047](../decisions/0047-document-summary-and-navigation-consolidation.md)):** Merged in PR `#171` (`4e8d1e7`, 0 migrations; 10/10 CI checks green, 15 Greptile + CodeRabbit review threads resolved). Ships author-editable 600 code-point `Document summary` (`metadata.summary`), `POST .../drafts/:draftId/summary-draft` → `/v1/draft-summaries` (`DRAFT_SUMMARY` `ai_usage` telemetry, fail-closed `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` allowlist, `409 DRAFT_CHANGED` guard), `Key takeaways` rename in `Arden AI (Ctrl J)`, unified `Report an issue` dialog, and workspace navigation consolidation.
- **Remaining rollout/acceptance boundaries:** `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` stays unset (fail-closed) on staging until specific org UUIDs are opted in; signed-in interactive Web + Electron walkthrough across all 5 revision branches and production (`main`) operator cutover/promotion remain pending. Detailed evidence lives in [Flow 4 STATUS.md](../features/knowledge-maintenance/STATUS.md).

## PR #148 reconciliation with staging — 3 December 2026

Reconciled head `40d3133` with staging `4161abf`, with main contracts refreshed at unchanged `fdaba40c`. Retained staging's workspace PDF header, browser viewer and desktop reader, and combined them with the existing PR's selection-safe recipient updates, abortable file requests and stale-PDF retry. The mounted PDF remains visible during a requested replacement and transient failure; file-access denial still clears the entire shared reader. Regression tests now check mounted-view identity during loading and failure. Both the live-sharing and organization-deletion specification entries and prior implementation checkpoints are retained.

The merged migration tree is identical to staging: 113 existing entries, no added/renumbered SQL, release-policy change or new dependency. Realtime reuses the private member notification channel; there is one live-update service and one shared reader, without a parallel implementation of staging's PDF viewer.

Fresh verification: full UI 868/868 across 112 files (focused UI 41/41), API routes/live updates/Realtime 197/197, desktop 55/55, workspace typecheck and sequential build, migration inventory and schema-recovery units 4/4. Build retains bundle-size warnings. No fresh live Supabase, PostgreSQL ownership/migration rehearsal, browser or native Electron interaction is claimed for this conflict reconciliation; earlier runtime evidence retains its original limits. Merge into staging and deployment are separate operations.

## Reviews refresh layout — local fix, 1 December 2026

At the maintainer's request, `fix/reviews-refresh-layout` moves Reviews refresh
progress into its existing Refresh button. Its reserved spinner slot avoids
changing the toolbar width, and the standalone notice above the board is removed.
Request timing, initial loading and access rules are unchanged. The owning
[refresh contract](../product/knowledge-lifecycle.md) records the refinement.
The checkout starts at staging `41b5a79`; inspected main is `fdaba40`.

Pinned pnpm 11.19.0 verification: workspace `typecheck` and `build` passed;
domain **55**, desktop **52**, remote workflow **16**, and API **709** tests
passed. API **137** database-gated tests were skipped; no database was provisioned
for this presentation-only fix. UI reported **817 passed, 1 timeout** across
108 files during concurrent build/test load. The affected, unrelated
`privateNotesArrangeArchive.test.tsx` then passed all **12** tests alone with one
worker and unchanged assertions/timeouts. This is full-run plus targeted-rerun
evidence, not an uninterrupted green full run. The focused Reviews run passed
**11** tests, including web/desktop focus and manual refresh, retained filters,
collapsed groups, board identity and accessible busy status.

Chromium used actual shared components with synthetic HTTP responses delayed
by 1.6 seconds. At 1440 px, a dispatched window-focus event kept the board bounds,
Refresh width and scroll offset (120 px) identical before/during/after refresh;
at 390 px, manual refresh also kept the board bounds and button width identical.
Reduced-motion mode disabled spinner animation. Browser tab activation did not
reliably generate an OS focus event in automation, so literal Alt+Tab, native
Electron and an authenticated deployment remain unverified. Temporary preview
files, the task's browser tabs and dev server were removed/stopped.

The maintainer subsequently authorized committing and publishing this fix on
existing PR #148 (`feat/direct-share-realtime`), including reconciling its older
staging baseline before publication. Merge into staging and deployment remain
unauthorized. Linear tracking is pending because its connector is unavailable.
The unrelated dirty checkout and earlier draft-deletion PR were preserved.

PR #148 reconciliation checkpoint: merge `6cbf789` includes staging `41b5a79`
without conflicts. On the combined tree, workspace typecheck/build, domain
**55**, desktop **52** and remote **16** tests passed. API reported **719 passed,
3 failed, 137 skipped** (PDF parser admission/deadline and maintenance timeout);
both affected files then passed all **9** tests with one worker. UI reported
**830 passed, 1 timeout** across 110 files; the affected
`ardenShellBatchNavigation.test.tsx` then passed all **6** tests with one worker.
Assertions and timeouts were unchanged. Earlier Chromium evidence applies to the
unchanged Reviews components; no additional browser/native/live-data run is
claimed for reconciliation. These combined checks supersede the earlier local
checkout counts above; hosted checks and final-head AI review remain pending.

## PR #141 reconciliation with staging — 3 December 2026

Compared draft-deletion head `4e03515` with staging `73b9ce9`, after refreshing main `fdaba40c`. Commit `b567eb7` already integrated F07-AC8: author deletion, revision/eligibility checks, retained history, private originals, tombstones and retry protection. Its migration `0101_delete_unfinished_drafts.sql` is byte-identical to PR #141's obsolete `0097_delete_unfinished_drafts.sql`; retain `0101` and the existing `0097` IAM migration, without adding or replaying disposal SQL. Current Publishing navigation and snapshot-history access supersede the old My Documents wiring.

The reconciliation retains staging's implementation and restores only missing coverage and the desktop prohibition on custom deletion timeouts. Fresh verification: draft UI 11/11, desktop 55/55, focused deletion API 1 passed / 171 unrelated tests skipped, workspace typecheck, migration inventory 113 and schema-recovery units 4/4. No migration SQL changed; a fresh database migration rehearsal and native Electron interaction were not run for this reconciliation. Merge and deployment remain separate steps.

## Organization deletion (ADR 0044) — slices 1–2 implemented, scheduling disabled, 2 December 2026

[F02-DEL](../features/organization-deletion/SPEC.md) records the accepted Root-only workflow and [implementation plan](../features/organization-deletion/PLAN.md) against staging `41b5a79e` / main `fdaba40c` (same tree, migrations through `0108`). It covers immediate access denial, a 30-day cancellation window, resumable database/file/AI purge and an installation receipt. The API/schema design is proposed. Slice 1 on `feat/organization-deletion` adds migration `0111` (lifecycle journal, restrictive membership/private-item/outbox gates, index fence), Root preview/status/schedule/cancel routes and the shared UI; scheduling is refused unless a test enables it. Slice 2 adds migration `0113` and the lifecycle email worker: scheduling and cancellation notices are enqueued with the transition and emailed while the organization is locked, and scheduling also needs SMTP and the notification worker login. The local `0119` slice adds a leased purge worker, the single-replica AI fence, a restore ledger and reconciliation command, and Root retry and receipts. See the plan for verification and rollout status. Retention is six months for receipts and backups. Tenant audit is removed with the org. Suspend/archive/restore commands remain deferred.

## Root user and Organization admins (ADR 0041) — slices B–F, 30 November–1 December 2026

[ADR 0041](../decisions/0041-root-and-iam-administration.md) replaces the read-only, no-membership System Admin with one
installation **Root** and turns Organization Admins into permission-scoped **Organization admins**. This supersedes the System
Admin description in the historical inventory below.

| Slice | State | Migrations | Evidence and limits |
| --- | --- | --- | --- |
| B: no admin self-approval or self-granted reviewer grant (self-approval part superseded by ADR 0043) | Merged (PR #135) | `0095` | Core and PostgreSQL refusals with mutation-checked real-database tests |
| C1/C2: five IAM permissions in Core and PostgreSQL | Merged (PR #138, #139) | `0096`–`0098` | Per-permission refusals in Core and in admin-mode database writes |
| D: Root user, Root route group, console organization and IAM management | Merged (PR #142) | `0099`, `0100` | Real PostgreSQL with a dedicated `arden_system_auth` login |
| E: author and Root notices (B3, B4), Root renewal on behalf | PR #145, merged (`b75215a`) | `0104` | Mutation-checked real-database tests; Root reads its notices in the console |
| F: one Root, setup into existing organizations, recovery command | PR #145, merged (`b75215a`) | `0105` | Mutation-checked real-database tests; the built command was run on a disposable database |
| Root workspace screens ([spec](../features/root-workspace/SPEC.md)) | PR #150, in review | `0108` | Component tests for RW-AC1 to RW-AC11 and G1 to G15; real PostgreSQL in CI for the organization summary, renewal guard and hint, Root names, department options, version history, review queue and Ask Arden recheck |
| [ADR 0043](../decisions/0043-self-approval-permission.md): Root and Self-approval Organization admins decide their own submissions; reviewers never do; sidebar hint | Branch `feat/admin-self-approval-permission`, not merged | `0109` | Unit tests; real PostgreSQL 17 after full ownership handoff (CI rehearsal run locally); not rehearsed on a shared target or deployed |
| [ADR 0048](../decisions/0048-iam-review-all-submissions.md): Root-toggled Review all submissions makes an Organization admin a reviewer for every department without a grant | Branch `feat/iam-review-all-submissions`, not merged | `0116` | Unit tests; real PostgreSQL 17 locally before and after the full-schema ownership handoff, schema-recovery rehearsal; not rehearsed on a shared target or deployed |
| [ADR 0049](../decisions/0049-single-selected-reader.md): Selected Members may name a single reader; reviewers may narrow to one | Branch `feat/single-selected-reader`, not merged | `0117` | API and UI unit tests; real PostgreSQL integration tests updated, see the branch report for what ran locally; not rehearsed on a shared target or deployed |
| [ADR 0050](../decisions/0050-organization-member-removal.md): Root and Organization admins with Members remove members within their authority | PR #220, `feat/member-removal-staging` | `0120` | [F02-REM verification](../product/identity-and-access.md#f02-rem-member-removal-accepted-4-december-2026). Document handover and private-item retention are separate work. |

Root keeps the isolated `arden_system` sign-in. Its hidden, department-less membership in each organization holds the
`ROOT`, `ORG_ADMIN` and five IAM roles and is provisioned only by `arden_system` routines that `arden_system_auth` alone
may execute. Root requests use `/api/v1/root/organizations/...` and are forwarded in-process to the unchanged
organization routes under a per-process secret; each is audited before it runs. Only Root creates organizations. The
Root workspace screens are on PR #150. Not yet done: browser and desktop walkthroughs, shared target rehearsal and
deployment.

## Shared excludes authored publications — local refinement, 29 November 2026

On `fix/shared-excludes-authored`, based on staging `56dbf5b` (inspected main
`2b796c9`), Core excludes the caller's authored Department/Selected publications
only from `scope=SHARED`. The repository derives an internal boolean from draft
author membership; list responses strip it. Authorized detail exposes `isAuthor`
without an author membership ID, so notification/citation entry returns own
documents to My Contributions. Organization and default readable lists retain
their scope. No schema, RLS, indexing or reader-permission change is needed.
The [accepted refinement](knowledge-organization-phases.md#authored-publications-refinement--29-november-2026)
records the requesting maintainer's decision and pending Linear tracking.

| Acceptance | Implementation and local evidence |
| --- | --- |
| KM2-P1-AUTH-1 | Real HTTP/PostgreSQL tests exclude the author from Department and explicitly selected-self Shared lists while keeping the permitted colleague. |
| KM2-P1-AUTH-2 | Real HTTP tests retain own Organization publications, ALL_READABLE access and own drafts; API scope regression covers all four publication fixtures. |
| KM2-P1-AUTH-3 | HTTP tests verify actor-relative detail and absence of internal flags/author IDs in lists. Home tests cover counts and notification/citation return on web/desktop configurations. Synthetic Chromium checks confirm counts, same-department colleague visibility, both return paths, keyboard focus and 390 px navigation. |
| KM2-P1-AUTH-4 | API and Home regressions use identical display names for different authors; classification uses only the Core projection. |

Verification used pinned pnpm 11.19.0: workspace `typecheck` and `build`; domain
**55**, desktop policy/session **47**, and remote workflow **16** tests passed.
The complete API run (`--filter @arden/api exec vitest run src --maxWorkers=2`)
reported **790 passed, 11 timed out, 1 skipped** during concurrent build/UI load;
the sole affected file, `src/db/repository.integration.test.ts`, then passed all
**54** tests alone with `--maxWorkers=1`, including the four complete Home HTTP
paths. UI (`--filter @arden/ui exec vitest run --maxWorkers=2`) reported **706
passed, 4 timed out**; the four affected files then passed all **37** tests with
one worker. Existing timeout limits and assertions were retained. This is evidence
across the full runs and targeted reruns, not a claim of one uninterrupted green
full run. The disposable PostgreSQL 17/pgvector database ran migrations `0001`–
`0094` and full-schema production ownership verification before runtime tests.

The initial new department-membership fixture lacked the trigger search path;
it was corrected using a transaction with `SET LOCAL search_path` and verified
in the final database rerun. Temporary browser fixtures and the ID-verified owned
disposable database container were removed. Browser
checks used real shared components with synthetic HTTP responses, not an
authenticated live deployment. Native Electron, hosted CI, staging rollout and
real-data checks remain unverified. At this local verification checkpoint, no
commit, push, PR, merge or deployment was claimed. The maintainer subsequently
authorized committing, pushing and opening a PR into staging; the PR records the
published revision. Merge and deployment remain separate. Linear updates await an
available connector.

## Published version history and review Changes (ADR 0040) — local implementation, 29 November 2026

Branch `feat/published-version-history` starts from staging `443fa31` (PR #122, rules 1–3). It implements rules 4–6: permission-filtered publication history, read-only earlier publications, and reviewer Changes against the base frozen at submission. Migration `0094_publication_history_and_review_base.sql` adds two columns to `review_submission`; the schema remains 54 tables. A trusted insert trigger records actual provenance, the existing immutability trigger freezes it, and legacy rows retain unknown provenance rather than an inferred base. Reader history requires both frozen reader policies. A separate narrowly granted review function admits the recorded base only for an authorized pending review. Current-only AI eligibility is unchanged.

The maintainer approved deterministic PDF extraction in Core and explicit unavailable comparison for legacy submissions. Core uses pinned `pdfjs-dist` in bounded child processes; extracted text reuses the Flow 4 line diff, and the shared UI renders both originals. Missing text, invalid PDFs, resource limits and extraction failure are explicit unavailable states. See the [technology constraints](technology-guide.md#core-pdf-comparison-extraction-approved-29-november-2026), [acceptance matrix](../product/knowledge-lifecycle.md#published-version-history-and-update-comparison), and [ADR 0040](../decisions/0040-published-version-history-and-update-review-diff.md).

Verified locally on synthetic data: the fresh PostgreSQL 17 migration chain `0001`–`0094`, a repeated no-op, full-schema ownership verification and runtime FORCE RLS checks; integrated API suite **799 passed, 1 skipped**; domain **55 passed**; shared UI **703 passed**; desktop policy/session tests **47 passed**; remote workflow **16 passed**; migration inventory and schema-recovery unit checks passed. The historical graph timeout did not reproduce on clean staging or the integrated database. Fresh code reviews covered schema provenance, dual readership, narrow reviewer grants, PDF resource admission and UI response/navigation boundaries. Workspace typecheck and production builds passed with pinned pnpm 11.19.0; the compiled API PDF extractor returned the expected text from a real synthetic PDF. Chromium component checks verified keyboard version selection, hidden actions on earlier versions, a readable 390 px reader, and two actual PDF originals side by side at 1440 px and stacked at 390 px without page overflow. Temporary component fixtures and the three implementer worktrees were removed; both owned disposable database containers were removed.

Remaining release evidence: genuine authenticated web and native Electron walkthroughs, installed desktop PDF worker/CSP behavior, hosted Linux CI/recovery rehearsals, shared-target migration rehearsal, rollout and real-data checks. Synthetic Chromium component checks and desktop IPC tests do not establish native or hosted acceptance. No push, PR, staging merge or deployment is claimed. Linear tracking remains pending because its connector is unavailable in this session.

## AI monorepo consolidation (ADR 0037) — Phase 1 merged (`9ca26ac2`), Phase 2 pipeline prepared, 27 November 2026

Phase 1 ([PR #106](https://github.com/Arden-Enterprise/Arden/pull/106), merged via explicit merge commit into `staging` at `9ca26ac2`, post-merge Core staging release verified live in [CI run `46035369485`](https://github.com/Arden-Enterprise/Arden/actions/runs/46035369485)) imported `Arden-Enterprise/Arden-AI` (`d534c7f`) into `services/ai/` with preserved Git history, hardened Debian 13 (`trixie`) non-root container packaging, contract/Chroma-pin parity checks, and unprivileged Python CI + Trivy fixable `HIGH,CRITICAL`/secret scan + offline/HTTP smoke. Phase 2 (`feat/ai-isolated-release-pipeline`) adds the sibling isolated AI release receiver (`deploy/release-ai/` + unit/privilege tests), dedicated Coolify AI bridge (`coolify-ai-operation.php`, `mint-ai-token.php`), AI OIDC/release CLI (`tools/releases/ai-{identity,release}.mjs` + tests + archive roundtrip check), reusable `.github/workflows/release-ai.yml` (`job_workflow_ref` pinned, distinct `/releases-ai/` audience, shared host lock, `vars.ARDEN_AI_RELEASE_ENABLED` fail-closed gate), and `ci.yml` wiring that skips `release-ai` on Core-only pushes. **Pending:** Phase 2 operator server installation (`/opt/arden-release-ai/`, `/var/lib/arden-release-ai-bridge/operation.php`, staging AI JSON compose cutover, flipping `vars.ARDEN_AI_RELEASE_ENABLED=true` on `staging`) and Phase 3 isolated production `chromadb` + `arden-ai` + Core `arden_indexer` provisioning, `staging -> main` promotion, and read-only archival of `Arden-Enterprise/Arden-AI`. [ADR 0037](../decisions/0037-monorepo-ai-service-and-release-pipeline.md) · [Release guide](release-pipeline.md#isolated-ai-service-release-pipeline-adr-0037) · [Spec](../features/ai-monorepo-cicd/SPEC.md) · [Plan](../features/ai-monorepo-cicd/PLAN.md)

## Reviewer AI (BM04 F-06) — local feature, 26 November 2026

Reviews → Publications includes on-demand assistance for the exact pending content submission. Core reuses pending-review authorization and Arden-AI returns summary points and optional checks with source excerpts. The decision remains in the existing review controls. Requires both service releases and organization opt-in. No database migration. See [contract and rollout](reviewer-ai.md).

## F12–F14 Knowledge Graph and modular Ask Arden

The integration branches (`Arden` `e711bdd` with unpublished migrations `0075`–`0077`; `Arden-AI` `75d11d1` with additive `/v3/generations`) implement the authorized Knowledge Graph, Governance Monitor, modular typed chat surfaces, and bidirectional Graph ↔ Ask Arden bridge, and pass local PostgreSQL 17 post-ownership (`63` trusted `arden` routines + `3` isolated `arden_system` routines), UI (`694`), domain (`53`), Desktop (`45`), remote (`16`), `Arden-AI` (`230` pytest + ruff + mypy), and signed-in Chromium + native Windows Electron 44 checks. Staging DB backup/rehearsal/apply (`0075`–`0077`), paired `Arden-AI` → `Arden` staging rollout, and live staging walkthrough remain pending. [ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md) · [Flow 3 and acceptance evidence](../product/flows/flow-3-graph-and-agent.md)

## F22 writing actions — feature branch, 25 November 2026

Arden UI and Core implement the merged Arden-AI writing-action endpoint for editable Private notes and shared text drafts on the `feat/editor-writing-actions` branch, now based on staging `871e960`. The selection/right-click menu offers Improve Writing, Reformat and Explain. Core validates membership, requires string action statuses and checks the AI result; client-supplied text uses the existing organization AI opt-in. Focused API/UI tests and workspace typecheck pass locally. Genuine signed-in web/Electron and provider acceptance remain separate. Integration and deployment remain pending. See [F22](../product/writing-actions.md).

## Topic contraction integration —20 November2026

PR58 follows PR60's flat Organization Collection contract and notifications0039.
Unapplied Topic SQL is allocated0042; no merged notification/Collection SQL is
rewritten. Authoring/domain/API/desktop/source labels no longer use Topic.
Historical frozen JSON is retained in storage and omitted from response projections.
An old client sending Topic metadata is rejected with400. Admin management,
Allowed types, placement and reader permissions remain governed by ADR0026.
See [ADR0027](../decisions/0027-remove-knowledge-topics.md). Local typecheck/build,
focused UI44 and Python126/7 skips pass. Full final CI and real post-ownership
PostgreSQL evidence are tracked in PR58. No live SQL/deployment is claimed.
The new notification/Collection/repair/Topic chain needs fresh operator rehearsal
and authority before live activation; shared Coolify helper recovery remains pending.

## Knowledge organization KM2-P4A — local Home composition, 19 November

Home now separates Organization, Shared with me and a conditional Other documents
compatibility view. Organization alone supplies the common register, Collections
and Unassigned. Shared uses approved Department/Selected readers; unknown legacy
sharing is not silently classified. Private notes opens the existing owner-only
workspace; My Contributions remains the contribution path. No new Library route.

Independent scoped requests distinguish loading/error from empty, discard stale
responses and clear failed/known-denied sources. Per-source search/filters and
reader-return focus survive navigation. Home filtering does not select AI context
or bypass server authorization. Existing Island styling/artwork is retained.

Root1007 tests pass with isolated PostgreSQL enabled (domain22/API526/UI441/
desktop18, one provider-gated skip); remote16 pass. Production-component browser
checks use a labelled synthetic HTTP fixture, not signed-in DB/native E2E.
See [P4A evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p4a--home-composition).
Reviewed live mapping/backfill, protected restore/cutover, schema contraction and
release acceptance remain pending. This slice is local/unpublished, not a rollout.

## Knowledge organization KM2-P3B.3 — local management UI, 19 November

Shared Admin UI now separates Name/Allowed types/Description configuration from
revisioned logical-document placement. It shows Unassigned and folder contents,
filters explicit Organization publications and compatible destinations, confirms
Archive, and supports Cancel/dirty discard/read loading/conflict/uncertain outcomes.
Background refresh cannot upgrade an edit's precondition. Topic browsing/filter
controls and old bulk picker are removed; source/history/schema remain intact.
The native confirmation fallback now restores focus after closing its top layer.

Final root986 tests pass: domain22/API526/UI420/desktop18 (real isolated PostgreSQL
enabled, one provider skip). Final workspace typecheck/build pass. Local browser interaction checks exercise production UI and
client against synthetic volatile HTTP fixtures; screenshots are labelled. This
does not establish authenticated combined app/DB E2E or genuine Electron behavior.
See [evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p3b3--collection-management-ui).

The P4A checkpoint above supersedes the Home-composition-pending status. Still pending: reviewed live legacy
mapping/backfill, protected backup/restore/cutover, physical schema contraction and
authorized release. No commit/push/PR/merge, staging mutation, provider call or deploy.

## Knowledge organization KM2-P3B.2 — local backend / legacy rehearsal, 19 November

Configuration and logical placement API now use 0039 storage, controlled Allowed
types, revision/ETag, transactional audit and current eligible publication
projection. Old bulk link payloads receive409; obsolete runtime Collection link
writes are removed. Shared adapters and exact Electron allowlist are updated,
not the management UI. A local-only explicit-plan conversion module is tested
with actual deletion of converted synthetic legacy associations and full rollback
on audit failure, preserving readers, publications and Topic history.

Final workspace968 passed/one provider skip; focused backend61 passed; workspace
typecheck/build, remote16, unchanged migration39 and Python119 pass/seven skips.
[Evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p3b2--collection-api-and-explicit-legacy-rehearsal).
UI, real legacy inventory/mapping, live backup/restore/cutover and physical Topic/
legacy-table contraction remain. No staging data, provider or release operation.
The [runbook](collection-legacy-transition.md) owns compatibility and removal gates.

## Knowledge organization KM2-P3B.1 — local schema checkpoint, 19 November 2026

The maintainer approves one optional Collection, Admin-only placement, controlled
Allowed types and version-following/Archive-to-Unassigned. Forward operator 0039
adds logical placement, same-organization/Type/readership constraints, retained
revision tombstones and reconciliation. Legacy links stay untouched. API/UI still
use old storage: Add/Move/Remove/Archive management is **not connected** yet.

Real isolated post-ownership tests pass: workspace 938 passed/one provider skip;
focused final repository file 30 passed, including ten new schema cases. Build,
workspace typecheck, 16 remote-tool tests and 39-migration inventory pass. Release
Python tests: 119 passed/seven platform skips. API typecheck repeated after the
final fixture refinement. No full restore, staging/native/provider acceptance or
release is claimed. [Evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p3b1--flat-folder-database-foundation).

Next: P3B.2 management API/compatibility and explicit legacy inventory, then P3B.3
UI/E2E. No new rule approval needed for those accepted choices; target-specific
staging migration/backfill/deployment authority remains separate.

## Knowledge organization KM2-P3A — partial local checkpoint, 19 November 2026

Collection list/write eligibility and the existing picker now require approved
Organization readership, independently of what the Admin can otherwise read.
Later restriction hides existing links/counts without changing ordinary document
access or deleting legacy placement. Two UI regressions and three real PostgreSQL
cases cover the new boundary; a small checkbox-width correction keeps labels
together. Existing styles/assets and Cancel/Discard controls remain.

Workspace checks pass: 928 tests, one provider-gated skip; typecheck/build,
16 remote-tool tests and unchanged 38-entry migration inventory. The real database
tests reuse the isolated post-ownership schema; native/authenticated staging and
provider acceptance are not established. [Evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p3a--organization-only-collection-boundary)
includes the actual component in a synthetic local harness, not a deployed app.

At this earlier P3A checkpoint those P3B decisions were pending; the P3B.1 entry
above supersedes that status. No P3A schema migration, backfill/reset,
reindex, Git publication or deployment. Do not mark the entire Phase 3 complete.

## Knowledge organization KM2-P1/P2 — local checkpoint, 19 November 2026

From staging `af28915`, the local `feat/knowledge-scope-foundation` checkout adds
optional authorized publication-list scopes and Topic-free contribution. New
metadata saves clear Topic, submit no longer depends on its catalog, and old
frozen snapshots remain intact. Home/catalog composition, flat Collection detail
rules and legacy metadata repair remain open; no current staging behavior is
changed by this uncommitted checkout. See the [phased contract](knowledge-organization-phases.md)
and [actual evidence](../evidence/2026-11-19-knowledge-organization/README.md).

Root checks: 923 passed/1 provider-gated skip with isolated PostgreSQL enabled;
typecheck/build, 16 remote-tool tests and the unchanged 38-migration inventory pass.
Real runtime/RLS/worker-contract tests run after full DDL ownership transfer;
activation uses synthetic manifests, not real embeddings or provider calls.
Component screenshots do not certify authenticated web/native E2E. No staging
migration/backfill, reindex, commit/push/PR, merge or deployment in this checkpoint.
## In-app notifications — feature checkout, 19 November 2026

The [F21 specification](../product/in-app-notifications.md) and [decision 0025](../decisions/0025-in-app-notifications.md)
record a shared PostgreSQL inbox, transactional outbox and Supabase Realtime ID-only
signals for web and Windows desktop. Feature code, migration 0039, operator policy,
and client UI are in `feat/in-app-notifications`, based on staging `af289152` after
inspection of main `9fa3d34a`. Typecheck, workspace tests, remote workflow tests, build
and migration inventory checks pass. PostgreSQL integration files are skipped because
no disposable database is configured and Docker Engine is unavailable; no migration or
RLS rehearsal, Realtime policy/token probe, staging end-to-end, publication, merge or
deployment is claimed. Linear tracking was unavailable because no connector was configured.
Do not enable Realtime until its exact JWT verifier, roles, policies, TLS/WSS proxy,
namespace and CSP are verified for the target environment. Decision 0024's inspection
notification deferral remains in force.

### Share notification refinement — 22 November 2026

The current user clarified that sharing is separate from publication and selected the
approved Change readers workflow. The local `feat/document-share-notifications`
follow-up adds distinct personal (`DOCUMENT_SHARED_PERSONAL`) and group
(`DOCUMENT_SHARED_GROUP`) notifications after reviewer approval of a reader change on
an existing publication. `SELECTED_MEMBERS` maps to personal; `DEPARTMENT` and
`ORGANIZATION` map to group. Every active approved recipient who passes the frozen
audience receives the event, except the requesting author. The message includes the
sharer's name and publication title, with no body/excerpt; Core returns them only while
current RLS permits reading. Migration 0043 is operator-class and adds a separate
trigger executor to the exact owner-repair list. A future Share button can integrate by
submitting the corresponding reviewer-approved reader selection; no button is included
in this change. Publication activation does not create a share event. Migration,
disposable-database rehearsal, Realtime validation, publication, merge and deployment
remain pending.
The local verification checkpoint is recorded in [F21](../product/in-app-notifications.md):
workspace tests/build and migration/release checks pass; PostgreSQL integration cases
are skipped because `ARDEN_TEST_DATABASE_URL` is unset.

## Minimal reader lifecycle refinement — review preparation, 15 November 2026

After the focus/panel diagnosis, the maintainer approved the
[minimal Reader AI refinement](reader-ai.md#ra-0405-refinement-switching-panels-is-not-close-accepted-14-november-2026).
One exact-reader access session is shared by Summary/Q&A. Internal panel changes,
PDF/DOM focus and repeated active-panel selection do not recheck/discard results;
actual hidden-tab return and citation navigation still validate current access.
Close/context changes clear transient results; known denial remains fail-closed.
PDF page/citation is no longer cleared on blur or a temporary check failure.
Prepared for a PR targeting staging; not merged or deployed. No backend/AI/DB/
dependency change or paid call. The final review/CI checkpoint belongs in the PR.
Genuine Electron/native PDF and signed-in staging acceptance remain separate.

## Summary reliability — local follow-up, 14 November 2026

The accepted [SR-1–SR-5 refinement](reader-ai.md#summary-reliability-refinement--accepted-14-november-2026)
adds per-publication cooldown, bounded same-actor in-flight joining with independent
final authorization, classified safe failures, manual Retry countdown and metadata
diagnostics. No completed/shared cache, DB/index, model or dependency changes.
This follow-up is local and not deployed; existing provider/native acceptance is
not upgraded by offline checks or the synthetic browser preview.

## Reader panel session follow-up — 14 November 2026

The [Reader AI refinement](reader-ai.md#ra-0405-refinement-switching-panels-is-not-close-accepted-14-november-2026)
retains Summary/Q&A only within the same mounted exact-version reader and revalidates
before revealing retained results. Explicit dismissal/context change still clears them.
Local regression tests cover switching/in-flight/denied cases and duplicate return events;
integration, CI and staging activation require their own final-revision evidence.
No model, provider budget, persistent cache or AI-service change is introduced.

## Governed answering v2 — feature checkout, 13 November 2026

The paired [governed hybrid answering contract](governed-hybrid-answering.md)
implements staged retrieve/authorize/generate, filtered semantic + BM25/RRF,
current-applicable version selection and owner-private persisted conversations.
Operator migration 0031 and actual RLS/indexing/history workflows have only been
rehearsed on disposable local PostgreSQL, including post-ownership transfer.
Not yet committed, integrated into staging or deployed. Live provider relevance
and signed-in browser acceptance remain unverified. This checkpoint supersedes
historical claims below that chat persistence is wholly unimplemented, without
certifying the rest of the historical inventory.

## Reader AI — local checkpoint, 14 November 2026

[RA-02/RA-03](reader-ai.md) now implement exact-version source preparation and a
bounded whole-text Summary backend, with original-source citations and final reader
authorization. RA-04 adds the on-request shared reader panel, strict web/native
adapters and no-model access revalidation. RA-05 adds stateless Ask this document:
one exact-generation hybrid retrieval, source-bound cited answers, fixed insufficient
copy, shared reader interaction and native request validation. Local regression and
12 real disposable PostgreSQL cases pass. Genuine Electron and signed-in paired
acceptance remain unverified; the maintainer explicitly retained them before release
while approving local RA-05 development. No cache/history write or selection
explanation is delivered. Provider-quality acceptance remains separate.
Model/effort and shared data are unchanged; no paid calls or publication/deployment.
Fetched staging is now `5bd752c`, while this dependent checkout remains `a07f575`.
Its unpublished GA-v2 migration 0031 conflicts with staging's reviewer-grant 0031;
reconcile the integration/migration plan before any release, not by editing applied SQL.

This inventory was moved from the main agent entry point during the October 2026 rules reconciliation. Keep it synchronized with the [technology guide](technology-guide.md), source and operational evidence; a documented capability is not proof it is deployed.

Decision 0010 supersedes the role-based product wording in the historical inventory below. The current application contract uses Member and Organization Admin for organization capability, Reviewer Grants for review authority, canonical Audiences for published readership, and dedicated no-membership Arden System Admin accounts with least-privilege System Console reporting. `INSTANCE_ADMIN` grants read-only aggregates; `MANAGE_SYSTEM_ADMINS` separately gates audited admin lifecycle APIs. The implementation branch includes migrations 0071–0074 and shared web/desktop Console code. System Admins use the isolated `arden_system` identity with its own sign-in. A disposable-PostgreSQL role/RLS integration test covers it; shared-target rehearsal and rollout remain pending. Custom Role endpoints and UI have been removed; migration 0017 retains legacy role-backed columns and shadow writes only as a bounded compatibility bridge until the Phase 5 schema contraction.

Release automation is implemented in the [release design/runbook](release-pipeline.md): free public GitHub runners perform source/database/image checks and build temporary web/API images, while a restricted receiver lets Coolify replace only the app pair. Production promotion requires the same fresh authenticated staging tree and exact images. Revision `73e6bee` deployed in [run 40712177548](https://github.com/Arden-Enterprise/Arden/actions/runs/40712177548), attempt 2; a controlled rollback restored the exact previous pair, and attempt 3 verified automated recovery. Revision `8506abc` subsequently passed [staging run 40719483404](https://github.com/Arden-Enterprise/Arden/actions/runs/40719483404), with exact live image/tree, readiness/denial and infrastructure/storage checks. The owner-approved 0017→0021 schema/app cutovers were verified in both environments on 29 October, with paired recovery backups and preserved infrastructure/private volumes. Source `f347579` then passed [automatic staging deployment](https://github.com/Arden-Enterprise/Arden/actions/runs/40824623831), attempt 2. Per-release activation and current main/staging outcomes are recorded in [GitHub deployments](https://github.com/Arden-Enterprise/Arden/deployments) and ARD-65; later source updates require their own evidence. These release checks do not establish live AI, mail, sign-in or whole-product readiness.

Decision 0016 approves a server-side migration runner for explicitly reviewed `expand` migrations. Implementation is in local branch `feat/release-migration-runner` only; it has not been pushed, enabled on the server, or exercised against staging/production. Windows checks on 2026-10-30 passed typecheck, workspace tests, remote-workflow tests, production builds, release-client/inventory tests and 99 receiver tests (8 platform skips). The laptop has no Docker CLI; its built-image/PostgreSQL smoke and Linux-only hosted-maintenance suite await the hosted Ubuntu runner. Per-environment database credentials, checksum-baseline receipts and current backup/restore-readiness records remain separate server prerequisites. A green local build is not evidence of migration or deployment readiness.

The repository has the shared React frontend for web/Electron: the Island workspace with Living Archive authentication/onboarding, with connected My Work, organization administration, and knowledge workflows. The backend implements Supabase Auth email/password and Google PKCE account setup through a Fastify BFF, `/api/v1/me`, organization bootstrap, Org Admin-checked department/member administration, Reviewer Grants, Arden System Admin lifecycle APIs, hashed-token invitation create/resend/revoke/accept APIs with configurable SMTP, owner-private note APIs, versioned PostgreSQL migrations with RLS and a non-bypass Arden runtime role, protected file-backed note bodies, and a web/desktop API client. Web session tokens stay in HttpOnly cookies; desktop sessions remain encrypted in OS storage behind a narrow main-process bridge. The loopback-only local Mainflow 1 test provider remains restricted to synthetic `@example.test` accounts and loopback `arden_test_*` databases, and always uses a mail sink. A historical no-login test adapter remains in code for the earlier `dev-2` test target; its exact conditions and limitations are documented in the operations guide. It is inactive in the current four Supabase-authenticated hosted slots and must not be treated as an onboarding path. Migrations 0003 and 0004 fix RLS recursion in scope/role policies and are applied to Kiet Local. Migration 0005 permits reading accepted invitations by the accepting actor, fixing the RLS violation when updating invitation status to ACCEPTED under `arden_runtime`; it is applied to Kiet Local and verified via a rehearsal transaction. A rollback-only transaction verified that organization bootstrap now completes under `arden_runtime`; the transaction was rolled back, so no organization was created. `/api/v1/me` also succeeds there. Real SMTP delivery, broader RLS behavior, Supabase account/email flows, and end-to-end frontend interactions remain unverified. The current hosted layout and its limited readiness evidence are documented in the remote development guide; historical migration rehearsals below do not identify the current slot databases. Existing organization data requires an explicitly reviewed creator/admin backfill before migration 0002 applies. See [Mainflow 1 preview](mainflow-1-preview.md), the [first-slice contract](first-slice-permission-and-api-contracts.md), and the [audience/system-admin implementation plan](audience-system-admin-implementation.md) for current boundaries and remaining work.

- The API implements shared-draft list/read/edit/submit, Reviewer Grant review, publication and Arden System Admin lifecycle routes. Audience Group administration was removed by [decision 0039](../decisions/0039-remove-reader-group-management.md). Synthetic API/UI/desktop checks cover the application contracts. Migration 0017 and the complete RLS path still require clean-install and populated-upgrade rehearsal on a disposable PostgreSQL database before deployment.
- Google OAuth supports a separately validated public Auth origin for browser authorization while token exchange stays on the private gateway. Adapter tests cover the origin boundary, verifier payload and rejected configuration. Every production-mode API needs `SUPABASE_AUTH_PUBLIC_URL` before rollout; Google provider credentials and a real sign-in remain separate unverified requirements. See [operations](operations.md).
- The `feat/identity-invitation-review` bundle includes the invitation email logo, batch invitations, account password guidance and link-only recovery, 24-hour sessions, reviewer-grant deduplication/history, and shared-draft version history. Source branches report focused checks for their individual changes; tests and builds have not been rerun on the combined branch. Live SMTP/mail-client rendering, Supabase acceptance, Electron interaction, and deployment remain unverified.
- Branch `feat/draft-details-form` (29 November 2026, on staging `cfe944f`) implements decision 0040 rule 1 and the draft details form: migration `0093_working_version_live_draft.sql` (save overwrites the open `working_version`, submit seals it), autosave with no Save button, the forward-only author version label with a stepper, Valid until after today, and the Versions list. Checked locally: full migration chain `0001`–`0093` and a repeated no-op on disposable PostgreSQL 17, the API suite on that database, the domain and UI suites, and typecheck. Not run locally: the CI-only schema-recovery and ownership rehearsals (`schema-recovery.py`, `migration-owner.py`). Merged into staging in PR #122 (`443fa31`); deployment is not established by that merge. Rules 4–6 are implemented locally on `feat/published-version-history`; see the dated publication-history entry above for migration `0094`, PDF comparison and verification boundaries.
- Current tooling: Node.js 24 in CI, pnpm 11.19.0, strict TypeScript, React/Vite, Electron/electron-vite, Fastify with `pg`, PostgreSQL 17 via a pgvector image, and Vitest. Exact versions come from manifests and lockfile.
- Manual local Mainflow 1 browser testing before Supabase setup may use the fenced auth/mail-sink mode documented in `docs/engineering/operations.md`; it requires an isolated loopback `arden_test_*` database and synthetic accounts. It must never use a tunnel or Coolify target. The historical Kiet hosted no-login adapter requires its exact earlier PostgreSQL host/database, development mode, absent Supabase configuration, and SSH-only API exposure; it is inactive in the current four Supabase-authenticated slots. Do not remove Auth settings or change database targets to enable it. Neither test mode may run in production or staging. Treat historical rehearsals as evidence only for their recorded targets; consult the current hosted layout before onboarding or operating a slot.
- Planned: React Router, TanStack Query, `@xyflow/react` + `d3-hierarchy` / lazy `elkjs` (superseding Sigma.js/Graphology per [ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md)), Drizzle migrations for future schema authoring, pg-boss worker, an Ollama/private-endpoint model gateway, live Realtime authorization and Playwright coverage.
- Planned does not mean installed, configured, secure, licensed for every use, or tested. Add only the part needed for the authorized feature, with compatibility/license review and tests.
- Supabase is the accepted identity direction; this slice uses Supabase Auth behind Fastify while Arden's organization and content authorization remains server-owned. Web sessions use HttpOnly cookies and desktop uses OS-secure cookie storage. Supabase service-role keys stay server-only; do not run Better Auth or another parallel auth system. The [hybrid development guide](remote-development.md) covers four hosted API/database slots with local frontends. Do not add a graph database, Redis, Elasticsearch, Kubernetes, or a separate vector database without a documented need and accepted architecture decision.

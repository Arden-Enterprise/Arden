# Flow 4 Governance Alignment, Department Provenance, Document Summary & Navigation Consolidation — Implementation Plan

> For agentic workers: implement slice by slice with `incremental-implementation`, `tdd`, `frontend-ui-engineering` (for UI slices), and `verification-before-completion`. Steps use checkboxes. This plan incorporates all findings from the 2026-12-02 single-model and Claude Opus 5.5 cross-model adversarial reviews.

**Goal:** Deliver the complete 2026-12-02 product & architecture revision in 3 clean, reviewable PR batches (each well under Arden's 100-file ceiling) without adding any new PostgreSQL tables (`54`-table baseline preserved) or any new PostgreSQL extensions:
1. **Batch 1 (`T-19`–`T-21`) — Merged & live on staging (PR `#163`, `d11aa99`, migration `0112`):** Flow 4 Root/IAM governance alignment, real UTC-inclusive expiry enforcement, RLS hardening & pagination, Core PDF text diff + public version labels, `/v3/maintenance-analyses` + background worker + Root Desktop timeouts, and hybrid `case_link` similar-case matching ([ADR 0046](../../decisions/0046-flow4-governance-alignment-and-hybrid-case-linking.md)).
2. **Batch 2 (`T-22`–`T-23`) — Merged & live on staging (PR `#165`, `1c9d407`, migration `0114`):** Target-Readers-gated department-maintained published documents, single-editor lock & `discardUpdateDraft` reset, sticky `Owner Department` transfer, Renewal/`READER_CHANGE`/`WITHDRAWAL` parity, F4-05b Owner Department handoff & searchable Flow 4 pickers, multi-contributor provenance in Document Information & Version History, and Knowledge Graph provenance + Author/Contributor filter + bounded opt-in `People` overlay ([ADR 0045](../../decisions/0045-department-maintained-documents-and-provenance.md)).
3. **Batch 3 (`T-24`–`T-25`) — Merged & live on staging (PR `#171`, `4e8d1e7`, 0 migrations; AI service live at `4e8d1e7`):** AI-generated, user-editable `Document summary` (`metadata.summary`, max 600 code points, `/v1/draft-summaries` + `DRAFT_SUMMARY` telemetry) frozen through Flow 2 review under ADR 0011, `Key takeaways` rename in `Arden AI (Ctrl J)`, and workspace button & navigation consolidation building on [ADR 0042](../../decisions/0042-workspace-publishing.md) ([ADR 0047](../../decisions/0047-document-summary-and-navigation-consolidation.md)).

**Owning specs & ADRs:**
- [ADR 0045](../../decisions/0045-department-maintained-documents-and-provenance.md), [ADR 0046](../../decisions/0046-flow4-governance-alignment-and-hybrid-case-linking.md), [ADR 0047](../../decisions/0047-document-summary-and-navigation-consolidation.md)
- [Flow 4 SPEC](SPEC.md) (`AC-11`–`AC-15`), [Flow 4 product spec](../../product/flows/flow-4-maintenance.md) (`MA-10`–`MA-15`), [Flow 4 sequences](../../product/flows/flow-4-sequences.md), [TASKS.md](TASKS.md) (`T-19`–`T-25`), [STATUS.md](STATUS.md)
- [Root workspace SPEC](../root-workspace/SPEC.md) (`RW-AC12`)
- [Knowledge lifecycle spec](../../product/knowledge-lifecycle.md) (`F07-AC11`–`AC12`, `F08-AC8`, `F09-AC7`, `F10-AC8`–`AC9`)
- [Knowledge Graph SPEC](../graph-and-agent-ui/SPEC-knowledge-graph.md) (`F12-KG-AC7`–`AC8`)
- Derived ERDs: [Flow 2](../../product/flows/erd/flow-2-knowledge-lifecycle.mmd), [Flow 3](../../product/flows/erd/flow-3-discovery-ai.mmd), [Flow 4](../../product/flows/erd/flow-4-maintenance-notifications.mmd)

**Tech stack:** PostgreSQL 17 (`FORCE RLS`, `arden_runtime`), Fastify + TypeScript (`apps/api`, `packages/domain`), isolated Python AI service (`services/ai/`), React 19 + TypeScript (`packages/ui`), Electron 44 main process (`apps/desktop`).

---

## Prerequisites & Merge Sequencing

1. **PR `#157` (`feat/admin-self-approval-permission`, [ADR 0043](../../decisions/0043-self-approval-permission.md), migration `0109`):** Merged to `staging` (`a4a3619`) on 2026-12-02.
2. **PR `#159` (`feat/workspace-list-navigation`):** Merged to `staging` (`d208e7c`) on 2026-12-02.
3. **Final migration numbering (`0112`, `0114`):** `0110` (`unify_workspace_pdfs`), `0111` (`organization_deletion_lifecycle`), and `0113` (`organization_deletion_notices`) landed in parallel PRs; Batch 1 shipped as **`0112_flow4_governance_expiry_and_case_links.sql`** (PR `#163`), Batch 2 shipped as **`0114_department_maintained_documents_and_provenance.sql`** (PR `#165`), and Batch 3 shipped with **0 migrations** (PR `#171`).

---

## Global Constraints

- **Schema minimality:** **0 new tables** (`54`-table baseline preserved) and **0 new PostgreSQL extensions** (use built-in `to_tsvector('simple', ...)` / `ts_rank_cd`, not `pg_trgm`).
- **PR size:** Each batch ships on its own branch from refreshed `staging`, keeping total changed files well below Arden's **100-file ceiling**.
- **Migration inventories:** Every SQL migration updates these files together in the same PR:
  - `apps/api/migrations/release-policy.json`
  - `tools/verification/schema-recovery.py`
  - `deploy/release/tests/test_schema_recovery.py`
  - `tools/verification/migration-owner.py`
  - `deploy/release/security-definer-owner-repair.sql` (exact `SECURITY DEFINER` inventory — never bulk-transfer owners or relax RLS!)
- **AI isolation ([ADR 0012](../../decisions/0012-separate-python-ai-service-and-chromadb.md) / [ADR 0037](../../decisions/0037-monorepo-ai-service-and-release-pipeline.md)):** Core owns all authorization pre-filtering before calling `services/ai/`. Every new or revised AI endpoint registers in `services/ai/schemas/parity-manifest.json`, checks per-org AI opt-in, and records `usageEvents` in `ai_usage`. Never break `/v2/maintenance-analyses` (its schema sets `additionalProperties: false` — ship `/v3/maintenance-analyses`).
- **Desktop Electron (`apps/desktop/src/main/apiRequestPolicy.ts`):** Every new route, query parameter, raised body/response cap, and main-owned timeout (on both `/api/v1/organizations/*` and `/api/v1/root/organizations/*`) MUST be allowlisted and tested in `apiRequestPolicy.test.ts`.
- **Portable verification commands:**
  - Migration check: `node tools/releases/migrations.mjs check --base $(git rev-parse origin/staging)`
  - Release / ownership tests: `python -m unittest discover -s deploy/release/tests -v`
  - API unit tests: `pnpm --filter @arden/api test`
  - Real PostgreSQL 17 integration tests (post-ownership handoff): apply migrations with `ARDEN_MIGRATION_DATABASE_URL=... pnpm --filter @arden/api db:migrate`, transfer schema ownership with `python tools/verification/migration-owner.py --full-schema`, then run `ARDEN_TEST_DATABASE_URL=... pnpm --filter @arden/api test`
  - AI service tests & parity: `uv run pytest -q`, `uv run ruff check .`, and `uv run mypy` inside `services/ai/`, plus `node tools/releases/ai-contract-parity.mjs`
  - Desktop policy & main tests: `pnpm --filter @arden/desktop test`
  - UI tests: `pnpm --filter @arden/ui exec vitest run --maxWorkers=2 <files>`
  - Full typecheck/build: `pnpm typecheck && pnpm build`

## High-Risk Review Focus (Never Regress)

1. **Target Readers confidentiality (ADR 0045):** Never grant an `Owner Department` teammate access to a `SELECTED_MEMBERS`, cross-department, withdrawn, or expired document they cannot read via `actor_in_reader_selection` over an active `current_publication`.
2. **No silent co-editor self-approval & `0093`/`0101` compatibility (ADR 0045):** Enforce `(active_editor_id IS NULL OR active_editor_id = actor)` on `PATCH`/`submit`; implement discard strictly as `discardUpdateDraft` reset (never `DELETE` on `working_version`, never archive published `company_document`).
3. **IAM least privilege & COI (ADR 0041 / 0043 / 0046):** `IAM_DOCUMENT_GOVERNANCE` without a grant triages/reassigns only (never resolves cases, never edits update drafts); `IAM_SELF_APPROVAL` applies strictly to own authored versions (`selfApproved: true` in `audit_event`, zero UI label); Flow 4 bars closing `UPDATED` when the reviewer authored `remedy_version_id`; `canReview` includes `IAM_SELF_APPROVAL`.
4. **Inclusive UTC expiry & mid-case reporter visibility (ADR 0032 / 0046):** Normalize `publication_expiration_date` to exclusive end-of-day UTC `((expires_on + 1)::timestamp AT TIME ZONE 'UTC')`; keep `canReadDocument()` honoring ADR 0032 §A.1 on already-open cases while enforcing expiry at intake, `maintenance_publication_proof`, and `decideNoChange()`.
5. **Cross-classification & reporter isolation on `case_link` (ADR 0046):** Synchronous intake `SECURITY DEFINER` matching requires identical `(organization_id, document_id, review_department_id, maintenance_version_reader_mode, pv.classification)` and never returns link existence, counts, or timing to reporters; all existing link reads filter `state = 'ACTIVE'`.
6. **Zero reviewer-identity or departed-UUID leaks (ADR 0022 / 0032 §E / 0045):** Never expose `published_by_id` to ordinary readers; force `originalAuthorId = null` and `memberId = null` whenever `displayName === null`; never collapse departed `"—"` rows into a shared node in Graph's `People` overlay.

---

## Batch 1 — Flow 4 Core Alignment & Hybrid Similar-Case Linking *(Completed — PR `#163`, `d11aa99`, live on staging)*

- **Branch:** `feat/flow4-governance-and-case-linking` → merged to `staging` (`d11aa99`)
- **Migration:** `0112_flow4_governance_expiry_and_case_links.sql` *(includes `'DRAFT_SUMMARY'` in `ai_usage.operation` `CHECK` alongside `'MAINTENANCE_SIMILARITY'` so Batch 3 required 0 migrations)*
- **Blocked by:** None.

### Slice T-19 — Flow 4 Root/IAM governance, real expiry, RLS hardening & pagination
**Target files:**
- `apps/api/migrations/0112_flow4_governance_expiry_and_case_links.sql` + 5 release inventory files
- `apps/api/src/db/repository.ts` (`canReview` = `IAM_DOCUMENT_GOVERNANCE || IAM_SELF_APPROVAL || activeReviewerGrant`)
- `apps/api/src/maintenance/{contracts,policy,case-store,case-service,publication-proof,routes}.ts`
- `apps/api/src/root/routes.ts` (B4 `record_root_document_view` hooks on Maintenance content endpoints)
- `apps/desktop/src/main/apiRequestPolicy.ts` (`GET /cases` `cursor`/`limit`, Root timeouts)
- `packages/ui/src/root-workspace/{RootWorkspace,RootReviewsPage}.tsx` (`maintenance-case` & `reported-case` direct case-detail routing)
- `packages/ui/src/maintenance/*` (`"Original version expired"` banner, `anchor_page`/`anchor_passage` display, cursor pagination)

**Steps:**
- [x] Write failing PostgreSQL 17 integration tests covering: Root Flow 4 actions + B4 author notices (all scopes) + `audit_event` `selfApproved: true`; `IAM_DOCUMENT_GOVERNANCE` triage/reassignment without resolution authority; `IAM_SELF_APPROVAL` own-authored-only rule; remedy-author `UPDATED` block; UTC inclusive expiry day boundary on intake + `maintenance_publication_proof` + mid-case expiry preserving reporter access + `decideNoChange()` refusal on unrenewed expired version; `maintenance_case_update` claim-steal denial, `case_event` pre-claim isolation, `case_analysis` revoked-assignee denial, and `case_link` RLS; batched paginated `listCases`; retirement of `POST /maintenance/imports`.
- [x] Implement migration `0112` (schema/RLS/functions, including `'MAINTENANCE_SIMILARITY'` and `'DRAFT_SUMMARY'` in `ai_usage.operation` `CHECK`, `'LINK_UPDATED'` in `case_event.event_type` `CHECK`, and `case_link` columns + `GRANT UPDATE` ready for `T-21`).
- [x] Implement Core service, Root routes, `canReview`, Desktop `apiRequestPolicy.ts` (`cursor`/`limit` + Root timeouts), and Root/Member UI updates.
- [x] Verify: migration check, release ownership tests, API unit + real-PG integration suite, Desktop tests, UI tests (`AC-11`, `AC-12`, `AC-15`, `RW-AC12`).

### Slice T-20 — Public version labels (`VH-08`), Core PDF diff & `/v3/maintenance-analyses`
**Target files:**
- `services/ai/src/arden_ai/{contracts,infrastructure,presentation}/maintenance_analysis*.py`
- `services/ai/schemas/maintenance-analysis-v3.schema.json` + `services/ai/schemas/parity-manifest.json`
- `apps/api/src/maintenance/{version-text,diff,analysis,case-service,case-store,routes}.ts` + Core background worker hook in `apps/api/src/app.ts`
- `apps/api/src/answers/usage-contracts.ts` & console reports (`MAINTENANCE_SIMILARITY`, `DRAFT_SUMMARY`)
- `apps/desktop/src/main/apiRequestPolicy.ts` (`POST .../compare` `24 MiB` + `45s`, Root-forwarded timeouts)
- `packages/ui/src/maintenance/*` (public version labels, `ReviewChangesSection` PDF diff + side-by-side originals, async polling UI)

**Steps:**
- [x] Write failing tests for: `VH-08` public version labels (zero `Version N`); Core-local bounded PDF text diff (`200k` cap, zero AI calls) + unavailable scan/encrypted fallback; `/v3/maintenance-analyses` parity & `usageEvents` persistence (leaving `/v2` untouched); per-org AI opt-in denial; verified quote retention; background worker lease/cancel fencing; Electron `24 MiB`/`45s` `compare` & Root timeouts.
- [x] Implement `/v3/maintenance-analyses` in `services/ai/`, Core worker loop + `version-text`/`diff`/`analysis` updates, Desktop policy updates, and UI `Version changes` / `Findings` updates.
- [x] Verify: `services/ai` `pytest` + parity check, API unit/integration tests, Desktop tests, UI tests (`AC-13`).

### Slice T-21 — Hybrid similar Maintenance case linking
**Target files:**
- `services/ai/src/arden_ai/{contracts,infrastructure,presentation}/maintenance_similarity.py` + `services/ai/schemas/maintenance-similarity-v1.schema.json` + `parity-manifest.json`
- `apps/api/src/maintenance/{case-store,case-service,similarity,routes}.ts`
- `apps/desktop/src/main/apiRequestPolicy.ts` (similarity suggestions, confirm, dismiss routes — Member & Root)
- `packages/ui/src/maintenance/{CaseRail,RelatedCasesPanel}.tsx`

**Steps:**
- [x] Write failing PostgreSQL 17 & API tests: reviewed `SECURITY DEFINER` sync intake matcher (`to_tsvector` + token/anchor overlap) auto-attaches `SYSTEM_SUGGESTED` links ONLY for open cases (`'Submitted'`, `'In Progress'`) matching `(organization_id, document_id, review_department_id, maintenance_version_reader_mode, pv.classification)`; respects pair-level `DISMISSED` rows; leaks zero link info/timing to reporters; on-demand suggestions pre-filter to active reviewer scope before calling `/v1/maintenance-similarities` (`MAINTENANCE_SIMILARITY` telemetry); 1-click Confirm (`MANUAL`), pair-level Dismiss (`DISMISSED` + `'LINK_UPDATED'` event on both authorized cases), manual re-link `UPDATE`, and `state = 'ACTIVE'` filter on all existing link reads.
- [x] Implement Core similarity service, `services/ai/` `/v1/maintenance-similarities`, Desktop allowlists, and Related Cases UI (replacing raw UUID input).
- [x] Verify: real-PG integration suite, `services/ai` `pytest`, Desktop tests, UI tests (`AC-14`).

### Checkpoint A (End of Batch 1)
- [x] `node tools/releases/migrations.mjs check --base $(git rev-parse origin/staging)` passes.
- [x] `python -m unittest discover -s deploy/release/tests -v` passes with exact `SECURITY DEFINER` inventory.
- [x] Full API + real PostgreSQL 17 ownership-handoff suite, `services/ai` parity tests, Desktop tests, UI tests, and `pnpm build` pass.
- [x] Open Batch 1 PR (`feat/flow4-governance-and-case-linking` → `staging`), check `<= 100` files (64 files), complete AI review (Greptile + CodeRabbit), and squash-merge (`PR #163`, `d11aa99`).

---

## Batch 2 — Department Maintenance, Multi-Contributor Provenance & Graph Overlay *(Completed — PR `#165`, `1c9d407`, live on staging)*

- **Branch:** `feat/department-maintenance-and-provenance` → merged to `staging` (`1c9d407`)
- **Migration:** `0114_department_maintained_documents_and_provenance.sql` (0 new tables; rehearsed, applied, and verified on staging)
- **Blocked by:** Batch 1 (completed).

### Slice T-22 — Department-maintained published documents, provenance & F4-05b handoff
**Target files:**
- `apps/api/migrations/0114_department_maintained_documents_and_provenance.sql` + 5 release inventory files
- `apps/api/src/knowledge/{policy,routes}.ts` & `apps/api/src/db/repository.ts`
- `apps/api/src/maintenance/{case-service,routes}.ts` (F4-05b Owner Department handoff & searchable replacement/comparison pickers)
- `apps/desktop/src/main/apiRequestPolicy.ts` (`Publishing → Department` filter, `discardUpdateDraft`, `transferOwnerDepartment`, handoff routes)
- `packages/domain/src/knowledge-*.ts` (unified provenance DTO fields)
- `packages/ui/src/knowledge/{KnowledgeDocumentDetail,ServerKnowledgeFeaturePage,SubmissionRegister}.tsx` & `packages/ui/src/maintenance/*`

**Steps:**
- [x] Write failing PostgreSQL 17 integration tests: unpublished initial draft remains Original-author-only; active `Owner Department` teammate (primary or secondary) blocked on confidential `SELECTED_MEMBERS`/withdrawn/expired docs they cannot read and allowed on active readable docs; `(active_editor_id IS NULL OR active_editor_id = actor)` write guard (`409` conflict) + atomic clear on submit; `discardUpdateDraft` resets `company_document` & overwrites `working_version` advancing `version_no` cleanly under `0093`/`0101` + erases unreferenced file + 24h TTL / inactive / departed lock release + `IAM_DOCUMENT_GOVERNANCE` discard-only; sticky `owner_department_id` + audited `transferOwnerDepartment` (refused on `PENDING_REVIEW`, updates live views/routing, archived-department recovery); `RENEWAL`/`READER_CHANGE`/`WITHDRAWAL` alignment on current `published_version.author_id`; `protect_published_version_content` `author_id` immutability; active-contributor lookup helper (`"Root"`, `null` ID/name when departed, zero reviewer identities).
- [x] Implement migration `0114`, Core `policy.ts` / `repository.ts` / routes, F4-05b Owner Department handoff + searchable Flow 4 pickers, Desktop allowlists, and UI updates (`Original author`, `Updated by`, `Update document`, `Publishing → Department`, active-editor lock banner).
- [x] Verify: migration check, release ownership tests, API + real-PG integration suite, Desktop tests, UI tests (`F07-AC11`, `F08-AC8`, `F09-AC7`, `AC-15`).

### Slice T-23 — Knowledge Graph provenance, Author/Contributor filter & opt-in `People` overlay
**Target files:**
- `packages/domain/src/knowledge-graph.ts` (`originalAuthorId`, `originalAuthorDisplayName`, `contributors`, `canUpdate`, `contributorId` query)
- `apps/api/src/graph/{graph-service,graph-routes}.ts`
- `apps/desktop/src/main/apiRequestPolicy.ts` (`contributorId` query on `GET .../knowledge/graph`)
- `packages/ui/src/graph/{GraphCanvas,GraphOutlineView,GraphFilterBar,GraphPage,layout,query-state}.tsx`

**Steps:**
- [x] Write failing tests: `GraphDocumentNode` provenance fields (departed IDs strictly `null`, `"Root"` display, zero reviewer identities); Monitor Mode open-case counts (`'Submitted'`/`'In Progress'`, both origins, current-version author disjoint-reviewer check, Target-Readers-gated contributor Monitor); Author/Contributor filter (`< 500` client dimming, `> 500` `contributorId` server narrowing); bounded opt-in `People` overlay (off by default, active members only, never grouping departed `"—"`, honors `250`-node/`500`-edge ELK cap, Outline keyboard parity).
- [x] Implement Graph backend projection, Desktop query allowlist, and Graph UI updates.
- [x] Verify: Graph real-PG integration suite, layout/Outline unit tests, Desktop tests, UI tests (`F12-KG-AC7`, `F12-KG-AC8`; 49 files, merged in PR `#165`, `1c9d407`).

---

## Batch 3 — Editable Document Summary & Workspace Navigation Consolidation *(Completed — PR `#171`, `4e8d1e7`, live on staging)*

- **Branch:** `feat/document-summary-and-nav-cleanup` → merged to `staging` (`4e8d1e7`)
- **Migration:** **None** (`'DRAFT_SUMMARY'` landed in `0112`, `metadata.summary` check landed in `0114`).
- **Blocked by:** Batch 2 & Batch 1 (completed).

### Slice T-24 — AI-generated, user-editable Document summary & `Key takeaways` alignment
**Target files:**
- `services/ai/src/arden_ai/{contracts,infrastructure,presentation}/draft_summary.py` + `services/ai/schemas/draft-summary-v1.schema.json` + `parity-manifest.json`
- `packages/domain/src/knowledge-metadata.ts` (`summary`, max 600 code points)
- `apps/api/src/knowledge/{draft-summary-routes,routes}.ts`, `apps/api/src/db/repository.ts` (project `metadata->>'summary'` into `PublishedKnowledge.summary`)
- `apps/desktop/src/main/apiRequestPolicy.ts` (`POST .../drafts/:draftId/summary-draft`, Member & Root, `45s` timeout)
- `packages/ui/src/knowledge/{KnowledgeMetadataFields,RootPdfSubmissionForm,KnowledgeDocumentDetail,ReaderAiPanel,ServerKnowledgeFeaturePage}.tsx`

**Steps:**
- [x] Write failing tests: 600 code-point enforcement in domain/UI/API/DB; `POST .../drafts/:draftId/summary-draft` → `/v1/draft-summaries` (`parity-manifest.json`, fail-closed `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` opt-in, `DRAFT_SUMMARY` `ai_usage` telemetry, `409 DRAFT_CHANGED` guard, bounded `20k` text/PDF input, `NO_TEXT`/`TOO_LARGE` inline fallback); `RootPdfSubmissionForm` auto-save before AI extraction with clean Cancel-discard and working Change-PDF; immutable freeze into `published_version.metadata.summary` under ADR 0011; review summary diff; Document Information display + `Edit summary` opening standard Flow 2 update draft focused on Summary; `Arden AI (Ctrl J)` tab renamed to `Key takeaways`.
- [x] Implement `services/ai/` `/v1/draft-summaries`, Core endpoint & projection, Desktop allowlist/timeout, and UI authoring/review/reader updates.
- [x] Verify: `services/ai` `pytest`, API unit/integration tests, Desktop tests, UI tests (`F07-AC12`, `F09-AC7`, `F10-AC8`).

### Slice T-25 — Workspace button & navigation consolidation
**Target files:**
- `packages/ui/src/app/{AppSidebar,ArdenShell,MobileTabIsland,workspaceRoute}.tsx`
- `packages/ui/src/knowledge/{ServerKnowledgeFeaturePage,KnowledgeHomeBrowse,KnowledgeHomeNavigation,KnowledgeLibraryBrowse,KnowledgeMasterList}.tsx`
- `packages/ui/src/maintenance/ReportIssueDialog.tsx`
- `packages/ui/tests/{workspaceRouting,workspaceNavigation,knowledgeHome,homeHeaderActions,maintenanceCaseActions,GraphPage}.test.*`

**Steps:**
- [x] Write failing tests: single **`Report an issue`** button on Document Detail (standalone `Start review` removed; reviewer-only mode toggle inside dialog); single global **Ask Arden** via Topbar toggle (Sidebar `Ask Arden` removed); merged **`Home`** tabs (`Browse` / `All documents` / `Shared with me` / `My reports`, separate `Master List` sidebar item removed); fallback `Manage handbooks`, duplicate `Closed reports` in `Reviews → Publications`, and repetitive per-row `View in Graph` icon on register rows removed (keeping `View in Graph` in Document Information); backwards-compatible redirects for `/master-list`, `/ask`, and legacy Release routes on Web and Electron.
- [x] Implement UI consolidation and route compatibility mappings (preserving ADR 0042's `Workspace` and `Publishing`).
- [x] Verify: UI routing/navigation/accessibility tests (45 files, merged in PR `#171`, `4e8d1e7`; `F10-AC9`, `AC-15`, `F12-KG-AC8`).

### Checkpoint B (Complete Initiative Verification)
- [x] Full `pnpm build`, PostgreSQL 17 integration suite, `services/ai` parity & unit suite, Desktop `apiRequestPolicy` tests, and UI suites passed across PRs `#163`, `#165`, `#171`; migrations `0112` & `0114` applied and verified live on `staging` (`21629260`, AI `4e8d1e7`).
- [x] Update `docs/features/knowledge-maintenance/STATUS.md`, `docs/engineering/implementation-status.md`, `docs/decisions/README.md`, and ADR `0045`–`0047` implementation fields (PR `#160`).
- [ ] Signed-in Web + Electron interactive walkthrough across all 5 branches on live staging, optional `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` staging opt-in, and production (`main`) operator cutover & promotion.

---

## Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Migration `0110`/`0111` claimed by another PR (e.g., `feat/organization-deletion`) before Batch 1/2 merges | Medium | Mitigated in delivery: `0110`/`0111`/`0113` landed in parallel PRs, and Batches 1–2 shipped cleanly as `0112` and `0114` with all 5 release inventories updated atomically. |
| New `SECURITY DEFINER` routines break post-ownership handoff on staging | High | Register every new/updated routine in `deploy/release/security-definer-owner-repair.sql` and prove with `test_schema_recovery.py` + real PostgreSQL 17 tests under `arden_runtime`. |
| Rolling deploy breaks `/v2/maintenance-analyses` consumers | High | Preserve `/v2/maintenance-analyses` untouched; introduce versioned `/v3/maintenance-analyses` with `parity-manifest.json` coverage. |

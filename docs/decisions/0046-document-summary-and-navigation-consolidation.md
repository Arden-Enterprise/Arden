# 0046: AI-generated author-editable Document summary and workspace navigation consolidation

Status: accepted
Date: 2026-12-02
Decision owner/approval: Project maintainer, explicitly confirmed in the `grill-with-docs` design session on 2026-12-02 (summary recorded below) against `origin/staging` `a5fce7d` (incorporating [0042](0042-workspace-publishing.md), PR `#156`) and reconciled against both single-model and cross-model adversarial reviews. Team consultation: not yet recorded; the maintainer should inform teammates touching Home, Master List, Ask Arden, or `KnowledgeMetadataFields`.
Brainstorm originator / record author: Project maintainer; record written by coding agent.
Approval evidence and exact source/spec revision: Maintainer confirmation on 2026-12-02 against `origin/staging` `a4a3619` (incorporating [0042](0042-workspace-publishing.md) and [0043](0043-self-approval-permission.md)).
Implementation: not started (documentation and specification checkpoint on `docs/flow4-provenance-summary-consolidation`; schema migration for `ai_usage.operation` planned in slot `0110+`).
Supersedes / superseded by: Supersedes the separate `Master List` sidebar destination and `Ask Arden` sidebar entry in [0022](0022-home-start-page-and-reader-validity.md) / [0042](0042-workspace-publishing.md), and supersedes the per-row `View in Graph` home-table icon clause in [SPEC-knowledge-graph.md](../features/graph-and-agent-ui/SPEC-knowledge-graph.md#61-navigation-routing--layout). Preserves [0011](0011-permission-aware-publication-and-semantic-documents.md) published-version immutability, [0012](0012-separate-python-ai-service-and-chromadb.md) / [0037](0037-monorepo-ai-service-and-release-pipeline.md) isolated Python AI boundary, and [0042](0042-workspace-publishing.md)'s `My Workspace` and `Publishing` workflow.

## Context and requirement

1. **Empty canonical summary vs. ephemeral Reader AI:** `KnowledgeDocumentDetail` already renders a `Summary` section from `PublishedKnowledge.summary`, yet Core never populates it and `KnowledgeMetadataFields` has no `Summary` input. Meanwhile, `Arden AI (Ctrl J)` regenerates an ephemeral, uneditable summary per reader at recurring LLM cost. Authors need an AI-assisted summary they can review and edit before publication without violating [ADR 0011](0011-permission-aware-publication-and-semantic-documents.md)'s immutable published-snapshot contract (`0092:1255`).
2. **Duplicate workflow entry points:** Even after [ADR 0042](0042-workspace-publishing.md) unified `My Workspace` and `Publishing`, several redundant buttons still route into the exact same flows (`Start review` duplicating `Report an issue`, Sidebar `Ask Arden` duplicating the Topbar Arden toggle, `Home` tiles jumping straight into separate sidebar item `Master List`, duplicate `Manage handbooks` fallback, duplicate `Closed reports` panel in Reviews, and repetitive per-row `View in Graph` icons on register rows).

## Options and tradeoffs

### 1. Editable Document summary lifecycle
| Option | Effect | Tradeoff |
| --- | --- | --- |
| **A. Authoring-time AI draft + human edit frozen through Flow 2 review into `metadata.summary` (accepted)** | Preserves ADR 0011 immutability (zero trigger exception, 0 new tables); reviewers verify the summary alongside the document; $0 per reader view; `Edit summary` opens a standard Flow 2 update draft. | Accepted trade-off: a summary-only edit on an already-published document creates a normal reviewed `published_version` (new ADR 0040 version label and reindex generation), accepted to guarantee zero unreviewed public text mutations. |
| B. Post-publish live summary editing without re-review | Faster edits on published docs. | Breaks ADR 0011 immutability, requires DB trigger exception or mutable summary column, and permits unreviewed guidance changes. |
| C. Per-reader private editable note | Preserves ADR 0011. | Does not give the organization a shared, trustworthy summary. |

### 2. Workspace navigation consolidation
| Option | Effect | Tradeoff |
| --- | --- | --- |
| **A. One canonical entry point per workflow (accepted)** | Calmer sidebar (`Home`, `My Workspace`, `Publishing`, `Graph`, plus `Reviews` and `Administration` when authorized) with Topbar **Ask Arden**, unified `Home` (`Browse` / `All documents` / `Shared with me` / `My reports`), single `Report an issue`, and object-scoped shortcuts only. | Requires backwards-compatible redirects for `/master-list`, `/ask`, and legacy Release routes so historical links never break. |
| B. Conservative cleanup only | Keeps Sidebar `Ask Arden` and separate `Master List`. | Leaves visible duplicate entry points in top-level navigation. |

## Decision

1. **Authoring-time AI-generated, user-editable Document summary (0 new tables):**
   - Add an optional plain-text **`Summary`** field (max **600 characters**, enforced identically in `@arden/domain`, Fastify Ajv schema, and PostgreSQL draft/submission check) to `KnowledgeMetadataFields`, stored in existing `company_document.metadata.summary` and frozen into `review_submission.metadata.summary` and `published_version.metadata.summary` on submit/approval.
   - Add a 1-click **`Summarize with AI`** button calling Core `POST /api/v1/organizations/:organizationId/knowledge/drafts/:draftId/summary-draft` (and Root-forwarded equivalent) → `services/ai/` **`/v1/draft-summaries`** (registered in `services/ai/schemas/parity-manifest.json`, gated by per-org AI opt-in, metered in `ai_usage` under new operation **`DRAFT_SUMMARY`** added to `ai_usage.operation` `CHECK` + `usage-contracts.ts` + `console_report`). Core extracts bounded text (`20,000` chars max for draft text or bounded Core PDF extraction); scanned/encrypted/oversized PDFs return a safe inline `NO_TEXT` / `TOO_LARGE` notice keeping manual typing available.
   - **New PDF submission UX (`RootPdfSubmissionForm`):** Clicking **`Summarize with AI`** before first save persists the uploaded PDF and unsubmitted draft first so Core's existing bounded extractor, auth, and rate limits apply; **Cancel** offers Save draft / Discard (deleting the unsubmitted draft and uploaded PDF via existing unfinished-draft deletion so no orphan remains), and **Change PDF** replaces the PDF on that open working draft rather than locking out file replacement.
   - **Published display, `Edit summary`, and `Reader AI breakdown` rename:** Core projects `published_version.metadata->>'summary'` into `PublishedKnowledge.summary`, bringing `KnowledgeDocumentDetail`'s Summary section to life at $0 per read. Already-published documents without a summary omit the block until updated. Eligible editors (`canUpdate` under [0044](0044-department-maintained-documents-and-provenance.md)) see **`Edit summary`** in Document Information, opening a standard Flow 2 update draft focused on Summary. Inside `Arden AI (Ctrl J)` (`ReaderAiPanel.tsx`), rename the on-demand cited AI tab from **`Summary`** to **`Key takeaways`** (**Reader AI breakdown**).
2. **Workspace button & navigation consolidation (building on [0042](0042-workspace-publishing.md)):**
   - **Preserve [0042](0042-workspace-publishing.md):** Keep `My Workspace` and `Publishing` as canonical authoring/publishing destinations (adding `Publishing → Department` for active department update drafts under [0044](0044-department-maintained-documents-and-provenance.md)).
   - **Merge `Master List` into `Home`:** One `Home` sidebar destination with in-place tabs (`Browse` / `All documents` / `Shared with me` / `My reports`); clicking any Type or Handbook card switches to `All documents` with that filter in place.
   - **Single global Ask Arden entry:** Remove `Ask Arden` from the left sidebar (`WORK`) and keep the **Topbar Arden toggle** (opens docked/floating panel anywhere, including beside Graph, with its expand button for full-page Ask Arden).
   - **Single reader report button:** Remove standalone `Start review` on Document Detail; keep one **`Report an issue`** action everywhere (scoped reviewers see a mode toggle inside the dialog per [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md)).
   - **Trim governance & table clutter:** Remove the fallback `Manage handbooks` button (keep `Administration → Catalog` plus one authorized header link in Handbooks), remove the duplicate `Closed reports` panel from `Reviews → Publications`, and remove the repetitive per-row `View in Graph` icon button from register tables (keep `View in Graph` in Document Information and keep Graph's contextual toolbar on selected nodes).
   - **Backwards-compatible routing:** Legacy routes and notification targets (`/master-list`, `/ask`, `/release-document/*`) redirect cleanly to their canonical views on both Web and Electron.

## Boundaries and consequences

- **Database (0 new tables):** Planned migration (`0110+`) extends `ai_usage.operation` `CHECK` with `'DRAFT_SUMMARY'` (paired with `'MAINTENANCE_SIMILARITY'` in [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md)) and adds a 600-character validation guard on `metadata->>'summary'` during draft/submission validation. No `published_version` immutability trigger is weakened.
- **Core ↔ AI boundary:** `POST .../drafts/:draftId/summary-draft` enforces draft edit authorization and per-org AI opt-in in Core before calling `services/ai/` `/v1/draft-summaries`; `services/ai/` receives bounded text only and emits `usageEvents`.
- **Desktop Electron (`apps/desktop/src/main/apiRequestPolicy.ts`):** Allowlist `POST .../knowledge/drafts/:draftId/summary-draft` (Member and Root-forwarded) with a main-owned timeout (`45s`, matching Reader Summary / Review AI).

## Decision Record Summary (2026-12-02)

Captured directly in-repo per [specifications.md](../engineering/rules/specifications.md) so no approval depends on unshared chat logs:

| Topic | Maintainer decision (2026-12-02) | Owning ADR / spec |
| --- | --- | --- |
| Flow 4 foundation scope (Q1, Q6, Q7) | Align Flow 4 with Root/IAM ([0041](0041-root-and-iam-administration.md), [0043](0043-self-approval-permission.md)), real expiry ([0032](0032-expired-documents-renewal-and-home-columns.md)), Core PDF diff & public labels ([0040](0040-published-version-history-and-update-review-diff.md)), AI opt-in/telemetry ([0037](0037-monorepo-ai-service-and-release-pipeline.md)), F4-05b handoff, searchable pickers, and retire `POST /maintenance/imports`. | [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md) |
| Similar case linking (Q2, Q8, Q13) | Hybrid: fast synchronous Postgres deterministic `SYSTEM_SUGGESTED` auto-links on same-doc/same-scope/same-classification open cases + scope-pre-filtered on-demand `services/ai/` suggestions; 1-click Confirm / pair-level Dismiss; reporter-invisible. | [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md) |
| Department provenance & updates (Q3, Q9, Q10, Q14) | Amend `0014`: unpublished initial drafts stay Original-author-private; published docs have sticky `Owner Department` and reader-authorized teammate updates with single-editor lock & discard-as-reset; provenance in Detail, Version History, Graph toolbar/Outline, Author/Contributor filter, and opt-in `People` overlay (zero reviewer identities). | [0044](0044-department-maintained-documents-and-provenance.md) |
| Editable Document summary (Q4, Q11, Q15) | Authoring-time optional `metadata.summary` (max 600 chars) + 1-click `Summarize with AI` frozen through Flow 2 review under `0011`; `Edit summary` opens standard Flow 2 update draft; rename `Arden AI (Ctrl J)` tab to `Key takeaways`. | [0046](0046-document-summary-and-navigation-consolidation.md) |
| Button & navigation consolidation (Q5, Q12, Q16, Q17) | Preserve `0042` (`My Workspace` + `Publishing`), merge `Master List` into `Home`, move `Ask Arden` to Topbar-only, unify `Report an issue`, trim duplicate `Manage handbooks` / `Closed reports` / per-row `View in Graph`, keep legacy redirects. | [0046](0046-document-summary-and-navigation-consolidation.md) |
| Branching & review workflow (Q17, Q18) | Reconcile with [0042](0042-workspace-publishing.md) (`a5fce7d`) and [0043](0043-self-approval-permission.md) (merged in PR `#157`, `a4a3619`), author docs packet on `docs/flow4-provenance-summary-consolidation`, run single-model + cross-model adversarial review before implementation. | [0044](0044-department-maintained-documents-and-provenance.md), [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md), [0046](0046-document-summary-and-navigation-consolidation.md) |

## Verification and rollout

Planned verification (not yet executed; docs-only checkpoint):
- **Core, AI & Desktop tests:** `DRAFT_SUMMARY` `ai_usage` persistence, `parity-manifest.json` validation for `/v1/draft-summaries`, 600-char boundary enforcement, PDF `NO_TEXT`/`TOO_LARGE` fallback, `RootPdfSubmissionForm` Cancel-discard and Change-PDF flows, Electron `apiRequestPolicy.ts` allowlist/timeout tests.
- **Navigation & UI tests:** `workspaceRouting.test.tsx`, `workspaceNavigation.test.ts`, `knowledgeHome.test.tsx`, `GraphPage.test.tsx`, verifying merged `Home` tabs, Topbar-only Ask Arden, single `Report an issue` dialog, `Key takeaways` label, and `/master-list` / `/ask` / legacy Release redirects across Web and Electron.

## Rules and documentation updates

- [GLOSSARY.md](../../GLOSSARY.md) — defines `Document summary` and `Reader AI breakdown`.
- [Knowledge lifecycle spec](../product/knowledge-lifecycle.md) — records `F07-AC12`, `F09-AC7`, `F10-AC8` / `F10-AC9`.
- [Knowledge Graph spec](../features/graph-and-agent-ui/SPEC-knowledge-graph.md) — records register-row `View in Graph` removal (`F12-KG-AC8`).

## References

- [0011](0011-permission-aware-publication-and-semantic-documents.md), [0012](0012-separate-python-ai-service-and-chromadb.md), [0022](0022-home-start-page-and-reader-validity.md), [0037](0037-monorepo-ai-service-and-release-pipeline.md), [0040](0040-published-version-history-and-update-review-diff.md), [0042](0042-workspace-publishing.md), [0044](0044-department-maintained-documents-and-provenance.md), [0045](0045-flow4-governance-alignment-and-hybrid-case-linking.md).

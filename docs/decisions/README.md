# Lasting decisions and rules maintenance

[0051 · Track maintenance corrections through publication](0051-tracked-maintenance-corrections.md) defines correction ownership, exact submission binding and reviewer confirmation.

[0027: Remove knowledge Topics](0027-remove-knowledge-topics.md) retires Topic schema,
authoring/API fields and source context after the flat Collection contract in0026.
Frozen historical JSON remains untouched. Source integration and live operator
approval/rehearsal are separate gates.

Durable product, architecture, security, technology, and operational decisions belong in the repository, not only in chat. Read [AGENTS.md](../../AGENTS.md), especially its rules-maintenance section.

## What needs a decision record

Use a record for a material tradeoff: changing a stack component, adding a service/provider, changing the trust/data boundary, choosing source audience mapping or recovery policy, defining offline/sync behavior, changing canonical formats/API support, accepting a commercial license, or establishing deployment/retention/support guarantees.

Routine fixes and patch-level upgrades need appropriate rules/docs and regression evidence but do not require a long architecture essay. A recurring mistake needs an actionable prevention rule in the owning guide; use a decision record if its prevention changes architecture or policy.

## Placement and naming

Create `NNNN-short-kebab-case-title.md` here with the next available four-digit number. Check existing records before allocating a number. Never reuse a number or silently rewrite an accepted decision to hide history; add a superseding record when the underlying decision changes.

Existing direction and numbered records must be inspected on the actual baseline, including referenced in-flight records before allocating a conflicting number. Do not manufacture past approval dates or claim that a proposed blueprint is a completed implementation. The [specification rule](../engineering/rules/specifications.md) owns agreed-brainstorm capture and the comparison/confirmation boundary for replacing accepted decisions.

## Template

```markdown
# NNNN: Short decision title

Status: proposed | accepted | deprecated | superseded
Date: YYYY-MM-DD
Decision owner/approval: person or role; do not invent approval
Brainstorm originator / record author: distinguish actual attribution; unknown stays explicit
Approval evidence and exact source/spec revision: reference or not approved
Implementation: not started | partial | implemented (link evidence)
Supersedes / superseded by: record link, if applicable

## Context and requirement

What prompted the decision? What existing constraint or user requirement matters?

## Options and tradeoffs

What viable options were considered? Include cost, maintenance, privacy,
compatibility, deployment, performance, and licensing implications as relevant.

## Decision

What exactly is accepted, and what remains out of scope or unresolved?

## Boundaries and consequences

Who owns data/policy? Which services/providers/clients receive what information?
What changes to formats, API, configuration, migrations, supported versions,
backup/restore, and customer operation follow?

## Verification and rollout

What tests/measurements demonstrate the decision works? What are the failure
and recovery paths? Record planned evidence separately from evidence obtained.

## Rules and documentation updates

Link the authoritative instructions, product/design/architecture docs, setup,
and operational runbooks changed alongside this decision.

## References

Version-matched official docs, repository code/tests, and authorized decisions.
```

## Status and synchronization

[0010](0010-audiences-and-system-administration.md) remains the audience and authorization source;
its System Admin scope was explicitly refined on 2026-11-23 to a no-membership, read-only
System Console with separate `MANAGE_SYSTEM_ADMINS` authority. PostgreSQL rehearsal and rollout
remain pending for the implementation branch. [0041](0041-root-and-iam-administration.md) replaces that System Admin scope with one full-rights Root.

[0026: Flat Organization Collection placement](0026-flat-organization-collection-placement.md)
records the accepted one-folder/Admin/Allowed types/version/Archive rules.
P3B.1 is a local schema checkpoint only; new API/UI and legacy mapping remain.

[0024: Admin-only direct withdrawal](0024-admin-only-direct-withdrawal.md) refines
0023: reviewers keep scoped view/report handling but cannot withdraw directly.
Inspection notifications are explicitly deferred for this release; audit remains.
Implementation is on PR #52 only until actual integration/release is verified.

[0025: Durable in-app notifications with Realtime hints](0025-in-app-notifications.md)
accepts the F21 implementation scope while retaining 0024's inspection-notification
deferral. Code and migration are branch-only until full PostgreSQL, Realtime and
staging evidence is obtained; no rollout is implied.

The Flow 4 owner approved the [Maintenance report intake decision](0028-maintenance-report-intake.md) on 18 November 2026. It covers intake cutover, transition of open reports and preservation of closed report history.

The Home start page and reader validity rules are [0022: Home start page and reader
validity](0022-home-start-page-and-reader-validity.md), accepted on 15 November 2026;
implementation is on branch `feat/home-reader-information` only.

The governed-answering refinement is [0021: hybrid answering and applicable-version
sources](0021-governed-hybrid-answering.md), accepted implementation scope with
paired local verification. Publication/deployment and real-provider acceptance
remain separate; consult its GA-v2 contract rather than inferring release status.

The current release migration policy is [0016: run approved expand migrations through the release receiver](0016-github-hosted-server-side-migrations.md). It is accepted, but implementation evidence and rollout are tracked separately from the decision.

- Follow [current main context](../engineering/rules/main-context.md) at task start. Check each relevant decision's status and superseding record on fetched main before relying on older chats or branch documents. A later accepted replacement governs the default intended architecture; verify its actual implementation separately.
- **Proposed** is an option, not authority to replace the accepted stack or promise a feature.
- **Accepted** requires an actual authorized decision. It may still be unimplemented; track implementation/evidence separately.
- Replacing a conflicting accepted decision requires the specification rule's current/proposed comparison, consequences, original-owner/team consultation recommendation and explicit informed resolution. Record the actual approver/authority and supersession; reuse sufficient existing approval rather than requesting it again.
- **Implemented** describes code/config/test evidence, not just a merged plan. Claims of release readiness still require the applicable gates.
- **Deprecated/superseded** retains history and links the replacement. Remove or update stale live instructions at the same time.
- Update cross-repository rules in `AGENTS.md`; detailed technology, security, operations, product, and design decisions belong in their owning guides. Link rather than duplicating extensive rules.
- When a user's accepted decision affects multiple areas, update **all affected** sources in the same change. Do not fix only the first document that mentions it.
- Keep examples, ports, commands, versions, package paths, implementation status, tests, and configuration accurate. If an old document disagrees with source, identify the discrepancy and resolve it explicitly.
- Capture reusable constraints and rationale, not secrets, customer content, transient logs, or an unfiltered transcript. Review privacy of referenced screenshots/output too.
- When documentation gaps remain, name them in the handoff/PR and obtain a decision where necessary; do not quietly promote an assumption into policy.

Current Company AI version selection: [0030 — Published-date AI sources](0030-published-date-ai-sources.md) supersedes the temporal parts of 0021.

Expired documents and Home columns: [0032 — Expired documents, reviewed renewal and the Home document columns](0032-expired-documents-renewal-and-home-columns.md) (accepted 24 November 2026) supersedes 0022 item 4 and its Home column list and extends 0024/0025. Implementation is on branch `feat/expired-document-visibility` only.

Reviewer self-approval: [0033 — Reviewers with a matching grant may decide their own submissions](0033-reviewer-self-approval.md) (accepted 24 November 2026; §1 superseded by [0043](0043-self-approval-permission.md)) supersedes the reviewer self-review ban in 0011/0015 and amends the 0032 renewal decision order. Branch `feat/expired-document-visibility` only.

Share button and direct sharing: [0034 — One Share button, unreviewed direct sharing with individuals and private PDF items](0034-share-button-direct-share-and-private-pdf.md) (accepted 26 November 2026) allows explicitly selected members to read a private item and lets Private store PDF files.

Audit policy: [0035 — Audit only consequential actions](0035-audit-only-consequential-actions.md) (accepted 26 November 2026) supersedes the audit line of 0002. Permanent deletion and changes to share access are audited.

Knowledge Graph and Modular Agent UI: [0036 — Knowledge Graph (`@xyflow/react`) and Modular Composable Typed UI Blocks](0036-knowledge-graph-and-modular-typed-ui-blocks.md) (accepted 26 November 2026; specification approved, implementation not started) supersedes Sigma.js in `technology-guide.md` Section 9, resolves navigation gap `G4` while keeping Home default (`0022`), and defines the A2UI-inspired Flat Adjacency `UiSurface` v1 contract over `/v3/generations` and ISO/IEC 38505-1:2026 Monitor Mode.

AI Service Monorepo Consolidation and Isolated Release Pipeline: [0037 — Consolidate Python AI service into Arden monorepo with isolated release pipeline](0037-monorepo-ai-service-and-release-pipeline.md) (accepted 27 November 2026; Phase 1 implemented on branch `feat/consolidate-arden-ai-monorepo`, Phases 2–3 planned) supersedes only the separate-Git-repository and manual-AI-deploy portions of [0012](0012-separate-python-ai-service-and-chromadb.md) while keeping all runtime, PostgreSQL, network, and ChromaDB isolation invariants intact under `services/ai/`.

Invitation entry: [0038 — Invitation account routing and direct account setup](0038-invitation-account-routing-and-direct-setup.md) (accepted 27 November 2026, refined 4 December 2026 to sign in after registration; branch `feat/invitation-account-routing`, not merged) supersedes 0005's invitation-page account nonenumeration and Supabase-only confirmation, and narrowly relaxes 0001's service-role prohibition for a server-only invitation account capability.

Reader groups: [0039 — Remove reader group management](0039-remove-reader-group-management.md) (accepted 28 November 2026) supersedes 0010's Org Admin-managed `GROUP` audiences. Target Readers (organization, department, selected members) are unchanged; legacy group-based reads stay frozen until a separate cleanup decision.

Version history: [0040 — Approved publications are the document versions](0040-published-version-history-and-update-review-diff.md) (accepted 28 November 2026; partially implemented) makes Save overwrite one open `working_version` sealed on submit, counts only approved publications as versions named by the author's label, lets readers view earlier versions they could read (view-only), and gives reviewers a diff of an update against its base publication. Supersedes the 0022 history deferral.

Administration model: [0041 — One installation Root and permission-scoped Organization admins](0041-root-and-iam-administration.md) (accepted 30 November 2026; backend and Root workspace screens merged in PR #145 and PR #150) merges System Admin into one audited Root that alone creates organizations, turns Org Admins into Organization admins holding only the permissions Root enables, forbids every admin from granting themselves review authority, and notifies the author when an admin opens a document's content. Supersedes parts of 0005, 0010, 0011, 0014, 0023, 0024, 0032 and 0033; rule B1 is superseded by [0043](0043-self-approval-permission.md).

Workspace and publishing consolidation: [0042 — My Workspace and Publishing](0042-workspace-publishing.md) (accepted 2 December 2026; merged to `staging` in PR `#156`, `a5fce7d`, with workspace PDF storage cutover in migration `0110`) unifies owned Notes and uploaded PDFs under **Workspace** / **My Workspace**, replaces the multi-item Release Document submenu with **Publishing** (`New draft`, `Drafts`, `Submissions`), and preserves Root's direct PDF submission form and compatibility bookmarks.

Self-approval: [0043 — Root and permitted Organization admins decide their own submissions; reviewers never do](0043-self-approval-permission.md) (accepted 2 December 2026; merged to `staging` in PR `#157`, `a4a3619`, migration `0109`) supersedes 0041 rule B1 and 0033 §1. Root decides its own submissions. An Organization admin decides theirs, without a grant, only with the new Root-toggled Self-approval permission, which is off by default. Ordinary reviewers never decide their own.

Single selected reader: [0049 — Selected Members may name a single reader](0049-single-selected-reader.md) (accepted 4 December 2026; branch `feat/single-selected-reader`, migration `0117`, not merged) changes Selected Members from 2–100 to 1–100 people and lets reviewers narrow to one reader. Review, the never-widen rule and direct sharing (0034) are unchanged: the reviewed-or-not distinction, not the number of readers, separates contribution from direct sharing.

Review all submissions: [0048 — Organization admins with the Review all submissions permission act as reviewers for every department](0048-iam-review-all-submissions.md) (accepted 4 December 2026; branch `feat/iam-review-all-submissions`, migration `0116`, not merged) refines the 0041 "Decide submissions" row. A seventh Root-toggled IAM permission, off by default, lets an Organization admin see and decide other members' pending submissions of every request type in every department, and acts as every reviewer grant for published documents (responsible view, renewal, Flow 4 maintenance, Graph monitor); their own submissions still need Self-approval.

Member removal: [0050 — Remove members from an organization](0050-organization-member-removal.md) was accepted on 4 December and confirmed on 6 December. Root can remove any active listed member, including the last Organization admin. An Organization admin with Members can remove ordinary members. Removal ends the membership, revokes its permissions and records the reason. Migration `0120` and the application are on `feat/member-removal-staging`. Document handover and 30-day private-item retention are separate work.

Organization deletion: [0044 — Root-only organization deletion with a recovery window](0044-organization-deletion-and-retention.md) (product workflow accepted 1 December 2026; engineering details proposed; implementation partial: slices 1–2 merged to `staging` with migrations `0111` and `0113`, scheduling disabled outside tests) adds Root confirmation, immediate org access denial, a fixed 30-day cancellation window, resumable cross-store erasure and an installation receipt. Private items in the org are included, while global identities/Root/other orgs survive. The deletion receipt and backups are kept 6 months and the org's audit history is erased with it; a restart-safe AI write fence remains a prerequisite; purge and production rollout remain pending. [Owning spec and plan](../features/organization-deletion/SPEC.md).

Department-maintained documents and provenance: [0045 — Department-maintained published documents and multi-contributor provenance](0045-department-maintained-documents-and-provenance.md) (accepted 2 December 2026; implemented and merged to `staging` in PR `#165`, `1c9d407`, migration `0114`; live on staging) keeps unpublished initial drafts Original-author-private, makes `Owner Department` sticky once published, allows reader-authorized active Owner Department members and Root to submit reviewed updates with a single-editor lock and discard-as-reset semantics (0 new tables), aligns Renewal/Monitor/B4 on current `published_version.author_id`, and exposes `Original author` + `Document contributors` across Document Information, Version History, and Knowledge Graph (filter + bounded opt-in `People` overlay) without exposing reviewer identities.

Flow 4 alignment and hybrid case linking: [0046 — Flow 4 governance alignment, expiry enforcement, PDF comparison, and hybrid similar-case linking](0046-flow4-governance-alignment-and-hybrid-case-linking.md) (accepted 2 December 2026; implemented and merged to `staging` in PR `#163`, `d11aa99`, migration `0112`; live on staging) brings full audited Root Maintenance and [0043](0043-self-approval-permission.md)-aligned self-decision rules (`selfApproved: true` in `audit_event`; `IAM_DOCUMENT_GOVERNANCE` triage/reassignment only) into Flow 4, enforces real UTC-inclusive ADR 0032 expiry, adds ADR 0040 Core PDF diff and public version labels plus ADR 0037 `/v3/maintenance-analyses` & `MAINTENANCE_SIMILARITY` telemetry, adds hybrid same-doc/same-scope/same-classification `SYSTEM_SUGGESTED` + on-demand `services/ai/` case linking on existing `case_link` (0 new tables, 0 new extensions), locks `Report an issue` as the single reader action label, and retires dead `POST /maintenance/imports`.

Document summary and navigation consolidation: [0047 — AI-generated author-editable Document summary and workspace navigation consolidation](0047-document-summary-and-navigation-consolidation.md) (accepted 2 December 2026; initial scope merged to `staging` in PR `#171`, `4e8d1e7`, 0 migrations; Core and AI live on staging, with `ARDEN_DRAFT_SUMMARY_AI_ORGANIZATIONS` fail-closed until opted in per org; navigation refined 4 December 2026 in PR `#188`) adds optional authoring-time `metadata.summary` (max 600 code points) + 1-click `Summarize with AI` (`DRAFT_SUMMARY` opt-in telemetry via `/v1/draft-summaries`) frozen through Flow 2 review under ADR 0011, renames `Arden AI (Ctrl J)`'s Summary tab to `Key takeaways`, exposes **`Knowledge Base`** (`/knowledge-base`, renamed from `Master List` with `/master-list` aliases) as a standalone top-level sidebar destination alongside `Home`, removes the `Department` tab from `Publishing` (leaving `Drafts` and `Submissions`), moves `Ask Arden` to the Topbar toggle, and trims remaining duplicate governance and register buttons while preserving ADR 0042's Workspace and Publishing layout.

# Organization deletion — implementation plan

- Plan revision/date: 3 / 2026-12-02; product approval recorded 2026-12-01; retention, audit and AI-topology follow-up decided 2026-12-02.
- Product contract: [SPEC.md](SPEC.md), F02-DEL-AC1–AC16; [ADR 0044](../../decisions/0044-organization-deletion-and-retention.md).
- Baseline: staging `41b5a79e0fadabbe3bb8f1e1b8f9196250999377`; main `fdaba40c25eb889c8c1da29f7bb4786810d0135a`, identical trees. No existing suspend/archive/restore implementation is assumed.
- This deliverable: documentation only. Every implementation checkbox below is intentionally unchecked. Product acceptance does not establish an implementation, a passing test or deployment authorization.
- Tracking: the maintainer decided no Linear tracking is needed for this work. Keep one coherent outcome and checklist unless independently owned slices need separate tracking. Do not create an issue per endpoint/test/PR.

## Delivery strategy and constraints

Implement thin slices in dependency order. Keep scheduling disabled until all access gates, cancellation, durable notices, cross-store purge, retention policies and failure recovery are ready together. A preview-only slice may ship earlier with truthful unavailable controls; a half-working destructive button may not.

Core owns lifecycle policy and the durable worker journal. Reviewed PostgreSQL routines own atomic transitions and least-privilege enforcement. Shared React owns the web/desktop flow; Electron owns system-cookie transport. Python owns Chroma cleanup. Prefer existing storage/notification/index-worker seams over a generic new job framework. No new PostgreSQL tables or dependencies are presumed.

Use focused branches from refreshed staging when implementation is authorized, one coherent commit per reviewable unit and PRs within the repository's 100-file ceiling. The documentation branch is `docs/organization-deletion-spec`. Allocate migration numbers against then-current staging; no number is reserved here. Preserve existing SECURITY DEFINER owners and FORCE RLS. Inventory the actual current tables: the historical 54-table contraction predates `uploaded_pdf` in `0103`; do not omit it or assume that old count is current.

No test may use a shared or production org, database, file volume, Chroma collection, real member email list or paid provider call. Use synthetic identities in disposable targets. Standalone source changes in `services/ai/` follow its nested AGENTS and independent release boundary.

## Dependency map

```mermaid
flowchart TD
    A["0 · Resolve policies and cross-store protocol"] --> B["1 · Schema, lifecycle transitions and access fence"]
    B --> C["2 · Root API, confirmation and reconciliation"]
    B --> D["3 · Durable external notices"]
    B --> E["4 · AI drain and purge contract"]
    C --> F["5 · Resumable canonical/file purge and receipt"]
    D --> F
    E --> F
    C --> G["6 · Shared UI and Windows transport"]
    F --> H["7 · Full-path verification and restore rehearsal"]
    G --> H
    H --> I["8 · Authorized publication and rollout"]
```

## 0. Resolve prerequisites and preserve the decision record

**Owner:** requesting maintainer with Core/AI/operator contributors. **Covers:** AC10, AC12, AC15, AC16.

- [ ] Read refreshed main/staging, this spec, ADRs 0001/0011/0012/0035/0037/0041/0044, private-files, security/data, operations, engineering and verification rules. Check for newer lifecycle decisions or overlapping work before allocating migrations.
- [x] Retention decided 2026-12-02: the org's audit history is erased with the org; the receipt is kept 6 months; backups and replicas expire within 6 months.
- [ ] Design how a newer deletion ledger survives backup restore, and how the deployment advertises that 6-month backup expiry and receipt cleanup are configured. Keep actual private storage locations out of public docs.
- [ ] Inventory all current SQL tables, foreign keys, deferred/cyclic constraints, RLS routines, org-sensitive views, object-reference columns and global/shared objects after the real migration baseline. Classify each as tenant-owned, global or surviving reference; cover candidate/failed/retired AI generations and private PDF/text objects.
- [ ] Design the AI admission/drain/write-fence handshake, including timed-out calls, service restart and retries, for the single supported AI replica (other topologies refuse scheduling). Persist the fence on the AI volume and read it at startup. Choose a durable mechanism without AI PostgreSQL credentials and record it in the spec before implementation. An in-memory lock or Core activation guard alone does not satisfy physical-erasure completion.
- [x] Design lifecycle email delivery against existing `notification`/`notification_outbox` constraints (slice 2; see the spec's [lifecycle notice delivery](SPEC.md#lifecycle-notice-delivery)). Show bounded durable fan-out, stale-event reconciliation and least-privilege delivery without treating today's Realtime dispatcher as an email queue. Update its owning ERD for any proposed fields; justify any unavoidable table under schema minimality before adding it.
- [ ] Confirm proposed API/schema names and verification seams against actual source. Routine engineering refinement is recorded here; a changed accepted product rule needs the repository's informed-decision procedure.

**Exit evidence:** reviewed dependency/data inventory, recorded policy decisions and protocol design; explicit blockers stay visible. This step alone authorizes no shared-target probe or deletion.

## 1. Add lifecycle transitions and deny access everywhere

**Likely source:** `apps/api/migrations/`, `apps/api/src/db/{database,repository}.ts`, `apps/api/src/root/store.ts`, `apps/api/src/indexing/store.ts`, `apps/api/src/private-notes/{organization-store,trash-retention}.ts`, and affected domain/policy functions. **Covers:** AC1, AC4–AC8, AC15.

- [ ] Write failing real-role PostgreSQL cases for schedule/cancel/claim from all three original statuses, exact clock boundary, one active operation, duplicate requests, competing cancellation/claim, invalid state/field combinations and direct runtime/IAM attempts.
- [ ] Add forward-only reviewed migrations for the proposed org status/fields, state constraints, narrow lifecycle routines and worker execution role. Existing org rows and credentials stay intact. Use a bounded versioned journal in `organization`; do not store content or an unbounded full manifest in JSON.
- [ ] Derive the active-organization access predicate once. Trace each member/Root read/write path, including file/download/export, private/direct shares, graph/search counts, invitation acceptance, review, canonical publication activation, AI hydration/history and long-running result emission. Add tests at the actual entry point plus SQL defenses where needed.
- [ ] Serialize canonical writes/activation against scheduling. Prove earlier work either commits before the lock transition or is refused afterward; a hidden button or session-time snapshot is insufficient.
- [ ] Fence dispatch and pause ordinary retention/notifications for pending orgs. Preserve all retained objects and original retention/expiry timestamps. On cancellation, revalidate queued work instead of blindly replaying it.
- [ ] Update migration inventories together: release policy/checksums, `tools/verification/{schema-recovery,migration-owner}.py`, `deploy/release/tests/test_schema_recovery.py`, and the trusted-owner inventory/repair documentation where affected. Do not guess counts or bulk-transfer routine ownership.
- [ ] Rehearse on disposable PostgreSQL with the full DDL ownership handoff and real runtime, indexer, notification and new purge-worker logins. Confirm those workers still function for a second unaffected org.

**Exit evidence:** AC1/AC4–AC8 denial/concurrency evidence with scheduling still disabled for users until later slices pass.

## 2. Implement isolated Root lifecycle APIs

**Likely source:** `apps/api/src/root/{routes,store}.ts`, focused new lifecycle modules, `apps/api/src/system-auth/{routes,services,password,store}.ts`, API tests. **Covers:** AC1–AC4, AC7–AC8, AC13.

- [ ] Add explicit preview/status/schedule/cancel/retry/receipt handlers ahead of the Root wildcard. They authenticate the isolated Root session without calling active-org hidden-membership provisioning. Keep member routes closed to Root sessions and lifecycle routes closed to member/IAM sessions.
- [ ] Reuse current password verification, bounded password-work concurrency, throttle, origin/session checks and safe error mapping. Confirm recovery invalidates an old session's ability to schedule/cancel.
- [ ] Return aggregate impact, lifecycle revision, truthful eligibility and capability/policy readiness. No private content, per-owner inventories or fake counts.
- [ ] Make Root audit and state/notices atomic. Bind confirmation to org ID, current name, revision and private-data acknowledgement. Bound reason and exclude it from retained receipts. Disable HTTP request-body logging and persistence of password material.
- [ ] Implement idempotency using the durable operation record and safe canonical inputs, never the password or its digest. Reconcile unknown responses by status; cancellation/retry must name the same operation and expected revision.
- [ ] Verify foreign-org targeting, duplicate names, malformed IDs, stale previews, wrong credentials, replay with incompatible input, dropped response and audit failure through Fastify injection backed by real PostgreSQL where atomicity matters.
- [ ] Return terminal receipt through the installation-level route after tenant deletion. Deleting the last org must preserve Root sign-in/setup and global account identities.

## 3. Deliver notices outside the locked workspace

**Likely source:** existing notification store/dispatcher and mail adapter, new typed lifecycle handler, `docs/product/in-app-notifications.md` and the matching ERD. **Covers:** AC4, AC9.

- [x] Extend the approved existing outbox design from step 0. Enqueue schedule/cancel envelopes atomically with transitions; bound recipient fan-out and persist progress without a new generic queue framework.
- [x] Deduplicate by operation, transition and recipient. Include active ordinary members/IAM and exclude the hidden Root identity; never expose recipient addresses to other recipients or Root UI.
- [x] Permit the narrowly scoped lifecycle-envelope delivery needed after org lock without widening the current worker to read private content. Ordinary content-bearing notices remain blocked.
- [x] Add content-free templates with exact deadline/timezone and ordinary sign-in URL. State immediate access loss and scope before scheduling; do not imply a member can recover private data during the locked window.
- [ ] Cover missing SMTP, transport rejection, uncertain handoff, service restart, cancellation overtaking queued mail and recipients that are no longer eligible. Queue failure rolls back scheduling; later mail failure does not unlock the org. Report delivery honestly.
- [ ] Run deterministic adapter/outbox tests and, when separately authorized, a synthetic mail-target rehearsal. No real member message is sent by this documentation task.

## 4. Implement AI fencing, drain, purge and verification

**Likely source:** `apps/api/src/indexing/{ai-client,contracts,worker,store}.ts`, affected Core AI dispatchers, `services/ai/src/arden_ai/{contracts,application,infrastructure,presentation}/`, schemas/parity manifest and tests. **Covers:** AC6, AC10, AC12, AC15.

- [ ] Implement the versioned internal contract designed in step 0, authenticated and bound to environment/org/operation. Core owns policy and state; Python only performs permitted AI-runtime work. Keep current generation request contracts compatible during deployment.
- [ ] Close new dispatch, acknowledge/drain or fence all admitted writers and prevent late candidate writes after Core timeout. Persist/reconcile the fence across restarts and the actual supported replica topology. Unknown drain outcome leaves purge incomplete.
- [ ] Remove every matching vector/chunk/candidate in disposable Chroma and verify the scope is empty while fenced. Include orphan generation rows absent from Core's current-publication pointer. Never delete an entire shared collection or invoke an embedding provider merely to erase vectors.
- [ ] Test restart during writes, timed-out Core requests, duplicate purge calls, stale generation replay, Chroma outage, unavailable protocol version, multiple workers/replicas where supported, and a second org surviving untouched. Fail closed for an unsupported topology rather than claim coverage.
- [ ] Export checked-in schemas and update Core/Python contract parity. Test with disposable in-process Chroma, not a shared target or OpenAI.

**Exit evidence:** reproducible no-resurrection/empty-scope proof after restart. A successful HTTP response without that evidence is insufficient.

## 5. Implement resumable canonical/file purge and finalization

**Likely source:** focused new Core lifecycle worker/store, existing content-storage adapter and reference stores, initialization/worker lifecycle, migrations and real-database tests. **Covers:** AC8, AC10–AC13.

- [ ] Claim only due authorized operations with a bounded renewable lease and compare-and-set ownership. Do not depend on Root remaining signed in, a renderer timer, or an installation-wide exclusive lock that stalls other orgs.
- [ ] Stage cleanup as fence/drain → derivative erasure → object erasure → canonical rows → verification/finalization, preserving the necessary lookup rows/journal until external removal is acknowledged. Derive exact SQL order from step 0's inventory, including cyclic/deferred constraints.
- [ ] Persist a bounded in-flight object batch before external removal. Validate opaque keys against the storage adapter and all surviving references. Missing objects are success; transient storage failures retain the batch. Never delete a broad directory, shared volume, global account or system role to clear a constraint.
- [ ] Erase tenant notifications/outbox, usage/settings/history and memberships only in dependency-safe order; preserve pending lifecycle mail handling according to its transition validity and bounded retention. Do not retain private content in audit or the deletion receipt.
- [ ] Commit the minimal completion receipt in `arden_system.administration_event` atomically with final org removal. Ensure the worker's reviewed routine can write this allowlisted receipt without general access to Root auth data. Keep `target_id` an administrator FK and put operation/org IDs in allowlisted details.
- [ ] Inject failure/crash at every stage, before/after each external acknowledgement and before receipt commit. Retry/reclaim resumes the same operation; safe error codes and measurable progress survive restart. Backoff is bounded and operator-visible.
- [ ] Verify actual absence across canonical rows, all file variants and Chroma, plus preserved accounts/global roles/other-org access. Receipt text distinguishes operational completion from the backup expiry date (completion + 6 months).
- [ ] Add bounded cleanup that removes deletion receipts 6 months after completion, with a clock-controlled test.

## 6. Build shared UI and desktop transport

**Likely source:** `packages/ui/src/root-workspace/{OrganizationsPage,RootWorkspace}.tsx`, focused lifecycle components, `packages/ui/src/shared/api-client.ts`, member workspace routing, `apps/desktop/src/main/{apiRequestPolicy,desktopApi}.ts`, associated tests. **Covers:** AC2–AC5, AC7–AC8, AC13–AC14.

- [ ] Add a labelled per-org Actions menu and lifecycle view for active/suspended/archived/pending/purging cards. Keep Open disabled outside active. Add a visible deletion filter; existing Archived behavior stays intact.
- [ ] Implement impact/preparation → name/reason/password/acknowledgement confirmation → pending status/cancel → purge stages/failure/retry → terminal receipt. Show a real UTC-derived deadline with timezone and an honest due-but-not-started state. No force-delete or fabricated progress.
- [ ] Use typed Root-scoped APIs and the system cookie jar. Explicitly allow only needed lifecycle/receipt routes and bounded responses/timeouts in desktop main; no generic filesystem/network capability or renderer token exposure.
- [ ] Drop stale responses on org/session/operation change, reconcile timed-out submissions, clear password state after use and on close, and preserve unrelated unsaved edits when entering the workflow.
- [ ] Clear connected workspace content and subscriptions on revocation and route Root to Organizations, members to workspace choice/unavailable. Multiple-org identities retain other workspaces; last-org deletion produces the correct empty states.
- [ ] Add meaningful shared UI/transport tests for every failure/denied/uncertain state, long and duplicate names, focused errors, keyboard, reduced motion and cancellation deadline. Verify actual browser and native Windows behavior with synthetic data at the spec's viewports; save sanitized screenshots.
- [ ] Keep the scheduling control unavailable until the backend advertises all required capabilities/policies. A UI flag is not authorization or a substitute for server gating.

## 7. Verify the full flow and recovery obligations

**Owners:** Core/AI/UI contributors and operator. **Covers:** all ACs; retain one evidence row per acceptance ID.

- [ ] Run full-path scenarios with two orgs sharing one account, another unrelated account, private PDFs with separate contribution copies, retired/orphan generations, pending reviews, a disabled membership, expired grants, trash and a Root-authored document.
- [ ] Verify schedule/cancel from each original status, 30-day boundary using controlled clocks, cancellation vs worker claim, concurrent writes, dropped network response, worker crash and restart, Root password recovery, SMTP/Chroma/storage outage, last-org deletion and exact receipt semantics.
- [ ] Rehearse full migration ownership handoff and runtime/worker workflows, not only owner-role DDL or a synthetic schema probe. Check direct unauthorized SQL and non-bypass worker capabilities.
- [ ] Restore an older backup to an isolated target; reconcile a newer deletion ledger before opening traffic/workers/AI and prove deleted orgs cannot be served or reindexed. Record unconfigured 6-month backup expiry as a blocker, not a passed case.
- [ ] Run applicable checks below after implementation; inspect full results and record skipped gates. Map F02-DEL-AC1–AC16 to exact commits/tests/screenshots/rehearsal results. Do not close a parent issue for a partial slice.
- [ ] Update spec evidence, ADR delivery status, Flow 1/other affected ERDs, product/design/security/operations/technology guides and implementation inventory together. Do not replace planned with deployed merely because CI passes.

Existing commands, subject to the actual changed packages and prerequisites:

```powershell
pnpm typecheck
pnpm test
pnpm test:remote
pnpm build
node tools/releases/migrations.mjs check --base <verified-staging-sha>
python -m unittest discover -s deploy/release/tests -v
```

Use a literal verified SHA in place of the placeholder. Real PostgreSQL tests need an isolated migrated database and the repository's documented role setup. For AI changes, run from `services/ai/`:

```powershell
uv run pytest -q
uv run ruff check .
uv run mypy
```

Root checks do not execute Python checks, prove real provider delivery or replace browser/native/restore evidence. Do not invent an organization-deletion command or test script before one exists.

## 8. Publication, rollout and recovery

- [ ] Prepare coherent task-owned diffs, acceptance evidence, migration/security impact, file-count/reviewer-capacity checks and a staging PR description. Obtain publication authorization if not already given, then commit/push and open/update the PR; request reviews only within that authorization.
- [ ] Resolve valid review findings and required CI/conversations on the final revision. Merge, deployment and promotion remain separate authorized actions; human review is optional under repository policy and actual protections apply.
- [ ] Deploy backward-compatible AI lifecycle support before enabling new Core scheduling. Run additive operator-reviewed migrations, Core/worker and web/desktop updates in the verified order. Missing protocol/policy readiness fails closed.
- [ ] With explicit operational authorization, rehearse a synthetic staging org through cancellation and completed purge; do not shorten production retention or use customer data for the rehearsal.
- [ ] Promote the verified source/artifacts only with the required authorization. Record actual deployment revisions and policy configuration evidence privately where needed.
- [ ] Operational rollback disables new scheduling and pauses purge claims while preserving the lifecycle gate, journal and pending locks. Do not roll back to a Core/AI version that ignores pending/purging state or drops fences. After purge begins, cancellation/ordinary rollback cannot restore erased content; a protected isolated restore follows the deletion-ledger procedure.

## Documentation verification and handoff

This section records the **documentation task**, independently of future application work.

- Source inspection: fetched main/staging at the immutable SHAs above; the original clean branch was preserved. Root routes/store/UI, system auth, indexing/Chroma, private-trash retention and current SQL/ERD references were inspected. No live service or database was accessed.
- Skills: used upstream `using-agent-skills`, `context-engineering`, `to-spec` and `documentation-and-adrs` guidance; repo conventions and the user's explicit scope govern. These skills are not installed in the local catalog. Contributor download status was not changed or fabricated.
- Tracking: no Linear tracking (maintainer decision, 2026-12-02). Repository documents remain the shared specification destination; no Page/Space write is requested.
- Documentation verification (2026-12-02): `git diff --check` passed; a Python standard-library check covered all 19 task-owned Markdown/Mermaid files (3 new), 47 added relative links, 3 heading links, balanced fenced blocks (24 markers), the 21-entity ERD structure/proposed-field labels, UTF-8/whitespace, acceptance IDs AC1–AC16 and absence of checked implementation tasks; no errors remained. Added-text screening and manual diff review found no private connection details or credentials. This was structural validation, not a Mermaid parser/render or application test.
- Source facts corrected during verification: migration `0092` names the installation event payload `details`, not `details_json`; `0103` adds `uploaded_pdf` and the current schema-recovery verifier expects 55 tables. No table is added by this task. Remote main/staging heads were rechecked and remained at the inspected SHAs.
- Revision 2 (2026-12-02): recorded the maintainer's retention/audit decisions and the single-replica AI default across the spec, ADR and owning guides; removed Linear reconciliation steps. Checked with `git diff --check` and a relative-link check of the changed files. The one checked box above records a decision, not implementation.
- Application tests, real PostgreSQL, Python tests, UI walkthroughs, migrations and restore rehearsal: **not run**, because this task changes documentation only.
- Implemented: specification/ADR/plan and owning-guide links locally. Feature implementation: slice 1 on `feat/organization-deletion` (see the spec's slice 1 evidence). Published/merged/deployed: no.
- Slice 1 checks (2026-12-02, disposable PostgreSQL 17): `db:migrate` through `0111`; `migration-owner.py` and `--full-schema`; `schema-recovery.py`; `test_schema_recovery.py`; `migrations.mjs check`; full API suite after ownership handoff (867 passed, 1 skipped); desktop tests (53); full UI suite (832); release tooling tests (62). Rerun after merging staging `219b607`. No browser, native Windows or live-environment check.
- Slice 2 checks (2026-12-02, disposable PostgreSQL 17, branch `feat/organization-deletion-notices` from staging `58cae0f`): see the spec's AC9 evidence row. Missing SMTP, transport rejection, superseded and stale notices are covered with a synthetic mailer. A restart between mail acceptance and completion is handled by lease expiry and re-send (at least once) and is not separately rehearsed. No real SMTP target was used. After merging staging `d11aa99` (notices now migration `0113`): full API suite 886 passed, 1 skipped; full UI suite 837; `schema-recovery.py`, `migration-owner.py` and `--full-schema` passed on disposable PostgreSQL 17.

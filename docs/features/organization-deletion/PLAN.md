# Organization deletion — implementation plan

- Plan revision/date: 6 / 2026-12-06. Product approval was recorded 2026-12-01. Retention, audit and AI topology were decided 2026-12-02. The maintainer authorized implementation and testing with disposable organizations on 2026-12-06.
- Product contract: [SPEC.md](SPEC.md), F02-DEL-AC1–AC16; [ADR 0044](../../decisions/0044-organization-deletion-and-retention.md).
- Inspected baselines: `origin/staging` at `dbf4f701595d9ff45263d19a5688c34e921da312` implements slices 1–2. `origin/main` at `fdaba40c25eb889c8c1da29f7bb4786810d0135a` predates both slices. The original local `staging` checkout is `0c7e4e21898b5fb67e95dcd8b58bb116203c3656`.
- Tracking: the maintainer decided no Linear tracking is needed for this feature. Implementation is local to `feat/organization-deletion-purge`. Release authorization is pending.

## Current implementation

| Area | Implementation | Remaining verification |
| --- | --- | --- |
| Lifecycle and access | Staging migrations `0111` and `0113` provide Root schedule/cancel, the 720-hour lock and durable notices. Local `0119` adds due claims and a final tenant response check. | Walk the stale-link, in-flight request and connected-session paths in a common browser and Windows run. |
| Cleanup and restore | Local worker, private-file reference checks, Python write fence/Chroma erasure, receipt expiry, external ledger and restore command. | Confirm installation retention and topology, failure recovery against real deployment storage, SMTP delivery and the shared-flow latency baseline. |
| Root UI and enablement | Local shared status, retry and receipts with Windows transport. Scheduling requires explicit enablement, verified retention, SMTP, AI and worker readiness. | Complete the visual/keyboard walkthrough and approved rollout checks. Scheduling on shared demo environments remains disabled. |

The checklist below records work and verification separately. See the [specification](SPEC.md#purge-implementation-on-staging-base-dbf4f701) for the storage inventory and protocol.

## Delivery strategy and constraints

Implement thin slices in dependency order. Keep scheduling disabled until all access gates, cancellation, durable notices, cross-store purge, retention policies and failure recovery are ready together. A preview-only slice may ship earlier with truthful unavailable controls; a half-working destructive button may not.

Core owns lifecycle policy and the durable worker journal. Reviewed PostgreSQL routines own atomic transitions and least-privilege enforcement. Shared React owns the web/desktop flow; Electron owns system-cookie transport. Python owns Chroma cleanup. Prefer existing storage/notification/index-worker seams over a generic new job framework. No new PostgreSQL tables or dependencies are presumed.

Use focused branches from refreshed staging when implementation is authorized. Allocate migration numbers against the refreshed base and preserve existing SECURITY DEFINER owners and FORCE RLS. Build the inventory after the full migration chain. Migration `0110` retired `uploaded_pdf`, and PDF objects now use workspace storage and references.

No test may use a shared or production org, database, file volume, Chroma collection, real member email list or paid provider call. Use synthetic identities in disposable targets. Standalone source changes in `services/ai/` follow its nested AGENTS and independent release boundary.

## Dependency map

```mermaid
flowchart TD
    A["0 · Inventory data and design the AI and restore protocols"] --> B["1 · Close access and in-flight gaps"]
    A --> E["4 · AI drain and purge contract"]
    A --> R["7 · Build retention and restore reconciliation"]
    B --> F["5 · Resumable canonical/file purge and receipt"]
    E --> F
    F --> C["2 · Root retry and receipt APIs"]
    C --> G["6 · Shared UI and Windows transport"]
    F --> H["7 · Full-path verification"]
    R --> H
    D["3 · Verify lifecycle email delivery"] --> H
    G --> H
    H --> I["8 · Authorized publication and rollout"]
```

## 0. Resolve prerequisites and preserve the decision record

**Owner:** requesting maintainer with Core/AI/operator contributors. **Covers:** AC10, AC12, AC15, AC16.

- [x] Read refreshed main/staging, this spec, ADRs 0001/0011/0012/0035/0037/0041/0044, private-files, security/data, operations, engineering and verification rules. Check for newer lifecycle decisions or overlapping work before allocating migrations.
- [x] Retention decided 2026-12-02: the org's audit history is erased with the org; the receipt is kept 6 months; backups and replicas expire within 6 months.
- [x] Design how a newer deletion ledger survives backup restore. Specify a protected destination outside the backup being restored, tenant and operation identity, ordering across newer schedule/cancel/purge transitions, and what happens when either the database or ledger write is uncertain. Document how the deployment proves 6-month backup/replica expiry and receipt cleanup. Keep actual private storage locations out of public docs.
- [x] Inventory all current SQL tables, foreign keys, deferred/cyclic constraints, RLS routines, org-sensitive views, object-reference columns and global/shared objects after the real migration baseline. For every class, record the owning store, tenant key or join, survivor check, deletion phase and query or fixture that proves completion. Include expired and failed data, orphan AI generations, private PDF/text versions, contribution copies, org audit and shared-object references.
- [x] Design the AI admission/drain/write-fence handshake, including timed-out calls, service restart and retries, for the single supported AI replica (other topologies refuse scheduling). Persist the fence on the AI volume and read it at startup. Choose a durable mechanism without AI PostgreSQL credentials and record it in the spec before implementation. An in-memory lock or Core activation guard alone does not satisfy physical-erasure completion.
- [x] Design lifecycle email delivery against existing `notification`/`notification_outbox` constraints (slice 2; see the spec's [lifecycle notice delivery](SPEC.md#lifecycle-notice-delivery)). Show bounded durable fan-out, stale-event reconciliation and least-privilege delivery without treating today's Realtime dispatcher as an email queue. Update its owning ERD for any proposed fields; justify any unavoidable table under schema minimality before adding it.
- [x] Confirm proposed API/schema names and verification seams against actual source. Routine engineering refinement is recorded here; a changed accepted product rule needs the repository's informed-decision procedure.

**Exit evidence:** reviewed dependency/data inventory, recorded policy decisions and protocol design; explicit blockers stay visible. This step alone authorizes no shared-target probe or deletion.

## 1. Complete the lifecycle access boundary

**Likely source:** `apps/api/migrations/`, `apps/api/src/db/{database,repository}.ts`, `apps/api/src/root/store.ts`, `apps/api/src/indexing/store.ts`, `apps/api/src/private-notes/{organization-store,trash-retention}.ts`, and affected domain/policy functions. **Covers:** AC1, AC4–AC8, AC15.

- [ ] Write failing real-role PostgreSQL cases for schedule/cancel/claim from all three original statuses, exact clock boundary, one active operation, duplicate requests, competing cancellation/claim, invalid state/field combinations and direct runtime/IAM attempts.
- [x] Migration `0111` added the lifecycle statuses, bounded journal, state constraints and Root preview/schedule/cancel routines.
- [ ] Add forward-only migrations for the due-worker claim and remaining enforcement after the path inventory. Give the worker a narrow execution role. Keep the versioned journal bounded and free of content.
- [ ] Derive the active-organization access predicate once. Trace each member/Root read/write path, including file/download/export, private/direct shares, graph/search counts, invitation acceptance, review, canonical publication activation, AI hydration/history and long-running result emission. Add tests at the actual entry point plus SQL defenses where needed.
- [ ] Serialize canonical writes/activation against scheduling. Prove earlier work either commits before the lock transition or is refused afterward; a hidden button or session-time snapshot is insufficient.
- [ ] Exercise the existing index-claim, activation, retention and ordinary-notice gates against scheduling and cancellation. Extend protection where needed, including admitted AI work and long-running response delivery. Preserve retained objects and timestamps during the window, and revalidate work on cancellation.
- [ ] Update migration inventories together: release policy/checksums, `tools/verification/{schema-recovery,migration-owner}.py`, `deploy/release/tests/test_schema_recovery.py`, and the trusted-owner inventory/repair documentation where affected. Do not guess counts or bulk-transfer routine ownership.
- [ ] Rehearse on disposable PostgreSQL with the full DDL ownership handoff and real runtime, indexer, notification and new purge-worker logins. Confirm those workers still function for a second unaffected org.

**Exit evidence:** AC1/AC4–AC8 denial/concurrency evidence with scheduling still disabled for users until later slices pass.

## 2. Complete the isolated Root lifecycle APIs

**Likely source:** `apps/api/src/root/{routes,store}.ts`, focused new lifecycle modules, `apps/api/src/system-auth/{routes,services,password,store}.ts`, API tests. **Covers:** AC1–AC4, AC7–AC8, AC13.

- [x] Explicit preview/status/schedule/cancel handlers use isolated Root authentication. Preview provides aggregate-only impact and a revision. Scheduling binds confirmation to the org and uses a durable idempotency key.
- [x] Add explicit retry and receipt handlers on the same isolated Root boundary. Bind retry to the current failed operation and Root confirmation. Verify a retry resumes the same stage under the same operation and deadline.
- [ ] Reuse current password verification, bounded password-work concurrency, throttle, origin/session checks and safe error mapping. Confirm recovery invalidates an old session's ability to schedule/cancel.
- [ ] Return aggregate impact, lifecycle revision, truthful eligibility and capability/policy readiness. No private content, per-owner inventories or fake counts.
- [ ] Make Root audit and state/notices atomic. Bind confirmation to org ID, current name, revision and private-data acknowledgement. Bound reason and exclude it from retained receipts. Disable HTTP request-body logging and persistence of password material.
- [ ] Verify idempotency using the durable operation record and safe canonical inputs. Reconcile unknown responses by status. Compare the current cancel payload, which takes the operation ID and password, with the proposed revision/idempotency fields in the spec. Document the outcome and test stale and dropped-response cases for cancel and retry.
- [ ] Verify foreign-org targeting, duplicate names, malformed IDs, stale previews, wrong credentials, replay with incompatible input, dropped response and audit failure through Fastify injection backed by real PostgreSQL where atomicity matters.
- [x] Return terminal receipt through the installation-level route after tenant deletion. Deleting the last org must preserve Root sign-in/setup and global account identities.

## 3. Verify lifecycle email delivery

**Likely source:** existing notification store/dispatcher and mail adapter, new typed lifecycle handler, `docs/product/in-app-notifications.md` and the matching ERD. **Covers:** AC4, AC9.

- [x] Extend the approved existing outbox design from step 0. Enqueue schedule/cancel envelopes atomically with transitions; bound recipient fan-out and persist progress without a new generic queue framework.
- [x] Deduplicate by operation, transition and recipient. Include active ordinary members/IAM and exclude the hidden Root identity; never expose recipient addresses to other recipients or Root UI.
- [x] Permit the narrowly scoped lifecycle-envelope delivery needed after org lock without widening the current worker to read private content. Ordinary content-bearing notices remain blocked.
- [x] Add content-free templates with exact deadline/timezone and ordinary sign-in URL. State immediate access loss and scope before scheduling; do not imply a member can recover private data during the locked window.
- [x] Existing adapter/outbox evidence covers missing SMTP, bounded retries, stale recipients, and cancellation overtaking queued mail.
- [ ] Test enqueue failure rolling back the transition and worker restart before and after SMTP acceptance. Verify bounded retries and honest at-least-once status. Rehearse both notices with an authorized synthetic SMTP target.

## 4. Implement AI fencing, drain, purge and verification

**Likely source:** `apps/api/src/indexing/{ai-client,contracts,worker,store}.ts`, affected Core AI dispatchers, `services/ai/src/arden_ai/{contracts,application,infrastructure,presentation}/`, schemas/parity manifest and tests. **Covers:** AC6, AC10, AC12, AC15.

- [x] Implement the versioned internal contract designed in step 0, authenticated and bound to environment/org/operation. Core owns policy and state; Python only performs permitted AI-runtime work. Keep current generation request contracts compatible during deployment.
- [x] Close new dispatch and establish the durable fence before authorizing vector erasure. Serialize admission and the final Chroma write with the fence so an admitted or timed-out writer cannot recreate data after purge. Load the fence before admitting work on restart. Unknown drain or fence state keeps the operation incomplete.
- [x] Remove every matching vector/chunk/candidate in disposable Chroma and verify the scope is empty while fenced. Include orphan generation rows absent from Core's current-publication pointer. Never delete an entire shared collection or invoke an embedding provider merely to erase vectors.
- [ ] Test restart during writes, timed-out Core requests, duplicate purge calls, stale generation replay, Chroma outage, unavailable protocol version, multiple workers/replicas where supported, and a second org surviving untouched. Fail closed for an unsupported topology rather than claim coverage.
- [x] Export checked-in schemas and update Core/Python contract parity. Test with disposable in-process Chroma, not a shared target or OpenAI.

**Exit evidence:** reproducible no-resurrection/empty-scope proof after restart. A successful HTTP response without that evidence is insufficient.

## 5. Implement resumable canonical/file purge and finalization

**Likely source:** focused new Core lifecycle worker/store, existing content-storage adapter and reference stores, initialization/worker lifecycle, migrations and real-database tests. **Covers:** AC8, AC10–AC13.

- [x] Atomically claim only due operations under the organization row lock shared with cancellation. Before the deadline cancellation may win. At or after the deadline only the worker can advance toward purge. Reclaim the same journal after lease expiry and reject progress updates from a stale claim.
- [x] Stage cleanup as fence/drain → derivative erasure → object erasure → canonical rows → verification/finalization, preserving the necessary lookup rows/journal until external removal is acknowledged. Derive exact SQL order from step 0's inventory, including cyclic/deferred constraints.
- [x] Persist a bounded in-flight object batch before external removal. Validate opaque keys through the storage adapter and coordinate the survivor-reference check with new reference creation. A missing object counts as success. A transient storage failure retains the batch. Exercise a shared object retained by a surviving copy.
- [x] Erase tenant notifications/outbox, usage/settings/history and memberships only in dependency-safe order; preserve pending lifecycle mail handling according to its transition validity and bounded retention. Do not retain private content in audit or the deletion receipt.
- [x] Commit the minimal completion receipt in `arden_system.administration_event` atomically with final org removal. Coordinate finalization with the durable restore ledger from step 0 so a crash cannot permit revival from backup. Give the worker only a reviewed routine for writing this allowlisted event. Keep `target_id` an administrator FK and put operation/org IDs in allowlisted details.
- [ ] Inject failure/crash at every stage, before/after each external acknowledgement and before receipt commit. Retry/reclaim resumes the same operation; safe error codes and measurable progress survive restart. Backoff is bounded and operator-visible.
- [ ] Verify actual absence across canonical rows, all file variants and Chroma, plus preserved accounts/global roles/other-org access. Receipt text distinguishes operational completion from the backup expiry date (completion + 6 months).
- [x] Add bounded cleanup that removes deletion receipts 6 months after completion, with a clock-controlled test.

## 6. Complete shared UI and desktop transport

**Likely source:** `packages/ui/src/root-workspace/{OrganizationsPage,RootWorkspace}.tsx`, focused lifecycle components, `packages/ui/src/shared/api-client.ts`, member workspace routing, `apps/desktop/src/main/{apiRequestPolicy,desktopApi}.ts`, associated tests. **Covers:** AC2–AC5, AC7–AC8, AC13–AC14.

- [x] Shared UI has the Actions menu, deletion filter, preview/confirmation, pending view and cancellation. It blocks opening a locked org and shows when cancellation is due or unavailable. Desktop allows these Root-only paths.
- [x] Implement impact/preparation → name/reason/password/acknowledgement confirmation → pending status/cancel → purge stages/failure/retry → terminal receipt. Show a real UTC-derived deadline with timezone and an honest due-but-not-started state. No force-delete or fabricated progress.
- [x] Use typed Root-scoped APIs and the system cookie jar. Explicitly allow only needed lifecycle/receipt routes and bounded responses/timeouts in desktop main; no generic filesystem/network capability or renderer token exposure.
- [ ] Drop stale responses on org/session/operation change, reconcile timed-out submissions, clear password state after use and on close, and preserve unrelated unsaved edits when entering the workflow.
- [x] Clear connected workspace content and subscriptions on revocation and ignore stale responses for the revoked org. Check whether the existing live-session refresh can carry the change and verify that it works after missed or delayed events. Route Root to Organizations and members to workspace choice/unavailable. Multiple-org identities retain other workspaces. Deleting the last org shows the corresponding empty states.
- [ ] Add meaningful shared UI/transport tests for every failure/denied/uncertain state, long and duplicate names, focused errors, keyboard, reduced motion and cancellation deadline. Verify actual browser and native Windows behavior with synthetic data at the spec's viewports; save sanitized screenshots.
- [x] Keep the scheduling control unavailable until the backend advertises all required capabilities/policies. A UI flag is not authorization or a substitute for server gating.

### UI and UX acceptance (AC2–AC5, AC7–AC9, AC13–AC14)

Keep the entry point in the selected org's Actions menu. Reuse the existing Root dialog, organization cards, Island tokens and shared React/desktop request path. Keep layout and state changes local to the lifecycle feature except for the scoped access-loss response.

| Moment | What the user can understand or do | Acceptance check |
| --- | --- | --- |
| Preview and confirmation | Root sees the selected name and org ID, aggregate impact, scope of private items, immediate loss of access and the 30-day window. A genuine zero, an unavailable count and an installation readiness failure have distinct states. Use an action label such as **Schedule deletion** to communicate what the confirmation does. | Open two orgs with matching names, one with zero content and one with long metadata. The request stays bound to the org ID and revision. A failed required preview offers retry with confirmation unavailable. |
| Request in progress or uncertain | Keep one submission pending. An inline message explains the specific condition and the next action. On a timeout, check the existing operation before offering a retry with the same key. Preserve applicable draft fields and clear the password. | Inject wrong password, throttle, stale revision, an expired Root session and a response lost after commit. Verify the accessible error, focused recovery action and one operation in storage. |
| Pending, due and purging | Show the deadline with timezone and say that members have already lost access. Make **Cancel deletion** clear and keep it available only before the deadline according to the server. Show **Deletion due** while waiting for a worker and the actual stage after claim. The dialog can be closed and reopened without losing the operation. | Cross the deadline with an open dialog, refresh during a worker outage and reload during purge. The labels and actions match the server state. |
| Failed or complete | Failure shows the safe stage and a retry action when allowed. Completion appears only after the durable receipt, with a separate backup-expiry date. The receipt is reachable after the org card is gone. | Test an interrupted purge and a final response lost after commit. Refresh can recover the same operation or receipt. |
| Connected member on a stale org link | Show a neutral unavailable view, clear the affected org's rendered data and offer workspace selection. A signed-in member can continue in another org. | Simulate missed session events, a late content response and another org's unsaved note. The affected data clears and the other org's work remains accessible. |

Walk through the states with a keyboard on web and native Windows at the spec's 1440/1024/768 widths, plus zoom and reduced motion. Check visible focus, readable inline errors, screen-reader announcements that avoid repeating each poll, and focus return when a dialog closes or its original row disappears. Verify long names and localized deadlines wrap without hiding actions.

## 7. Verify the full flow and recovery obligations

**Owners:** Core/AI/UI contributors and operator. **Covers:** all ACs; retain one evidence row per acceptance ID.

- [ ] Run full-path scenarios with two orgs sharing one account, another unrelated account, private PDFs with separate contribution copies, retired/orphan generations, pending reviews, a disabled membership, expired grants, trash and a Root-authored document.
- [ ] Verify schedule/cancel from each original status, 30-day boundary using controlled clocks, cancellation vs worker claim, concurrent writes, dropped network response, worker crash and restart, Root password recovery, SMTP/Chroma/storage outage, last-org deletion and exact receipt semantics.
- [ ] Rehearse full migration ownership handoff and runtime/worker workflows, not only owner-role DDL or a synthetic schema probe. Check direct unauthorized SQL and non-bypass worker capabilities.
- [ ] Build and rehearse the restore reconciliation from step 0. Restore older database and file snapshots to an isolated target, apply the newer ledger before opening traffic or workers, and prove a deleted org cannot be served or reindexed. Exercise a missing or stale ledger and confirm that the target stays closed. Verify six-month backup/replica expiry and receipt expiry as separate checks.
- [ ] Run applicable checks below after implementation; inspect full results and record skipped gates. Map F02-DEL-AC1–AC16 to exact commits/tests/screenshots/rehearsal results. Do not close a parent issue for a partial slice.
- [ ] Update spec evidence, ADR delivery status, Flow 1/other affected ERDs, product/design/security/operations/technology guides and implementation inventory together. Do not replace planned with deployed merely because CI passes.

### Edge-case matrix

| Scenario | Required result | Evidence |
| --- | --- | --- |
| Wrong org or actor, stale preview, origin/session failure and failed audit or notice enqueue | No state transition or duplicate operation. Only the current Root can mutate the bound org. | Fastify and real PostgreSQL with current Root, member and IAM roles (AC1–AC4, AC9). |
| Double-click, two tabs, timeout before/after commit, cancel waiting on a lock across the deadline, and a late worker | Replay returns the same result. The database clock decides cancellation. At the deadline, a late claim leaves the operation due and unavailable. | Controlled clock/concurrency tests before, at and after the exact 720-hour deadline, with a timezone offset or DST boundary in display fixtures (AC4, AC7–AC8, AC14). |
| Old links and in-flight responses, upload, share, invitation acceptance, review, index activation, trash retention and ordinary notices | The locked org stays unavailable and retained objects survive the window. Cancellation restores the original status, respects intervening revocations and revalidates work. | Cross-protocol tests with connected client and real workers during schedule/cancel (AC5–AC7). |
| Process restart, duplicate worker claim, timed-out AI writes, SMTP/Chroma/file outage, already-missing file, still-shared file and failed receipt commit | Progress resumes from the same operation after retry. A stale worker cannot finish it. Surviving references remain valid. A failing store or receipt prevents completion. | Failure injection before and after external acknowledgement, real roles, isolated file store, disposable Chroma and synthetic SMTP (AC9–AC13, AC15). |
| Last org, same name recreated, older client, mixed Core/AI versions, expired receipt or stale restore ledger | Root and global sign-in survive, a reused name points to a different org ID, unsupported versions keep scheduling unavailable and a restored target stays closed until reconciled. | Root and member shell tests, compatibility rehearsal, expiry boundary and isolated restore (AC13–AC16). |

### Regression checks for team demos

Use two synthetic orgs. Org A is the deletion target and org B is the control. Include both a user with memberships in A and B and a B-only user. Run the [four product flows](../../product/flows/README.md) below on B with scheduling disabled, then while A is pending, during a purge with an injected failure and after A is cancelled or erased. Use separate A fixtures for the cancellation and purge runs.

| Demo flow in org B | Required result while org A is locked or purging |
| --- | --- |
| Sign-in, organization selection, IAM, private notes/PDF and direct share | Sessions and memberships remain valid, org selection works and the expected reader can open the shared item. An unsaved note in B survives an A-only workspace refresh. |
| Publishing and Reviews | A contributor can submit and a separate eligible reviewer can decide. The approved B version becomes current after indexing, and pending B work continues to advance. |
| Home, Knowledge Base, Graph and Ask Arden | B's authorized publications, edges and citations still resolve. A's records are absent from responses, graph counts and AI results. |
| Maintenance cases and notifications | B's report, case and discussion paths still work, and B's ordinary notification deliveries advance while A retries cleanup or its email. |

Compare B's API errors and latency, job progress and relevant database lock waits against the same fixture workload before the deletion change. Rehearse A with enough records to span multiple batches. Keep transactions short and external service waits outside transactions so one slow org cannot hold the shared processing path. Any B flow failure or new sustained blocking of B jobs leaves the change unready for a shared demo.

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
- [ ] Deploy backward-compatible AI lifecycle support before the Core scheduling change. Apply reviewed migrations and deploy Core/worker and web/desktop with scheduling disabled. Enable per environment only after confirming the AI contract and single-replica fence, purge worker/storage, lifecycle mail, receipt cleanup, backup expiry and successful restore rehearsal. Apply the availability check on the server.
- [ ] Keep scheduling disabled on any shared demo environment during the team demo. Rehearse with disposable orgs and isolated database, object storage, AI index and synthetic mail fixtures. If a shared staging rehearsal is separately authorized, agree its target and timing with the demo owner first. Use controlled clocks in isolated tests for the 720-hour boundary and the real window in shared environments.
- [ ] Before promoting an eligible build to a shared demo environment, verify the current demo paths with scheduling disabled and check the regression evidence from step 7. Move the release outside the protected demo window if deployment or operator migrations would interrupt it.
- [ ] Promote the verified source/artifacts only with the required authorization. Record actual deployment revisions and policy configuration evidence privately where needed.
- [ ] Operational rollback disables new scheduling and pauses purge claims while preserving the lifecycle gate, journal and pending locks. Do not roll back to a Core/AI version that ignores pending/purging state or drops fences. After purge begins, cancellation/ordinary rollback cannot restore erased content; a protected isolated restore follows the deletion-ledger procedure.

## Resume checkpoint

- Working branch `feat/organization-deletion-purge`, local implementation based on staging `dbf4f701`. Main contract inspected at `fdaba40c`.
- PostgreSQL 17 verified the full migration chain and ownership handoff on disposable databases. In the two-org scenario the same account kept access to the control organization while the target was locked and its worker retried. The worker preserved a shared PDF, removed target files and audit, and retained a minimal completion receipt. A separate live local smoke connected the production Core worker, a restored PostgreSQL test database, isolated files, the actual Arden AI HTTP service and Chroma 1.5.9. It removed only target rows, files and current/orphan vectors, and kept the control organization and its data.
- A separate PostgreSQL dump/restore rehearsal ran the ledger reconciliation command with a newer schedule. The older target reopened in `PENDING_DELETION` and the control organization stayed `ACTIVE`. Integration coverage also checks ambiguous transitions and confirmed cancellation replay.
- Python tests cover the persisted single-writer fence, a disconnected admitted write, an unknown outcome after restart, scoped Chroma deletion and writes to the control organization. A loopback Chroma 1.5.9 and AI HTTP smoke also verified operation replay after AI restart.
- Verification on the local branch includes 23 focused API/worker/notice tests on disposable PostgreSQL, 1,005 shared UI tests, 61 desktop bridge tests, 304 Python AI tests, the workspace build/type check, migration inventory, schema-recovery tooling tests and contract parity.
- Both notice types reached an authenticated local TLS SMTP sink, and the deployed transport configuration still needs its own check. Remaining release evidence includes an interactive web/Windows pass, timing under representative concurrent demo load, and operating the backup/replica retention policy in the target installation. No deployment or shared demo org was used.

## Historical documentation verification and handoff

This section records the **documentation task**, independently of future application work.

- Initial inspection (2026-12-02): fetched staging `41b5a79e` and main `fdaba40c`. Root routes/store/UI, system auth, indexing/Chroma, private-trash retention and SQL/ERD references were inspected.
- Skills: used upstream `using-agent-skills`, `context-engineering`, `to-spec` and `documentation-and-adrs` guidance; repo conventions and the user's explicit scope govern. These skills are not installed in the local catalog. Contributor download status was not changed or fabricated.
- Tracking: no Linear tracking (maintainer decision, 2026-12-02). Repository documents remain the shared specification destination; no Page/Space write is requested.
- Documentation verification (2026-12-02): `git diff --check` passed; a Python standard-library check covered all 19 task-owned Markdown/Mermaid files (3 new), 47 added relative links, 3 heading links, balanced fenced blocks (24 markers), the 21-entity ERD structure/proposed-field labels, UTF-8/whitespace, acceptance IDs AC1–AC16 and absence of checked implementation tasks; no errors remained. Added-text screening and manual diff review found no private connection details or credentials. This was structural validation, not a Mermaid parser/render or application test.
- Source facts corrected during verification: migration `0092` names the installation event payload `details`, not `details_json`; `0103` adds `uploaded_pdf` and the current schema-recovery verifier expects 55 tables. No table is added by this task. Remote main/staging heads were rechecked and remained at the inspected SHAs.
- Revision 2 (2026-12-02): recorded the maintainer's retention/audit decisions and the single-replica AI default across the spec, ADR and owning guides; removed Linear reconciliation steps. Checked with `git diff --check` and a relative-link check of the changed files. The one checked box above records a decision, not implementation.
- Application tests, real PostgreSQL, Python tests, UI walkthroughs, migrations and restore rehearsal: **not run**, because this task changes documentation only.
- Implemented: specification/ADR/plan and owning-guide links locally. Feature implementation: slice 1 on `feat/organization-deletion` (see the spec's slice 1 evidence). Published/merged/deployed: no.
- Slice 1 checks (2026-12-02, disposable PostgreSQL 17): `db:migrate` through `0111`; `migration-owner.py` and `--full-schema`; `schema-recovery.py`; `test_schema_recovery.py`; `migrations.mjs check`; full API suite after ownership handoff (867 passed, 1 skipped); desktop tests (53); full UI suite (832); release tooling tests (62). Rerun after merging staging `219b607`. No browser, native Windows or live-environment check.
- Slice 2 checks (2026-12-02, disposable PostgreSQL 17, branch `feat/organization-deletion-notices` from staging `58cae0f`): see the spec's AC9 evidence row. Missing SMTP, transport rejection, superseded and stale notices are covered with a synthetic mailer. A restart between mail acceptance and completion is handled by lease expiry and re-send (at least once) and is not separately rehearsed. No real SMTP target was used. After merging staging `d11aa99` (notices now migration `0113`): full API suite 886 passed, 1 skipped; full UI suite 837; `schema-recovery.py`, `migration-owner.py` and `--full-schema` passed on disposable PostgreSQL 17.

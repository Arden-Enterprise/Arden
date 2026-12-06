# Root workspace and ADR 0041 completion — implementation plan

> For agentic workers: implement task by task with `incremental-implementation`, `tdd` and `verification-before-completion`. Steps use checkboxes. Revision 3 (2026-12-01) folds two independent cross-reviews into the tasks; nothing is appended or superseded.

**Goal:** finish what ADR 0041 still lacks after PR #145: the Root workspace screens, the backend and desktop changes they need, migration `0108`, the missing Root tests, documentation sync, and live acceptance.

**Architecture:** a Root shell inside the System Console renders the existing member feature components with `setOrganizationApiScope("root")`, so every request uses the audited `/api/v1/root/organizations/:id/*` forward. One forward-only migration adds the organization summary, the renewal guard and Root display names. No new tables.

**Tech stack:** React + TypeScript (`packages/ui`), Fastify (`apps/api`), PostgreSQL migrations, Electron main process (`apps/desktop`), Vitest, real-PostgreSQL integration tests.

**Spec:** [SPEC.md](SPEC.md) (RW-AC1 to RW-AC11).

## Global constraints

- **Branch and PR:** branch `feat/root-workspace-ui`, from `origin/staging`. One staging PR for the batch, at most 100 changed files.
- **Migration number:** `0108` is the next free number (`0106` and `0107` were taken by PR #149). Recheck `git ls-tree --name-only origin/staging apps/api/migrations/` before every push, and renumber with all inventories if it is taken.
- **Inventory files:** a migration updates these together:
  - `release-policy.json`
  - `schema-recovery.py`
  - `test_schema_recovery.py`
  - `migration-owner.py`
  - the `security-definer-owner-repair.sql` comment

  A replaced SECURITY DEFINER keeps its owner.
- **Routing:** every Root request goes through the Root forward. Root never calls member routes.
- **Design:**
  - DESIGN.md Island tokens only.
  - Violet only for the active place, the primary action, AI and focus.
  - Labelled status tags.
  - Readable text at or above the muted token.
  - No container opacity on text.
- **Copy:** say who is notified before any action that notifies (B4); say that Ask Arden requests are audited and cited authors are not notified (B5).
- **Portable commands:**
  - Search: `git grep -n`.
  - Migrations: `node tools/releases/migrations.mjs check --base <SHA>`, with the SHA printed by `git rev-parse origin/staging`.
  - Release tests: `python -m unittest discover -s deploy/release/tests -v`.
  - UI tests: `pnpm --filter @arden/ui exec vitest run --maxWorkers=2 <files>`.

## Review focus

1. **Switching organization mid-request:** late responses from the previous organization are dropped (request counters).
2. **Opening a document when `record_root_document_view` fails:** no content, and the "Couldn't open the document" copy.
3. **Root's own submission:** it never appears in Reviews and cannot be decided through the API.
4. **An organization with zero departments:** Contribute explains that a department is required and links to Administration.
5. **Long organization, department and document names at 1024px:** no overflow; truncation with a tooltip.

---

## Phase 0 — Agree and sync merged work (documentation only)

### Task 0: Approve the spec and sync slices E–F status
**Files:**
- `docs/features/root-workspace/SPEC.md`
- `docs/decisions/0041-root-and-iam-administration.md`
- `docs/engineering/implementation-status.md`
- `docs/product/identity-and-access.md` (line ~277: `feat/root-notices-and-recovery` → "merged in PR #145 (`b75215a`)")
- `PRODUCT.md`
- `docs/product/README.md` (rows F02, F05, F06)
- `ARDEN_BLUEPRINT.md`

Steps:
- [ ] The maintainer approves SPEC.md. Set its decision state to accepted, with the date.
- [ ] Mark slices E and F as merged and link this spec from the feature index.
- [ ] Verify: `git grep -n -E "not merged|not yet merged|not yet implemented|feat/root-notices" -- PRODUCT.md ARDEN_BLUEPRINT.md docs/product/README.md docs/product/identity-and-access.md docs/decisions/0041-root-and-iam-administration.md docs/engineering/implementation-status.md`. It must return no slice E/F hit. Remaining Root-UI "not yet" lines are expected until Task 13.

## Phase 1 — Foundation

### Task 1: Desktop transport for Root
**Files:**
- `apps/desktop/src/main/desktopApi.ts`
- `apps/desktop/src/main/apiRequestPolicy.ts`
- `apps/desktop/src/main/index.test.ts`
- `apps/desktop/src/main/apiRequestPolicy.test.ts`

**Produces:** `normalizeOrganizationPathname(pathname: string): string`, which maps `/api/v1/root/organizations/` to `/api/v1/organizations/`.

Steps:
- [ ] Write failing tests:
  - a `/api/v1/root/organizations/...` request uses the `system` cookie scope (today only `/api/v1/system/` does);
  - Root-forwarded PDF, review changes and conversation reads get their member-path response limits;
  - forwarded `ai/answers`, `ai-review` and `changes` keep their main-process timeouts;
  - a renderer-supplied `timeoutMs` on `ai/answers` is still rejected.
- [ ] Implement the scope rule and use the helper in request validation, `desktopApiResponseLimit` and `desktopApiTimeout`.
- [ ] Verify: `pnpm --filter @arden/desktop test`.

### Task 2: Migration `0108` — summary, renewal guard, Root names
**Files:**
- Create `apps/api/migrations/0108_root_workspace_summary_and_renewal_guard.sql`.
- Modify `apps/api/src/root/store.ts`, `apps/api/src/root/routes.ts`, `apps/api/src/root/routes.test.ts`, `apps/api/src/root/root.integration.test.ts`, `packages/ui/src/shared/api-client.ts` (`RootOrganization`) and the inventories.

**Produces:** `RootOrganization = { id, name, status, createdAt, memberCount, departmentCount, pendingReviewCount, unreadNoticeCount, iamAdminCount }`.

Steps:
- [ ] Write failing real-PostgreSQL tests:
  - Counts: two members plus Root, one active and one archived department, one pending submission by a member and one by Root, one unread Root notice, and one Organization admin must give `2, 1, 1, 1, 1`.
  - A runtime login calling `list_root_organizations` gets `42501`.
  - Renewal guard, with Core bypassed: a Root on-behalf `request_publication_renewal` is refused while an active Organization admin holds Document governance, and succeeds after that permission is removed.
  - An Organization admin with Document governance can still renew on the author's behalf.
  - A non-Root reviewer sees the author name `Root` for Root's submission.
- [ ] Write the migration (count definitions are in SPEC "Data rules"):
  - `DROP FUNCTION` and `CREATE FUNCTION arden_system.list_root_organizations(uuid)`, keeping the first four columns, then `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO arden_system_auth`;
  - one `BEFORE INSERT` trigger on `review_submission` (`guard_root_renewal_on_behalf`) that refuses a Root on-behalf renewal with `42501`, so `request_publication_renewal` and any direct insert are covered (a replay inserts nothing); Core maps that refusal to not-found. The `can_renew` hint for Root is computed in Core with the same predicate (Tasks 5 and 11), so the large renewal-state routines stay untouched;
  - `renewal_member_name`, `review_submission_authors` and `list_publication_author_names` return `Root` for the Root membership.
- [ ] Map the new columns in the store, the route and the client type.
- [ ] Update the inventories:
  - `release-policy.json`: add `0108` with `"rollout": "operator"` and its checksum;
  - `schema-recovery.py`: `range(1, 109)` and count `b"108"`;
  - `test_schema_recovery.py`: last file `0108_...`, next `0109_unreviewed.sql`;
  - `migration-owner.py`: count `108`;
  - `security-definer-owner-repair.sql`: comment `0001-0108`.

  The `REVIEWED_SYSTEM_DEFINERS` string does not change, because the arguments are the same.
- [ ] Verify: the migrations check, `pnpm --filter @arden/api test`, release tests, and the PostgreSQL suite in CI.

### Task 3: Root shell, shared theme, switcher, status island

> Delivered in `6f7d47f`: the shell reuses the System Console token block and sidebar styles, and the organization navigation lists only screens that already exist (Notices, Organization admins, Administration). Task 5 then embedded the first member screen with a `.arden-app-shell.arden-island-embedded` wrapper and one layout override instead of moving shared selectors (SPEC "Shared styles"); member screens are unchanged.
**Files:**
- Create `packages/ui/src/root-workspace/{RootWorkspace,RootSidebar,OrganizationSwitcher,RootStatusIsland}.tsx`, `rootWorkspaceContext.ts` and `packages/ui/src/styles/root-workspace.css`.
- Modify `SystemConsolePage.tsx`, `system-console.css`, `island-shell.css` and the other island CSS files (selectors move to `.arden-island-theme`), `ArdenShell.tsx` (adds the class), and `OrganizationAdminPage.tsx` (`embedded` prop).
- Tests: `packages/ui/tests/rootWorkspace.test.tsx` and `systemConsole.test.tsx` (update).

**Produces:**
- `RootOrganizationContext = { organization: RootOrganization; departments: Department[]; isRoot: true; primaryDepartmentId: null }`
- `useRootOrganization()`
- `rootView`: the union in SPEC "Information architecture"

Steps:
- [ ] Write failing tests:
  - the workspace lands on Organizations;
  - organization items are `aria-disabled` until an organization is chosen;
  - Ctrl K opens the palette, Enter switches, Escape returns focus, and `/` focuses search (G4);
  - switching with unsaved changes shows Stay / Discard and switch (G6);
  - the same prompt guards Sign out and window or tab close (G10);
  - the session warning appears five minutes before `sessionExpiresAt`, and nothing is written to local storage (G11);
  - the warning offers no way to extend the session (G14);
  - each view has an address under `/root` (`/root`, `/root/organizations/<id>/<view>`); reload, Back and Forward restore it, following the route pattern `ArdenShell.tsx` already uses on staging (G15);
  - after signing in again Root returns to the saved organization and view, or to Organizations with a notice when that organization cannot be opened (G13);
  - the sidebar, titles and documents say "Root workspace", never "System Console" (G1);
  - below 768px only the larger-screen message renders (G8);
  - switching sets scope `root` before the first request and restores `member` on unmount;
  - exactly one `main#arden-main`;
  - embedded Administration renders no `WorkspaceTopbar`;
  - Sign out calls the system sign-out;
  - all nine report sections are reachable under Reports;
  - the status island names the organization;
  - member `ArdenShell` snapshots and tests still pass (regression guard for the CSS move).
- [ ] Implement.
- [ ] Verify: `pnpm --filter @arden/ui exec vitest run --maxWorkers=2 tests/rootWorkspace.test.tsx tests/systemConsole.test.tsx tests/rootOrganizations.test.tsx`, then the full UI suite.

### Task 4: Organizations landing (RW-AC1)
**Files:**
- Create `packages/ui/src/root-workspace/OrganizationsPage.tsx`.
- Modify `RootOrganizations.tsx` (the creation form moves into a dialog).
- Test: `packages/ui/tests/rootOrganizationsPage.test.tsx`.

Steps:
- [ ] Write failing tests:
  - labelled counts;
  - the five filters, with Needs Root = pending reviews, unread notices or no Organization admin, and archived organizations hidden until the Archived filter is chosen (G3);
  - suspended and archived cards cannot open;
  - arrow-key movement between cards;
  - the empty state;
  - opening or creating an organization lands on `administration`.
- [ ] Implement, then verify with the focused test file.

**Checkpoint A:** run typecheck, the UI, API and desktop tests, and the migrations check. Take screenshots at 1440, 1024 and 768.

## Phase 2 — Reading

### Task 5: Root Library (RW-AC3, RW-AC10)
**Files:**
- Create `packages/ui/src/root-workspace/{RootLibraryPage,RootDocumentIsland}.tsx`.
- Modify `packages/ui/src/knowledge/KnowledgeLibraryBrowse.tsx`.
- Test: `packages/ui/tests/rootLibrary.test.tsx`.

Steps:
- [ ] Write failing tests:
  - the list request omits `scope`;
  - expired items from the renewal list render with the context department name, `Expired <date>` and `—` placeholders;
  - department chips show counts;
  - reader labels cover all three modes plus `null`;
  - the island shows the B4 copy;
  - Request renewal appears only when `can_renew`.
- [ ] Implement, then verify.

### Task 6: Open document and earlier versions (RW-AC4)
**Files:**
- Modify `KnowledgeDocumentDetail.tsx` and `RootDocumentIsland.tsx`.
- Tests: `packages/ui/tests/rootDocument.test.tsx` and `apps/api/src/root/root.integration.test.ts`.

Steps:
- [ ] Write failing UI tests:
  - Open document calls `/api/v1/root/organizations/:id/knowledge/published/:pid`;
  - any 5xx shows "Couldn't open the document" and no content;
  - 410 shows the expired notice;
  - earlier versions open view-only.
- [ ] Write a failing PostgreSQL test: Root reads an earlier version (`readable_document_versions`) of a Selected Members document it is not selected for; an unselected member cannot.
- [ ] Implement, then verify both.

## Phase 3 — Governance

### Task 7: Root review queue (RW-AC5)
**Files:**
- Create `packages/ui/src/root-workspace/RootReviewsPage.tsx`.
- Modify `ReviewList.tsx` (group by department).
- Tests: `packages/ui/tests/rootReviews.test.tsx`, `apps/api/src/root/routes.test.ts`.

Steps:
- [ ] Write failing tests:
  - department grouping and counts;
  - the forwarded queue omits Root's own submission, and its detail returns 404;
  - decisions go through the forward, with the button labelled Approve;
  - the author's notice and history read "Approved by Root" / "Rejected by Root" with the comment (G2; add the name rule to migration `0108` if the decision notice text needs it);
  - diff lines show `+` / `−`;
  - 409 shows the reload prompt.
- [ ] Implement, then verify.

### Task 8: Root department options (backend prerequisite for RW-AC6)
**Files:**
- Modify `apps/api/src/db/repository.ts` (`getKnowledgeOptions`).
- Test: `apps/api/src/root/root.integration.test.ts`.

Steps:
- [ ] Write a failing PostgreSQL test: for Root, `getKnowledgeOptions` returns every active department and `primaryDepartmentId: null`; for a member, the result is unchanged.
- [ ] Implement, then verify.

### Task 9: Contribute → New (RW-AC6)
**Files:**
- Extract `packages/ui/src/knowledge/DraftEditor.tsx` from `ServerKnowledgeFeaturePage.tsx`.
- Modify `ServerKnowledgeFeaturePage.tsx` (line ~770: send `responsibleDepartmentId` when `isRoot`, otherwise keep today's derivation), `DraftAuthorFields` (editable department for Root) and `NewSubmissionForm.tsx` (department picker).
- Create `packages/ui/src/root-workspace/RootContributePage.tsx`.
- Test: `packages/ui/tests/rootContribute.test.tsx`.

Steps:
- [ ] Write failing tests:
  - the rich-text and PDF paths both require a department for Root and send its id;
  - member counts come from active members' primary `departmentId`;
  - zero departments shows the message and a Go to Administration button, with no inline department creation (G5);
  - the own-approval notice is shown;
  - member drafting tests still pass.
- [ ] Implement, then verify.

### Task 10: Contribute → My contributions (RW-AC11)
**Files:**
- Create `packages/ui/src/root-workspace/RootContributionsTab.tsx`.
- Extract the drafts table and document-action handlers from `ServerKnowledgeFeaturePage.tsx` into `packages/ui/src/knowledge/contributionActions.ts`.
- Test: `packages/ui/tests/rootContributions.test.tsx`.

Steps:
- [ ] Write failing tests:
  - lists drafts, submissions and Root's publications;
  - reopen and delete a draft;
  - withdraw a pending submission;
  - update and withdraw a published document;
  - an update draft keeps the department and can change it.
- [ ] Implement, then verify.

**Checkpoint B:** run the full UI, API and desktop suites. Take screenshots of Library, the document view, Reviews and both Contribute tabs.

## Phase 4 — AI and administration

### Task 11: Ask Arden for Root (RW-AC7)
**Files:**
- Modify `apps/api/src/db/repository.ts` (`arePublishedVersionsAvailable`), `apps/api/src/answers/ui-surface-hydrator.ts` (`loadActor`), `apps/api/src/knowledge/renewal-eligibility.ts` (`computeCanRenewByDocument`, F05-AC9), `packages/ui/src/shared/api-client.ts` (`askArden`), `AskArdenPage.tsx` / `UiSurfaceRenderer` (a prop that hides graph and workflow hand-offs) and `CitationSourcesPanel.tsx` (the notification note).
- Create `packages/ui/src/root-workspace/RootAskPage.tsx`.
- Tests: `apps/api/src/root/root.integration.test.ts`, `apps/api/src/answers/*.test.ts`, `packages/ui/tests/rootAsk.test.tsx`, `apps/desktop/src/main/apiRequestPolicy.test.ts`.

Steps:
- [ ] Write a failing PostgreSQL test: as Root, `GovernedAnswering.answer()` and then `load()` over a `SELECTED_MEMBERS` publication Root is not selected for returns citations, with no 409 and no `UNAVAILABLE`.
- [ ] Write a failing test that hydrated surfaces offer no renewal while an Organization admin holds Document governance.
- [ ] Write failing client tests: on the web, `askArden` passes `120_000` as `request`'s fourth argument; on the desktop it passes `undefined`, and the bridge receives no `timeoutMs`.
- [ ] Write failing UI tests: the scope bar copy and count, hidden hand-off buttons, the citation note, and history that lists only the current organization's conversations (G7).
- [ ] Implement, then verify.

### Task 12: IAM matrix and notices timeline (RW-AC8, RW-AC9)
**Files:**
- Move `IamAdminsPanel` and `RootNoticesPanel` out of `RootOrganizations.tsx` into `packages/ui/src/root-workspace/{IamMatrix,NoticesTimeline}.tsx`.
- Tests: `packages/ui/tests/iamMatrix.test.tsx`, `packages/ui/tests/rootOrganizations.test.tsx` (update).

Steps:
- [ ] Write failing tests:
  - toggles are `button[role=switch][aria-checked]` with labels;
  - staging shows the count;
  - Save sends one request per changed admin, and Discard restores;
  - a failed save keeps the staged changes;
  - removing the last Organization admin asks for confirmation with the Needs Root copy (G12);
  - each `NotificationItem["type"]` has a labelled tag, with a fallback;
  - supported targets open inside the workspace;
  - pagination still works.
- [ ] Implement, then verify.

**Checkpoint C:** run `pnpm typecheck`, `pnpm test`, `pnpm test:remote`, `pnpm build`, the release tests and the migrations check, and confirm PR CI is green.

## Phase 5 — Documentation, review and acceptance

### Task 13: Specs, design system, ERD and status
**Files:**
- `docs/product/identity-and-access.md` (RW-AC evidence; F05-AC9 "Core and PostgreSQL")
- `docs/decisions/0041-root-and-iam-administration.md` (lines ~158 and ~165 evidence)
- `docs/engineering/implementation-status.md` (Root Library, review and drafting now in the UI)
- `docs/engineering/mainflow-2-workflow.md`
- `PRODUCT.md`
- `docs/product/README.md`
- `ARDEN_BLUEPRINT.md`
- `DESIGN.md` (Root workspace section)
- `docs/engineering/operations.md` (`0108` operator notes)
- `docs/product/flows/erd/flow-1-identity-access.mmd` (provenance only)

Steps:
- [ ] Update the files and run the link and format checks.

### Task 14: Publish, AI review, merge
- [ ] Commit in coherent units and push one batch.
- [ ] Open the staging PR from the template.
- [ ] Request Greptile, and CodeRabbit manually (staging skips its auto-review).
- [ ] Fix valid findings in one batch.
- [ ] Merge once CI is green, conversations are resolved and the merge is authorized.

### Task 15: Live acceptance (needs separate authorization)
- [ ] Walk through every RW-AC path in the browser on a dev slot (`pnpm dev:remote`) and on the Windows desktop app: keyboard only, reduced motion, at 1440 / 1024 / 768. Save screenshots.
- [ ] Rehearse `0095`–`0108` on a restored staging copy: ownership handoff, `security-definer-owner-repair.sql`, and the runtime and worker suite.
- [ ] Rehearse `recover-root` as an operator on that copy.
- [ ] Deploy to staging. Open a promotion PR to `main` when separately approved.

### Task 16: Review 2 report wording (outside this repository)

**Deferred by the maintainer (2026-12-01) until Tasks 0–15 are finished.**
- [ ] Replace "Org Admin" in F-06, F-08, F-13, F-15, F-16, WF-02 and WF-04 with "Root", "Organization admin (Document governance)" or "Reviewer", as each step requires. The source file still needs to be located: Arden-Knowledge holds only the 4 November assessment of it.

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Moving CSS selectors to `.arden-island-theme` changes member screens | High | Task 3 regression tests and before/after screenshots of member screens |
| Member components assume a member session | High | `RootOrganizationContext`; Root-scope request tests per screen |
| Migration number collision | Medium | Recheck before each push; renumber together with the inventories |
| Scope leak: Root scope left on after leaving the workspace | High | Unmount restores `member`, covered by a test |
| Summary counts slow on large installations | Low | Indexed correlated subqueries; measure on the rehearsal copy |

## Open questions

1. Where is the Review 2 Commitment (BM04) source file? Needed only when Task 16 starts, after everything else.

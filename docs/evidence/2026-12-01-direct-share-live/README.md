# Direct-share saved-content updates — local verification

Date: 2026-12-01. Branch: `feat/direct-share-realtime`, based on staging `5db761f725040899d09372024053e770356b9489`. Inspected main: `2b796c9a600abd13549c9d7540e880467bb9e0a2`. Scope and decision provenance: [F03-SHR-LIVE](../../product/identity-and-access.md#f03-shr-live-saved-content-updates-2026-12-01).

This record describes local verification before publication. The maintainer subsequently authorized publishing the feature branch and opening a PR; use its Git history and PR state for publication/integration status. Deployment is outside this task. Linear tracking/update is pending because this session has no Linear connector.

## Automated checks

Node 24.19.0; repository-pinned pnpm 11.19.0 through Corepack. No dependency, lockfile, schema or Realtime policy changes.

| Command | Observed result |
| --- | --- |
| `corepack pnpm typecheck` | Passed domain, API, UI (including tests), web and desktop. |
| `corepack pnpm build` | Passed API/domain, Vite web and Electron main/preload/renderer, including a rerun after local review fixes. Existing bundle-size warnings remain. |
| `corepack pnpm --filter @arden/ui exec vitest run --maxWorkers=2` | 96 files, 760 tests passed. |
| `corepack pnpm --filter @arden/api exec vitest run src --maxWorkers=2` | 51 files, 710 tests passed; 8 files / 124 database-dependent tests skipped. |
| `corepack pnpm --filter @arden/domain test` | 55 tests passed. |
| `corepack pnpm --filter @arden/desktop test` | 49 policy/scheduler/session tests passed. These do not establish live Electron Realtime delivery. |
| `corepack pnpm test:remote` | 16 tests passed. |
| `corepack pnpm --filter @arden/api exec vitest run src/private-notes/direct-share-routes.test.ts src/private-notes/live-updates.test.ts --maxWorkers=2` | Final focused rerun: 2 files, 10 tests passed, including the successful revoke-all regression added after the full API run. |
| `corepack pnpm --filter @arden/api typecheck` | Passed after the final API test addition. |
| `corepack pnpm --filter @arden/api exec vitest run src/app.test.ts src/private-notes/direct-share-routes.test.ts src/private-notes/live-updates.test.ts --maxWorkers=2` | Pre-publication rerun: 3 files, 182 tests passed. |
| `corepack pnpm --filter @arden/ui exec vitest run tests/sharedItemLiveUpdates.test.tsx tests/notifications.test.tsx --maxWorkers=2` | Pre-publication rerun: 2 files, 19 tests passed. |
| `corepack pnpm --filter @arden/ui exec vitest run tests/sharedItemLiveUpdates.test.tsx tests/sharedPdfLiveUpdates.test.tsx tests/notifications.test.tsx tests/privateNotesDirectShare.test.tsx tests/privateNotesPdfItems.test.tsx --maxWorkers=2` | After local review fixes: 5 files, 35 tests passed. Adds actual PDF file lifecycle coverage and stalled-read timeout/recovery/abort coverage. |
| `corepack pnpm --filter @arden/ui exec vitest run tests/apiClient.test.ts --maxWorkers=2` | After exposing the existing request timeout through apiRequest: 27 tests passed. |
| `git diff --check` | Passed. |

The initial root `corepack pnpm test` run, concurrent with build work, failed in existing UI timing cases and PDF-parser timeout/admission cases. Separate full UI and API runs with two workers passed without changing those tests, timeouts or parser limits. The default concurrent root command is therefore not recorded as passing. Existing jsdom canvas/navigation warnings remain.

## Behavior evidence

| Acceptance | Evidence obtained |
| --- | --- |
| F03-SHR-LIVE-AC1 | API injection proves a stale save emits nothing, a successful note save commits before delivery, and a deferred broadcast does not delay the save response. Sender tests prove only the item ID reaches the scoped private channel; inactive/duplicate recipients and failed delivery are handled. Reader regression and browser WebSocket check establish the update path. |
| F03-SHR-LIVE-AC2 | Reader regressions cover selected text, newest authorized fetch on Update, coalesced requests and preserved scroll. Browser preserved an actual 500px scroll position; text selection kept the old body until Update. |
| F03-SHR-LIVE-AC3 | Route tests cover successful revoke-one, successful revoke-all and denial. Reader tests remove displayed/pending content even during selection and prevent later hints from restoring it. Provider tests ignore malformed IDs and route hints separately from inbox events. Browser removed the body after a revoked read returned 404. |
| F03-SHR-LIVE-AC4 | Reader tests exercise the 15-second fallback, transient failure/recovery, focus/online, unrelated IDs, cleanup and late responses from old scopes. Provider tests reconcile on subscription and ignore callbacks after teardown. |
| F03-SHR-LIVE-AC5 | Reader test requires deliberate PDF reload. Real PrivatePdfView lifecycle tests (only rendering engine mocked) clear title/body/owner on file 401/403/404 and keep the prior PDF during a failed replacement, then retry successfully. Shared UI typecheck, desktop build and existing desktop policy tests pass. Actual Electron IPC delivery and live Supabase channel authorization have not been exercised. |

Local two-axis review identified a stalled-read timeout gap and two PDF failure-path gaps. The follow-up fix uses the existing web/native request timeout support with a 10-second deadline, aborts web reads on cleanup, sends file denials through terminal reader cleanup, and retains the previous PDF on transient replacement failure. Regression coverage now exercises the real file lifecycle and real web API wrapper rather than only mocking PrivatePdfView or the metadata API.

## Browser check and screenshots

Playwright used the actual shared reader, notification provider, styles and installed `@supabase/realtime-js` client served by local Vite. A temporary, ignored harness supplied a synthetic author textarea with Save/Revoke actions; HTTP responses and Phoenix WebSocket transport were mocked. It was not the complete author editor/API/database flow. The harness implemented the installed client's array-framed Phoenix protocol; the final isolated run completed in under 15 seconds, with six recipient reads and zero page errors.

Observed: unsaved text stayed private; Save caused a WebSocket-driven refresh within the 5-second assertion window; scroll stayed at 500px; selecting text deferred replacement; Update loaded the newest authorized body; revoke removed the body. At 390 × 844 there was no document horizontal overflow. The local preview server and browser contexts were closed afterward.

- [Selection with pending update](selection-update.png): synthetic text remains selected and the Update action is visible.
- [Access revoked](revoked.png): the note body is absent and the explicit no-access message remains.

## Limits and operational handoff

No disposable PostgreSQL test URL was configured, so the 124 database integration tests were skipped. Existing RLS/read authorization and `no-store` endpoints are reused; their deployed behavior was not re-proved with a real database in this task. No live Supabase or installed Electron end-to-end check was run. Browser transport mocking does not establish server channel authorization or production delivery.

Reuse the existing Notification Realtime configuration. Without it, saved-content updates and access changes are detected by the visible reader's 15-second authorized reconciliation, plus focus/online/visibility checks. Hidden tabs, offline operation and server outage can delay detection. A transient failure shows a stale-content warning; 401/403/404 clears content. PDF replacements wait for Update to preserve the reader's page/selection. There is no schema migration, new service or new configuration to roll out.

## Follow-up: Delete draft danger button

The maintainer requested this visual fix on the same feature branch after reporting the gray confirmation button. DeleteDraftDialog now uses the existing `admin-danger-button` class instead of `secondary-button contribution-withdraw-confirm`, so the reason-dialog footer's secondary rule no longer overrides the danger color. This restores the existing DESIGN.md danger-action convention; deletion behavior, focus and confirmation copy are unchanged.

`corepack pnpm --filter @arden/ui exec vitest run tests/deleteDraft.test.tsx --maxWorkers=2`: 11 tests passed. `corepack pnpm --filter @arden/ui typecheck` passed. A browser check of the real dialog and styles with synthetic data/mocked deletion confirmed the coral background `rgb(242, 147, 138)` and dark text `rgb(16, 16, 20)` in normal/hover/retry states, visible keyboard focus, initial focus on Keep draft, disabled Deleting state with 0.45 opacity, no horizontal overflow at 390px, and zero page errors. [Screenshot](delete-draft-red.png).

Freshness for this follow-up: main remained `2b796c9a600abd13549c9d7540e880467bb9e0a2`; staging advanced to `161b476cd28fa4469acf44411660ba5e71763235` (PDF library/tooltips). Its DeleteDraftDialog copy changes and new tooltip design convention were inspected; this fix changes only the button class on the existing branch and does not pull in the unrelated staging work.

## Follow-up: reconcile PR #148 with staging

The maintainer requested merging staging `161b476cd28fa4469acf44411660ba5e71763235` into this feature branch after `cba34d113bd058b34c8f5788605c9b84fe1194c0`. Main was re-fetched and remained `2b796c9a600abd13549c9d7540e880467bb9e0a2`. Two textual conflicts were resolved: app.ts retains uploaded-PDF route registration alongside the live-update lifecycle and share callbacks; DeleteDraftDialog retains staging's revised copy/Refresh drafts action alongside the danger button. No accepted product requirement was replaced. Staging's schema/dependency changes are inherited from that base, not new changes in this PR's diff.

Route tests now cover private, company and uploaded-PDF scopes for grant/revoke-one/revoke-all: correct store scope, post-commit hints, and no hint for unchanged or denied grants/revokes. Source reconciliation review inspected both conflict resolutions and the automatically merged share routes/API wrappers against staging. Earlier two-axis feature reviews do not establish hosted review coverage of this new merge revision.

Fresh checks on the reconciled tree (Node 24.19.0, Corepack pnpm 11.19.0):

| Command | Observed result |
| --- | --- |
| `corepack pnpm install --frozen-lockfile --config.confirmModulesPurge=false --reporter=append-only` | Passed with CI=true; lockfile unchanged from staging. |
| `corepack pnpm -r typecheck` | Passed domain, API, UI including tests, web and desktop. |
| `corepack pnpm -r build` | Passed domain/API, web and Electron main/preload/renderer; existing bundle-size warnings remain. |
| `corepack pnpm --filter @arden/api exec vitest run src --maxWorkers=2` | 51 files / 718 tests passed; 8 files / 125 database tests skipped. |
| `corepack pnpm --filter @arden/ui exec vitest run --maxWorkers=2` | 98 files / 766 tests passed, including the reconciled delete flow and shared-reader/PDF cases. Existing jsdom canvas/scroll/navigation warnings remain. |
| `corepack pnpm --filter @arden/domain --filter @arden/desktop test` | Domain 55 and desktop 50 tests passed. |
| `corepack pnpm test:remote` | 16 tests passed. |

`git diff --check` and `git diff --cached --check` passed; no unmerged paths or conflict markers remain in the resolved files.

No disposable PostgreSQL URL, live Supabase, installed Electron or new browser interaction run was used for this merge follow-up; the earlier synthetic browser evidence remains historical. The branch reconciliation does not merge PR #148 into staging or deploy it.

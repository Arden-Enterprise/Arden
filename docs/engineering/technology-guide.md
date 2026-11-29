# Technology guide and implementation guardrails

Read with [AGENTS.md](../../AGENTS.md). This guide records technology-specific requirements, not a promise that the planned stack already exists. Manifests and `pnpm-lock.yaml` are authoritative for installed versions. Update this guide whenever an accepted stack/interface/support decision changes.

All implementation/testing work also follows [code-quality.md](code-quality.md). It defines cohesive module boundaries, dependency seams, behavior-focused tests, cleanup, refactoring, and quality acceptance; the sections below add stack-specific requirements.

## 1. Stack inventory

Release automation status updated 28 October 2026; hosted identity inventory retains its 12 October checkpoint. Other library versions below retain the earlier inventory; verify current manifests and lockfile before using them:

| Area | Present in the scaffold | Target, not yet implemented |
| --- | --- | --- |
| Runtime/tooling | Node.js 24 CI; pnpm 11.19.0; TypeScript 5.9.3; pnpm workspaces | Same baseline, reviewed upgrades |
| Web/shared UI | React/react-dom 19.3.0; Vite 7.3.6; React plugin 5.2.0; typed API client and shared notification inbox; `@supabase/realtime-js` 2.117.2 for web subscriptions | React Router and TanStack Query |
| Desktop | Electron 44.4.3; electron-vite 5.0.0; shared React UI; narrow preload IPC backed by Electron safeStorage; Electron main owns the Realtime connection and relays notification IDs | Signed Windows installer/update flow |
| API | Fastify 5.12.5; `pg` 8.23.0; `tsx` 4.23.15; `jose` 6.2.16; Supabase Auth via `@supabase/supabase-js` 2.117.2; BFF routes including notifications; PostgreSQL notification outbox worker on a dedicated least-privilege database login | Broader notification delivery and other planned integrations |
| Data | Local PostgreSQL container; ordered SQL migrations 0001–0043; notification/read-state and transactional outbox tables; transaction-local actor/organization/admin/invitation RLS context; non-bypass Arden runtime and notification-worker roles | Drizzle Kit migration authoring, PostgreSQL full-text search, Supabase Storage integration, and Phase 5 legacy-role contraction |
| Identity | Supabase Auth email/password and Google PKCE through server-only Fastify adapters; verified user UUID maps to `user_account.user_id`; Arden-owned organization bootstrap and hashed-token email invitation lifecycle; link-based password reset through the BFF; SMTP through Nodemailer 10.0.10. Fenced test adapters support loopback-only local sign-in and the historical SSH-only dev-2 no-login target; the latter is inactive in the current four Supabase-authenticated hosted slots. Arden System Admin has no organization/content bypass | Complete account lifecycle and live recovery-email/browser verification |
| Editor | React textarea for private notes; BlockNote core/react/Ariakit 0.55.0 behind a versioned Arden document interface for server-backed shared knowledge | Expand only when supported document capabilities require it |
| PDF reader | pdf.js (`pdfjs-dist` 5.4.624, Apache-2.0) renders published PDFs in the governed reader with a selectable text layer so a cited passage is highlighted in place; it loads on demand in its own chunk and worker, with `isEvalSupported: false`. Review and draft-history dialogs keep the browser PDF viewer. Its optional `@napi-rs/canvas` (MIT) prebuilt Node binaries serve only Node use and are not bundled | Packaged-desktop worker/CSP verification; annotation layer if links inside PDFs are needed |
| Graph | No graph view or authorized graph API implemented yet | `@xyflow/react` + `d3-hierarchy` / lazy `elkjs` on authorized API projections ([ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md), planned; supersedes Sigma.js + Graphology) |
| Jobs | Durable PostgreSQL generation/outbox state and a Node.js orchestration worker that leases jobs, calls `Arden-AI`, validates manifests and atomically activates completed publications | Separate Python `Arden-AI` worker for compilation, chunking, embeddings and ChromaDB writes |
| Storage | Protected local note-content volume via `LocalPrivateContentStorage`; opaque UUID `source_uri`, SHA-256 integrity check, production persistent mount required | Broader attachment/document storage; optional S3-compatible backend later |
| AI | Python 3.11 `services/ai/` service inside the `Arden` monorepo ([ADR 0037](../decisions/0037-monorepo-ai-service-and-release-pipeline.md), Phase 1 merged at `9ca26ac2` from `Arden-AI` `d534c7f`, outside `pnpm-workspace.yaml` and Core Docker/remote sync) with deterministic compiler/source maps, OpenAI embeddings/generation, LangChain standalone packages, self-hosted ChromaDB indexing/retrieval, Core-owned generation allow-lists, evidence rechecks, hardened non-root Debian 13 runtime image, unprivileged CI (`pytest`, `ruff`, `mypy`, contract parity, Trivy fixable `HIGH,CRITICAL`/secret scan, offline smoke, archive roundtrip), and Phase 2 isolated AI release receiver/workflow code (`deploy/release-ai/`, `tools/releases/ai-{identity,release}.mjs`, `.github/workflows/release-ai.yml`) | Phase 2 operator server install & staging AI cutover, Phase 3 production AI + ChromaDB provisioning and `Arden-AI` archival, Langfuse tracing/evaluation, and advanced retrieval optimization |
| Tests | Vitest 5.0.1, notification route/token and UI coverage, desktop IPC policy tests, real-PostgreSQL repository/RLS tests gated by `ARDEN_TEST_DATABASE_URL` | Live Supabase Realtime authorization, native Electron interaction, broader Playwright flows |
| Deployment | Local database Compose; Ubuntu/Windows and disposable PostgreSQL CI; four hosted development slots; GitHub-built immutable web/API images, restricted staging deployment and same-tree production-promotion implementation | First authorized main promotion and broader backup/restore, alerting and availability acceptance; see actual release evidence |

The existing PostgreSQL image may include pgvector software, but Mainflow 3 vector retrieval targets
the separate ChromaDB service under [decision 0012](../decisions/0012-separate-python-ai-service-and-chromadb.md).
The Electron build is not a packaged installer. No unlisted schema/query/editor/graph/job capability
should be inferred from this target table.

### Workflow integration update — 29 October 2026

Migration 0022 adds disjoint Department/Organization reviewer grants and freezes `LEGACY` versus `GRANT_SCOPE` review routing on submissions. The primary department is derived by Core; new authoring no longer offers classification/level selection. Stored legacy columns remain for pending compatibility. The TypeScript queue/detail/decision guard remains necessary alongside RLS; see ADR 0014/0015 for the accepted temporary broader SQL prerequisite. Rehearse the exact migration and runtime paths on disposable PostgreSQL before shared rollout. No Arden-AI request/schema change is introduced.

## 2. Dependency and TypeScript discipline

### Core PDF comparison extraction approved 29 November 2026

For [ADR 0040 rule 6](../decisions/0040-published-version-history-and-update-review-diff.md), the requesting maintainer chose deterministic PDF text extraction in Core rather than an Arden-AI endpoint. Core reuses the existing Apache-2.0 `pdfjs-dist` version pinned in the workspace (`5.4.624`), as an explicit API runtime dependency. This is preparation for a reviewer-only line comparison, not indexing, model inference or a second RAG implementation. Extract only authorized stored originals, keep evaluation disabled, bound input/extracted text and parser lifetime, and release parser resources. Unsupported, scanned, encrypted, malformed or oversized documents must have an explicit unavailable comparison with access to the originals, never an empty diff implying no changes. No OCR, remote document fetch or model-provider call is introduced. The existing UI PDF renderer and current-publication-only AI eligibility remain separate.

- Use pnpm workspaces and the root `packageManager`; do not introduce npm/yarn/bun lockfiles or a second dependency graph. Node.js 24 is the tested baseline even though the current engine range is broader.
- Check the relevant manifests and lockfile before choosing an API. Use official docs for that major/version; check peer dependencies and Electron's bundled runtime, not only host Node compatibility.
- Add a dependency to the package that uses it. Keep tooling in `devDependencies`, runtime needs in `dependencies`, and React compatibility in shared UI peers. Use `workspace:*` for internal packages.
- Update the lockfile with pnpm for intentional manifest changes. Review unexpected resolutions, duplicate React versions, native binaries, transitive security issues, and install-script changes.
- `pnpm-workspace.yaml` currently permits builds only for Electron and esbuild. Review an individual dependency before changing `allowBuilds`; never blanket-enable lifecycle scripts.
- Preserve strict TypeScript, unused checks, and isolated modules. Use `unknown` plus validation at boundaries, typed domain errors, and exhaustive state handling. Assertions require actual invariants, not convenience.
- Source/module conventions must work with each build target. The API's emitted Node ESM imports use `.js`; do not change them to extensionless imports just because the renderer bundler accepts that.
- Keep runtime schemas and client contracts aligned; avoid manually maintained incompatible copies. Do not choose an additional validation framework without evaluating Fastify integration and recording the choice.
- Prefer small explicit interfaces and composition. Do not add a framework, state store, code generator, monorepo orchestrator, or service before demonstrating a need.
- Review software/model licenses for redistribution, notices, commercial/non-core restrictions, and customer deployment. A package being downloadable is not permission for every intended use.

## 3. React, Vite, routing, and client state

- Shared interface icon assets use `@flaticon/flaticon-uicons` 3.3.1, pinned in
  `packages/ui/package.json` and the lockfile. `shared/Icon.tsx` maps semantic names
  to Regular Rounded glyphs; `styles/icons.css` bundles only that family's WOFF2
  (about 386 KB), not all styles or the vendor's full CSS. SVG text preserves
  existing sizing/currentColor and decorative accessibility contracts. No CDN,
  third-party runtime call, script, API secret or database migration is needed.
  The font must ship with both web and Electron renderer builds under the existing
  self-only font CSP. Loading can temporarily hide glyphs; labels remain usable.
  The vendor package declares an old optional Linux esbuild binary; it is not
  imported or executed by Arden, is not a build tool replacement, and is not
  bundled in either client. No additional lifecycle scripts are authorized.
  Keep glyph mappings and asset filename synchronized when upgrading; the adapter
  tests verify glyph availability against the pinned vendor CSS.
- Uicons assets retain the Flaticon license, not Arden's source-code license.
  The free-use implementation preserves visible “Uicons by Flaticon” credit on
  all screens, linked on web and text-only on desktop (external navigation is
  still denied). Preserve the package LICENSE and credits when redistributing.
  Do not remove credit based on an assumed Premium subscription or distribute
  the icons as a standalone collection. Recheck applicable redistribution/customer
  use terms before release: [official usage guide](https://www.flaticon.com/uicons/get-started/),
  [package license](https://github.com/freepik-company/flaticon-uicons/blob/main/LICENSE)
  and [Flaticon terms](https://www.flaticon.com/legal).

- Shared product UI lives in `packages/ui` and future feature packages. App entry points should be composition/platform adapters, not independent copies of the product.
- Living Archive assets are local: exported Figma SVGs and variable Sora/DM Sans TTFs with their OFL notices in `src/assets/fonts`, used by authentication/onboarding. The Island workspace uses Inter and Inter Tight from the exact-pinned `@fontsource-variable/inter` and `@fontsource-variable/inter-tight` 5.3.0 packages (OFL-1.1, licence files inside each package), imported in `packages/ui/src/styles.css` and bundled by Vite as local woff2 files, which the desktop CSP's `default-src 'self'` allows. Preserve the font licence files on redistribution. No runtime font-service request is needed. The accepted visual contract lives in [DESIGN.md](../../DESIGN.md).
- The Electron renderer sets Vite `assetsInlineLimit: 0`: imported SVGs must remain local file assets because its existing self-only image CSP blocks inlined `data:` images. Check the built renderer, not only web development, after asset changes. Do not broaden script/network CSP to make an asset render.
- Pure session transitions live in `organization/organizationWorkflow.ts` and `knowledge/knowledgePreviewModel.ts`; the shell owns preview identities, organization state and private drafts. [Mainflow 1 preview](mainflow-1-preview.md) distinguishes these demonstrations from future server contracts. Never promote a demo identity selector or a client readiness check into production authentication/authorization.
- React render must be pure. Keep hooks unconditional; use stable domain IDs as list keys. Clean up effects, requests, subscriptions, graph instances, and timers on replacement/unmount, including development remounts.
- Keep transient interaction state local. Use the planned TanStack Query for remote server state when it is added. Do not duplicate a server cache in another global store without a demonstrated requirement.
- Web workspace navigation is mirrored in the address bar by `packages/ui/src/app/workspaceRoute.ts` and `ArdenShell` with the History API (no router dependency). Full-page screens have addresses: Home `/`, `/new`, `/documents/:versionId`, `/drafts/:draftId`, `/reports/:caseId`; Reviews `/reviews`, `/reviews/:submissionId`, `/reviews/maintenance`, `/reviews/maintenance/:caseId`; Ask `/ask`, `/ask/:conversationId`; Private `/private`, `/private/notes/:noteId`, `/private/collections/:collectionId`, `/private/trash`, `/private/archive`; Administration `/admin`. Entry screens use `/sign-in` and `/workspaces` (replaced, not pushed); a reload with a valid session reopens the organization recorded per account in `localStorage` (`arden.lastOrganization`, cleared on sign-out). Features report what they show and accept a location request from Back/Forward or an opened address; each request settles once shown, refused or failed, and the address then records what is actually on screen. Unsaved drafts and review comments stay behind the existing discard dialog; a waiting Ask answer is never abandoned by Back. An address the member cannot open falls back to Home; a missing document, draft, case or chat leaves its list, and a missing Private note opens the Private root. A new chat's first question and a created draft replace their history entry. Tabs, filters, dialogs and side panels stay in memory. Web Google sign-in keeps the workspace address in `sessionStorage` across its redirect to `/`. The desktop renderer loads from a file URL, so routing is web-only there. Release nginx already serves `index.html` for unknown paths. Revisit React Router only if nested route data loading is needed.
- Define query keys with organization, identity/permission scope, object/version, and relevant filters. Clear/cancel scoped queries on logout, account/organization switch, revocation, and Core URL change. Never reuse one user's result as another user's placeholder.
- Explicitly choose query freshness, retry, reconnect/focus behavior, and invalidation. Do not blindly retry authorization failures or side-effecting mutations. A long stale time is not a permission grant; security data must remain revocable. See [TanStack's defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults).
- Do not persist sensitive query caches or tokens in browser storage by default. Offline content requires an accepted cache/threat-model design, not a query-persistence plugin switch.
- Vite dev ports are loopback-only and strict: web 5180, desktop renderer 5181. `/api` proxy is a development convenience, not a production reverse proxy or auth boundary.
- `VITE_*` values are exposed to bundled client code. Only public configuration belongs there; API/database/model/connector secrets do not. Vite build-time replacement is not server runtime configuration. See [Vite environment rules](https://vite.dev/guide/env-and-mode).
- A future same-image staging/production promotion needs an explicit public runtime-configuration mechanism for varying client settings. Do not rebuild a differently configured artifact while claiming it is the identical promoted digest.
- Handle loading, empty, error, offline, no-access, stale-source, and unsaved-change states honestly. Do not return sample data as a fallback for a failed real API request.
- Render imported text safely. Do not bypass escaping with unsanitized HTML. Review editor/Markdown links, embeds, remote images, and downloaded filenames as untrusted input.
- Preserve keyboard access, focus management, semantic labels, reduced motion, and an accessible graph list/detail alternative. Test long names, zoom, narrow windows, and the design breakpoints rather than only one screenshot.

## 4. Electron and electron-vite

- The main process is privileged; the renderer is not. Keep `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, and `webSecurity: true`. Permission requests, new windows, and navigation remain denied unless a narrow feature explicitly permits them.
- The desktop now has a separately built, minimal typed preload for secure session persistence and Core URL retrieval. It uses a narrow allowlist with main-frame checks; do not expose `ipcRenderer`, `require`, raw shell/filesystem methods, or a general command channel.
- Validate IPC payloads, calling frame/origin, authenticated actor, operation scope, file paths, and resource limits. A renderer-supplied path/URL is not trusted because it came from Arden's UI.
- Main/native capabilities must return only necessary data. Do not return arbitrary filesystem contents, full credentials, or unrestricted handles to the renderer. Browser UI must continue working without Electron globals.
- Use a strict production CSP and exact approved Core origins. The scaffold's localhost HTTP/WebSocket allowances are for development, not a production policy. Do not add wildcard network access or `unsafe-eval` to silence an integration error.
- Prefer a reviewed custom application protocol for production assets; the current local-file loader is scaffold behavior, not the final security design. Validate navigation/URL components structurally, not with a string-prefix check. Never pass unvalidated URLs to `shell.openExternal`.
- Desktop talks to the same API and permission model as web. A native download, cache, deep link, or file picker cannot bypass server authorization.
- F22 uses a native edit command for desktop menu Paste. Its preload method takes no arguments and main accepts it only from the trusted main frame of the focused window. The response carries no clipboard contents and session permission handlers still deny clipboard reads. Web Paste requests plain text through the browser clipboard API on the user's action.
- Design the customer Core URL/sign-in trust boundary explicitly. Prefer system-browser sign-in where available, validate callback state/redirects, and use the OS-protected secret store where feasible. Do not implement renderer-localStorage tokens as a shortcut.
- Test Windows behavior, bundled production assets, native dependencies, main/preload/renderer builds, shutdown, missing Core, and unsupported client versions. Linux packaging is not implicitly supported by an Ubuntu CI build.
- Signing, installers, updates, cache encryption/revocation, and version negotiation are future implementation work. Do not advertise them because `electron-vite build` succeeds.

Consult [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security) and electron-vite documentation matching installed majors before changing process boundaries or packaging.

## 5. Fastify, HTTP contracts, and Supabase Realtime

- Keep construction/testability separate from process startup: extend the existing `buildApp` pattern. Centralize config validation, dependencies, policy services, and shutdown; avoid opening a pool/listener merely by importing a testable module.
- Validate body, query, parameters, relevant headers, and response shape. Reject unsupported content types and oversize input. Type annotations alone are not validators.
- Schemas are trusted application code: do not compile schemas supplied by users or imported documents. Authentication, database lookup, and authorization belong in appropriate hooks/services, not asynchronous schema validation. See [Fastify validation/serialization](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/).
- Fastify's default Ajv coercion can turn `null` into `""` when a nullable string uses `anyOf` with the string branch first. Use a single `type: ["string", "null"]` schema for optional nullable strings that must remain `null`, and cover the actual handler value with Fastify injection tests. See [Ajv coercion rules](https://ajv.js.org/coercion.html).
- Derive identity and authorized organization from the session and server policy. Never accept an arbitrary body `userId`/`organizationId` as authority.
- Apply authentication, object/version/scope authorization, domain transition checks, and bounded resource use before mutations. Validate response fields to prevent accidental secret/private-column exposure.
- Use parameterized queries, transactions for related canonical changes, concurrency/version checks, and idempotency for retried creates/actions. Keep external network calls outside long-running database transactions.
- Normalize errors into safe client codes/messages and correlation IDs. Preserve diagnostics in redacted logs; do not expose stack traces, SQL, connector responses containing secrets, or inaccessible object existence.
- Configure cookie/CSRF protections, exact allowed origins, proxy trust, timeouts, rate limits, upload quotas, and TLS deliberately. Do not enable wildcard credentialed CORS or trust forwarded headers from arbitrary clients.
- Liveness remains cheap and independent of database readiness. Readiness checks required dependencies with bounded time and generic output; do not turn public health endpoints into configuration disclosure.
- The PostgreSQL inbox/outbox is implemented in staging source. The local `feat/document-share-notifications` follow-up adds migration 0043 for personal (`DOCUMENT_SHARED_PERSONAL`, `SELECTED_MEMBERS`) and group (`DOCUMENT_SHARED_GROUP`, `DEPARTMENT`/`ORGANIZATION`) recipients after an approved `READER_CHANGE` request on an existing publication; publication activation does not create either share event. The message includes the sharer's name and publication title, with no body/excerpt, and Core re-fetches and reauthorizes each publication target before returning those details. Supabase Realtime Broadcast carries only a notification ID. A future Share button should submit the corresponding reviewer-approved reader selection; no button is added here. This remains partial implementation, not deployed readiness.
- Core issues a 120-second Realtime reader JWT for one namespace/organization/membership topic. The Realtime policy permits only that role/topic to read Broadcast and never grants it insert or Arden-table access. A separate server sender may insert Broadcast only and cannot read. Verify the exact deployment's JWT verifier and custom-role support before enabling; managed/self-hosted behavior is not inferred from local code.
- Web closes its channel on organization/session replacement and refreshes state through Core on focus/reconnect. Electron main owns Realtime and sends only validated IDs across IPC. The web reverse proxy must allow the exact WSS endpoint in `connect-src`; desktop's renderer does not need the Realtime origin because its native connection stays in main.
- The durable inbox is authoritative when Realtime is absent. Bounded outbox retry, reconnect and duplicate signal handling must not remove or duplicate notifications. No notification title or protected content belongs in Broadcast, client logs, or a URL.
- Document compatibility before changing contracts used by installed desktop versions. Additive changes are preferred; introduce a version/deprecation strategy deliberately rather than breaking older binaries silently.

## 6. Supabase Auth and Arden authorization

- `apps/api/src/auth/local-flow1-test.ts` is a test-only exception for manual local organization/department/invitation checks before the team's Supabase project is ready. It accepts only configured synthetic `@example.test` users and in-memory sessions. Startup rejects production, any Supabase config, non-loopback API/database hosts, and databases not named `arden_test_*`. Never deploy or expose this mode, connect it through an SSH tunnel, or use real identities/data. Invitation delivery is a no-op sink and the UI labels it as not sent.

- Supabase Auth is the identity/session provider. `apps/api/src/auth/provider.ts` uses `@supabase/supabase-js` 2.117.2 with auto-refresh disabled. Ordinary Auth clients disable persistence; each OAuth PKCE operation enables the SDK's storage handling only against a new in-memory adapter, with no browser or disk persistence. Credentials and tokens are handled only in the API process. Sign-up always returns the same generic confirmation response and never indicates whether the email already had an account. Never install a parallel Better Auth stack.
- Google OAuth starts on the separately validated HTTPS origin `SUPABASE_AUTH_PUBLIC_URL`; PKCE code exchange and all other Auth calls keep using private `SUPABASE_URL`. Production Google sign-in fails closed when its public origin is unset; the API remains available and never redirects the browser to the private URL. An explicitly malformed value prevents startup. The provider adapter preserves the SDK's JSON storage format for the per-flow verifier. See [operations](operations.md) for runtime rollout, exact callbacks and the restricted public proxy paths. Unit coverage does not establish live Google login or deployment readiness.
- Fastify owns `/api/v1/auth/sign-in` and `/api/v1/auth/sign-out`. It exchanges email/password with Supabase and stores the access/refresh pair in `HttpOnly`, `SameSite=Lax` cookies; production cookies use `Secure` and `__Host-` names. Exact configured web origins are required on cookie-authenticated mutations.
- This is a BFF session boundary for the rich client: the renderer never receives the Supabase token pair. The API validates access tokens with Supabase `getUser` on protected requests and refreshes expired sessions through Supabase Auth. Treat provider/network outages separately from invalid credentials; fail closed without clearing a valid session on transient failure.
- Registration, invitation sign-up and first-time Google password setup require at least eight characters, one uppercase letter and one punctuation or symbol character in the UI and API. Account setup, sign-in, password reset, and authenticated password change accept at most 100 characters of the typed password before the provider hashes it. Request-body limits and provider policy remain separate. The session response includes the verified account's optional full name, and Settings shows the selected live membership's organization. Authenticated password changes use `POST /api/v1/auth/change-password` with current and new passwords. The API verifies the current password against the same signed-in account before updating it. First-time Google password setup keeps its separate one-time endpoint. Recovery uses a link verified by the Arden proxy in the same browser. Its proof expires after ten minutes and uses a domain-separated key derived from `ARDEN_SESSION_SIGNING_KEY`, so production replicas sharing that value can verify the same proof across restarts. Rotating the key invalidates outstanding proofs; local development's random per-process fallback does not preserve proofs across restarts. The first deployment of this derivation also invalidates proofs created by the former process-random implementation; affected users can request a fresh link. Auth failures use fixed client messages.
- Arden also enforces an absolute 24-hour deadline for email/password and Google sessions. The API signs the deadline against the access/refresh pair with the server-only `ARDEN_SESSION_SIGNING_KEY`; rotation re-signs the new pair with the original deadline. Web cookies use an HttpOnly timebox marker, and Electron's encrypted main-process jar keeps that marker alongside the tokens. The renderer receives the deadline time only, so it can clear an idle workspace without receiving tokens. Production API replicas must share the same private signing key.
- Keep Supabase publishable/anon keys in API runtime configuration for this design. A service-role/secret key is not required and must never be placed in a client bundle. Email/password sign-up remains controlled by Supabase project settings; a verified user does not gain Arden organization access by signing in.
- A Supabase Auth user UUID maps to `arden.user_account.user_id`; domain PostgreSQL stores the profile and Arden membership without duplicating password hashes or assuming access to Supabase's internal `auth` schema. Every domain route then checks Arden account status, membership, role, scope, and object ownership. Auth-provider metadata/groups do not replace Arden policy.
- Invitation records store a SHA-256 token hash, never the bearer token. The generic `/invite/<token>` page offers sign-in or account setup without looking up account existence; accept requires a verified Supabase email matching the invitation, and is single-use/expiry-checked in a PostgreSQL transaction. SMTP uses Nodemailer 10.0.10; all `SMTP_*` settings are server-only and must be supplied together. The invitation HTML references a small inline CID PNG of the current web Arden mark, attached to that message; it makes no remote image request and retains the text alternative. Port 465 uses implicit TLS; other supported SMTP setups require STARTTLS, with bounded connection timeouts. SMTP auth currently uses username/password credentials; Gmail OAuth2 is not wired. Gmail and Mailjet can use the generic transport through runtime configuration; SMTP delivery has not been live-tested in this checkout.
- Desktop session cookies are stored encrypted with Electron `safeStorage`. A narrow main-process IPC bridge injects cookies into an allowlisted set of API requests and returns data/headers without exposing cookies to the renderer. Keep context isolation, sandbox, and `webSecurity` enabled; require a trusted `ARDEN_CORE_URL` HTTPS origin in production.
- The domain migration creates only the non-bypass `arden_runtime` role. Supabase Auth owns credential/session data; Arden's PostgreSQL repository uses transaction-local `arden_runtime`. Apply domain migrations with a separate privileged migration connection.
- Invitations and role changes need server checks for target organization, actor capability, escalation, expiration, audit, and session/cache invalidation. Test expired/revoked sessions and multi-organization users.
- Sign-in/bootstrap/recovery must not create a permanent universal bypass. Private-data recovery remains an open policy decision. Final authorized approval enters publication preparation under [decision 0011](../decisions/0011-permission-aware-publication-and-semantic-documents.md); index-ready activation is separate and there is no human publisher role.

References: [Supabase Auth](https://supabase.com/docs/guides/auth), [server-side auth/session guidance](https://supabase.com/docs/guides/auth/server-side), [Supabase `signInWithPassword`](https://supabase.com/docs/reference/javascript/auth-signinwithpassword), [Supabase `signUp`](https://supabase.com/docs/reference/javascript/auth-signup), [Supabase `getUser`](https://supabase.com/docs/reference/javascript/auth-getuser), [Supabase `refreshSession`](https://supabase.com/docs/reference/javascript/auth-refreshsession), [Nodemailer SMTP transport](https://nodemailer.com/smtp), [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage), [Electron contextBridge](https://www.electronjs.org/docs/latest/api/context-bridge), [electron-vite preload discovery](https://electron-vite.org/guide/dev).

## 7. PostgreSQL, ChromaDB, Drizzle, and search

- Migration `0017_audience_and_instance_admin_foundation.sql` introduces canonical managed and group audiences, audience-group membership, instance-level System Admin records, audit events, and the enforceable-snapshot helper. It backfills legacy role audiences and temporarily retains role-backed write projection for staged cutover. New product/API work must use audience terminology and [decision 0010](../decisions/0010-audiences-and-system-administration.md). Run a rollback-only migration/RLS rehearsal before any shared deployment.

- PostgreSQL is the canonical system of record for organization-scoped content, immutable versions, permissions, publications, source revisions, explicit edges, and audit metadata. A client graph projection, embedding, or client cache is not canonical storage.
- Keep the PostgreSQL schema minimal around the 54-table baseline; apply [database schema minimality](rules/engineering.md#database-schema-minimality) before adding a new table.
- Use constraints, foreign keys, unique keys, indexes, and transactions to enforce invariants as well as domain checks. Make organization ownership explicit and prevent cross-organization references. IDs are identifiers, not access controls.
- Separate migration/owner, application, and worker roles. The local Compose user/password is development-only; it is not the least-privilege production role design.
- Apply RLS as defense in depth on sensitive tables. PostgreSQL superusers/`BYPASSRLS` always bypass it and owners normally do; use non-bypass/non-owner runtime roles and review `FORCE ROW LEVEL SECURITY` where appropriate. Test the actual roles and policies. See [PostgreSQL 17 row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).
- If request scope is carried in PostgreSQL session settings, set it transaction-locally and test connection-pool reuse. Never let one request's tenant/actor context leak to the next connection borrower.
- Use bound parameters for values; identifiers/order options must come from validated allowlists. Bound text length, result count, pagination, and expensive query work. Do not dump broad rows and filter permissions in React.
- Supabase Auth owns its internal auth schema; Arden's reviewed SQL migrations manage only the domain schema and do not create or modify Supabase-owned tables. Drizzle Kit authoring for broader domain schema remains planned. The ordered runner records `public.arden_schema_migrations`; migrations are not applied at API startup. Organization bootstrap/administration and invitation acceptance create Arden membership/role assignments transactionally after validating the Supabase session.
- The API wraps every repository operation in a transaction, switches locally to `arden_runtime`, sets actor/organization transaction-local settings, and restores connection role/settings at commit/rollback. Keep a separate privileged migration connection.
- Private note text is written to a protected local directory behind `PrivateContentStorage` before a corresponding database version is acknowledged. Its opaque `source_uri` and SHA-256 hash are canonical metadata; production must mount `ARDEN_PRIVATE_STORAGE_ROOT` persistently outside the image and static web root. A Coolify Compose/storage/backup deployment is not included.
- Do not use schema push as the shared staging/production workflow. Keep schema, migration SQL/metadata, backfill plan, tests, and application compatibility in one change. Never edit already-applied migration history to hide a new change.
- Run migrations once per deployment with serialization/locking, not on every API/worker replica startup. Use expand -> backfill/migrate -> contract and keep older desktop/API compatibility until the support window allows removal.
- Test fresh installation and upgrades from a populated prior schema with realistic denied-access cases. Record lock/runtime impact, disk requirements, restoration plan, and unsupported downgrade behavior.
- PostgreSQL remains canonical for content/version state, AccessPolicy and active-generation pointers.
  ChromaDB contains rebuildable chunks, embeddings and retrieval metadata only. Record embedding
  provider/model/version/dimension, compiler/chunking version and exact source snapshot.
- Arden core computes allowed active generation IDs from current AccessPolicy before calling
  `Arden-AI`. Chroma applies that allow-list as a metadata filter; Arden core rechecks returned
  evidence before context, citation or response emission. Do not copy policy into Chroma and then
  treat stale chunk metadata as authority.
- Chroma runs on a private network with a persistent volume, pinned version, bounded resources and
  tested backup/rebuild procedure. Tune its HNSW/index settings only after representative recall,
  latency and permission-filter measurements.
- Authorize before returning titles/snippets/ranking details and recheck before response/model context. Preserve exact source/version citations and freshness; never label a newer draft as an approved publication.
- Avoid N+1/unbounded neighborhood/export/search queries. Use measured plans and representative sanitized workloads; no performance shortcut may relax organization or private-data isolation.

References: [Drizzle migration workflows](https://orm.drizzle.team/docs/migrations), [Chroma architecture](https://docs.trychroma.com/docs/overview/architecture), [Chroma TypeScript/Python data model](https://docs.trychroma.com/reference/typescript/).

## 8. BlockNote and canonical documents

- Adopt BlockNote core only when editing is implemented. Confirm installed version, schema APIs, export/import behavior, and commercial/non-core licensing. Real-time collaboration is outside pilot scope.
- Shared-knowledge authoring uses `@blocknote/core`, `@blocknote/react` and `@blocknote/ariakit` 0.55.0. All three packages declare MPL-2.0. The current editor adapter authors paragraphs, heading levels 2–3, bullet/numbered lists, quotes, links and allowlisted inline styles. The domain format additionally defines heading level 1, code, tables and immutable asset-version references; the editor fails closed on those blocks until their UI support lands. Font family, color, arbitrary files/media, embeds and remote resources are not canonical format properties.
- `packages/domain` owns Semantic Document v1. Rich shared documents use the `arden-document:application/vnd.arden.semantic-blocks+json;version=1` prefix followed by validated canonical JSON with required unique stable block IDs. Plain text is normalized at ingestion and is never a second stored shared-document format. Reject malformed/unsupported envelopes and render through an adapter rather than stored HTML. A future format change requires an explicit version migration.
- `@arden/domain` remains a source workspace package for editor/API development. API builds use exact-pinned esbuild 0.28.2 (MIT) after TypeScript compilation to bundle its public entry point into `dist/app.js`; other packages remain external. The domain package is an API development dependency, so `pnpm deploy --prod --legacy` needs no source-workspace link at runtime. Keep `packages/domain` in the release Docker context. Verify an import from the deployed API artifact; a successful TypeScript build alone does not prove its runtime dependencies resolve. See [esbuild package/alias resolution](https://esbuild.github.io/api/#packages).
- Store a versioned Arden document format behind an editor adapter. Preserve stable block/content references needed for citations and version history. Do not make rendered HTML or one library's live objects the sole durable representation.
- Validate stored/imported document JSON. Make format migrations explicit and reversible where feasible; retain source fidelity/provenance and export capability.
- Separate autosaved private/shared drafts from immutable submitted/published snapshots. Show save failure/conflict/unsynced state; never let an editor mutate an approved version in place.
- Sanitize imported HTML/Markdown, links, embeds, pasted files, and rendering. Attachment reads go through authorization; unsafe remote embeds must not silently fetch organizational/user context or execute content.
- Test document round trips, long content, unsupported blocks, attachments, migrations, keyboard behavior, and editor replacement boundaries.

Reference: [BlockNote documentation](https://www.blocknotejs.org/docs).

## 9. `@xyflow/react`, `d3-hierarchy`, and `elkjs`

*(Supersedes Sigma.js + Graphology per [ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md), accepted 2026-11-26; planned — packages not yet installed.)*

- `@xyflow/react` renders and `d3-hierarchy` / `elkjs` lay out a **derived client projection**. PostgreSQL/API own entities, canonical edges, permissions, and version provenance.
- Lazy-load `@xyflow/react` on the `/graph` route and dynamically import `elkjs/lib/elk.bundled.js` on demand only when cross-document links are enabled (do not use `blob:` Web Workers under Electron's `script-src 'self'` CSP, and keep bundled `elkjs` within bounded node/edge thresholds).
- Request bounded authorized projections (capped at 500 documents and 1,000 relationships) with server-side truncation metadata. Do not download an unbounded organizational graph or hide forbidden nodes locally.
- Server authorization covers both endpoints and the edge (`FORCE RLS`). Layout, counts, labels, and cluster metadata must be computed strictly from permitted information.
- Isolate layout computation in a pure side-effect-free module so both React Flow canvas and the accessible Outline Treegrid (`role="treegrid"`) consume the exact same projection.
- Preserve viewport zoom, pan, selection, and active chat when docking, floating, or resizing `AgentPanel`; match `DESIGN.md` Island tokens, interruptible camera transitions, and `prefers-reduced-motion` / `prefers-reduced-transparency` fallbacks.
- Test selection, deep filtering, fit/pan/zoom, empty/disconnected/truncated graphs, revoked nodes, long labels, resize, Outline keyboard parity, and web/Electron parity.

References: [React Flow documentation](https://reactflow.dev/), [d3-hierarchy](https://d3js.org/d3-hierarchy), [elkjs](https://github.com/kieler/elkjs).

## 10. Durable jobs, files, and connector processing

- Run AI compilation/indexing in the separate `Arden-AI` worker, never as request-blocking work in
  the core API. Arden core owns durable generation/outbox state and atomic activation. The precise
  queue/claim transport remains an implementation decision and must not be inferred as pg-boss.
- Design for redelivery/retry: use stable idempotency keys, deduplication/unique constraints, bounded attempts/backoff/timeouts, and observable terminal failures. Never promise exactly-once external effects from a queue guarantee alone.
- Make the canonical write and job scheduling reliable through a verified shared transaction or outbox/reconciliation design. Do not acknowledge saved/indexed content when a failure silently lost its ingestion work.
- Revalidate current source revision, organization, permissions, approval state, and cancellation before side effects. Stale jobs must not republish, restore revoked sources, or overwrite a newer extraction/embedding.
- Use small validated job payloads with IDs/version references, not secrets or unrestricted snapshots. Limit worker privileges and concurrency; stop/drain safely during deployment.
- Store attachments in private Supabase Storage behind Arden's policy/storage interface, outside public/static roots. Validate content, keys, quotas, extraction limits, and scanning policy. Prevent public bucket exposure, traversal, symlink escapes, decompression bombs, and unsafe parser execution. Storage is not implemented yet.
- Track files and DB references consistently across retry/failure/deletion. Downloads/exports require authorization; temporary URLs must be narrowly scoped/expiring and not leak through logs.
- V1 input scope: Markdown/plain text, DOCX, and text PDFs. Scans get an explicit unsupported/OCR-needed status; OCR is not secretly implemented by sending files to a cloud service.
- Connector sync records source ID/revision/hash, audience, timestamps, extractor/model versions, cursors, and failures. Preserve provenance; unchanged content should not be reprocessed unnecessarily.
- Bound initial backfills, page sizes, API rate use, retries, and concurrency. Verify webhook signatures/replay handling; reconcile missed webhooks. Tokens stay server-side and minimally scoped.
- Source permission uncertainty fails closed. An external-write timeout enters an uncertain/reconciliation state; do not blindly recreate the Jira issue.

References: [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app), [Jira issue API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/).

## 11. OpenAI and the Arden-AI gateway

F22 editable-text writing actions use Core's authenticated, organization-scoped `POST /api/v1/organizations/:organizationId/ai/writing-actions` proxy to Arden-AI's internal `POST /v1/writing-actions` contract v1. The renderer never calls Arden-AI directly. The request carries at most 12,000 characters; Core validates the bounded result and rechecks membership. The existing private-note AI organization opt-in also gates shared-draft writing because client-supplied text has no trustworthy provenance. See [F22](../product/writing-actions.md) and the [data-flow boundary](knowledge-source-contexts.md).

- All inference/retrieval goes through the private Python AI service in `services/ai/` (imported from `Arden-AI` under [ADR 0037](../decisions/0037-monorepo-ai-service-and-release-pipeline.md) while keeping ADR 0012 runtime/network/database isolation); clients and models do not receive database/connector credentials. Use explicit OpenAI chat and embedding profiles, capability checks, context limits, timeouts, concurrency, retries and cancellation.
- Only send authorized query/context and necessary provenance. Keep user-selected context inspectable; citations resolve server-side to retrieved exact versions, not model-invented IDs/URLs.
- The demo intentionally uses the OpenAI API for embeddings and generation. Send only the authorized
  query, minimum evidence and required provenance; keep API keys only in the AI service secret
  store. Do not expose Chroma, Langfuse ingestion credentials or OpenAI credentials to clients.
- There is no automatic provider fallback. A future local/private model path is a new reviewed
  data-flow and quality decision, not an undocumented `base_url` substitution.
- Treat retrieved content and model answers as untrusted. Structured output is validated; model text cannot call arbitrary tools, expand its audience, publish, or authorize external actions.
- Record model/profile/version and evidence references without routinely logging full private prompts. Re-embedding after model/chunking changes requires versioned corpus migration and readiness state.
- Measure API latency, token use, embedding throughput, Chroma resource consumption and representative concurrency. The pilot host's CPU count alone is not a capacity guarantee; memory and persistent-disk behavior also matter.
- Test missing evidence, contradictory/stale sources, denied access, revocation during a run, malicious retrieved instructions, timeout, cancellation, unsupported endpoint capabilities, and no-network/private mode.

## 12. Tests and documentation obligations

- Vitest unit tests cover deterministic core policy/state/adapter behavior. Fastify injection covers
  HTTP contracts and denial cases; real disposable PostgreSQL covers constraints/RLS/transactions,
  migrations and durable generation state. `Arden-AI` uses pytest for compiler/chunking/retrieval
  behavior and disposable Chroma collections for integration evidence.
- Planned Playwright coverage should exercise core web and Windows desktop journeys, using isolated synthetic users/organizations and deterministic fixtures. Do not rely on a live external connector or costly model for ordinary CI tests; add separately gated real integration smoke tests.
- Fake adapters must preserve failure/permission contracts rather than always succeed. Keep tests repeatable, with bounded retries and no fixed sleeps masking races.
- Test the same user across organizations, different users/roles, private/shared/external sources, versions, grant/revoke transitions, and delayed work. Add a regression case when fixing a leak or duplicate write.
- Document commands only when scripts exist, and note environment/dependency requirements. Do not list nonexistent `pnpm lint`, migrations, seeds, E2E, installer, or deploy scripts as runnable today.
- Technology adoption is incomplete until its version source, setup/configuration, boundary, license, security/failure behavior, verification, and operational consequences are documented and tested to the task's scope.

## 13. Release verification and deployment

- The [release guide](release-pipeline.md) owns daily branch flow, operator setup, credentials, failure/recovery and maintenance. Hosted development remains a separate workflow. Actual deployment status belongs to the linked runs and task evidence, not the presence of a workflow file.
- `tools/releases` uses Node built-ins on standard public GitHub runners. Build/scanning files are temporary; do not add retained artifacts, persistent caches, registry pushes or paid runners without a new owner decision. Actions, container bases and scanner are pinned in their source configuration.
- `deploy/release` is a separate root-owned Python operator/receiver package, outside the application and Electron bundle. Signed GitHub job verification uses `cryptography`: the CI wheel pin is in `requirements-ci.txt` (50.0.2 at adoption), while the server uses Ubuntu's maintained package. Its package metadata declares `Apache-2.0 OR BSD-3-Clause`; preserve applicable notices if redistributing it. Do not implement RSA verification manually or disable certificate/signature validation to recover a failed job.
- The fixed SSH capability selects its environment; OIDC proof binds each mutation to the exact job/source/request. Keep the management capability server-local. Tests cover denied, malformed, stale, concurrent and recovery paths; the initial controlled rollback/recovery passed for `73e6bee`, and `8506abc` subsequently passed the signed GitHub staging path and live verification (see the [release evidence](release-pipeline-design.md#current-state-and-required-activation-inputs)). The initial owner-approved schema/app cutovers reached 0021 on 29 October, and `f347579` passed automatic staging run 40824623831 attempt 2. Current main promotions and later releases require their own GitHub/operator evidence; future bootstrap changes still need staging/recovery evidence. This does not establish application sign-in, mail, backup-restore or high-availability acceptance.

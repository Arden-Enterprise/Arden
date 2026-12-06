# Development, deployment, and operations rules

Local Collection transition tooling and the separate live cutover/backup/mapping
gates are owned by [the P3B.2 runbook](collection-legacy-transition.md). Its CLI
refuses non-loopback/non-disposable targets; passing rehearsal does not authorize
staging cleanup or a physical legacy-schema drop.

Read [AGENTS.md](../../AGENTS.md), [the technology guide](technology-guide.md), and [security/data rules](security-and-data.md). This is the operational policy for the intended product. The repository includes reviewed SQL migration/local database tooling and the [branch-based app release implementation](release-pipeline.md). Its [approved design and delivery status](release-pipeline-design.md) distinguish implementation from live activation. Worker, installer and backup automation remain separate work.

### Planned organization deletion (ADR 0044)

[F02-DEL](../features/organization-deletion/SPEC.md) and its [plan](../features/organization-deletion/PLAN.md) record an accepted Root-only workflow, not an available operator command or authorization to delete data. Migration `0111` is an operator migration applied as the trusted superuser; its three new `arden` definers join the owner-repair inventory and its five `arden_system` routines stay superuser-owned. Migration `0113` (lifecycle notices) is also operator-only: it adds four `arden` definers to the owner-repair inventory (67 routines) and one superuser-owned `arden_system` summary routine. The lifecycle email worker runs only when SMTP, `ARDEN_NOTIFICATION_DATABASE_URL` (the `arden_notification_worker` login, which no longer requires Realtime settings) and `ARDEN_PUBLIC_WEB_ORIGIN` are configured; without it, scheduling stays unavailable. It delivers at least once and records `SENT` when the mail server accepts a message. Before scheduling is enabled, configure backups and replicas to expire within 6 months and deletion receipts to be removed after 6 months, prove restart-safe AI fencing and cross-store purge, and rehearse real runtime/worker execution after the full ownership handoff. Restore old backups only in isolation and reconcile a newer deletion ledger before enabling traffic or reindexing. Rollback must preserve pending/purging access gates and progress; it cannot undo erased content. Staging rehearsal, deployment and production deletion each require their own authorization. Do not substitute ad-hoc SQL, volume removal or a shortened production recovery window.

### Reader AI diagnostic retention

The Summary reliability follow-up emits operation/HTTP request IDs, stage, safe
failure code and elapsed time, never evidence, prompts, tokens or raw exceptions.
Core disables automatic request URL/IP logs via Fastify's `LogController`; the AI
image disables Uvicorn access logs. Keep container logging bounded (the app bootstrap
template uses json-file, max-size `1m`, max-file `2`). Do not restore raw request or
provider-body logging to diagnose failures. See [the owning Reader AI contract](reader-ai.md#summary-reliability-refinement--accepted-14-november-2026).

Changing that template does not reconcile an existing Coolify stack. An authorized
staging rollout must separately preserve its compose/environment, apply the bounded
logging setting to Core and the isolated AI service, and verify safe events/rotation.
Do not re-bootstrap an existing environment or change production/shared services
merely to enable logs. Logging retention remains unverified until actual rollout.

## 1. Supported baseline and current commands

- Development/CI baseline: Node.js 24, root-pinned pnpm (currently 11.19.0), and Docker with Compose. Windows is the first desktop target; Ubuntu 24.04 is the customer server target.
- Do not assume host Node and Electron's bundled Node/Chromium are interchangeable. Native dependencies must be compatible with the desktop runtime and packaged target.
- Do not upgrade a major runtime/database/package-manager version just because a newer release exists. Record the support decision, update related tooling/config/docs together, and test the upgrade path.

These commands exist now:

| Command | Actual purpose |
| --- | --- |
| `pnpm install` | Developer dependency install using the lockfile; intentional dependency changes may update it |
| `pnpm install --frozen-lockfile` | CI/reproducibility install; fails on manifest/lockfile mismatch |
| `pnpm db:up` | Start the local PostgreSQL Compose service |
| `pnpm db:down` | Stop Compose without requesting volume removal |
| `pnpm --filter @arden/api db:migrate` | Apply every pending numbered migration in order, one transaction at a time, to the configured migration database |
| `pnpm dev` | Start API and web host processes |
| `pnpm dev:api` | API hot reload with tsx |
| `pnpm dev:web` | Vite web development server |
| `pnpm dev:desktop` | electron-vite desktop development |
| `pnpm typecheck` | Run package typecheck scripts |
| `pnpm test` | Run package unit/request tests; skip real PostgreSQL unless `ARDEN_TEST_DATABASE_URL` is configured |
| `pnpm build` | Run existing package build scripts; does not produce a signed installer |
| `pnpm --filter @arden/api start` | Run built API, after build and required environment setup |
| `pnpm --filter @arden/desktop preview` | Preview a built desktop application, not a deployment/signing check |

There are no root lint, seed, worker, E2E, packaging, deploy, or backup scripts. Apply pending database migrations explicitly with `pnpm --filter @arden/api db:migrate`; they are not run automatically by API startup. Migration 0002 adds organization bootstrap, departments/default roles, role-tag permissions, and invitations.

Historical migration evidence from Kiet's earlier `arden_dev_2` setup: migration 0003 removes a scope/role-assignment recursive RLS dependency. A rollback-only bootstrap rehearsal exposed a second recursion: the role visibility policy queried `role_assignment` while a role-assignment write was checking the target role. Migration 0004 removes that dependency by deriving role visibility from the active organization, actor memberships, or global system-role status. Migrations 0003 and 0004 were rehearsed and applied to that earlier database. The rehearsal completed all organization-bootstrap statements under `arden_runtime`, then rolled back; it created no organization. Migration 0005 permits reading accepted invitations by the accepting actor, fixing the RLS violation when updating invitation status from PENDING to ACCEPTED under `arden_runtime`; it was applied there and its acceptance transaction was rehearsed under `arden_runtime`. The initial failed organization-creation requests also rolled back. This limited evidence does not verify every RLS path or a clean installation and does not identify Kiet's current database. Resolve today's target and migration inventory using [the current team layout](remote-development.md#current-team-layout) and [database readiness procedure](remote-development.md#database-and-storage-readiness-before-onboarding).

The migrations create Arden's `arden` schema, enable and force row-level security on domain tables, and create the non-login, non-superuser `arden_runtime` role. Supabase owns its Auth schema and credentials; Arden migrations must not create, alter, or grant access to Supabase-managed Auth tables. The API database login must be provisioned separately and granted membership in `arden_runtime`. Apply domain migrations with a distinct reviewed migration connection and verify the target is disposable/local before first use. The command serializes and records each application in `public.arden_schema_migrations`; never edit an applied migration. Migration 0002 deliberately fails if organizations already exist without a creator mapping; review and prepare an explicit admin backfill before applying it to a populated installation.

Supabase Auth owns passwords and email confirmation. Invitation account setup is non-enumerating; after verification, the invite link must be reopened and accepted by a matching session. Arden stores the verified Supabase UUID and profile, not password hashes or rows in Supabase's internal `auth` schema. Organization creation provisions the creator as first Org Admin and assigns the initial department/default role in one transaction. Configure Supabase Auth email confirmation/SMTP separately from Arden's invitation SMTP. Invitation delivery uses the all-or-nothing server settings `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`; keep credentials in Coolify runtime secrets. `secure=true` uses implicit TLS (normally port 465); `secure=false` requires STARTTLS (normally port 587), and the API fails the send if the server cannot negotiate encryption. Connection, greeting, and socket timeouts are bounded. In authenticated deployments, including all four current hosted slots, `ARDEN_PUBLIC_WEB_ORIGIN` must also be configured to the recipient-accessible web origin. The historical dev-2 no-login test mode described in section 3 can send test invitations only with all six SMTP settings; otherwise it uses a mail sink. Its links target the developer's local frontend, and its behavior does not establish the current slots' email configuration. SMTP behavior is request-tested but real provider delivery is not verified until a message is received.

When a new invited address receives no invitation, inspect the administrator's per-address invitation result first. `delivery-failed` means mail-server acceptance was not confirmed, so check provider status before resending; `saved-locally` means a test mail sink was used. An `email`/sent result means Nodemailer finished the SMTP handoff, not that the recipient mailbox received the message. Check the invitation sender's provider delivery/bounce records and the recipient's spam or quarantine using a synthetic address. This is separate from Supabase Auth confirmation mail, which happens only after account registration through the invitation link. Keep recipient addresses and full links out of public diagnostics.

Google sign-in uses Supabase Auth PKCE through Arden's backend. Keep `SUPABASE_URL` pointed at the private Auth gateway for API requests and code exchange. Set `SUPABASE_AUTH_PUBLIC_URL` in the API runtime to the environment's exact HTTPS Auth origin before enabling Google sign-in. It is used only to construct the browser's `/auth/v1/authorize` URL. If it is missing, the API remains available but the Google start endpoint fails closed; it never redirects a browser to the private Auth address. An explicitly malformed value still prevents startup. The Cloudflare Tunnel should expose only `/auth/v1/authorize` and `/auth/v1/callback` on that host; do not route `/auth/v1/token`, user, settings, or admin endpoints publicly. Keep the provider disabled until Google client credentials are configured separately in each environment's Coolify Auth secrets. Set GoTrue's `GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI` and Google's authorized redirect URI to the environment's exact Auth callback, for example `https://auth.example.test/auth/v1/callback` in production or `https://auth-staging.example.test/auth/v1/callback` in staging. Keep `API_EXTERNAL_URL`, `GOTRUE_SITE_URL`, and allowed Arden redirect URLs on their existing environment-specific values. The callback back to Arden must also remain exact: `${ARDEN_PUBLIC_WEB_ORIGIN}/api/v1/auth/google/callback`; desktop additionally requires `${ARDEN_PUBLIC_API_ORIGIN}/api/v1/auth/google/callback`. `ARDEN_PUBLIC_API_ORIGIN` must match the origin reachable through desktop `ARDEN_CORE_URL`. A first-time Google-only account is routed to Arden's password-creation screen; the API calls Supabase `updateUser` and marks that setup complete, so subsequent sign-in can use either Google or the same verified email and password. Access and refresh tokens remain in HttpOnly cookies on web and OS-encrypted desktop storage. Do not expose the Google secret, service-role key, or Supabase session tokens to the renderer.

Before enabling Google sign-in, add `SUPABASE_AUTH_PUBLIC_URL` to every API running `NODE_ENV=production`, including hosted development slots that run the production image. Ensure the API Compose environment mapping passes it through from protected runtime settings. An unset value leaves the API available while Google sign-in stays disabled; an invalid explicit value prevents startup. Build-time values do not configure the runtime. Configure and verify staging before promoting the same code to production.

### Arden API session signing key

Both password and Google sign-in require an Arden session signing key for the new absolute 24-hour timebox. Before running this API revision in production mode, generate 32 random bytes, encode them as 64 hexadecimal characters, and set `ARDEN_SESSION_SIGNING_KEY` in protected API runtime secrets on every replica. Keep one stable value across replicas and restarts; the API rejects missing or malformed production keys. Do not place the value in the client, repository, public build arguments, or logs. Existing browser/desktop sessions without the new signed marker must sign in again after rollout. Rotating the key invalidates existing Arden sessions and outstanding recovery proofs. Verify sign-in, Google callback, refresh near the deadline, and the expired-session path in an isolated environment before rollout. Arden's BFF enforces this limit for Arden API access; Supabase Auth's own session settings are managed separately.

For self-hosted Supabase Auth, configure `GOTRUE_SESSIONS_TIMEBOX=24h` in the Auth/GoTrue service's Coolify Composer environment and redeploy that service separately. If the value is stored as a Coolify environment variable, the Composer environment must reference it. This provider timebox applies to password and Google sessions but is checked when a session refreshes; an already issued JWT may remain valid until its own expiry. Keep Arden's API deadline for the exact 24-hour access boundary. The maintainer reported adding the Composer value on 13 November 2026; its deployed state and live refresh behavior have not been verified here. See [Supabase session limits](https://supabase.com/docs/guides/auth/sessions) and [self-hosted Auth configuration](https://github.com/supabase/supabase/blob/master/docker/CONFIG.md#sessions).

### Password recovery email links

Set GoTrue's `API_EXTERNAL_URL` to the environment's Arden web origin and `GOTRUE_MAILER_URLPATHS_RECOVERY` to `/auth/v1/verify`. Use the generated confirmation URL in the recovery email. Keep the exact Arden `/reset-password` destination in GoTrue's allowed redirects. The web proxy forwards the verification path to Arden's API, which verifies the link against private Supabase Auth and sets a short-lived recovery cookie before redirecting to the reset page.

After a reset request, the shared web/desktop UI shows a non-enumerating check-email screen with an option to request another link. The new-password form appears when recovery tokens are present; updating the password requires the verified proof cookie in the browser that opened the link. A missing or invalid link offers a fresh request. The API does not accept a manually entered recovery code.

The proof signing key is domain-separated from the API session key. Production replicas sharing `ARDEN_SESSION_SIGNING_KEY` can verify the same proof, including after a process restart, until its ten-minute expiry. Rotating the key invalidates outstanding proofs. The first deployment of this derivation also invalidates proofs created by the former process-random implementation; affected users can request a fresh link. Local development without an explicitly configured key uses a random per-process fallback, so a proof created before a local API restart cannot be completed afterward.

After changing mailer or proxy settings, request a reset for a dedicated test account. Open the email link in a browser, confirm it first reaches the Arden web origin's verification path, and complete the reset in the same browser. Confirm the new password signs in. Keep the full link, cookies, and tokens out of logs and review artifacts.

Some enterprise mail gateways may open a one-time link before the recipient does. Arden's current direct verification path has no intermediate confirmation step; if links expire before users open them, add a user-click confirmation page before consuming the link. See [Supabase's email prefetch guidance](https://supabase.com/docs/guides/auth/auth-email-templates#email-prefetching).

The API uses Nodemailer as its SMTP client; no provider SDK is needed for Gmail or Mailjet. Its current SMTP authentication supports username/password, not Gmail OAuth2. Example Coolify API environment values for Gmail are `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=<sender Gmail address>`, `SMTP_PASS=<Google App Password>`, and `SMTP_FROM=Arden <sender Gmail address>`. Google's App Password option requires 2-Step Verification and may not be available for some managed accounts; Google recommends Sign in with Google where supported. For Mailjet SMTP relay use `SMTP_HOST=in-v3.mailjet.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, the account's SMTP API key as `SMTP_USER`, its secret as `SMTP_PASS`, and a sender address/domain verified by the provider as `SMTP_FROM`. Store `SMTP_PASS` in Coolify's runtime secrets, never commit it or expose it as a client variable. If Coolify shares these variables across resources, all API resources that consume them can send invitations when their auth path is enabled; Supabase Auth confirmation mail has separate SMTP settings. These examples are configuration recipes, not evidence that provider credentials, sender authorization, DNS, or real delivery have been tested.

`pnpm --filter @arden/api test` includes opt-in live Supabase Auth and PostgreSQL/RLS suites. Configure `ARDEN_TEST_SUPABASE_*` with a synthetic account in a dedicated Supabase project. Configure `ARDEN_TEST_DATABASE_URL` with a dedicated PostgreSQL URL to an already-migrated disposable database named `arden_test_*`; the suite creates and removes its own synthetic Arden profiles, organization, memberships, roles, and notes. Both suites skip when their settings are absent. Never point either at shared Coolify environments.

Mainflow 2 shared-draft creation requires migrations 0006, 0007, and 0008 in sequence before the new API route is used. Migration 0008 adds an author-scoped idempotency key and private-source-only runtime RLS; it does not enable editing, submission, review, or publication. See [the function-1 contract](mainflow-2-group-1-create.md). Verify 0008 with the opt-in disposable PostgreSQL/RLS suite before deployment; local unit tests alone cannot establish SQL policy behavior.

PDF shared-draft submission requires `0013_pdf_shared_drafts.sql` and then `0014_pdf_snapshot_mime_not_null.sql` after 0012. Together they widen `ck_shared_submission_flow2_snapshot` to accept `application/pdf` alongside `text/plain` while preserving the original non-null MIME requirement; a `CHECK` expression containing only `mime_type IN (...)` does not reject `NULL`. The API does not apply migrations at startup. On 2026-10-14, the aligned `dev-3` Supabase development database recorded both 0013 and 0014 after rollback rehearsals and post-commit constraint/ledger checks. Staging and production were not changed. Apply both migrations in order to any other target with its reviewed migration-owner procedure before enabling PDF submission there.

Migration `0015_org_admin_member_profiles.sql` adds a `SELECT`-only RLS policy so the verified Org Admin transaction can read account profiles belonging to memberships in its current organization. This restores member directory rows and reviewer-grant target checks after invitation acceptance; it does not change self-read, writes, or other organizations. On 2026-10-15 it was rehearsed with rollback, then applied to the `dev-3` Supabase development database; post-commit checks confirmed the invitation-accepted member appeared, a reviewer-grant insert succeeded in a rollback-only transaction, ordinary member and other-organization contexts remained denied, and the migration ledger recorded 0015. No real reviewer authority was granted by the rehearsal. Staging and production were not changed. Apply 0015 with the reviewed migration-owner procedure to other targets before relying on this fix. The opt-in disposable PostgreSQL integration suite has regression cases for administration visibility, reviewer-grant creation, ordinary-member denial, and tenant isolation; it was not run on a disposable database in this environment.

Migration `0016_fix_flow2_cross_actor_validation.sql` repairs reviewer approval/publication under the forced-RLS runtime role. It validates Flow 2 audit and publication tenant ownership from the submission's explicit organization instead of querying the submitter's membership, which is intentionally hidden from another member, and replaces circular current-publication write policies with approved-submission checks while retaining the exact-pointer validation trigger. On 2026-10-16 the migration DDL and an existing cross-member approve/publish transaction were exercised on `dev-3` inside one rollback-only transaction as `arden_runtime`; the review decision, separate review and system audit events, published version, current pointer, and deferred constraints all succeeded, then all schema and data changes were rolled back. Migration 0016 was then applied atomically with the reviewed `supabase_admin` migration-owner role and recorded in the `dev-3` hosted ledger; post-commit checks confirmed both replacement functions remain `SECURITY INVOKER`, both current-publication policies exist, the pending submission was unchanged, and API readiness returned 200. Staging and production were not changed. Apply 0016 with the reviewed migration-owner procedure to other targets before expecting the reviewer UI to publish successfully there. The new real-PostgreSQL regression test also requires a migrated disposable `arden_test_*` database and was skipped here because `ARDEN_TEST_DATABASE_URL` was not configured.

Migration `0018_flow3_contract_and_test_content_reset.sql` contains the approved development test-content reset, including private/shared drafts, review/publication records, chunks and AI artifacts. It preserves organization/identity structures but is not a data-preserving upgrade. Merging Flow 3 into `staging` does not authorize applying this reset to staging/production data. Its release-policy class remains `operator`, so the automatic release runner must stop with an operator-required result rather than apply it. Inspect the actual ledger and data, verify recovery and obtain target-specific reset approval before applying it to a shared release database. Do not reclassify it as `expand` or bypass the runner's policy.

Decision 0016 accepts automatic execution only for explicitly reviewed `expand` migrations through the fixed server-side release receiver. The PR diff is not the SQL execution list: each environment plans from its own private migration ledger and the exact candidate image. Applied checksums, a verified per-environment baseline, and current backup/restore-readiness evidence are required; the receiver recomputes that plan under lock before applying SQL. A merge alone does not configure credentials, establish a baseline, prove a backup, or authorize a destructive cutover. See the [release guide](release-pipeline.md#how-a-release-decides-which-migrations-to-run) for operation and recovery details.

Migration `0020_permission_aware_answer_sources.sql` grants the runtime role a narrow `SELECT` on READY index generations only when the same actor can still see the matching active publication through existing publication RLS. It supplies Core's generation allow-list for Ask Arden; it does not authorize Chroma directly or grant Arden-AI database access. Rehearse and apply it once with the reviewed migration connection before enabling the answer route. Verify an authorized actor receives only matching generation IDs and a revoked/non-audience actor receives none. Local unit tests do not establish this SQL behavior.

For Coolify, mount `ARDEN_PRIVATE_STORAGE_ROOT` to persistent private storage with API-only access and include it in the protected backup/restore plan with PostgreSQL. Production API startup refuses to run when this path is unset. Set `ARDEN_CORE_URL` in the desktop launch environment to the public HTTPS origin; the desktop bridge rejects non-loopback HTTP and URL paths. A packaged settings UI and the complete staging/production application release stack are not implemented.

Hosted backend commands now exist: `pnpm dev:remote`, `pnpm remote:preview`, and `pnpm remote:status`. They keep Vite local, use private SSH forwarding, and support four development slots. See [the authoritative setup/operations guide](remote-development.md), including [the current team layout](remote-development.md#current-team-layout), [database/storage readiness](remote-development.md#database-and-storage-readiness-before-onboarding), and [adoption into Coolify](remote-development.md#coolify-adoption). Bootstrap remains separate from Coolify registration; adopted installations use the protected management marker to start existing managed development containers without recreating legacy stacks. Development was reconciled to four personal APIs on 12 October 2026. The provisioner creates separate staging/production database templates only; application releases and Supabase Storage/Realtime integration remain incomplete.

## 2. Ports, environment, and configuration

| Setting | Current local default | Requirements |
| --- | --- | --- |
| Web development | `127.0.0.1:5180` | Strict port, loopback binding; `/api` development proxy |
| Desktop renderer development | `127.0.0.1:5181` | Strict port, development only |
| `ARDEN_API_HOST` | `127.0.0.1` | Deliberate bind address; container/service binding is a deployment decision |
| `ARDEN_API_PORT` | `3001` | Validate numeric port/range when central configuration is implemented |
| `ARDEN_POSTGRES_PORT` | `5433` | Local Compose host mapping; PostgreSQL inside container uses 5432 |
| `DATABASE_URL` | Local dev URL in `.env.example` / API fallback | API connection; production login must be non-superuser/non-`BYPASSRLS` and permitted to `SET ROLE arden_runtime` |
| `ARDEN_MIGRATION_DATABASE_URL` | Unset | Optional locally; production migration connection when the API `DATABASE_URL` is restricted. Never expose it to the running API or client |
| `SUPABASE_URL` | Unset locally | Supabase project Auth/API URL reachable from the API container |
| `SUPABASE_PUBLISHABLE_KEY` | Unset locally | Project publishable/anon key used by the server-side Supabase Auth adapter; never substitute a service-role key |
| `SUPABASE_SECRET_KEY` | Unset | Optional API-only Supabase secret/service-role key, used only for invitation account lookup and confirmed creation ([decision 0038](../decisions/0038-invitation-account-routing-and-direct-setup.md)). When unset, the invitation page keeps the shared sign-in/registration screen. Add it to the protected environment template and compose mapping; never to client configuration |
| `SUPABASE_REALTIME_PUBLIC_URL` | Unset | Public HTTPS Realtime endpoint ending in `/realtime/v1`; loopback HTTP is local-only |
| `SUPABASE_REALTIME_API_KEY` | Unset | Optional gateway key when an API gateway in front of Realtime inspects `apikey` separately from `ARDEN_NOTIFICATION_JWT_SECRET`; when unset, Core mints a narrow transport-only HS256 socket token |
| `ARDEN_NOTIFICATION_JWT_SECRET` | Unset | API-only 64-character HS256 signing value; must exactly match the target Realtime verifier's accepted key. Never place it in client configuration |
| `ARDEN_NOTIFICATION_CHANNEL_NAMESPACE` | Unset | Required with the Realtime endpoint/key; unique for each environment and development slot |
| `ARDEN_NOTIFICATION_DATABASE_URL` | Unset | Dedicated API-side login that may `SET ROLE arden_notification_worker`; required with complete Realtime configuration and never given application-content grants |
| `ARDEN_SYSTEM_AUTH_DATABASE_URL` | Unset (local development reuses the disposable superuser `DATABASE_URL`) | Dedicated login that may `SET ROLE arden_system_auth` only; required in production for System Admin setup, sign-in and the System Console, which otherwise answer 503 |
| `ARDEN_SYSTEM_SETUP_TOKEN` | Unset (development prints a generated token) | One-time First-Time Setup token, at least 32 characters in production; without it production keeps setup closed and prints nothing |
| `ARDEN_AUTH_TRUSTED_ORIGINS` | Local Vite origins | Comma-separated exact client origins allowed to use Arden's cookie-authenticated API; production requires HTTPS |
| `ARDEN_SESSION_SIGNING_KEY` | Random per process for local development; required in production | API-only 32-byte key encoded as 64 hex characters; share across API replicas and preserve through restarts. Rotation invalidates existing Arden sessions and outstanding recovery proofs |
| `ARDEN_PUBLIC_WEB_ORIGIN` | Unset | Exact public web origin for invitation links; required to send invitations |
| `ARDEN_PUBLIC_API_ORIGIN` | Unset | Exact public API origin used by the desktop Google OAuth callback; HTTPS is required in production |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Unset | Configure all six together for organization invitation email; runtime secrets stay API-side |
| `ARDEN_PRIVATE_STORAGE_ROOT` | `.private/note-content` default | Required in production; must resolve to a protected persistent mount outside the image/static web root |
| `ARDEN_CORE_URL` | `http://127.0.0.1:3001` for local desktop | Public HTTPS Core origin for the Windows desktop process; loopback HTTP is allowed only for local development |
| `ARDEN_AI_URL` | Unset | Private HTTP(S) origin of Arden-AI, with no path or credentials. Configure together with the service token. |
| `ARDEN_AI_JEV_RERANK_ORGANIZATION_IDS` | Empty | Core API only. Comma-separated approved organization UUIDs. Use `*` for all organizations on Arden staging. Empty disables the cloud rerank stage. |
| `ARDEN_AI_JEV_RERANK_TIMEOUT_MS` | 1500 | Core API only. Deadline in ms per attempt, range 100–10000. Core owns a maximum of two attempts. |
| `ARDEN_AI_OPENROUTER_API_KEY` | Unset | Arden-AI only. Secret runtime credential for Jev System One. |
| `ARDEN_AI_JEV_MODEL` | `typesafe/jev-1.14` | Arden-AI only. Optional Jev model ID. Requests target `typesafe/zdr`. |
| `ARDEN_AI_UI_SURFACE_V3` | Enabled | Core-only flag for Company Ask Arden. Set to `false` to use `/v2/generations` and Core's deterministic answer surface during a paired rollout or rollback. |
| `ARDEN_AI_SERVICE_TOKEN` | Unset | Server-only shared credential for Core/worker to call Arden-AI; never expose it to web/desktop clients |
| `ARDEN_PRIVATE_NOTE_AI_ORGANIZATIONS` | Unset | Comma-separated organization UUIDs that have opted in to the configured provider handling Private questions, note excerpts and client-supplied AI writing text; writing actions for shared drafts are also gated because Core cannot verify text provenance |
| `ARDEN_REVIEWER_AI_ORGANIZATIONS` | Unset | Comma-separated organization UUIDs authorized to send extracted text from pending content submissions to the configured provider via the paired [Reviewer AI endpoint](reviewer-ai.md) |
| `ARDEN_TEST_DATABASE_URL` | Unset | Optional real-PostgreSQL integration target; must be a disposable, pre-migrated database named `arden_test_*` |
| `ARDEN_LOCAL_FLOW1_TEST_MODE` | Unset | Manual local browser-test auth; only `true` with loopback API/PostgreSQL, database `arden_test_*`, no Supabase config, and non-production mode |
| `ARDEN_LOCAL_TEST_USERS` | Unset | JSON list of synthetic `@example.test` accounts, required only in fenced local Mainflow 1 test mode; keep the passwords in the launching shell, not files/Git |
| `ARDEN_TEST_SUPABASE_*` | Unset | Optional live Supabase Auth smoke test using a synthetic account in a dedicated test project |
| `ARDEN_LOCAL_PDF_EDITOR_PACKAGE` | Unset | Development-only loopback Vite setting (`apps/web/localPdfEditor.ts`) pointing to a locally installed `@pdftron/webviewer` package for inline Maintenance correction preview. Ignored in production builds and Electron; never set in shared staging/production |

- Current API reads shell/process environment and dev defaults; `.env.example` is a reference. It does not mean Fastify/tsx automatically load an API `.env` file. Introduce explicit loading/validation if needed and document precedence.
- Keep secret values out of tracked env/config files. Track sanitized examples with descriptions, defaults, required status, consumer, and restart/build implications. Treat `.env.production` as sensitive even if the current ignore patterns do not cover it.
- Vite client env values are build-time public values. Future runtime public config must remain distinct from server secrets and support the same immutable artifact in staging/production.
- Production startup must fail closed on missing/invalid critical configuration. No dev password, default administrator, disabled auth/TLS, or cloud fallback may become an implicit production setting.
- Supabase Auth URL/publishable key, exact cookie origins, protected storage root, desktop Core URL, migration connection, and gated PostgreSQL/Supabase test connections are implemented for the first slice. Realtime notification configuration is all-or-none: if any of its endpoint, signing key, namespace or optional gateway API key is set, the required Realtime settings must be valid together. When no separate gateway API key is configured, Core mints a narrow transport-only HS256 socket token with `ARDEN_NOTIFICATION_JWT_SECRET`. Keep actual values in private API runtime configuration, not `VITE_*`, Electron renderer env, build arguments, URLs or logs.

### Enable Jev reranking in Coolify

Set the OpenRouter key as a runtime secret on the Arden-AI service. Use an
OpenRouter workspace or guardrail with ZDR only and input/output logging disabled.
Apply the matching Arden-AI release before enabling the tenant list in the Core
API. On `https://staging.ardenai.tech`, use `*` when demoing across organizations. The exact public Web origin is checked at Core startup. An empty list keeps the normal RRF path. If a resource uses Compose, expose
the variables to its container via the matching `environment` entries before
redeploying the affected resource. Keep the existing private `ARDEN_AI_URL`
and `ARDEN_AI_SERVICE_TOKEN` wiring. No database or reindex step is required
for Jev. Clear the Core allow-list and restart Core to disable it. Check
`RERANK` timings and `SCORED`/`FAILED` attempts on approved test data.
[OpenRouter ZDR controls](https://openrouter.ai/docs/guides/features/zdr)

### In-app notifications and Supabase Realtime

Migrations `0039_in_app_notifications.sql` and `0061_document_share_notifications.sql` are operator-class. Rehearse the full chain and owner handoff on a disposable PostgreSQL database first. For a shared target, use the separately authorized migration procedure, verify a protected backup/recovery plan, and run the exact `security-definer-owner-repair.sql` inventory after migration. Migration 0039 adds a notification trigger executor; 0061 adds a narrowly scoped executor for personal/group recipients after approved `READER_CHANGE` requests and limits the Realtime worker to notification routing columns. `SELECTED_MEMBERS` emits the personal type; `DEPARTMENT` or `ORGANIZATION` emits the group type. Do not bulk-transfer other function owners or relax RLS. Organization/member hard deletion cascades inbox and outbox rows.

### System Console and isolated System Admin identity (0071–0074)

Migrations `0071_system_console_least_privilege.sql`, `0072_system_admin_isolated_identity.sql`, `0073_grant_draft_version_size_update.sql` and `0074_system_admin_isolated_lifecycle.sql` are operator-class and forward-only. They need a superuser-equivalent migration connection: 0072 creates the `arden_system` schema and the non-login `arden_system_auth` role, and 0074 changes objects in that schema. Rehearse 0001–0074 and the owner handoff on a disposable PostgreSQL database first, then run the exact `security-definer-owner-repair.sql` inventory (57 `arden` routines). The owner handoff transfers only the `arden` schema; `arden_system` and its three SECURITY DEFINER routines (`installation_setup_status`, `protect_last_administrator`, `console_report`) stay with the bootstrap superuser, and the template refuses a transfer when they do not. Do not bulk-transfer their owners or relax RLS to make a probe pass.

Under [decision 0010](../decisions/0010-audiences-and-system-administration.md) (2026-11-27 refinement), System Admins exist only in `arden_system.administrator`. Supabase-backed rows in the legacy `arden.system_administrator` table no longer open the Console or close setup. They are left in place and keep the database no-membership guard for those accounts. Each installation creates its one **Root** ([decision 0041](../decisions/0041-root-and-iam-administration.md)) through First-Time Setup at `/system/setup`; setup also adds Root to every existing active organization. The former `system-admin:bootstrap` command is retired, and migration `0105` removes the `/api/v1/system/administrators` grant lifecycle, backfills any surviving active Root's hidden memberships across all active organizations, and enforces at most one active administrator in PostgreSQL. On an existing installation with more than one active System Admin in `arden_system.administrator`, revoke the extra administrators through the existing `/api/v1/system/administrators` revoke routes **before** upgrading and applying `0105_single_root_and_recovery.sql` (otherwise `0105` raises `23514`, and this release removes those revoke routes).

#### Root workspace migration 0108

Migration `0108_root_workspace_summary_and_renewal_guard.sql` is operator-class. It drops and recreates
`arden_system.list_root_organizations(uuid)` with the Root workspace counts (the first four columns are unchanged) and
re-grants it to `arden_system_auth` only. It adds the `trg_guard_root_renewal_on_behalf` trigger on `review_submission`
and replaces `renewal_member_name`, `review_submission_authors` and `list_publication_author_names` so Root is named
"Root". No table is added and no SECURITY DEFINER owner changes. Apply it as the trusted superuser, like `0104` and
`0105`.

#### Self-approval migration 0109

Migration `0109_admin_self_approval_permission.sql` ([ADR 0043](../decisions/0043-self-approval-permission.md)) is
operator-class. It seeds the `IAM_SELF_APPROVAL` system role and its permission, and replaces three routines with
`CREATE OR REPLACE`, which keeps their owners and grants:

- `validate_review_decision` refuses an own-submission decision unless the actor is Root or holds Self-approval.
- `arden_system.set_iam_admin_permissions` accepts the new role.
- `arden_system.list_root_organizations` counts Root's own pending submissions.

No table, no new SECURITY DEFINER routine and no owner change. Nobody receives the new role, so no Organization admin gains
self-approval on upgrade. After the upgrade, ordinary reviewers can no longer decide their own pending submissions or
their own on-behalf renewals. Another matching reviewer or Root decides those. Apply it as the trusted superuser, like
`0108`.

#### Review all submissions migration 0116

Migration `0116_iam_review_all_submissions.sql` ([ADR 0048](../decisions/0048-iam-review-all-submissions.md)) is
operator-class. It seeds the `IAM_REVIEW_ALL` system role and its permission, adds the invoker helper
`iam_review_all_held` (execute for `arden_runtime`), and replaces routines with `CREATE OR REPLACE`, which keeps their
owners and grants:

- `actor_has_review_scope` (invoker) also passes for an active Organization admin holding the role.
- `governance_is_responsible_reviewer`, `maintenance_reviewer_covers`, `list_maintenance_eligible_reviewers`,
  `organization_has_active_reviewer_grant` and `list_graph_monitor_documents` treat the role as every reviewer grant.
- `arden_system.set_iam_admin_permissions` accepts the new role.

No table, no new SECURITY DEFINER routine and no owner change. Nobody receives the new role, so no Organization admin's review
authority changes on upgrade. Apply it as the trusted superuser, like `0109`.

#### Single selected reader migration 0117

Migration `0117_single_selected_reader.sql` ([ADR 0049](../decisions/0049-single-selected-reader.md)) is
operator-class. It replaces `check_reader_selection_size` with `CREATE OR REPLACE`, which keeps its owner,
`SECURITY DEFINER` mode and grants, so that a `SELECTED_MEMBERS` reader policy needs 1–100 readers at commit instead of
2–100. No table or data changes: every existing policy already has 2–100 readers. Apply it as the trusted superuser,
like `0116`.

#### Maintenance discussion migration 0118

[Migration 0118](../../apps/api/migrations/0118_maintenance_case_discussion.sql) is operator-class. It adds nullable `case_event.details` with `GRANT INSERT (details)` to `arden_runtime`, adds check constraint `ck_case_event_details`, creates the `SECURITY INVOKER` helper `arden.maintenance_discussion_visible(uuid, uuid, text)` (`GRANT EXECUTE` to `arden_runtime`), and adds restrictive discussion policies `maintenance_discussion_read` and `maintenance_discussion_write`. It preserves existing events and adds no table or `SECURITY DEFINER` function. The release receiver requires the migration to be applied to the target ledger before activating PR #210 or a later candidate containing it.

Verify the target, its existing ledger through 0117, its backup and tested restore, and the exact SQL checksum before an authorized application. Rehearse recovery and restricted runtime access on a disposable database. After application, confirm the validated constraint, the two restrictive policies, and the recorded checksum. Then retry the signed staging workflow and compare the running `release.json` with the release commit and tree. Exercise the assigned reviewer, reporter, and excluded actor paths after rollout. The old app can continue reading existing events during the cutover. Preserve the expanded schema and case events if an application rollback is needed.

#### Member removal migration 0120

[Migration 0120](../../apps/api/migrations/0120_organization_member_removal.sql) is operator-class. Verify the ledger through
`0119`, the registered checksum and a restorable backup before applying it as the trusted superuser. It replaces full
membership uniqueness with one non-`LEFT` row per account and organization and registers the removal authority in the
reviewed definer inventory. Rehearse authorization and re-invitation using the runtime role after the ownership handoff.

Keep the expanded schema for an application rollback. Restoring the old uniqueness rule would first require reconciling
historical memberships for re-invited accounts. Removal itself is final. See [ADR 0050](../decisions/0050-organization-member-removal.md).

#### Tracked Maintenance corrections migration 0121

[Migration 0121](../../apps/api/migrations/0121_maintenance_correction_lifecycle.sql) is operator-class. Verify the target
ledger through `0120`, the registered `0121` checksum, and a current backup with a tested restore before applying it as
the trusted bootstrap owner. It adds correction references to existing cases and submissions and five narrow
`SECURITY DEFINER` routines. Verify those owners and rehearse the actual maintainer, review, indexing, and notification
flows after ownership transfer. Retry the signed staging workflow and verify the running `release.json` against the
released commit and tree. The prior app remains compatible with the additive schema during the release window. For
application rollback, activate the previous approved image and retain the migration ledger and existing case and
publication records.

#### Recovering a lost Root

Members and Organization admins use the normal email password-reset flow. Root uses the isolated `arden_system` identity rather than Supabase Auth and has no email reset, so a forgotten Root password or lost Root account must be reset with the server recovery command on the API host, using the same `ARDEN_SYSTEM_AUTH_DATABASE_URL` the API uses; holding that secret is the proof of owning the installation. Pass the new password on standard input so it stays out of the process list and shell history:

```sh
printf '%s\n' "$NEW_ROOT_PASSWORD" | node dist/system-auth/recover-root.js --email root@example.org --full-name "Root"
```

(`pnpm --filter @arden/api root:recover -- ...` runs the same command from a checkout.) The command keeps Root's identity, organization memberships and history, ensures Root has hidden memberships in all active organizations, replaces its email, name and password with the policy of setup, ends every Root session and records `ROOT_RECOVERED` in `arden_system.administration_event`. Exit code 3 means no Root exists yet (run First-Time Setup), 2 invalid input, and 1 an unexpected failure where the outcome may be unknown if the connection dropped during commit (verify Root sign-in or `arden_system.administration_event` before retrying).

Provision the System Admin login the same way as the notification and indexing logins: a separate `LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS` role, granted membership in `arden_system_auth` only and `CONNECT` on the database. Put its URL only in `ARDEN_SYSTEM_AUTH_DATABASE_URL` through the environment's secret manager. Never grant `arden_system_auth` to the `DATABASE_URL` login and never reuse that login, the migration login, or a worker login. Without the URL in production, the API keeps serving members and answers every System Admin route with 503. Set `ARDEN_SYSTEM_SETUP_TOKEN` to at least 32 random characters before opening setup in production; production never prints a generated token. Setup closes permanently once the first isolated administrator exists, even if that administrator is later revoked.

Sign-in and setup attempts are throttled in `arden_system.auth_throttle`, which every API replica shares. Five failures per email address, or for the installation's setup token, start a lockout that doubles from 30 seconds up to 15 minutes. Buckets store only digests. System Admin sessions are rows in `arden_system.admin_session`. Sign-out and revocation end them immediately, and every request rechecks the session and the administrator. Concurrent password hashing is capped per API process; excess attempts receive 429. Because `trustProxy` is not enabled, the API does not throttle by client IP address.

AI usage and answer feedback are written under `arden_runtime`. A usage write that fails is logged and does not fail the user's answer, summary, analysis or index activation. When Arden-AI omits or malforms its usage envelope, Core records one deterministic `UNREPORTED` row with `usage_complete = false`, so reports show incomplete usage instead of a zero cost. An Arden-AI release without the usage envelope can therefore run against this Core, and Core and Arden-AI may deploy in either order. Ask Arden chat ratings stay on the conversation turn, and Reader question ratings are stored in `ai_answer_feedback`. The Console counts each rating once, from its own source.

Migration `0062_private_notes_organization_and_trash.sql` (decision 0029) is operator-class: it replaces the `draft_document` status check, adds owner-only `private_collection` rows and retention-only RLS policies, and introduces no new `SECURITY DEFINER` routine or DELETE grant. The API then runs an hourly in-process purge (`arden.private_trash_retention` transaction context) that tombstones private trash older than 30 days and erases its content objects; an erasure failure is logged and retried on the next run. Rehearse 0001–0062 on a disposable database before any shared target.

Migration `0064_private_notes_order_and_archive.sql` (spec F03-ARR) is operator-class: it adds nullable `draft_document.sort_position` and `archived_at` with check constraints and an index, and recreates `trg_draft_document_updated_at` with a `WHEN` clause so placement and archive changes keep `updated_at`. It adds no grant, policy or `SECURITY DEFINER` routine and needs no backfill (existing notes keep a null position and sort newest first). Rehearse 0001–0064 on a disposable database before any shared target.

Migration `0068_expired_document_renewal.sql` (decision 0032) is operator-class: it adds the `RENEWAL` change-request type with `renewal_expiration_date`/`on_behalf_of_author`, a one-pending-renewal unique index, the `publication_validity_renewal` record (RLS: runtime reads a row only with a publication it can already read), the `PUBLICATION_EXPIRING` and `PUBLICATION_RENEWAL_ON_BEHALF` notice types, replaces `validate_shared_submission`, `validate_review_decision`, `apply_publication_change`, `eligible_ai_publications`, `review_submission_authors` and `submission_proposed_reader_directory` in place (owners kept) and adds six reviewed `SECURITY DEFINER` routines (`request_publication_renewal`, `list_publication_renewal_state`, `enqueue_publication_expiry_reminders`, `list_publication_author_names`, `decide_on_behalf_renewal`, `publication_change_target_state`; 53 in the owner inventory). `publication_change_target_state` answers only whether a change request still names the current publication, so a reviewer whose grant covers the request can decide it without being a reader. For decision 0033 it replaces the review-decision insert policy without the submitter exclusion (a matching grant or Organization Admin is still required) and adds `renewal_author_read` so an active author reads renewal requests made on their behalf. It rewrites no frozen snapshot and withdraws nothing. After deployment Core runs the reminder routine hourly as `arden_runtime`; it is idempotent. Old Core keeps working on the expanded schema but cannot request renewals. Back up and rehearse 0001–0068 on a disposable database before any shared target.

Migration `0065_private_note_live_version.sql` (decision 0031) is operator-class: it adds `draft_version.sealed_at`, seals all existing private-note history except each live note's uncontributed current version, replaces the `draft_version` immutability trigger with a `SECURITY INVOKER` guard that only lets an unsealed, unreferenced version be overwritten, and grants `arden_runtime` column-level `UPDATE` on the version number, content reference and `sealed_at`. It deletes nothing and adds no `SECURITY DEFINER` routine. After deployment the API erases a replaced content object after each save; an erasure failure is logged and leaves an unreferenced object. Rehearse 0001–0064 on a disposable database before any shared target.

Migration 0039 creates the `arden_notification_worker` role as `NOLOGIN`, with only notification-envelope reads and the outbox state columns needed for leasing/retry/delivery. Provision a separate `LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS` database role for the API dispatcher, grant it membership in `arden_notification_worker`, and put that login's secret only in `ARDEN_NOTIFICATION_DATABASE_URL` through the environment's secret manager. The dispatcher uses `SET LOCAL ROLE` inside each transaction; the login itself must fail direct reads, and after role switch it must still fail reads from submissions, drafts, and other Arden content. Never reuse `DATABASE_URL`, the migration login, or the indexing-worker login. If Realtime is absent, leave both the dispatcher URL and Realtime settings unset.

The API checks this dedicated connection at startup and refuses complete Realtime configuration if the role/schema is unavailable. This connection is used only by the outbox dispatcher; authenticated inbox reads and read-state changes continue through the normal API pool under `arden_runtime` and actor/organization RLS context.

Install [the scoped Realtime roles and policies](../../deploy/supabase/realtime-notifications.sql) against the exact database serving Realtime. Review existing `realtime.messages` grants and policies; the script changes only its named notification policies. Confirm Realtime uses private channels and public access is disabled, then verify reader SELECT for one exact Broadcast topic, rejection of another namespace/organization/membership, rejection of reader INSERT, sender Broadcast-only INSERT and sender SELECT denial. Neither role may query Arden tables. Test two-minute expiry and rejection after expiry.

Core signs notification JWTs with HS256. `ARDEN_NOTIFICATION_JWT_SECRET` must be exactly the key that the configured Realtime service accepts. Check the deployed Realtime version's JWT verifier and role mapping rather than assuming its API-management secret is also the client JWT verifier. If the target uses asymmetric-only signing or does not accept Core-minted role claims, leave Realtime unconfigured and the feature disabled; do not replace a shared Supabase key set to make the test pass. Inbox list/read still use Core while Realtime is absent.

Give each hosted development slot, staging, production and local instance its own `ARDEN_NOTIFICATION_CHANNEL_NAMESPACE`. The endpoint must be the public HTTPS `/realtime/v1` URL; configure the reverse proxy for WebSocket Upgrade on that path and TLS/WSS. On web, set the hosting proxy's CSP `connect-src` to the exact Realtime `wss://` origin in addition to Arden's own origins. Do not use a wildcard WSS source. Electron's renderer must not connect to Realtime; its main process owns the socket, and narrow IPC sends only validated notification IDs.

The API starts the outbox dispatcher only when complete Realtime configuration is present. The PostgreSQL inbox remains canonical during an outage. Inspect queue health using aggregate state only:

```sql
SELECT status, count(*) AS rows, min(created_at) AS oldest_created_at,
       min(available_at) FILTER (WHERE status = 'PENDING') AS next_pending_at,
       count(*) FILTER (WHERE last_error_code IS NOT NULL) AS rows_with_errors
  FROM arden.arden_notification_outbox
 GROUP BY status
 ORDER BY status;
```

Monitor pending age, leased rows past expiry, retry counts and terminal `FAILED` rows; keep alerts/logs free of notification content, JWTs and credentialed URLs. The dispatcher retries transient failures with bounded delay and stops after eight attempts, preserving the inbox row. After correcting the Realtime outage and validating one exact record, an authorized database operator may requeue only named terminal outbox rows; do not reset all attempts or edit/delete notification content. A repeated signal is safe because clients refetch by ID and source notifications are unique per recipient/event.

During backup restore, preserve notification/outbox consistency and reconcile current membership and source permissions before opening access. A restored notification never grants access. No target environment has been configured, migrated, policy-probed or deployed by this code change; feature activation requires separate environment-specific evidence.

### Knowledge Maintenance (Flow 4) rollout

Migrations `0043`–`0060` are operator-class. Once they are merged, every release to an environment stops at `REQUIRES_OPERATOR` until they are applied there. The environment keeps running its current image, and later merges cannot deploy to it either, so schedule the migration together with the merge. Ship the server and the screens together: the API alone routes new reader reports into cases that the previous screens cannot open.

1. Review the SQL with the API and UI heads together. Do not edit `0043`–`0060` once they are applied to a shared environment; correct forward with a new migration, as `0060` does for `0043`–`0059`.
2. Take a protected backup of the selected environment's database, including the migration ledger, plus files and configuration, and write down the restore steps. Rehearse `0043`–`0060` in one transaction on a restored disposable copy first.
3. Apply `0043`–`0060` once, in one transaction, with the reviewed trusted-executor identity. The restricted release migration login cannot run them: `0060` replaces trusted routines (`list_publication_reports`, `close_publication_report` and earlier Flow 4 routines), and the new reviewed `SECURITY DEFINER` routines must belong to the trusted owner. Confirm the ledger then lists all 60 migrations with the checksums in `apps/api/migrations/release-policy.json`.
4. Keep the ownership split with the normal ownership template: the migration role owns the schema, tables, sequences and invoker routines, and reviewed `SECURITY DEFINER` routines keep the trusted owner. Compare them with the reviewed inventory in `tools/verification/migration-owner.py`. Do not bulk-transfer function owners, relax RLS or add BYPASSRLS. `deploy/release/security-definer-owner-repair.sql` lists the `0001`–`0041` inventory and refuses this schema; do not adapt it without review.
5. Deploy through the release pipeline; its plan must return `NO_PENDING`. Then verify under the real runtime and worker roles: a reader report on an exact version, claim, comparison, a decision, Org Admin reassignment and **Import open reports**, imported reports leaving governance triage, and Flow 2 approval, activation and withdrawal (migration `0050` adds a trigger to every new published version).
6. Each organization that uses Maintenance needs a Department or Organization reviewer grant held by someone other than the document's author. An Org Admin alone can only reassign.
7. Leave `ARDEN_MAINTENANCE_ANALYSIS_ADAPTER` unset on shared environments until the paired Arden-AI change is published. Analysis then stays off and reviewers work manually.

Recovery: there are no down migrations. A failed transaction applies nothing. After a committed migration, stop the rollout, keep the previous image and use a reviewed forward fix or the verified backup; a restore loses cases written since and returns imported reports to open governance triage. A hosted development slot needs the same chain before it runs this code (`pnpm dev:remote` never applies SQL); a slot that already has `0043`–`0059` needs only `0060`.

## 3. Isolated local development for every developer

For local Mainflow 1 browser testing before Supabase is available, `ARDEN_LOCAL_FLOW1_TEST_MODE=true` selects a process-memory test auth provider and an invitation mail sink. This mode is deliberately fenced: `NODE_ENV` must not be `production`; Supabase variables must be absent; `ARDEN_API_HOST` must be loopback; `DATABASE_URL` must connect directly to loopback PostgreSQL and a database named `arden_test_*`; and `ARDEN_LOCAL_TEST_USERS` must contain only synthetic `@example.test` accounts with passwords of at least 16 characters. The migration URL may use a privileged local account for this disposable database. Do not use an SSH tunnel, Coolify hostname, shared dev database, or real account/email. Test invitations are persisted as pending, but no email is sent and acceptance is not part of this local sign-in mode. The live Supabase adapter remains the only non-test authentication path.

For all four current hosted development slots, including `dev-2`, `.private/remote.json` supplies the SSH alias and assigned slot settings. `pnpm remote:status` reads the server writer status; `pnpm dev:remote` acquires the slot lease, uploads only allowlisted backend source/manifests, invokes the exact slot startup helper, forwards the loopback-only server API port over SSH to local port 3001, checks API readiness, then starts the local web frontend at `http://127.0.0.1:5180`. Sign in with an application account in the slot's configured Supabase Auth service; SSH access does not sign you into Arden. Backend edits sync while the session runs. Stop with Ctrl+C before changing branches. The command never runs database migrations, does not expose the API publicly, and does not upload `.private`, UI source, local env files, or dependencies. Do not use it for staging or production. Follow [the teammate setup guide](teammate-setup.md) and [the current team layout](remote-development.md#current-team-layout).

Historical no-login test mode: the code still contains a synthetic actor for Kiet's earlier hosted test target. It activates only with `NODE_ENV=development`, PostgreSQL host `postgres`, database name `arden_dev_2`, and no Supabase URL/key. This mode is inactive in the current four-slot layout: the dev-2 API now uses a Supabase database and configured Auth service. Do not remove Supabase settings or switch databases to regain no-login access. If an administrator explicitly provisions the old test target, keep its API host port bound to `127.0.0.1` and use the assigned SSH tunnel. The actor is not authentication; test writes persist in that dedicated database. Invitations use a mail sink unless all six SMTP settings are configured, and their links target only the developer's local frontend. Account creation, invitation acceptance, real login, and cross-user/session authorization are not tested by this mode. A migration or rehearsal against that earlier target is not evidence for the current Supabase database.

- Each developer uses their own local database, attachments, credentials, model configuration, and synthetic users/organizations. Local work does not connect to production by default.
- Multiple checkouts on the same machine need distinct Compose project names/volumes and distinct host ports. The current web/desktop strict ports must also be changed explicitly for simultaneous sessions; do not silently attach to someone else's server when a port is occupied.
- Verify the resolved Compose project/volume/database before stopping, migrating, resetting, or deleting anything. An environment variable or matching database name is not enough evidence of a disposable target.
- Test databases must be explicitly disposable, separate from developer and customer data. Create/reset only the named test target; do not use a broad cleanup command or automatic volume deletion.
- `docker compose down` preserves named volumes by default; `down -v` is destructive and is not normal shutdown. Obtain explicit data-loss authorization for non-disposable targets.
- Keep connector sandbox tokens/destinations separate and use fakes for routine tests. Do not let a test create real Jira issues or send private documents to an external model inadvertently.
- Local development may run host web/API/worker with database/model containers. The accepted hybrid alternative runs four hosted development APIs/databases with local Vite frontends; see [remote-development.md](remote-development.md). No public development ports or production database access are implicit.
- Prefer cross-platform package scripts and literal-path PowerShell operations on Windows. Do not solve Docker/runtime issues by deleting broad Docker/user directories, bypassing security, or disabling unrelated system protections.

## 4. Staging, production, and the customer install

- Staging and production are separate Coolify environments/stacks, optionally in the same project, with separate domains, database volumes, attachment storage, secrets, connector accounts/scopes, model settings, and backup destinations/access. A Coolify project/environment label alone does not enforce data or network isolation.
- A branch name is not isolation. Preview environments, if added, are disposable separate stacks with synthetic data and disabled/sandboxed outbound actions. Do not point preview code at production DB/files/tokens.
- Production data goes to staging only through an explicitly approved sanitization process with privacy/access/retention checks. Restoring a private backup into a testing environment is still disclosure.
- The intended full application Compose includes web, API, worker, Supabase PostgreSQL/Auth/Storage/Realtime, and optional Ollama or a configured private model host. Full Supabase is not provisioned by the lean hosted scaffold. The current root `compose.yaml` only supplies local PostgreSQL.
- Expose web/API through the customer reverse proxy with TLS. Database, worker, storage internals, and model ports stay private. Scope proxy trust and origins; do not expose an admin DB console as a convenience.
- Use versioned/pinned images and reviewed digests for released deployments, verified base images, least-privilege users/capabilities where feasible, and explicit volume ownership/resource limits. Never give application containers the host Docker socket for ordinary product functions.
- Persistent state must live in named protected volumes/storage, not the writable image layer. Keep uploads/model caches out of the static web root. Establish disk quotas and free-space alerts.
- A clean installation needs a documented/setup-validated path for domain, initial administrator, secrets, storage, model endpoint/capacity, and backups. Bootstrap must be single-use/controlled, never a permanent unauthenticated admin route.
- The earlier 4 vCPU/12 GB pilot target is not a verified allocation. Measure current capacity for four hosted development APIs plus release/Supabase services; increase or split infrastructure when needed. Private AI stays on a separate customer-controlled machine. No fixed allocation guarantees customer capacity or HA.
- Measure CPU/RAM/disk, indexing lag, concurrent requests, and model latency. Apply backpressure/concurrency limits; do not let extraction/inference exhaust the API/database host.

Reference: [Coolify Compose deployments](https://coolify.io/docs/applications/builds/docker-compose). Check the installed Coolify version/features before writing a concrete setup procedure.

## 5. CI and reproducible builds

- Current `.github/workflows/ci.yml` runs frozen install, typecheck, tests, and build on Ubuntu and Windows for pushes and PRs. It does not currently validate branch names or configure GitHub branch protections.
- Maintain lockfile, Node/pnpm versions, and workspace configuration consistently between local and CI. A frozen install failure is a real mismatch, not a reason to remove `--frozen-lockfile`.
- Keep CI secrets scoped and unavailable to untrusted fork code. Use minimum token permissions; do not use privileged workflow triggers to execute untrusted PR contents with secrets.
- Review third-party actions, install scripts, native binaries, and supply-chain changes. Pin actions to verified immutable revisions when hardening/changing release workflows; the existing action tags are not immutable pinning.
- Do not introduce real production credentials, private corpora, external writes, or unrestricted AI egress into ordinary CI. Tests/build logs and artifacts are data destinations too.
- Test actual release artifacts and supported client/server combinations, not only source in hot reload. A successful CI scaffold build is not a production security or installer guarantee.

## 6. Release promotion, migrations, and compatibility

See the [54-table migration plan](schema-54-migration-plan.md) for rehearsal of operator migrations `0078`–`0092`. These migrations retire legacy relations and rename physical tables and columns. Stop the previous Core and worker processes before the cutover, rehearse on a disposable restore of the target database, and run the full runtime checks after transferring ownership. The trusted `arden` SECURITY DEFINER inventory contains 54 routines after `0092`.

- Build an immutable release artifact once, deploy it to staging, and promote the same verified digest to production after applicable checks. Use environment-specific runtime config/secrets, not a silent second build.
- A deployment request does not authorize arbitrary customer/schema changes. Confirm target, version, required secrets, maintenance expectations, and data-loss implications before execution.
- Run reviewed migrations **once** with locking/serialization under an appropriate migration role. Do not race multiple API/worker startup migrations or use schema push on staging/production.
- Before migration: verify target identity, current schema/version, backup/restore viability, estimated lock/disk/time impact, and old API/desktop compatibility.
- Prefer expand -> migrate/backfill -> verify -> contract. Nullable/default/backfill behavior for existing rows must be intentional; a schema edit does not magically create/populate data.
- Test clean install and populated-version upgrade, interruption/retry, worker queue/schema compatibility, permission policy, and rollback/restore consequences. Long backfills need progress, bounded batching, and resumability.
- Do not edit migrations already applied to a shared environment. Fix forward with a new reviewed migration. A down script is not automatically safe recovery after new writes; restoring may lose data and needs a documented procedure.
- The API must eventually advertise/support a defined desktop version range. Do not remove contract fields or formats while supported installed clients still depend on them.
- Preserve drafts and reject incompatible operations gracefully. Coordinate server/schema/worker/desktop changes and document customer update order.
- Signed versioned Windows binaries, verified update manifests/artifacts, a customer-controlled feed or manual installers, and a tested support matrix are release requirements—not implemented current features.

## 7. Backup, restore, retention, and disaster recovery

- Coolify deployment management is not proof of an application-consistent backup. Back up PostgreSQL **and** attachments plus necessary configuration, credentials, and encryption-key recovery under restricted access.
- Protect backups with encryption, off-host storage, least privilege, tested key recovery, and a defined retention policy. Do not put backup archives/key material in Git or general CI artifacts.
- Preserve compatible DB/file versions and references. Define how backups are made consistent during writes, how source sync is paused/reconciled, and how recovery avoids duplicate external actions.
- Define required RPO/RTO with the customer before making reliability promises. The blueprint has not selected these targets; do not invent a contractual number in implementation.
- Run restoration rehearsals against isolated approved targets and verify login, content/attachments, permissions, governance snapshots, search/reindex behavior, jobs, and version compatibility. "Backup file exists" is not a restore test.
- Backups containing production secrets/data remain sensitive even on staging. Prevent restored connectors/jobs from writing to external production systems until explicitly re-enabled and reconciled.
- Model weights may be reproducible downloads, but air-gapped/private operation may require an approved model/package mirror with checksums/licenses. Do not assume network access during recovery.
- Document deletion/retention effects on backups and restore-time tombstone/revocation handling. Restoring old snapshots must not silently reactivate access or erased content.
- A single Coolify host is a pilot single point of failure. HA/failover is a separate accepted architecture/operations project, not an automatic capability of Compose.

### Organization deletion (ADR 0044)

For an isolated rollout, apply operator migration `0119` with the trusted bootstrap owner.
Provision a dedicated NOINHERIT worker login with membership in `arden_organization_purge_worker`
and its URL in `ARDEN_ORGANIZATION_PURGE_DATABASE_URL`. Keep the runtime and notification logins
separate. Set `ARDEN_ORGANIZATION_PURGE_ENVIRONMENT` to the Python AI environment and configure
the usual AI URL and service token. Give the AI replica a durable, writable local volume and
set `ARDEN_AI_ORGANIZATION_FENCE_PATH` to a database file on that volume. Its process lock must
cover the sole writer for the installation's configured Chroma collection. Use the same
volume across AI restarts.

Set `ARDEN_ORGANIZATION_DELETION_LEDGER_DIRECTORY` to an independently protected persistent
directory and `ARDEN_ORGANIZATION_DELETION_INSTALLATION_ID` to its stable installation UUID.
Provision the directory with an `installation-id` file containing that UUID. Protect the
directory from other processes and back it up independently of the stores being restored. It
must support durable file and directory sync and atomic hard links. Move it with the installation
and preserve newer records from outside the restore snapshot. Keep the bounded six-month backup
and replica policy and verify restore and receipt cleanup before setting
`ARDEN_ORGANIZATION_DELETION_RETENTION_VERIFIED=true` and
`ARDEN_ORGANIZATION_DELETION_ENABLE_SCHEDULING=true`. Scheduling also requires lifecycle SMTP
and a healthy compatible AI and worker capability. Enablement is per installation and stays off
on shared demo environments. `ARDEN_ORGANIZATION_DELETION_PAUSE_PURGE=true` pauses new claims
and disables scheduling while retaining existing access locks.

Before opening a restore to traffic, keep Core and its workers stopped in the isolated target.
Bring up only its Chroma and fenced AI service, attach the current external ledger, and set
`ARDEN_RESTORE_DATABASE_URL` to the restored PostgreSQL bootstrap connection. From the restored
release checkout run:

```sh
pnpm --filter @arden/api exec tsx src/root/reconcile-organization-deletion.ts <restored-database-name>
```

An uncertain schedule/cancel, ledger mismatch, missing volume, or failed AI erasure blocks
reopening. Reconcile it using newer trustworthy transition evidence before rerunning the command.
Core checks the configured ledger on startup and refuses a database whose tenant state disagrees.
The command reapplies access locks and the original deadline, resets restored purge journals to
recheck external cleanup, replays confirmed cancellations, and erases due indexes even if the
restored DB no longer contains those tenants. Complete the storage and worker checks on the
isolated target before allowing API or indexing traffic. An unknown Chroma write outcome
requires an operator to quiesce and reconcile the Chroma writer before restarting cleanup.
Keep the fence record while older stores could be restored. Never remove fence or ledger data
as part of replacing a service container.

## 8. Observability and operational safety

- Provide bounded liveness/readiness checks, request errors/latency, queue depth/age/failures, source sync lag, extraction/indexing state, disk/volume capacity, model latency/errors/concurrency, and auth/security/audit alerts as features appear.
- Logs/metrics/traces must avoid private bodies/prompts/tokens/credentialed URLs. Use safe IDs/correlation metadata and customer-controlled destinations; optional external telemetry needs explicit approval.
- Configure sensible per-organization limits and backpressure for uploads, extraction, graph/search queries, exports, inference, and connector backfills. Show actionable failure/staleness state to the user.
- Gracefully stop API, database pools, streams, and workers. Jobs need cancellation/draining/retry semantics so deployments do not silently lose acknowledged work.
- Diagnose with read-only checks first. Never delete user data, reset production, rotate customer credentials, upgrade infrastructure, or send external notifications as an assumed debugging step.
- For destructive maintenance, resolve exact targets, verify scope/environment/backups, obtain applicable authorization, prefer recoverable operations, and report what was removed and recovery options.
- Maintain customer-facing install/upgrade/backup/restore/troubleshooting runbooks as implementation matures. Do not label planned procedures as tested; record the actual release/environment used for rehearsal.


## Core indexing database capability

Workflow integration adds migration 0022 after the publication baseline. It changes review authority,
not stored content ownership or active publication pointers. Preserve its legacy pending rule and
rehearse clean-install/populated-upgrade runtime-role cases before shared rollout. Migration 0022
remains `operator` in the automatic migration policy until a separate review explicitly approves
another class. A branch merge does not change an environment's applied migration ledger or prove
backup readiness. Never replay the grouped 0018–0021 reset against populated staging merely to apply
0022; use the exact reviewed forward migration with coordinated backup and recovery evidence.

Provision a distinct non-superuser login for each environment's Core indexing worker after the
reviewed schema migrations, using an administrator session and a privately generated password.
The API request login keeps only its existing `arden_runtime` membership; do not grant it the
indexing capability. The indexer role can execute only the reviewed claim/complete/fail functions,
not read private document tables directly. For example, with placeholders replaced:

```sql
CREATE ROLE arden_index_worker LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
-- Set the password privately through the administrator's secure credential workflow.
GRANT arden_indexer TO arden_index_worker;
GRANT CONNECT ON DATABASE app_database TO arden_index_worker;
```

For the embedded Core worker, set the private `ARDEN_INDEX_DATABASE_URL` to that login's app
database connection alongside `ARDEN_AI_URL` and `ARDEN_AI_SERVICE_TOKEN`. Its separate pool
has a bounded connection wait; transactions bound SQL/lock waits. The standalone worker uses its
own `DATABASE_URL` with the same indexer login and must not run concurrently merely as a duplicate
of the embedded worker. No worker/database credentials belong in GitHub build jobs or client bundles.
Idle connection errors on the embedded worker's separate pool are logged without database error
details; they do not terminate Core. Subsequent polls reconnect. The disposable built-process
regression terminates an actual idle worker backend and checks API readiness and reconnection.

Both entry points default to a 300-second lease; `ARDEN_INDEX_LEASE_SECONDS` accepts 180–600
seconds, longer than the 120-second bounded AI call with a completion margin. Monitor local storage
and database latency; an unhealthy filesystem is not a latency guarantee. No AI configuration means
Core indexing is disabled and answers unavailable. A partial AI origin/token pair fails explicitly. If AI is enabled but the separate worker connection is missing, the API remains available and logs that embedded indexing is disabled; provision the worker before expecting new publications to activate.

Migration 0021 preserves earlier migration history, serializes activation per draft and prevents a
delayed older job from replacing any newer published snapshot, including after unpublication.
`SUPERSEDED` denotes historical approved snapshots replaced by a newer publication; it is distinct
from indexing failure. Superseded jobs fail terminally without retrying model work. The legacy
unordered function is no longer executable by the worker. Existing publications are not automatically
republished or repaired; review any pre-existing stale pointer separately. Core and web must be
released together for the expanded state contract. A live schema upgrade still requires a separate
reviewed backup, compatibility/recovery plan and explicit authorization; this guide is not consent.

## Published-date AI contraction (0063)

Migration0063 is operator-only under [ADR0030](../decisions/0030-published-date-ai-sources.md).
It removes the chat scope column and obsolete temporal lineage, replaces the
eligibility policies/helper and maintenance publication proof, and clears retired
Effective Date keys from mutable drafts. Frozen metadata, publications, chat turns,
evidence, files and generation IDs remain. The trusted routine inventory becomes47.
Rehearse a full backup restore, rollback and upgrade with old chat/publication data,
then test real runtime workflows after the ownership handoff. Do not edit applied
SQL or transfer trusted executors. Core/web/desktop must roll out together: older
clients send a retired field, and older Core expects the removed column/helper.
No reindex or AI service contract change is needed. Recovery uses matching reviewed
code/schema or the protected pre-upgrade backup. This local implementation is not
approval or evidence of applying0063 on a shared environment.

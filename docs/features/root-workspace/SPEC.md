# Root workspace — screens for the installation Root (ADR 0041)

- Spec revision/date: 7 / 2026-12-03. Revision 2 applied a first independent cross-review; revision 3 applies a second one and folds every change into the body. Revision 4 applies [ADR 0043](../../decisions/0043-self-approval-permission.md): Root's own submissions in Reviews and in the pending count, the Self-approval column, and the sidebar hint before an organization is chosen. Revision 5 (maintainer request, 2026-12-02: the Root UI must match the member UI) renders the sidebar as the member navigation island and moves sign-out into the member account menu; groups, routes and behaviour are unchanged. Revision 6 (2026-12-03, same request: "giống giao diện luôn") adds the member collapse toggle, gives the page column the member top bar, status-island position, gutters and scrolling, and keeps organization cards inside their border. Revision 7 (2026-12-03, maintainer request: show the organization ID on its card and make Overview and Service health read as dashboards) adds the copyable ID row (RW-AC1) and the dashboard layouts (RW-AC12, RW-AC13); report data and routes are unchanged.
- Decision state: **accepted** by the maintainer on 2026-12-01 after two cross-reviews and a grilling session (G1–G15). Implements accepted [ADR 0041](../../decisions/0041-root-and-iam-administration.md) without changing an accepted contract.
- Originator and decision owner: requesting project maintainer, who on 2026-12-01 asked for designed Root screens and a full plan decided that "Needs Root" includes organizations with no Organization admin, and accepted grilling decisions G1–G15 (below). Record author: coding agent. Approval: given on 2026-12-01.
- Baseline: `origin/staging` `03b2408` (slices A–F merged in `b75215a`; migrations `0001`–`0107`); `origin/main` `2b796c9`.
- Delivery: implemented on PR #150 (draft, `feat/root-workspace-ui`) with migration `0108`. Browser and desktop walkthroughs, rehearsal and deployment remain (PLAN Task 15). Plan: [PLAN.md](PLAN.md).

## Goal

From one calm, audited workspace, Root can:

- pick an organization;
- read every publication in it;
- review submissions (including Root's own under [ADR 0043](../../decisions/0043-self-approval-permission.md)) and work Flow 4 Maintenance (`RW-AC12`, [ADR 0046](../../decisions/0046-flow4-governance-alignment-and-hybrid-case-linking.md));
- contribute under a responsible department it chooses, and manage its own contributions;
- ask Arden across the organization;
- govern Organization admins and read its notices.

Before Root does anything that notifies someone, the screen says who will be told.

Out of scope:

- several Roots, or Root on member routes;
- notifying authors when Ask Arden cites their documents (B5);
- an Arden Cloud operator role;
- new tables.

Deferred, with reasons:

- Root Private notes: ADR 0041 allows them, but the handoff has no Root use case for them.
- ~~Maintenance cases inside Root Reviews~~ *(Superseded on 2026-12-02 by [ADR 0046](../../decisions/0046-flow4-governance-alignment-and-hybrid-case-linking.md); implemented in PR `#163` / migration `0112`; see `RW-AC12` below.)*
- Suspending, archiving and restoring organizations (G9, Linear ARD-89): needs its own rules for members, pending work and undo. The separately accepted [organization-deletion workflow](../organization-deletion/SPEC.md) (ADR 0044, 2026-12-01) now specifies deletion only. Slice 1 (migration `0111`) adds Root preview/schedule/cancel from the organization list with scheduling disabled outside tests; it does not add those three commands to this release.

## Approach

| Option | What it is | Verdict |
| --- | --- | --- |
| **A. Root workspace inside the System Console (chosen)** | A Root shell renders the existing member feature components with `setOrganizationApiScope("root")`, so every request uses the audited `/api/v1/root/organizations/:id/*` forward | One permission rule per action, no member-session bridge, reuses tested screens |
| B. Mount the member `ArdenShell` for Root | Give Root a synthetic member session | Rejected: ADR 0041 rejects Root on member routes; `/me`, Realtime and session code would need a Root branch |
| C. Dedicated Root-only pages | New components per screen | Rejected: duplicates Library, Review, Draft and Ask logic and tests |

A `RootOrganizationContext` adapter supplies what member screens read from the member session today:

- the organization;
- every active department;
- `isRoot: true`;
- `primaryDepartmentId: null`;
- no notification bell or Realtime.

## Information architecture

- **Sidebar.**
  - Presentation: the member navigation island (`AppSidebar` classes, icons and widths, including the 224px and 72px icon-rail breakpoints), with the member collapse toggle that narrows it to a 56px rail. While collapsed the switcher card leaves the tab order; `Ctrl K` / `Cmd K` still opens the palette, and focus returns to the toggle.
  - Top: the member workspace card is the organization switcher. It shows the organization's initials and name (or All organizations) with a `ROOT` chip and opens a `Ctrl K` / `Cmd K` palette.
  - **Organization** group: Library, Reviews (pending count), Contribute, Ask Arden, Notices (unread count). These stay disabled, using the disabled text token with `aria-disabled` and no container opacity, until an organization is chosen. Until then a muted hint under the group label reads "Choose an organization to use Library, Reviews, Organization admins and the other organization pages". Its "Choose an organization" button opens the switcher palette, and the disabled items point to the hint with `aria-describedby`.
  - **Govern** group: Organization admins, Administration.
  - **Installation** group: All organizations, Overview & reports, Service health. Service health shows a visible status label.
  - Footer: the member account menu with Root's name and role; its only action is **Log out**.
- **Views.** `rootView` takes one of these values:
  - `"organizations"`
  - `"library"`
  - `"reviews"`
  - `"contribute"` (with tabs `"new"` and `"mine"`)
  - `"ask"`
  - `"notices"`
  - `"iam"`
  - `"administration"`
  - `"reports"`
  - `"health"`

  `"reports"` hosts all nine existing System Console report sections with their date filters and organization detail.
- **Landing.** After Root signs in, the workspace opens **Organizations** (ADR 0041 "Root sign-in"), unless G13 returns it to the screen it was using. Opening or creating an organization lands on its **Administration** view, as ADR 0041 states.
- **Status island.**
  - Position: the centre of the member 76px top bar, as in the member app (revision 6; previously bottom centre). It shows the organization's initials and a `<organization> | <page>` breadcrumb; the audit copy below sits at the bar's right end.
  - Copy: `Root in <organization> · Every action is audited`, with a Switch action.
  - Behaviour: the audit copy is `role="status"`, polite, and truncates with its full text as a title on narrow bars. The bar sits above the page, so it never covers controls.
- **Visual system.**
  - DESIGN.md Island tokens only.
  - Violet only for the active place, the primary action, AI work and focus. "New" tags and unread counts are neutral.
  - Status uses labelled sage/amber/coral/blue tags.
  - Readable text uses the muted token or brighter, never the disabled token.
  - No gradients and no decorative analytics.
- **Shared styles.** Member feature screens inside the Root workspace are wrapped in `.arden-app-shell.arden-island-embedded`, so they keep every Island token and component rule. One override resets the few layout properties set on `.arden-app-shell` itself (grid, minimum height, background, transition). This replaces moving about 650 selectors to a new theme class: the member app is untouched.
- **One `<main id="arden-main">`.** Embedded member pages render a `<div>`. Embedded `OrganizationAdminPage` omits `WorkspaceTopbar`, and with it the dead Ask toggle and its `Ctrl K` listener.

## Screens and acceptance

| ID | Screen | Observable requirement | Reuses | Link |
| --- | --- | --- | --- | --- |
| RW-AC1 | Organizations | Cards show status, members (excluding Root), active departments, the full organization ID with a Copy organization ID button (label becomes "Organization ID copied" briefly, or says the copy failed and the ID can be selected manually), pending reviews, unread Root notices and Organization admins. Filters: All, Needs Root (pending reviews, unread notices, or no Organization admin), No Organization admin, Suspended, Archived. Archived organizations are hidden until the Archived filter is chosen. Suspended and archived cards are read-only and cannot be opened. Arrow keys move between cards; Enter opens. Empty state offers Create organization; creation opens the new organization's Administration | `listRootOrganizations` (extended), `createRootOrganization` | F02-AC8, Root sign-in |
| RW-AC2 | Organization switcher | The palette searches by name; Enter switches; Escape closes and returns focus. Switching clears per-organization state and drops late responses. Disabled while invitations are sending | — | F06-AC9 |
| RW-AC3 | Library | Lists every current publication (`GET /knowledge/published` with `scope` omitted) plus expired ones from the renewal list. Department chips with counts; Readers and Status filters. The Readers column labels Organization, Department, Selected members and unknown. Expired rows resolve the department name from context, show `Expired <date>`, and show `—` for fields the renewal list lacks. The detail island says, before opening, that opening the full text or an earlier version sends another author one notice per document per UTC day (none for Root's own documents) | `KnowledgeLibraryBrowse`, `listPublicationRenewals` | F06-AC10, B4 |
| RW-AC4 | Document and versions | Open document uses the forwarded detail route, which records the Root view. Any 5xx shows "Couldn't open the document" and no content; 410 shows the expired notice. Version history lists earlier versions, view only | `KnowledgeDocumentDetail`, `listPublishedVersions` | F06-AC10, F05-AC8, ADR 0040 rule 4 |
| RW-AC5 | Reviews | Pending submissions grouped by department, plus a Decided tab. Root's own submissions appear like any other, and Root may decide them ([ADR 0043](../../decisions/0043-self-approval-permission.md), F05-AC10; this replaces the earlier F05-AC5 exclusion). Detail shows changes with visible `+` / `−` prefixes, review assist, a comment, and Reject / **Approve** (publication follows indexing). 409 shows a reload prompt | `ReviewList`, review detail, `ReviewChangesSection` | F05-AC10, F06-AC12, ADR 0043 |
| RW-AC6 | Contribute → New | Two paths: a rich-text draft (shared draft editor) and a PDF submission (`RootPdfSubmissionForm`). A required Responsible department picker lists every active department, with member counts computed client-side from active members' primary `departmentId`. `responsibleDepartmentId` is always sent for Root. Target readers, type, version, expiry, optional Document summary ([ADR 0047](../../decisions/0047-document-summary-and-navigation-consolidation.md)). A notice says Root can decide its own submission under Reviews, or a reviewer with a matching grant decides it ([ADR 0043](../../decisions/0043-self-approval-permission.md)). With zero departments, a message links to Administration | draft editor, `RootPdfSubmissionForm` | F06-AC11, ADR 0043, ADR 0047 |
| RW-AC7 | Ask Arden | Scope bar: "Answering from all N current publications". Tag: "Requests audited · authors aren't notified when cited". The sources panel warns that opening a source's full text notifies another author once per document per UTC day. Graph and workflow hand-off buttons that the Root workspace cannot serve are hidden | `AskArdenPage`, `CitationSourcesPanel` | F06-AC10, B5 |
| RW-AC8 | Organization admins | A matrix of admins × seven permissions (Members, Departments, Reviewer grants, Document governance, Sharing configuration and, under [ADR 0043](../../decisions/0043-self-approval-permission.md), Self-approval and, under [ADR 0048](../../decisions/0048-iam-review-all-submissions.md), Review all submissions). Self-approval and Review all submissions start off for every admin, and the console's "Add with default permissions" leaves them off. Each toggle is a `<button role="switch" aria-checked aria-label>`. Changes are staged (amber ring) and committed with one Save / Discard bar; a failed save keeps them staged. A Make Organization admin picker; removal from the row menu | `listIamAdmins`, `setIamAdminPermissions` | F02-AC6, ADR 0043, ADR 0048 |
| RW-AC9 | Notices | A timeline of the notices Root actually receives: Organization admin own-department changes, review requests, maintenance-case updates (escalated only when no eligible reviewer or `IAM_DOCUMENT_GOVERNANCE` admin exists), and notices about Root's own contributions (expiry, renewal on behalf, inspections or withdrawals of documents Root authored). Every notification type has a labelled tag, with a fallback. Selecting a notice opens its target inside the workspace when supported. Mark all read; Load older notices | `listNotifications` (paginated) | F05-AC7, F05-AC8 |
| RW-AC10 | Renewal on behalf | Library offers Request renewal for another author's expired document only when no active Organization admin holds Document governance. PostgreSQL enforces the same rule | renewal routes | F05-AC9 |
| RW-AC12 | Overview dashboard | Overview & reports → Overview leads with four key figures (Organizations with active count, Current publications with how many are past their expiry date, Waiting for review, AI requests with estimated cost or "Cost unavailable: usage data incomplete"). Panels follow: Organizations by status (a segmented bar with a legend), Contribution outcomes (approved, pending, rejected as meters of the submitted total), Knowledge, AI usage, and Answer feedback (share rated helpful). Each panel names its scope: "Now" for current counts, the chosen date range for submissions, AI usage and ratings. Missing values show "—", and an empty period says so | `getSystemConsoleReport("overview")` | G1 |
| RW-AC13 | Service health dashboard | One verdict ("All systems operational" or "N checks need attention") with the check time and a Refresh button; Database, Authentication and Arden-AI cards with a status label and response time; Indexing and Notification queue cards with pending, running (indexing), failed and the oldest pending job's wait. No date range: health is a live check and always requests its own last-30-days window, so an invalid custom range on another report never blocks it. A failed check keeps a Retry action beside the error | `getSystemConsoleReport("health")` | G1 |
| RW-AC11 | Contribute → My contributions | Root's unsubmitted drafts (reopen, delete), submissions (pending, rejected, approved; withdraw pending) and published documents (update, change readers, withdraw, renew). An update keeps or lets Root re-pick the responsible department | `listKnowledgeDrafts`, `listKnowledgeSubmissions`, `MyContributions`, document actions | F06-AC11, B1 |

## Grilling decisions (maintainer, 2026-12-01)

| ID | Decision |
| --- | --- |
| G1 | The surface is called the **Root workspace** everywhere; "System Console" is retired from the interface and the report screens become **Overview & reports** |
| G2 | Authors see who decided: "Approved by Root" / "Rejected by Root", with Root's comment, in notices and history |
| G3 | Archived organizations are hidden by default, shown under an **Archived** filter, read-only and not openable (as Suspended) |
| G4 | In the Root workspace, `Ctrl K` / `Cmd K` opens the organization switcher and `/` focuses search |
| G5 | Contribute with zero departments shows a short message and a **Go to Administration** button; departments are never created inside the draft form |
| G6 | Switching organization with unsaved changes (draft fields, staged IAM toggles) asks first: "You have unsaved changes in <organization>" with **Stay** and **Discard and switch** |
| G7 | Root's Ask Arden history is per organization; switching shows only that organization's conversations |
| G8 | Supported sizes: Windows desktop at 1024px and wider, web at 768px and wider; below 768px the workspace shows "Use a larger screen for the Root workspace." |
| G9 | Suspending, archiving and restoring organizations is out of this release; the workspace only shows status. Tracked as Linear ARD-89. F02-DEL/ADR 0044 specifies a separately accepted deletion workflow, of which slice 1 is implemented with scheduling disabled; [spec and plan](../organization-deletion/SPEC.md) |
| G10 | The G6 unsaved-changes prompt (Stay / Discard) also guards Sign out and closing the desktop window or browser tab |
| G11 | Five minutes before the session ends, Root sees "Your session ends in 5 minutes. Save your work." Unsaved text is never stored on the device as a backup |
| G12 | Removing an organization's last Organization admin asks first: "Nobody else will be able to manage <organization>. It will appear under Needs Root." with Cancel / Remove |
| G13 | After signing in again, Root returns to the organization and screen it was using. If that organization can no longer be opened (suspended, archived or unavailable), Root lands on Organizations with a short notice |
| G14 | The session cannot be extended: after 24 hours Root always signs in again; the G11 warning only asks Root to save |
| G15 | Every Root screen has its own address (for example `/root/organizations/<id>/reviews`), so reload, Back and Forward keep the screen, matching the member app's addresses (Linear ARD-86) |

## States every screen covers

- **Loading:** skeleton rows with no layout shift.
- **Empty:** no organizations, no publications, no pending reviews, no notices, no Organization admins, no departments.
- **Error:** with Retry.
- **Unavailable (404):** "Root access isn't available for this organization".
- **Stale write (409):** a reload prompt.
- **Expired publication (410):** the expired notice.
- **Long names and many departments:** chips wrap; cards and cells truncate with a tooltip.
- **Narrow widths (G8):** at 1024px on desktop and 768px on web, the sidebar collapses to icons and the detail island becomes a sheet; below 768px only the larger-screen message shows.
- **Interaction:** keyboard-only use, visible focus, and `prefers-reduced-motion` (no island morphing).

## Data rules

- **API-backed fields only.** Build only fields the API returns or that this spec adds. The mockups are illustrations; where they differ from this spec, this spec wins.
- **Organization summary.** `arden_system.list_root_organizations(uuid)` keeps its first four columns (`organization_id, name, status, created_at`) and adds:
  - `member_count`: active memberships, excluding Root's hidden membership;
  - `department_count`: active departments;
  - `pending_review_count`: every `PENDING_REVIEW` submission, including Root's own since migration `0109` (ADR 0043; `0108` excluded them);
  - `unread_notice_count`: unread notifications addressed to Root's membership;
  - `iam_admin_count`: same rule as `list_iam_admins`.

  Each count is one correlated subquery, so rows never double count.
- **Root departments.** `getKnowledgeOptions` returns every active department for Root, with `primaryDepartmentId: null`.
- **Renewal guard.** A `BEFORE INSERT` trigger on `review_submission` mirrors Core `renewalAuthorizedWithoutAdmin`: a Root on-behalf renewal is refused while another active Organization admin holds Document governance. It covers `request_publication_renewal` and any direct insert; a replay inserts nothing. Core computes the matching `can_renew` hint for Root, so Root still sees expired items.
- **Root display name.** `renewal_member_name`, `review_submission_authors` and `list_publication_author_names` return `Root` for the Root membership, matching `admin_notice_name`. This replaces the synthetic `.invalid` email.
- **Root Ask Arden.** `arePublishedVersionsAvailable`, `PgSurfaceHydrator.loadActor` and `computeCanRenewByDocument` honour `isRoot` and F05-AC9. Root's conversations are stored on its hidden membership, like any member's.
- **Desktop.**
  - `/api/v1/root/*` uses the `system` cookie scope.
  - Root-forwarded paths get the same response limits and timeouts as their member paths.
  - The web `askArden` call passes a 120-second timeout; the desktop call passes none, because the desktop main process owns that timeout.

## Verification

- Component tests for every state above.
- Root-scope request tests: every call goes through `/api/v1/root/organizations/...`.
- Accessibility assertions: switches, diff prefixes, disabled items, status labels.
- Desktop cookie, limit and timeout tests.
- Real-PostgreSQL tests for:
  - the migration changes;
  - Root department options;
  - Root earlier-version reads;
  - Root Ask Arden answer and reload over a `SELECTED_MEMBERS` publication.
- Browser and Windows desktop walkthroughs, with screenshots at 1440px, 1024px and 768px.

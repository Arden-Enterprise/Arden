# 0041: One installation Root and permission-scoped Organization admins

Status: accepted
Terminology update 2026-12-05 (agreed with the team): the product and UI name "IAM admin" is now "Organization admin" in this and later decisions (0043, 0048). Only the name changes: `IAM_*` permission codes, `/iam-admins` routes, `ORG_ADMIN` and the "IAM administration" model name stay as written.
Superseded in part by: [0043](0043-self-approval-permission.md) (2026-12-02): rule B1 and the "Decide own submission" row. Root decides its own submissions, an Organization admin decides theirs only with the Root-toggled Self-approval permission, and ordinary reviewers never decide their own. Refined by [0048](0048-iam-review-all-submissions.md) (2026-12-04): an Organization admin with the Root-toggled Review all submissions permission acts as a reviewer for every department without a grant.
Date: 2026-11-30
Decision owner/approval: requesting project maintainer. In a design session held 2026-11-28 to 2026-11-30 the maintainer compared the current model (System Admin, Org Admin, admin self-approval) with the Root + IAM model in a side-by-side table, then settled every open point listed under Decision. The agreed rules were written into a team brief dated 2026-11-29 and closed on 2026-11-30 ("Đã chốt ngày 30/11/2026"). Team consultation: the brief was shared with the team as a Markdown copy; team responses are not recorded.
Brainstorm originator / record author: the project maintainer raised the two complaints and the two-tier model; teammate Kiệt researched market practice (Slab, Guru, Tettra, Confluence admin key, Notion content search, AWS root/IAM). Record drafted by the coding agent from the agreed brief.
Approval evidence and exact source revision: maintainer agreement in that session and the closed brief (private team document, not linked from this public record), against `origin/staging` `e4104f4` and `origin/main` `2b796c9`.
Implementation: slice B merged into `staging` (PR #135, migration `0095`); slice C1 (PR #138, `0096`) and C2 (PR #139, `0097`, review fixes in `0098`) merged. Slice D (Root user, migrations `0099` and `0100`, Root route group, console organization and IAM management) merged in PR #142. Slices E (notices, `0104`) and F (single Root, setup and recovery command, `0105`) merged together in PR #145 (`b75215a`). The Root workspace screens are specified in [docs/features/root-workspace](../features/root-workspace/SPEC.md) and delivered on PR #150 with migration `0108` (organization summary, PostgreSQL renewal-on-behalf guard, Root display name).
Supersedes / superseded by: supersedes in part [0005](0005-mainflow-1-organization-membership.md), [0010](0010-audiences-and-system-administration.md), [0011](0011-permission-aware-publication-and-semantic-documents.md), [0014](0014-author-owns-shared-drafts.md), [0023](0023-organization-admin-governance-access.md), [0024](0024-admin-only-direct-withdrawal.md), [0032](0032-expired-documents-renewal-and-home-columns.md) and [0033](0033-reviewer-self-approval.md), as listed in [Superseded parts](#superseded-parts). Target Readers ([0039](0039-remove-reader-group-management.md)), reviewer grant scopes ([0013](0013-audience-breadth-review-levels.md), [0015](0015-organization-wide-reviewer-grants.md)), the 0033 §3–4 audit rules (ordinary reviewer self-approval, 0033 §1, is removed by [0043](0043-self-approval-permission.md)), owner-private personal items and the publication lifecycle (0011, [0040](0040-published-version-history-and-update-review-diff.md)) are unchanged.

## Context and requirement

Two problems prompted the change:

1. **Admins approve their own work.** Under 0011 and 0033 §5 an Organization Admin may decide every submission, including their own. Because Arden publishes automatically after approval, an Admin can publish a document with no second person.
2. **Admins can read quietly.** An Admin can move into another department and read its department-only documents, and an audited inspection (0023) is not seen by the author because 0024 deferred inspection notifications.

At the same time the installation has no account that can act everywhere: a System Admin (0010) is read-only and has no membership, any member may create an organization (0005), and every Org Admin has the same rights.

Market practice (researched by the team): Slab, Guru and Tettra make an admin an ordinary user with extra management rights; Confluence's admin key bypasses page restrictions with audit and notifies the page owner; Notion lets owners see content metadata and advises few owners; AWS separates one root user from IAM users who hold only granted permissions. The AWS comparison is from general knowledge and was not rechecked against AWS documentation.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep Org Admin + read-only System Admin | No migration | Both complaints remain; no installation-wide owner |
| Org Admin loses self-approval only | Closes complaint 1 | Department hopping stays silent; no Root; all admins stay equal |
| **Root + permission-scoped Organization admins, no admin self-approval, author notified on content access (accepted)** | Closes both complaints; one accountable owner; least privilege for everyone else | New permission model, migration, Root org selection, notifications, CLI recovery |

Arden is stricter than the researched products in one place: because approval publishes automatically, no admin may approve their own submission, and an Organization admin may not grant themselves a reviewer grant.

## Decision

### Roles

| | Root | Organization admin | Member |
| --- | --- | --- | --- |
| Number | Exactly one per installation | Many; each belongs to one organization | Many |
| Department | Not required | Yes; may change their own (rule B3) | Yes |
| Create organizations | Yes | No | No |
| Create/disable Organization admins and toggle their permissions | Yes | No | No |
| Administer the organization | Everything | Only the enabled permissions | No |
| System Console | Yes | No | No |
| Contribute, private notes | Yes; picks the responsible department from **all** departments when creating a draft | Yes, by own department | Yes, by own department |
| Library | **Every** published document of the selected organization, all or filtered by department | By Target Readers | By Target Readers |
| Ask Arden | Answers from **every** published document of the selected organization | By Target Readers | By Target Readers |
| Decide submissions | Other people's submissions in every department, without a grant | Only with a matching reviewer grant (refined by [0048](0048-iam-review-all-submissions.md): every department without a grant while Root has enabled Review all submissions) | Only with a matching reviewer grant |
| Decide own submission | No (superseded by [0043](0043-self-approval-permission.md): Yes) | No (superseded by 0043: only with the Self-approval permission, without a grant) | Yes with a matching grant (0033; superseded by 0043: never) |
| Read outside own scope | Not needed | Audited inspection with reason; author notified | No |
| Governance catalog (metadata) | Yes; author not notified | If enabled; author not notified | No |
| Direct withdrawal (0024) | Yes; reason + author notified | If enabled; reason + author notified | No |
| Audit | Every action | Every administrative action | As [0035](0035-audit-only-consequential-actions.md) |

1. **Root** merges the System Admin role. It acts with full rights in every organization of the installation, like an AWS root user, and every Root action is audited. The only limit is that Root cannot decide its own submissions; a matching reviewer or an Organization admin with a matching grant decides them. *(Superseded by [0043](0043-self-approval-permission.md): Root decides its own submissions too.)*
2. **Only Root creates organizations.** One Root owns many organizations. Creating an organization no longer makes the creator its admin.
3. **Organization admin** is an ordinary member plus permissions that Root toggles individually. The permission list is complete:
   - **Members:** invite, deactivate, assign departments.
   - **Departments:** create, edit, delete.
   - **Reviewer grants:** grant and revoke other people's grants.
   - **Document governance:** catalog, inspection, direct withdrawal (0023, 0024).
   - **Sharing configuration:** direct-share limits ([0034](0034-share-button-direct-share-and-private-pdf.md)).
   - **Self-approval** (added by [0043](0043-self-approval-permission.md)): decide one's own submissions without a reviewer grant; off by default.
   - **Review all submissions** (added by [0048](0048-iam-review-all-submissions.md)): act as every reviewer grant, deciding other people's submissions in every department; off by default.
4. **Reading scope.** Root's "every document" covers shared publications only. Other people's private notes and private items, and other people's unsubmitted drafts, stay owner-private; Root reaches a draft only as a reviewer of its submission. An Organization admin reads by Target Readers, like any member.
5. **Members and ordinary reviewers** are unchanged. *Superseded in part by [0043](0043-self-approval-permission.md):* reviewer self-approval under 0033 §1 is removed, so an ordinary reviewer never decides their own submission.

### Blocking rules

- **B1 No admin self-approval.** *(Superseded by [0043](0043-self-approval-permission.md).)* Root and Organization admins cannot decide their own submissions of any request type (`CONTENT`, `READER_CHANGE`, `WITHDRAWAL`, `RENEWAL`), even when they hold a matching reviewer grant. Ordinary reviewers keep 0033.
- **B2 No self-granted review authority.** An Organization admin cannot grant themselves a reviewer grant. A grant for an Organization admin comes from Root or another Organization admin.
- **B3 Department change is visible.** An Organization admin may change their own department, for example to contribute. Every change is audited and **Root is notified**.
- **B4 Metadata is quiet, content is not.** Viewing the governance catalog is audited only. Opening another person's document detail is audited **and notifies the author**: Root opening it from the Library, or an Organization admin opening it through inspection with a reason. Direct withdrawal requires a reason and notifies the author. None of these needs anyone's approval. The 0023 inspection limits (15 minutes without use, 2 hours in total) are unchanged.
- **B5 Root citations in Ask Arden** are audited only and do not notify the author, like metadata. (Default chosen by the agent and flagged in the brief; the team did not object before this record. Change it only by amending this record.)

Accepted risk: an Organization admin who moves into department X can read X's department-only documents without the author being notified. The move itself is audited and Root is notified, so it remains traceable.

### Sign-in, setup and recovery

- **Root sign-in:** Root signs in, sees the list of the installation's organizations with a **Create organization** action, chooses one and lands on that organization's administration page. Organization admins and members sign in to their organization as today.
- **New installation:** First-Time Setup creates the Root account, then Root creates the first organization. The wizard does not suggest that Root invite a personal account.
- **Existing installation:** every current Org Admin becomes an Organization admin with **all** permissions. After the upgrade the operator runs First-Time Setup to create Root. No deployment has System Admin rows, so no System Admin migration is needed. Existing admin data is not deleted, because admins remain members.
- **Foundation:** the isolated System Admin identity (`arden_system.administrator`, migrations 0071–0074) becomes Root rather than being rewritten. Because Root now contributes and reviews, the System Admin no-membership invariant and `MANAGE_SYSTEM_ADMINS` (multiple System Admins) are removed.
- **Recovery:** a member or Organization admin forgotten password uses the normal email reset flow. Root uses the isolated `arden_system` identity rather than Supabase Auth and has no email reset, so a forgotten Root password or lost Root account is reset by a server CLI command; access to the server is the proof of owning the installation. The command is audited. An Organization admin cannot promote themselves to Root.

### Superseded parts

| Decision | Superseded part | Replacement |
| --- | --- | --- |
| [0005](0005-mainflow-1-organization-membership.md) | "Any authenticated member may create an organization. The creating account becomes its initial Org Admin." Org Admins manage members/departments | Only Root creates organizations; the creator does not become an admin. Organization admins manage what Root enables |
| [0010](0010-audiences-and-system-administration.md) | Read-only, no-membership System Admin; `INSTANCE_ADMIN`/`MANAGE_SYSTEM_ADMINS` and multiple System Admins; last-instance-admin protection | One Root with full audited rights; the no-membership invariant and `MANAGE_SYSTEM_ADMINS` are removed |
| [0011](0011-permission-aware-publication-and-semantic-documents.md) | "The assigned reviewer or Organization Admin may decide a submission … Organization Admin may self-approve as final authority"; Organization Admin unpublishes | Root decides others' submissions without a grant; Organization admins decide only with a matching grant; no admin self-approval (B1). Withdrawal by Root or an Organization admin with governance permission |
| [0014](0014-author-owns-shared-drafts.md) | Responsible department is always the author's primary department | Unchanged for everyone except Root, who has no department and chooses the responsible department from all departments when creating a draft |
| [0023](0023-organization-admin-governance-access.md) | Governance as a fixed Org Admin capability; Admin is not a default reader; no notification channel | Governance is a toggleable IAM permission; Root reads every publication; opening document detail notifies the author (B4); Root's Ask Arden uses every publication |
| [0024](0024-admin-only-direct-withdrawal.md) | Admin-only direct withdrawal; inspection notifications deferred | Direct withdrawal by Root or an Organization admin with governance permission, with reason and author notification; the deferral ends |
| [0032](0032-expired-documents-renewal-and-home-columns.md) | Organization Admins decide renewals | Organization admins decide renewals only with a matching grant; Root decides others' renewals without a grant; B1 applies |
| [0033](0033-reviewer-self-approval.md) | §5 "an Admin may decide everything, including their own submissions"; §4 `selfApproved` audit for Admins | No admin self-approval (B1). `selfApproved` remains for ordinary reviewers |

### Confirmed interpretations

The brief did not state these. The agent proposed each reading, and the maintainer confirmed them on 2026-11-30 after an explanation of renewal on behalf and of which IAM permission covers a department change.

1. **Renewal on behalf (0032 B3).** The Org Admin right to request a renewal on the author's behalf passes to Organization admins with the document governance permission. When the organization has no such Organization admin, Root requests it. Reviewers with a matching grant keep their 0032 right. (Maintainer: "gửi cho IAM hoặc root nếu không có IAM".)
2. **Own department change (B3)** needs the Members permission that Root enabled. An Organization admin without it is an ordinary member here and cannot change their own department.
3. **Organizations without an Organization admin are valid,** because Root can do everything. The last-Org-Admin protection is replaced by "Root cannot be removed except through the recovery CLI".
4. **Earlier versions (0040 rule 4).** Root may open earlier published versions of any document, view only.

### Root API surface

Decided by the maintainer on 2026-11-30 after comparing a separate Root API with Root using the member routes:

- Root keeps the isolated `arden_system` sign-in, server-side session, cookie and database role. All Root actions use their own route group (for example `/api/v1/root/...`): organization picker and creation, Organization admins, reading, review, contribution, Ask Arden and the System Console. Member routes do not change.
- Member and Organization admin sessions never reach Root routes, and a Root session never reaches member routes.
- Root routes differ only at the transport layer. They call the same domain and store functions as member routes, so each permission rule is defined once, and they audit every Root action at that single entry.
- Authorship and review rows reference memberships, so Root has one hidden membership per organization: created with the organization, no department, not listed among members, holding a ROOT role. Root drafts and decisions are recorded on it.
- Rejected: Root on member routes. It needs less code and the UI stays as is, but every member route and many RLS policies would gain a Root branch, a mistake there could widen member access, the isolated session would have to be bridged or dropped, and auditing every Root action would depend on each route.

Schema minimality applies: IAM permissions are expected to fit the existing `role`, `permission`, `role_permission` and `role_assignment` tables, and the hidden Root membership uses the existing `membership` table.

### Delivery plan

Agreed with the maintainer on 2026-11-30, one PR each into `staging`, in this order:

| Slice | Content |
| --- | --- |
| A | This record and the owning specifications |
| B | B1 and B2: no admin self-approval, no self-granted reviewer grant |
| C1 | IAM permissions: storage as one system role per permission, migration of Org Admins to Organization admins with all permissions, permission checks in Core |
| C2 | The same permission checks in PostgreSQL (RLS policies and reviewed definer routines) |
| D | Root: organization creation, organization picker, reading, review, contribution with department choice, Organization admin management (create, disable, toggle permissions) and its page |
| E | B3 and B4 notifications and audit, withdrawal notice |
| F | First-Time Setup for Root and the recovery CLI |

Slice C choices made by the maintainer on 2026-11-30:

- Until Root exists (slice D), an Organization admin keeps deciding other people's submissions without a grant, so no organization is left without a decider. Slice D removes it together with Root's arrival. B1 applies throughout.
- Permission checks are enforced in Core (C1) and in PostgreSQL (C2), in separate PRs.
- The API and page for creating Organization admins and toggling permissions belong to slice D, because only Root may use them.

Agent interpretation, to confirm: collection and Handbook curation (`knowledge_catalog` writes) and the governance views it relies on fall under **Document governance**, the closest permission in the complete list.

## Boundaries and consequences

Organization lifecycle extension (2026-12-01): [ADR 0044](0044-organization-deletion-and-retention.md) accepts the Root-only organization-deletion workflow with a 30-day recovery window. Its [separate specification and plan](../features/organization-deletion/SPEC.md) record slice 1 as implemented (migration `0111`, Root routes and UI, scheduling disabled outside tests); no new IAM permission or private-content bypass is created, and implementation prerequisites remain explicit; retention is 6 months for the receipt and backups. Suspend/archive/restore commands remain outside the delivered Root workspace.

- **Data and policy owner:** Core keeps AccessPolicy, authorship and review decisions. Root's all-publication reading and Ask Arden scope are enforced in Core's policy and passed to the AI service as an explicit policy, as every other reader; the AI container receives no new database credentials ([0012](0012-separate-python-ai-service-and-chromadb.md), [0037](0037-monorepo-ai-service-and-release-pipeline.md)).
- **Identity:** Root extends `arden_system.administrator`. How a Root session acts as an author, reviewer and reader inside an organization (for example an organization membership without a primary department) is an implementation design for the owning specification. It must keep the 2026-11-27 rule that member sessions never open `/api/v1/system/*`.
- **Database:** new permission storage, the B1/B2 checks in `validate_review_decision` and the grant routines, Root-aware RLS for reading and review, and notification types. Apply [schema minimality](../engineering/rules/engineering.md#database-schema-minimality): fit IAM permissions into existing tables first. Changes follow the [internal function execution contract](../engineering/security-and-data.md#database-ownership-is-an-execution-contract).
- **Surfaces:** API, desktop IPC allowlist, Root organization picker, Organization admin management page, author and Root notifications ([0025](0025-in-app-notifications.md)), First-Time Setup wizard and the recovery CLI.
- **Audit:** Root actions are audited beyond the 0035 consequential-action list; Organization admin administrative actions are audited.

## Verification and rollout

Evidence obtained (recorded per slice in [identity-and-access.md](../product/identity-and-access.md#f02f05f06-root-and-iam-administration-decision-0041) and [implementation-status.md](../engineering/implementation-status.md)):

- Real-PostgreSQL cases (disposable PostgreSQL 17 after full DDL ownership handoff): B1 refusal for Root and Organization admins across request types (`0095`, `0099`, `0100`), ordinary reviewer self-approval still allowed, B2 refusal (`0095`), IAM per-permission Core and PostgreSQL write refusals (`0096`–`0098`), Root hidden membership provisioning and all-publication reading without exposing private items or unsubmitted drafts (`0099`), Root review without a grant and Root draft department choice, B3/B4 notices and `record_root_document_view` daily deduplication (`0104`), Root on-behalf renewal guard, single active Root enforcement, retired `manager` RLS mode, existing-Root membership backfill, sign-in vs. recovery concurrency guard, and `recover_root` session invalidation (`0105`).
- Built recovery CLI (`recover-root`) exercised against a disposable database (refuses before setup, resets Root with `ROOT_RECOVERED` audit after setup).
- Unit, route, desktop IPC allowlist, and React component tests for Root organization management, IAM permission toggling, and paginated Root notices.

Remaining planned evidence (not yet obtained):

- Shared-target migration rehearsal (confirming existing Org Admins become Organization admins with all permissions, no admin data is deleted, surviving active Root is backfilled across active organizations, and runtime/worker workflows pass after full ownership handoff).
- Root Library, review queue, drafting, and Ask Arden UI screens: delivered in the Root workspace (PR #150), which replaces the console's organization, Organization admin, Notices, and embedded Administration tabs.
- Live browser and native Windows desktop walkthroughs, plus operator rehearsal of the recovery CLI on a shared target.

Rollout order and operator steps belong in the implementation plan and [operations](../engineering/operations.md).

## Rules and documentation updates

Required in the implementing PRs (done for slices A–F in PR #145 and for the Root workspace in PR #150): [identity and access](../product/identity-and-access.md) F02/F05/F06, the Flow 1 spec and its [ERD](../product/flows/erd/flow-1-identity-access.mmd), [Mainflow 2 workflow](../engineering/mainflow-2-workflow.md), [security and data](../engineering/security-and-data.md), [PRODUCT.md](../../PRODUCT.md), [ARDEN_BLUEPRINT.md](../../ARDEN_BLUEPRINT.md), [AGENTS.md](../../AGENTS.md) standing requirement 2, [operations](../engineering/operations.md) and the [implementation inventory](../engineering/implementation-status.md).

## References

- Decisions 0005, 0010, 0011, 0013–0015, 0023–0025, 0032–0035, 0039, 0040.
- [Slab user types](https://help.slab.com/en/articles/3904505-user-types), [Guru permissions](https://help.getguru.com/docs/understanding-and-managing-permissions-in-guru), [Tettra admin role](https://support.tettra.com/users-permissions/admin-role-overview), [Confluence admin key](https://support.atlassian.com/confluence-cloud/docs/bypass-access-restrictions-on-a-page-with-admin-key/), [Notion admin content search](https://www.notion.com/help/admin-content-search).

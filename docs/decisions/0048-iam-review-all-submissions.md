# 0048: Organization admins with the Review all submissions permission act as reviewers for every department

Status: accepted
Date: 2026-12-04
Decision owner/approval: the project maintainer who owns decisions 0041 and 0043. On 2026-12-04 the maintainer reported that an Organization admin saw only the pending submissions of the department their reviewer grant covered, and called this wrong. The agent explained that decision 0041 deliberately limits Organization admins to matching reviewer grants and that only Root decides without one. The maintainer then chose the two answers recorded below. Later the same day the maintainer confirmed the default-off and all-request-types readings and, after discussing it with the team, widened the permission to everything a reviewer grant covers ("review all phủ hết luôn nha, tui mới bàn với team rồi").
Brainstorm originator / record author: the project maintainer; record written by the coding agent.
Approval evidence and exact source revision: maintainer answers in the project conversation of 2026-12-04 ("org admin có thể thấy tất cả các bài cần review ở org luôn chứ không phải chỉ một department"; then "Thấy và duyệt" and "Permission do Root bật"; then "đúng vậy" to default off, "ok" to all request types, and "review all phủ hết luôn nha … Giờ org admin không cần có grant của department để xem nữa mà xem được hết"), against `origin/staging` `0caa0b2`.
Implementation: branch `feat/iam-review-all-submissions` (migration `0116`, Core policy, Root workspace IAM matrix); not merged, released or deployed.
Supersedes / superseded by: refines [0041](0041-root-and-iam-administration.md) "Decide submissions" row for Organization admins. Rule B2 (no self-granted reviewer grant), [0043](0043-self-approval-permission.md) (own submissions), reviewer grant scopes for ordinary reviewers ([0013](0013-audience-breadth-review-levels.md), [0015](0015-organization-wide-reviewer-grants.md)) and the publication lifecycle ([0011](0011-permission-aware-publication-and-semantic-documents.md)) are unchanged.

## Context and requirement

Under decision 0041 an Organization admin decides other people's submissions only with a matching reviewer grant. A Department grant covers one department, so an admin who is responsible for the whole organization sees only one department's queue unless someone gives them a grant per department plus an Organization grant. The maintainer wants an Org Admin to see and decide every pending submission in the organization.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep 0041 (grants only) | Least privilege | An organization-wide admin needs one grant per department, kept in step as departments change |
| Every Organization admin reviews everything | Simple | Every admin, including one created only to manage members, can publish anything in the organization |
| See everything, decide only with a grant | Overview without new publishing power | Does not meet the request: the maintainer wants the admin to decide |
| **Root-toggled Review all submissions permission (accepted)** | Root chooses which admins act as organization-wide reviewers; others keep 0041 | One more permission; a permitted admin can approve any other member's submission alone |

## Decision

1. **Review all submissions** is a seventh Organization admin permission, toggled by Root like the others.
2. An Organization admin holding it sees and decides other members' pending submissions of every request type (`CONTENT`, `READER_CHANGE`, `WITHDRAWAL`, `RENEWAL`), in every department and organization-wide, without a reviewer grant. Classification and reviewer level do not limit it, as for Root.
3. It is **off by default**. The migration grants it to nobody, a new Organization admin does not receive it, and the console's "Add with default permissions" leaves it out. Only Root can enable it; an Organization admin cannot assign it to themselves (0041 B2).
4. It never covers the admin's **own** submissions. Those still need Self-approval (0043), which is checked first.
5. It also acts as **every reviewer grant for published documents**, so the admin needs no department grant to see anything a responsible reviewer sees:
   - the 0023 responsible-reviewer view of a current publication, opened read-only from Reviews;
   - renewal on the author's behalf and the 7-day expiry reminders of a responsible reviewer (0032);
   - Flow 4 maintenance: open reports and cases, review, and being listed as an assignable reviewer (0046);
   - the Knowledge Graph monitor, where these documents open in the responsible view.
6. Everything else about a decision is unchanged: the renewal author's window (0032), the immutable snapshot check, approved readers and index-ready activation (0011), and the decision audit. Reading as a Target Reader, the Library and Ask Arden are unchanged: the permission does not make the admin a reader.

### Confirmed readings

- **Default off** (maintainer: "đúng vậy"). Off until Root enables it, like Self-approval.
- **All request types** (maintainer: "ok"). Reader changes, withdrawal requests and renewals are review items too.
- **Every grant-based power** (maintainer, after the team discussion). Rule 5 above.
- **Notifications** (agent reading, not discussed). Every Organization admin already receives a `REVIEW_REQUESTED` record for each new submission; the notification list shows only items the queue policy authorizes, so a permitted admin now sees them and other admins still do not.

## Boundaries and consequences

- **Database:** migration `0116_iam_review_all_submissions.sql` (operator-class) seeds the system role `IAM_REVIEW_ALL` with one permission (`ORG_REVIEW_ALL_SUBMISSIONS`). No table is added. It replaces `actor_has_review_scope`, the single database answer to "does this actor review this submission", so that an active Organization admin (ORG_ADMIN marker) holding the role passes it. The reviewer read, update and decision policies, `validate_review_decision`, `enforce_flow2_review_outcome`, `publication_change_target_state`, `review_submission_authors`, `review_submission_base_version` and `submission_proposed_reader_directory` all use it. `validate_review_decision` still refuses an own submission before this check. It adds the invoker helper `iam_review_all_held` (execute for `arden_runtime` only) and extends the grant-based checks for published documents with it: `governance_is_responsible_reviewer` (responsible view, closed reports, renewal state and requests, expiry reminders), `maintenance_reviewer_covers` (Flow 4 review, case visibility and assignment), `list_maintenance_eligible_reviewers`, `organization_has_active_reviewer_grant` and `list_graph_monitor_documents`. It lets `set_iam_admin_permissions` accept the new code. Owners and grants are preserved; no SECURITY DEFINER routine is added. The `role_assignment` insert/update policies keep their explicit code list, so only Root's reviewed routine assigns the role.
- **Core:** `canRespondToSubmission` lets Root or an Organization admin with `canReviewAll` decide other people's submissions without a grant, after the own-submission rule. The queue, detail and decision paths read the flag in `activeActorReviewContext`, and Reviews appears in the sidebar for an admin who holds it. The Knowledge Graph's monitor gate and the renewal eligibility check treat it as an Organization grant plus every Department grant.
- **UI:** the Root workspace IAM matrix shows a seventh "Review all submissions" column, and the lead text says that admins decide other people's submissions with a matching grant or this permission.
- **Accepted consequence:** a permitted Organization admin can publish another member's document with no second person and in any department, and sees every department's reports and maintenance cases. Audit records who decided.

## Verification and rollout

Unit tests cover the policy (other departments, organization-wide, non-admin holder, other organization, decided submission, own submission with and without Self-approval) and the queue. Real PostgreSQL 17 tests cover the following:

- An Organization admin without the permission and without a grant does not see an Engineering-only submission and is refused in Core and by direct SQL (`23514`).
- With the role assigned, the admin lists and opens it and rejects it, audited `selfApproved: false`.
- The admin's own submission stays out of the queue and is refused in Core and by direct SQL.
- Root toggles the permission through `set_iam_admin_permissions`.
- Without the role, neither the Organization admin nor a member covers a members-only Sales publication; with it, the Organization admin passes `governance_is_responsible_reviewer` and `maintenance_reviewer_covers`; a member holding the role without the Organization admin marker still does not.

These ran on disposable PostgreSQL 17 both before and after the CI full-schema ownership handoff (`tools/verification/migration-owner.py --full-schema`); `tools/verification/schema-recovery.py` passed the populated 0021→0116 upgrade. A shared-target migration rehearsal and the staging rollout are separate milestones.

## References

Decisions [0011](0011-permission-aware-publication-and-semantic-documents.md), [0015](0015-organization-wide-reviewer-grants.md), [0023](0023-organization-admin-governance-access.md), [0041](0041-root-and-iam-administration.md), [0043](0043-self-approval-permission.md); ISO/IEC 27001:2022 Annex A control 5.3 (segregation of duties).

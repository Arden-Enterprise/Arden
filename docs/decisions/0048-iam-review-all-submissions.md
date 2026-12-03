# 0048: IAM admins with the Review all submissions permission decide every department's submissions

Status: accepted
Date: 2026-12-04
Decision owner/approval: the project maintainer who owns decisions 0041 and 0043. On 2026-12-04 the maintainer reported that an Org Admin (IAM admin) saw only the pending submissions of the department their reviewer grant covered, and called this wrong. The agent explained that decision 0041 deliberately limits IAM admins to matching reviewer grants and that only Root decides without one. The maintainer then chose the two answers recorded below. Team consultation: not recorded. Decision 0041 came from a team brief, so the maintainer should tell the team.
Brainstorm originator / record author: the project maintainer; record written by the coding agent.
Approval evidence and exact source revision: maintainer answers in the project conversation of 2026-12-04 ("org admin có thể thấy tất cả các bài cần review ở org luôn chứ không phải chỉ một department"; then "Thấy và duyệt" and "Permission do Root bật"), against `origin/staging` `0caa0b2`.
Implementation: branch `feat/iam-review-all-submissions` (migration `0116`, Core policy, Root workspace IAM matrix); not merged, released or deployed.
Supersedes / superseded by: refines [0041](0041-root-and-iam-administration.md) "Decide submissions" row for IAM admins. Rule B2 (no self-granted reviewer grant), [0043](0043-self-approval-permission.md) (own submissions), reviewer grant scopes for ordinary reviewers ([0013](0013-audience-breadth-review-levels.md), [0015](0015-organization-wide-reviewer-grants.md)) and the publication lifecycle ([0011](0011-permission-aware-publication-and-semantic-documents.md)) are unchanged.

## Context and requirement

Under decision 0041 an IAM admin decides other people's submissions only with a matching reviewer grant. A Department grant covers one department, so an admin who is responsible for the whole organization sees only one department's queue unless someone gives them a grant per department plus an Organization grant. The maintainer wants an Org Admin to see and decide every pending submission in the organization.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep 0041 (grants only) | Least privilege | An organization-wide admin needs one grant per department, kept in step as departments change |
| Every IAM admin reviews everything | Simple | Every admin, including one created only to manage members, can publish anything in the organization |
| See everything, decide only with a grant | Overview without new publishing power | Does not meet the request: the maintainer wants the admin to decide |
| **Root-toggled Review all submissions permission (accepted)** | Root chooses which admins act as organization-wide reviewers; others keep 0041 | One more permission; a permitted admin can approve any other member's submission alone |

## Decision

1. **Review all submissions** is a seventh IAM admin permission, toggled by Root like the others.
2. An IAM admin holding it sees and decides other members' pending submissions of every request type (`CONTENT`, `READER_CHANGE`, `WITHDRAWAL`, `RENEWAL`), in every department and organization-wide, without a reviewer grant. Classification and reviewer level do not limit it, as for Root.
3. It is **off by default**. The migration grants it to nobody, a new IAM admin does not receive it, and the console's "Add with default permissions" leaves it out. Only Root can enable it; an IAM admin cannot assign it to themselves (0041 B2).
4. It never covers the admin's **own** submissions. Those still need Self-approval (0043), which is checked first.
5. Everything else about a decision is unchanged: the renewal author's window (0032), the immutable snapshot check, approved readers and index-ready activation (0011), and the decision audit.

### Interpretations for the maintainer to confirm

The conversation did not state these. The agent applied the readings below.

- **Default off.** "Permission do Root bật" is read as off until Root enables it, like Self-approval.
- **All request types.** Reader changes, withdrawal requests and renewals are review items too, so the permission covers them.
- **Notifications are unchanged.** Every IAM admin already receives a `REVIEW_REQUESTED` record for each new submission; the notification list shows only items the queue policy authorizes, so a permitted admin now sees them and other admins still do not.
- **Other grant-based powers are unchanged.** The 0023 responsible-reviewer view, problem reports and Flow 4 maintenance case review still follow reviewer grants or Document governance.

## Boundaries and consequences

- **Database:** migration `0116_iam_review_all_submissions.sql` (operator-class) seeds the system role `IAM_REVIEW_ALL` with one permission (`ORG_REVIEW_ALL_SUBMISSIONS`). No table is added. It replaces `actor_has_review_scope`, the single database answer to "does this actor review this submission", so that an active IAM admin (ORG_ADMIN marker) holding the role passes it. The reviewer read, update and decision policies, `validate_review_decision`, `enforce_flow2_review_outcome`, `publication_change_target_state`, `review_submission_authors`, `review_submission_base_version` and `submission_proposed_reader_directory` all use it. `validate_review_decision` still refuses an own submission before this check. It lets `set_iam_admin_permissions` accept the new code. Owners and grants are preserved; no SECURITY DEFINER routine is added. The `role_assignment` insert/update policies keep their explicit code list, so only Root's reviewed routine assigns the role.
- **Core:** `canRespondToSubmission` lets Root or an IAM admin with `canReviewAll` decide other people's submissions without a grant, after the own-submission rule. The queue, detail and decision paths read the flag in `activeActorReviewContext`, and Reviews appears in the sidebar for an admin who holds it.
- **UI:** the Root workspace IAM matrix shows a seventh "Review all submissions" column, and the lead text says that admins decide other people's submissions with a matching grant or this permission.
- **Accepted consequence:** a permitted IAM admin can publish another member's document with no second person and in any department. Audit records who decided.

## Verification and rollout

Unit tests cover the policy (other departments, organization-wide, non-admin holder, other organization, decided submission, own submission with and without Self-approval) and the queue. Real PostgreSQL 17 tests cover the following:

- An IAM admin without the permission and without a grant does not see an Engineering-only submission and is refused in Core and by direct SQL (`23514`).
- With the role assigned, the admin lists and opens it and rejects it, audited `selfApproved: false`.
- The admin's own submission stays out of the queue and is refused in Core and by direct SQL.
- Root toggles the permission through `set_iam_admin_permissions`.

The local run applied the full chain as the superuser; the CI ownership handoff, a shared-target migration rehearsal and the staging rollout are separate milestones.

## References

Decisions [0011](0011-permission-aware-publication-and-semantic-documents.md), [0015](0015-organization-wide-reviewer-grants.md), [0023](0023-organization-admin-governance-access.md), [0041](0041-root-and-iam-administration.md), [0043](0043-self-approval-permission.md); ISO/IEC 27001:2022 Annex A control 5.3 (segregation of duties).

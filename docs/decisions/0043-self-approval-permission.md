# 0043: Root and permitted Organization admins decide their own submissions; reviewers never do

Status: accepted
Date: 2026-12-02
Decision owner/approval: the project maintainer who owns decision 0041. On 2026-12-02 the agent explained that rule B1 exists because approval publishes automatically, so a self-approving admin publishes with no second person. It also explained that this is the ISO/IEC 27001 Annex A control 5.3 audit risk that decision 0033 had already accepted for reviewers. The maintainer then chose the three rules below in the project conversation. Team consultation: not recorded. Decision 0041 came from a team brief, so the maintainer should tell the team.
Brainstorm originator / record author: the project maintainer; record written by the coding agent.
Approval evidence and exact source revision: maintainer answers in the project conversation of 2026-12-02 ("root cũng tự duyệt được luôn", "bỏ cái quyền tự duyệt của member", "Không cần grant", default off for everyone), against `origin/staging` `b3bb4db` and `origin/main` `fdaba40`.
Implementation: branch `feat/admin-self-approval-permission` (migration `0109`, Core policy, Root workspace IAM matrix); not merged, released or deployed.
Supersedes / superseded by: supersedes [0041](0041-root-and-iam-administration.md) rule B1 and the "Decide own submission" row, and [0033](0033-reviewer-self-approval.md) §1 (reviewer self-approval). The 0033 renewal decision order, the author's own decision on a renewal asked on their behalf, and the 0033 §3–4 audit rules are unchanged. Rule B2 (no self-granted reviewer grant) and every other part of 0041 are unchanged.

## Context and requirement

Decision 0041 B1 forbade Root and every Organization admin from deciding their own submissions. Decision 0033 let an ordinary reviewer decide their own submission when their current grant matched. The maintainer wants the opposite split. Root acts with full rights, so it may approve its own work. Root may also trust a named Organization admin to approve their own work. Ordinary reviewers must never approve their own work.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep 0041 B1 and 0033 | Admins never self-approve; reviewers do with a matching grant | Root and trusted admins wait for a second person; any reviewer can publish their own work |
| **Root always, Organization admins by a Root-toggled permission without a grant, reviewers never (accepted)** | One accountable owner decides who may publish alone; ordinary reviewers always need a second person | A permitted admin or Root publishes without a second person: a possible ISO/IEC 27001 control 5.3 finding, which the organization accepts as in 0033. Audit keeps the evidence |
| Same, but the permission also needs a matching grant | Narrower self-approval | Rejected by the maintainer ("Không cần grant") |

## Decision

1. **Root** decides its own submissions of every request type (`CONTENT`, `READER_CHANGE`, `WITHDRAWAL`, `RENEWAL`), like any other submission and without a grant.
2. **Self-approval** is a sixth Organization admin permission, toggled by Root like the others. An Organization admin holding it decides their own submissions of every request type, in every department, without a reviewer grant. It does not widen their authority over other people's submissions, which still need a matching grant.
3. Self-approval is **off by default**. The migration grants it to nobody, a new Organization admin does not receive it, and the console's "Add with default permissions" leaves it out. Only Root can enable it.
4. **Nobody else** decides their own submission. This includes an ordinary reviewer and an Organization admin without Self-approval, even with a matching current grant (0033 §1 removed). Core and PostgreSQL refuse it, and the reviewer queue and detail do not offer it.
5. The 0033 audit rule stands: every self-decision records `selfApproved: true`, and the UI shows no self-approval label.

### Interpretations for the maintainer to confirm

The conversation did not state these. The agent applied the readings below.

- **"Own submission" means the request's submitter**, the same as B1. A reviewer who asks for a renewal on the author's behalf therefore cannot decide that request, at any point after the author's window. Another matching reviewer or Root decides it. Before this decision, 0033 let the requester approve after the window.
- **The author's decision on an on-behalf renewal is unchanged.** It is the author accepting someone else's request through `decide_on_behalf_renewal`, not self-approval, and it still needs no grant.
- **Root's own on-behalf renewal** still waits for the author's window (0032), and the 0108 guard still applies. After the window, Root may now decide it.
- **The Root workspace pending count** now includes Root's own pending submissions, because Root can decide them.

## Boundaries and consequences

- **Database:** migration `0109_admin_self_approval_permission.sql` (operator-class) seeds the system role `IAM_SELF_APPROVAL` with one permission (`ORG_SELF_APPROVE_SUBMISSIONS`). No table is added. It replaces `validate_review_decision`: an own-submission decision is refused with `23514` ("A member cannot decide their own submission") unless the actor is Root or an `ORG_ADMIN` holder with `IAM_SELF_APPROVAL`, and such a self-decision needs no grant. It lets `publication_change_target_state` answer the submitter who may decide their own change request, so approving it is not reported as `PUBLICATION_CHANGED`. It lets `set_iam_admin_permissions` accept the new code and stops `list_root_organizations` excluding Root's own submissions from the pending count. Owners and grants are preserved; no SECURITY DEFINER routine is added. The `role_assignment` insert/update policies keep their explicit code list, so only Root's reviewed routine can assign the role.
- **Core:** `canRespondToSubmission` checks own submissions first: Root or an Organization admin with `canSelfApprove` is allowed without a grant, and everyone else is refused. The queue, detail and decision paths try the grant-free rule before the grants.
- **UI:** the Root workspace IAM matrix shows a sixth "Self-approval" column, and its lead text says that own submissions need Self-approval.
- **Accepted consequence:** Root, or an Organization admin with Self-approval, can publish a document with no second person.

## Verification and rollout

Unit tests cover Root self-decision, Organization admin self-decision with and without the permission, refusal of reviewer self-decision with matching grants, all four request types, and queue listing. Real PostgreSQL 17 tests, after the full ownership handoff, cover the following:

- Root deciding its own submission and seeing it in its queue and detail.
- An Organization admin refused without Self-approval, both in Core and by direct SQL, then allowed with it and without a grant.
- A reviewer refused in Core and by direct SQL.
- A requester refused on their own on-behalf renewal while a second reviewer decides it.
- Root toggling the permission through `set_iam_admin_permissions`.

A shared-target migration rehearsal and the staging rollout are separate milestones.

## References

Decisions [0032](0032-expired-documents-renewal-and-home-columns.md), [0033](0033-reviewer-self-approval.md), [0041](0041-root-and-iam-administration.md); ISO/IEC 27001:2022 Annex A control 5.3 (segregation of duties); ISO 9001:2015 clause 7.5.2.

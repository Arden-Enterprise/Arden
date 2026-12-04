# 0049: Selected Members may name a single reader

Status: accepted
Date: 2026-12-04
Decision owner/approval: the project maintainer. While preparing the capstone defence on 2026-12-04, the maintainer asked how to answer "why can't Target Readers in a contribution choose one person?". The agent explained that 0034 separates unreviewed direct sharing from reviewed publication, and pointed out the following:
- The minimum of two members was introduced in code and specs (PR `#136`, 30 November 2026), but no decision records why the number is two.
- 0034 rejected only "skip review when one person is selected". It did not reject a reviewed publication for one person.

The maintainer observed that one person may still need a contribution, and chose to allow it.
Brainstorm originator / record author: the project maintainer (originator); record written by the coding agent.
Approval evidence and exact source revision: maintainer instruction in the project conversation of 2026-12-04 ("cho phép 1 người đi, sửa luôn code và spec"), against `origin/staging` `1ae2481`.
Implementation: branch `feat/single-selected-reader` (migration `0117`, Core Target Readers policy, contribution and review UI). Not merged, released or deployed.
Supersedes / superseded by: changes the Selected Members size from 2–100 to 1–100 in the Target Readers contract ([0020](0020-knowledge-management-catalog.md), [0021 reader picker](0021-reader-email-search-and-no-document-code.md), migration `0024` and its `0092` rename) and the reviewer narrowing floor. Direct sharing ([0034](0034-share-button-direct-share-and-private-pdf.md)), review authority ([0011](0011-permission-aware-publication-and-semantic-documents.md), [0015](0015-organization-wide-reviewer-grants.md), [0048](0048-iam-review-all-submissions.md)) and the never-widen rule are unchanged.

## Context and requirement

Target Readers offers Everyone in the organization, a Department, or Selected members. Selected members needed 2 to 100 people, checked in the form, in Core, and at commit by `check_reader_selection_size`. A reviewer narrowing a selection had to keep at least two.

Direct sharing (0034) lets an owner show a private original to named colleagues: view only, not reviewed, not an official document, not indexed for Ask Arden. Some documents still need the official path for a single reader:
- an onboarding plan for one new hire;
- an authorization for one person;
- a guideline for one team lead.

These need review, a responsible department, validity and renewal, withdrawal, and citations in Ask Arden for that reader. The two-member floor blocked them. It also had no recorded reason, which made "why two?" hard to answer.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep 2–100 | No change | No official path for a one-person document; the number stays unexplained |
| 1–100 (accepted) | The line between the two mechanisms is *reviewed or not*, not *how many readers* | A reviewer may spend a review on a one-reader document; same review cost as any other submission |
| Skip review for one reader | Faster for one person | Rejected by 0034: an unreviewed official publication, and a way around review one person at a time |

## Decision

1. **Selected members takes 1 to 100 active members** of the organization. A single named reader is a complete selection for drafts, submissions and reader-change requests.
2. **Review is unchanged.** A one-reader submission is reviewed like any other. Once activated, it is an official publication that belongs to the author's primary department, and it is indexed for that reader only.
3. **Reviewers may narrow to one reader.** A reviewer may approve a subset of the proposed members down to one. An Everyone or Department proposal may be narrowed to one eligible member. Widening is still refused (`READERS_WIDENED`).
4. **Direct sharing remains the unreviewed path** for showing a private original to individuals (0034). Contribution stays the reviewed path to an official document. The number of readers does not choose between them.

## Boundaries and consequences

- **Database:** migration `0117_single_selected_reader.sql` (operator-class) replaces `check_reader_selection_size` with `CREATE OR REPLACE`. A `SELECTED_MEMBERS` policy now needs 1–100 readers at commit, and a policy with zero readers is still refused (`23514`). The routine keeps its owner, `SECURITY DEFINER` mode and grants. No table, column or data change: every existing selection already has 2–100 readers.
- **Core:** `minSelectedReaders` is 1 in `apps/api/src/target-readers/policy.ts`. Draft saves, submissions, reader-change requests and reviewer narrowing all use `validateSelection`.
- **UI:** the Target Readers picker accepts one member. It no longer shows a "N selected · choose …" count hint (maintainer request, 4 December 2026); an empty selection still shows "Select at least 1 member." at Submit. In Reviews, the reviewer can narrow the proposed members down to one. The approval member dialog allows removal down to one, and "Keep at least 1 reader." appears only when the selection would become empty.
- **Accepted consequence:** official documents can target a single person. Readers of such a document are visible to the reviewer like any Selected Members list. Audit and notifications are unchanged.

## Verification

- **Unit tests:** `policy.test.ts` accepts one member and still refuses an empty list. `narrowing.test.ts` allows narrowing to one member and refuses an empty set. UI tests cover the picker message, and narrowing to one reader with Apply blocked only at zero.
- **Real PostgreSQL integration tests** (`target-readers.integration.test.ts`): a one-reader policy commits, and a zero-reader policy is refused at commit (`23514`). An empty Selected Members list is refused on draft save and on a reader-change request. These need a disposable PostgreSQL. CI runs them with the schema-recovery rehearsal for `0117`.

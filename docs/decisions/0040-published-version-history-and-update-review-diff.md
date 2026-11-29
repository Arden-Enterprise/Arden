# 0040: Approved publications are the document versions; readers browse them, reviewers compare updates

Status: accepted
Date: 2026-11-28
Decision owner/approval: requesting project maintainer, in the task conversation on 2026-11-28. The maintainer first saw the current three version concepts, the save-history growth, the "one live version, sealed on submit" model and its trade-off (intermediate saves can no longer be restored), then stated the target behavior and chose the four open points below from presented options. Team consultation: not recorded.
Brainstorm originator / record author: requesting maintainer (originator); record drafted by the coding agent.
Approval evidence and exact source revision: maintainer instruction and answers on 2026-11-28 against Arden `staging` `794cce7`.
Implementation: rules 1–3 (migration `0093_working_version_live_draft.sql`, overwrite on save, seal on submit, autosave and the forward-only label stepper) merged into staging in PR #122 (`443fa31`). Rules 4–6 are implemented locally on `feat/published-version-history`, with migration `0094` recording the submission's base publication and Core extracting PDF comparison text. Integration, publication and deployment remain separate; verification and remaining platform checks are recorded in the [implementation inventory](../engineering/implementation-status.md#published-version-history-and-review-changes-adr-0040--local-implementation-29-november-2026).
Supersedes / superseded by: supersedes the deferral in [0022](0022-home-start-page-and-reader-validity.md) ("the live reader still shows only the current version until an authorized history contract exists") and the shared-draft part of the save-creates-an-immutable-version rule ([Mainflow 2 workflow](../engineering/mainflow-2-workflow.md), `GET /drafts/:id/versions`). Extends the [0031](0031-private-note-live-version-and-autosave.md) live-version model from private notes to shared drafts. Review authority ([0011](0011-permission-aware-publication-and-semantic-documents.md), [0015](0015-organization-wide-reviewer-grants.md), [0033](0033-reviewer-self-approval.md)), Target Readers, AI sources ([0030](0030-published-date-ai-sources.md)) and Flow 4 ([0028](0028-maintenance-report-intake.md)) are unchanged except where stated.

## Context and requirement

On `794cce7` three different things are called "version":

| Concept | Storage | Shown as |
| --- | --- | --- |
| Author label | `management.version` (free text, required in the draft form) | "1.0" in the reader, governance and the Report dialog |
| Draft save | `working_version.version_no`; every Save writes an immutable row and usually a new content object | "v1 · current version" in the draft History |
| Published version | `snapshot_version_no` reused from the saved draft | "Version 3" in Flow 4 comparison |

Every Save, including a metadata-only save, adds a permanent version, a content object and an audit event, so History and storage grow without bound. Readers who are not the author see only the current publication: the reader receives one version and the read policies on `published_version` admit only the current pointer. A reviewer deciding an update sees the new snapshot but not what changed against the current publication.

## Options and tradeoffs

| Option | Effect | Cost |
| --- | --- | --- |
| Keep every save as a version | Any intermediate wording can be restored | History and storage grow per click; "version" stays ambiguous |
| One live draft version, sealed on submit; approved publications are the versions (accepted) | One meaning of "version"; cheap saves and future autosave | Wording between two submissions can no longer be restored |
| Add Google Docs-style automatic checkpoints | Restorable intermediate states | Retention rules and extra storage; not requested now |

## Decision

1. **Saving does not create a version.** A shared draft has at most one open version. Save overwrites it, as 0031 does for private notes. Submitting for review seals the open version; that exact snapshot is what reviewers decide. The next save after a decision opens a new version. The existing lock on a draft with a pending submission is unchanged. **The editor saves automatically and has no Save button** (maintainer instruction, 28 November 2026): it saves about a second after the author stops editing, Submit saves pending changes first, and Back saves before leaving and asks to discard only when that save fails.
2. **A version is an approved publication.** A submission that is approved and becomes current is one document version. Rejected or author-withdrawn submissions are not versions; their sealed snapshots stay immutable for review and audit history.
3. **The version name is the author's label, chosen with a stepper.** The author cannot type a version. A −/+ control moves it in steps of 0.1, starting at 1.0 for a new document or 0.1 above the highest published label of the same document, and never below that minimum (maintainer refinement, 28 November 2026). The label of the first approved submission is the document's first version: if the author chose 1.0, the first version is 1.0. **A version never goes back and an update never reuses a version:** the label of an update must be above every label the document has published, including withdrawn ones. The label is required at Submit, not at Save. The server refuses a label that is not in the `N.N` form or is not above every published label of the document. The internal number stays a key and is not shown. Flow 4, governance, Graph and the reader show the label; an older publication without one shows "Not recorded" with its published date.
4. **Readers can browse earlier versions.** The reader lists the document's published versions, newest first, with label and published date. A member may open an earlier version only when they are a reader of **that** version under its own frozen readers **and** can still read the current publication. Withdrawn publications are not listed.
5. **Only the current version is usable.** An earlier version is view-only, with a banner "Earlier version · View current version". It cannot be downloaded, is not an Ask Arden or AI source (0030 unchanged), cannot be cited, and Report a problem and Graph act on the current version only.
6. **Reviewers see what changed.** A content submission that updates a published document shows **Changes** against the publication that was current when it was submitted (recorded on the submission). Text compares as a line diff with **+ Added** and **− Removed**, reusing the Flow 4 diff rules. A PDF compares its extracted text the same way and also opens both original PDFs side by side. When text cannot be extracted or the comparison is too large, the screen says so and offers only the originals; it never implies "no changes". Within that review, a reviewer whose grant matches the submission may view the base publication even if they are not its reader; this grants no other reading access.

## Boundaries and consequences

29 November 2026 implementation clarification: the requesting maintainer explicitly chose a PDF text extraction library in Core for rule 6, rather than calling Arden-AI. Extraction prepares a deterministic comparison and does not send content to an AI provider. The maintainer also confirmed that older submissions without a recorded base must show "Comparison not available"; do not infer a base from publication history. The implementation baseline is staging `443fa3163a675ebfc2cfe7e8b761e8968fee191b` and the approved plan is `plan-0040-version-history-and-update-diff.md` supplied in the implementation conversation. This clarification preserves rules 4–6 and does not broaden general reading or AI access.

- **Accepted consequence:** an author cannot restore wording saved between two submissions. Automatic checkpoints can be decided later.
- Database: operator-class migration `0093` lets only the active author overwrite or seal the open `working_version` and seals existing history. The operator must be able to backfill rows across all tenants under FORCE RLS. The migration leaves RLS active and stops before any DDL when the operator lacks that visibility. The submit command rejects reused labels, including labels already reserved by an approved submission preparing for activation. Later work adds read access to superseded publications under rule 4 and records the base publication on update submissions for rule 6. Reviewed `SECURITY DEFINER` routines keep the trusted owner.
- API: draft version history routes change meaning; new routes list a document's readable versions and return the update comparison. Desktop allowlist entries follow the route contracts.
- UI: there is no save History any more (maintainer instruction, 28 November 2026). A **Versions** list replaces it in the draft form and in My Contributions: each approved submission by its author label with its publication state (Current, Preparing publication, Replaced, Withdrawn, Not published) plus the submission awaiting review; rejected and author-withdrawn submissions and individual saves are not listed. Opening a version shows that submitted snapshot read-only. The reader gains a version selector with the earlier-version banner and no download. The review screen gains **Changes**.
- Org Admin inspection (0023), Flow 4 case access and the AI service boundary (0012, 0037) are unchanged. PDF text extraction is preparation for comparison, not AI processing.

## Acceptance

| ID | Observable pass condition |
| --- | --- |
| VH-01 | Repeated saves of a draft leave one open version; content objects replaced by a save are erased after commit unless a sealed version uses them; a stale save still gets `412`. |
| VH-02 | Submit seals the open version; the reviewer and the publication read that exact content; the next save after the decision opens a new version. |
| VH-03 | The version can only be changed with the stepper in 0.1 steps from the computed minimum; Submit with a label that is malformed or not above every published label of the document is refused with a field error; Save without a label succeeds. |
| VH-04 | Only approved, activated submissions appear as versions; rejected and withdrawn submissions do not. |
| VH-05 | A reader of both the earlier version and the current publication can open the earlier version; a member who is a reader of only one of them, a withdrawn publication and an unknown ID all return the same unavailable response. |
| VH-06 | An earlier version shows the banner and offers no download, AI, citation, Report or Graph action; Ask Arden never uses it. |
| VH-07 | An update review shows the diff against the recorded base publication for text and extracted PDF text, opens both originals, and shows an explicit unavailable state when comparison is not possible. |
| VH-08 | Labels replace internal numbers in History, the reader, governance, Graph and Flow 4. |
| VH-09 | Web and desktop show the same behavior with keyboard access and a readable narrow layout. |

# Phase 6 · NorthStar Studio staging demo dataset

**Decision state** Proposed for maintainer confirmation.

**Originator and approval owner** Requesting project maintainer. **Record author** Codex. **Date** 3 December 2026.

## Scope and sequence

Phase 6 follows Phase 5 deployment and verification. Review the dataset and replacement scope with the maintainer first. Planning a reset does not authorize execution. Confirm the exact staging environment and which organization, identity, content, index and storage data should be replaced. Inventory shared staging users and data owned by other contributors before any destructive step. Use a recovery point for the database, PDF store and affected search data, then rehearse the reset and reseed in a disposable copy. Restore procedure and seed acceptance must pass before cutover. Keep production and separate development slots outside the change.

Seed synthetic `NorthStar Studio` accounts for a member, author and separate Organization reviewer. Retain any platform or Root setup required by the agreed reset boundary. Use People Operations, Finance & Operations and IT/Security to demonstrate authorship and targeting. Rebuild only the agreed staging corpus. Publish Organization material through the review and index-activation workflow. Index published versions before exposing them in Ask Arden. Keep one private draft and one restricted publication for permission checks, clearly labelled as test controls.

## Proposed Organization corpus

Start with the five supplied policies, procedures, guides, references and lesson documents when available and approved. Use the corrected **Leave Request Form** as the Phase 5 supported Reference. The **Salary Adjustment Decision** can stay a Reference for discovery only. Defer the other HR PDFs until the maintainer selects which belong in the staging demo.

| Publish as | Proposed title | Contents and demonstration |
| --- | --- | --- |
| Lessons Learned · Lesson learned note | **A public quotation link reached an external recipient** | Context, permission mistake, impact and redaction-safe follow-up. Link the external-sharing policy if available. Use the existing quotation lesson as the source, choosing either the published PDF or the Note as the canonical demo item. |
| Lessons Learned · Lesson learned note | **New hires missed their first-week access checklist** | Trigger, handoff gap, owner and a reusable checklist. Link the onboarding guide and show how Ask Arden cites a specific lesson and the guide together. |
| Lessons Learned · Incident review note | **Expense submission cut-off reminder failed** | Simulated impact, timeline, root cause, mitigation, follow-up and how to verify the new reminder. Link travel expense limits where relevant. |
| Lessons Learned · Incident review note | **Department announcement used the wrong readership** | Synthetic near miss. Record the initial audience, containment, cause and audience review step. Use approved wording suitable for Organization readers. |
| Reference · Risk note | **Risk of obsolete approval guidance after a policy update** | Context, trigger, likelihood, impact, owner, control, residual risk and next review date. Link one versioned policy. |
| Reference · Risk note | **Risk of sensitive details in an Organization publication** | Define an anonymization control, reviewer checkpoint, residual risk and verification owner. Use synthetic examples only. |

Risk is a proposed Note structure for this data, using the existing **Reference** publication Type. Lesson learned and Incident review use the existing **Lessons Learned** publication Type. This seed proposal does not add a product Type or Note template.

## Demo acceptance

- Verify Organization Notes appear on the published library and open in Reader from a non-author session.
- Ask for a lesson, an incident and a risk. Check that each cited source is the exact published version and that authorized Note blocks supply the claims.
- Ask to find the Leave Request Form. Fill missing details in one block, confirm, create and open the downloaded copy. Verify the source remains unchanged.
- Verify that the test reader sees neither the private draft nor the restricted publication, then verify the restricted member's expected access separately.
- After the maintainer approves the scope and dataset, record the exact assets, expected counts, publication state and verification evidence for the staging reseed.

**Current status** Dataset outline only. Staging reset, Note authoring and seeding are pending dataset and environment approval.

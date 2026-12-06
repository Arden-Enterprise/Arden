# 0051 · Track maintenance corrections through publication

- **Status** Accepted on 6 December 2026 by the requesting Arden maintainer after the staging correction audit. The maintainer raised the closure issue and approved the proposed workflow. The coding agent recorded the decision.
- **Prior behavior** Flow 4 at staging `dbf4f701` sent a notice to maintainers, relied on manual submission linking, and offered **Close without changes** after the linked replacement had gone live.
- **Contract** [F4-05 through F4-07](../product/flows/flow-4-maintenance.md#f4-05-and-f4-06--decide-hand-off-and-close), with existing Flow 2 authority from [ADR 0011](0011-permission-aware-publication-and-semantic-documents.md) and [ADR 0045](0045-department-maintained-documents-and-provenance.md).

Use the case's current correction request and its immutable handoff event as the shared reference for the reviewer, eligible maintainer and resulting submission. Bind the submission to that reference during the existing Publishing transaction. Require exact active evidence before human confirmation. Withdraw an unfulfilled request explicitly and remove its draft action from notifications. Preserve earlier attempts in the case and submission history.

Manual linking supports fixes published outside a tracked request and verification of successors to an already published correction. Automatically closing on publication would skip human verification. Linking every newer version would treat unrelated work as the requested correction. Migration `0121` uses the existing case, handoff ledger and immutable submission identities.

Maintainers receive the instruction and a verified page locator for the current source. Reviewers can see replacement metadata and evidence within their applicable grants. Reporters can open the exact corrected version through their Target Readers access. The case and document locks serialize submission, withdrawal and verification. Publication sends notices and leaves the case decision to an eligible reviewer.

Deploy the API and shared client together after the reviewed staging operator migration. The previous app can run with the additive schema. Preserve the ledger and immutable submissions during rollback. Release and application verification are separate from product approval.

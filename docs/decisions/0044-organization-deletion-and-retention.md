# 0044: Root-only organization deletion with a recovery window

Status: accepted product workflow; engineering details proposed in the owning specification
Date: 2026-12-01
Record prepared: 2026-12-02
Decision owner/approval: requesting maintainer, who accepted the proposed deletion workflow and requested its specification and plan on this date after the consequences were explained. This is documentation authorization, not permission to delete an organization or deploy the feature.
Brainstorm originator / record author: the maintainer requested a flow grounded in current staging and external knowledge systems; the coding agent proposed it and authored this record. No Git identity or teammate agreement is inferred.
Source revision: staging `41b5a79e0fadabbe3bb8f1e1b8f9196250999377`; inspected main `fdaba40c25eb889c8c1da29f7bb4786810d0135a` has the same tree.
Implementation: partial (slice 1, migration `0111`, merged to staging in PR #161; slice 2 lifecycle emails, migration `0113`, branch `feat/organization-deletion-notices`; purge, AI fence and Root receipts implemented locally in the `0119` slice; scheduling requires environment readiness); [specification](../features/organization-deletion/SPEC.md), [plan](../features/organization-deletion/PLAN.md). Retention follow-up decided by the maintainer on 2026-12-02 (point 7). No Linear tracking is required for this work.
Supersedes / superseded by: extends F02 and ADR 0041. Refines only the deletion part of Root workspace G9's lifecycle deferral; suspend/archive/restore commands remain deferred. No accepted privacy, Target Readers, review or AI-runtime boundary is removed.

## Context and requirement

The Root workspace can create and select organizations, and displays suspended/archived states, but offers no complete deletion workflow. Canonical PostgreSQL data, protected files and Python-owned Chroma derivatives have separate lifecycles. Deleting a tenant row or hiding its card would neither establish erasure nor provide recovery.

An organization contains owner-private originals as well as shared publications. Global login identities may belong to other organizations. The product needs an explicit distinction between organization deletion, removal of one membership, deletion of a login identity and erasure from retained backups.

## Options and tradeoffs

| Option | Benefit | Cost / disposition |
| --- | --- | --- |
| Immediate hard delete | Short interaction | No change-of-mind recovery and difficult cross-store reconciliation; rejected |
| Archive only | Reversible with low erasure risk | Retains data; does not satisfy deletion |
| Support/operator-only request | Central manual control | Adds a mandatory dependency inappropriate for self-hosted Root; rejected as the normal flow |
| Root-confirmed, delayed deletion with resumable purge | One accountable actor, recovery window and truthful completion | Requires all-path revocation, durable cleanup, explicit retention policies and recovery evidence; accepted |

## Decision

1. Only the installation Root may preview, request, cancel or retry organization deletion. No IAM permission grants it and no review approval is introduced.
2. Before scheduling, show exact organization identity, truthful aggregate impact and scope, including private originals. Require the current org name, reason, private-data acknowledgement and current Root password through the isolated auth boundary.
3. Scheduling closes org access immediately and starts a fixed **30 × 24-hour** recovery window. Queue an external-channel notice usable after lockout for active ordinary members, including Organization admins. Root retains lifecycle status/cancellation access, not content access.
4. Root may cancel before the deadline. Restore the exact prior active/suspended/archived state; do not resurrect revoked tokens/authority or replay unvalidated work.
5. At the deadline, a narrow Core worker may claim irreversible, resumable purge. Cleanup covers canonical data, private and shared files, all AI generations/derivatives/history and tenant relationships. Failure keeps access closed and completion pending.
6. Preserve global account/provider identities, the installation Root, system definitions and other organizations. No private-item transfer/export privilege is created. Deleting the last org is valid and leaves Root able to create another.
7. Complete only after all operational stores are verified and a minimal installation receipt is durable. Retention (decided 2026-12-02): the org's audit history (`arden.audit_event`) is erased with the org, like other tenant data; the deletion receipt is kept for **6 months** after completion and then removed; backups and replicas must expire within **6 months**, so the deleted org's data leaves the last backup no later than 6 months after completion. Do not promise instant backup erasure.
8. Core remains the sole policy/state authority. Python owns AI derivative erasure with a proven drain/write-fence protocol, receives no Core database credentials and adds no competing RAG implementation. Version 1 supports one AI service replica: the fence is persisted on that service's volume and read at startup. Any other topology keeps scheduling disabled.

The detailed paths, exceptions, acceptance IDs and proposed API/schema design have one home in the [specification](../features/organization-deletion/SPEC.md). They must not be silently replaced by this summary or an ERD.

## Boundaries and consequences

- **Private data:** deletion covers private items within the org, while the Root UI/preview cannot inspect their content or per-owner inventory. Keeping private items outside a deleted org is separate unaccepted scope.
- **Sessions and clients:** revoke tenant access rather than global Supabase login. Recheck in-flight writes and response emission, clear connected UI state, and keep offline/already-delivered-content limits truthful.
- **Database:** proposed extension of `organization` and existing installation administration events; no new PostgreSQL table is planned. Use real dependency/reference inventories and reviewed narrow worker routines. Preserve RLS and SECURITY DEFINER execution ownership.
- **Services:** stop late publication/index/AI work before claiming erasure. A timed-out lease or empty vector query alone is insufficient. Durable external notices need an implementation design; the current Realtime outbox is not assumed to deliver email.
- **Retention/recovery:** 30 days describes operational cancellation only. Receipts and backups follow the 6-month limit in point 7; provider retention and downloaded copies are outside Arden's control. Restore must reconcile a newer deletion ledger before serving or reindexing old tenant data.
- **Delivery:** migration numbers, the exact AI fence storage format and outbox extensions are not invented by this record. Missing prerequisites disable scheduling. Application behavior remains unchanged until implemented and separately released.

## Verification and rollout

No feature tests or live deletion have run for this decision. The plan maps F02-DEL-AC1–AC16 to Root/API/RLS tests, controlled concurrency/clock cases, isolated file/Chroma cleanup, restart failure injection, real ownership handoff, web/Windows walkthroughs and a restore rehearsal.

Publish backward-compatible AI support and additive schema/Core/client changes before enabling scheduling. Rollback must preserve pending/purging access gates and journals. Publishing, review requests, merge and deployment require their own authorization. An irreversible purge cannot be undone by reverting code.

## Rules and documentation updates

The same documentation change updates F02/Flow 1, the Root-workspace boundary, feature/decision indexes, the derived Flow 1 ERD, product/blueprint/design references, security/data, technology/operations guidance and implementation inventory. Detailed behavior stays in the owning specification; implementation changes update those links/evidence and any additional affected ERDs together.

## References

Market research checked 2026-12-01; these are comparisons, not Arden requirements:

- [Notion workspace deletion](https://www.notion.com/help/delete-a-workspace): explicit workspace-name confirmation and scope warning, including private pages.
- [Atlassian organization deletion](https://support.atlassian.com/organization-administration/docs/delete-your-organization/) and [restoration](https://support.atlassian.com/organization-administration/docs/can-i-restore-an-organization/): prerequisite cleanup, admin notices and support restoration within 15 days to the state at deletion. Arden's 30 days is its own accepted choice.
- [Guru workspaces](https://help.getguru.com/docs/creating-guru-workspaces): removal/detachment goes through support. Arden keeps normal control with its self-hosted Root instead.

# 0050: Remove members from an organization

- Status: accepted.
- Date: 2026-12-04. Confirmed 2026-12-06.
- Originator and decision owner: the requesting maintainer. Record author: coding agent.

The maintainer approved member removal, a mandatory audit reason and a fresh membership upon re-invitation on
4 December. On 6 December the maintainer compared immediate deletion with the original handover and 30-day
retention plan and explicitly kept the original plan. The later confirmation keeps handover and retention in the
separate contributor's scope. The maintainer permits removal of the last Organization admin.

The original local implementation was based on staging `249294ff` (main `fdaba40c`). PR #220 adapts it to
staging `b45e425f` on `feat/member-removal-staging`. Staging uses ADR 0049 and migration 0117 for single selected
readership and migration 0119 for organization purge. Member removal uses ADR 0050 and migration 0120.

## Decision

- Root may remove any active listed member, including the last Organization admin. An Organization admin with
  **Members** may remove ordinary members. Self-removal and removal of the hidden Root membership are forbidden.
  This delivers the “deactivate” action from [0041](0041-root-and-iam-administration.md).
- The administrator confirms with a reason of 1–1000 characters. The transaction records an
  `ORGANIZATION_MEMBER_REMOVED` audit event. When an Organization admin removes a member, Root receives an
  in-app notice naming the administrator, the member and the reason. No email is sent for member removal.
- The membership becomes `LEFT` with `left_at`. All active role assignments are revoked, department memberships
  are removed and reviewer grants are deactivated in the same transaction. Other requests to the organization
  require an active membership. The account and its other organization memberships remain available.
- Accepting a new invitation creates a fresh membership ID with the permissions from the invitation.
  A partial unique index allows one non-`LEFT` membership per account and organization. The previous membership
  remains as terminal history for authorship and audit references.
- A separate contributor owns transfer of published documents and pending submissions to a new author and
  retention of private items for 30 days before deletion. Member removal preserves the underlying records for
  that work. Departed members lose access immediately, including to their private items. Suspension and recovery
  of a removed membership are outside the removal flow.

## Implementation and rollout

Migration `0120` adds no table. The reviewed `arden.remove_organization_member` routine checks the current
organization and actor, serializes with department assignments, reviewer grants and Root permission updates, and
commits removal with its audit and notice. Runtime callers cannot update a membership to `LEFT` directly.
The [ownership inventories](../../deploy/release/security-definer-owner-repair.sql) preserve the routine's
trusted executor. The migration is operator-class. See [operations](../engineering/operations.md#member-removal-migration-0120).

The [F02-REM spec](../product/identity-and-access.md#f02-rem-member-removal-accepted-4-december-2026) owns the API,
Web and Desktop paths and verification status. The [Flow 1 ERD](../product/flows/erd/flow-1-identity-access.mmd)
shows the partial uniqueness and departure timestamp. Integration and deployment are pending.

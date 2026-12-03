# Arden product flows

Baseline checked 2026-11-29 against `origin/staging` `57b09d8` (migrations `0001`–`0092`, 54-table schema: 50 `arden` + 4 `arden_system` tables; ADR `0039` reader group removal). All product specs, flow maps, and derived Mermaid ERDs live in this repository and update in the same PR as every feature or contract change. The Flow 2 and Flow 3 workflow handoff was refreshed on 3 December 2026 against monorepo staging source `969601d4`.

| Flow | Role in the lifecycle | Owning specification | Derived Mermaid ERD |
| --- | --- | --- | --- |
| 1. Organization and access | Supplies membership, Target Readers access, reviewer grants, private workspace, direct shares, and installation Root. F02-DEL adds the organization-deletion workflow; slice 1 (`0111`) adds the lifecycle journal, access gate and Root preview/schedule/cancel, with scheduling disabled until purge lands. | [Identity and access](../identity-and-access.md), [Organization deletion](../../features/organization-deletion/SPEC.md) | [Flow 1 ERD](erd/flow-1-identity-access.mmd) |
| 2. Contribution and publication | Members prepare originals in My Workspace and track drafts and submitted snapshots in Publishing. Reviewers decide and Core activates approved versions. The flow also governs later versions, reader changes, renewal and withdrawal. | [Flow 2 end-to-end](../knowledge-lifecycle.md#flow-2-end-to-end), [review and publication contract](../../engineering/mainflow-2-workflow.md) | [Flow 2 ERD](erd/flow-2-knowledge-lifecycle.mmd) |
| 3. Discovery and retrieval | Members discover authorized publications, open current or permitted historical versions, and use Company, Reader or Private AI in the corresponding source context. | [Flow 3 end-to-end](../graph-ai-and-work.md#flow-3-end-to-end), [Graph & Modular Agent diagrams](flow-3-graph-and-agent.md), [Graph & Agent Capability Map](../../features/graph-and-agent-ui/CAPABILITY-MAP.md) | [Flow 3 ERD](erd/flow-3-discovery-ai.mmd) |
| 4. Knowledge maintenance | Tracks post-publication reports, case review, PDF original inspection, bounded AI analysis, human resolution, and unified notifications. | [Specification](flow-4-maintenance.md), [sequenced diagrams](flow-4-sequences.md), [In-app notifications](../in-app-notifications.md), [Implementation status](../../features/knowledge-maintenance/STATUS.md), [glossary](../../../GLOSSARY.md) | [Flow 4 ERD](erd/flow-4-maintenance-notifications.mmd) |

```mermaid
flowchart LR
    A["Flow 1 · Current membership and reviewer grants"] --> B["Flow 2 · Publish a reviewed version"]
    A --> C["Flow 3 · Open an authorized version"]
    A --> D["Flow 4 · Route, claim, and resolve a case"]
    B --> C
    C -->|"Report an issue · F4-01"| D
    D -->|"F4-05 · Submit replacement or withdrawal request"| B
    B -->|"Effective replacement or applied withdrawal · F4-06"| D
```

## Current 54-table Mermaid ERDs

Organization deletion update, 1 December 2026: [ADR 0044](../../decisions/0044-organization-deletion-and-retention.md) and [F02-DEL](../../features/organization-deletion/SPEC.md) use staging `41b5a79e` / migrations through `0108`. The Flow 1 ERD marks proposed lifecycle fields/relationships separately; no deletion migration or new table is delivered by that documentation change. Existing child relationships are removed only by the future verified purge; there is no blanket cascade-delete contract.

**Source-of-truth rule:** Product specifications, accepted ADRs, and SQL migrations (`apps/api/migrations/0001`–`0094`) are the source of truth. Mermaid ERDs are derived visual references — never treat an ERD as authority over a spec or migration.

Whenever a new feature or spec change adds, removes, renames, or alters entities, keys, or relationships, update the matching ERD under `docs/product/flows/erd/` in the same PR using Arden's classic monochrome style config ([`mermaid-erd-style.json`](mermaid-erd-style.json)):

- `erDiagram` with `direction TB`
- Physical SQL table and column names (mark pre-implementation additions as `proposed`)
- Explicit `PK`, `FK`, and `UK` markers and quoted relationship labels
- Top `%%` comments noting the flow, source revision/date, and derived-reference disclaimer

Update affected step IDs, diagrams, ERDs, and step catalog whenever a flow, service boundary, permission, state transition, or handoff changes. Keep historical descriptions readable and dated.

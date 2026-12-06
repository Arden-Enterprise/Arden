# Arden product flows

Baseline checked 2026-12-05 against `origin/staging` `58c63cba` (migrations `0001`–`0118`, 54-table schema: 50 `arden` + 4 `arden_system` tables; `0110` retired `uploaded_pdf`; `0118` added `case_event.details` and restrictive discussion policies; ADRs `0039`–`0043` and `0045`–`0049` implemented and merged to `staging`, ADR `0044` slices 1–2 partial on `staging`). All product specs, flow maps, and derived Mermaid ERDs live in this repository and update in the same PR as every feature or contract change.

| Flow | Role in the lifecycle | Owning specification | Derived Mermaid ERD |
| --- | --- | --- | --- |
| 1. Organization and access | Supplies membership, Target Readers access, reviewer grants, Workspace (private notes and PDFs), direct shares, and Root / IAM administration. F02-DEL (`ADR 0044`) adds the organization-deletion workflow; slices 1–2 (`0111`, `0113`) add the lifecycle journal, access gate, Root preview/schedule/cancel, and lifecycle email notices, with purge, retry and receipts in migration 0119. Scheduling requires installation readiness. | [Identity and access](../identity-and-access.md), [Organization deletion](../../features/organization-deletion/SPEC.md) | [Flow 1 ERD](erd/flow-1-identity-access.mmd) |
| 2. Contribution and publication | Authors and eligible Owner Department contributors prepare submissions in **Publishing** (`ADR 0042` / `0045` / `0047`). The flow reviews and activates publications, manages their lifecycle, and organizes Handbooks. | [Publishing and knowledge lifecycle](../knowledge-lifecycle.md#f07-creation-and-contribution), [review and publication contract](../../engineering/mainflow-2-workflow.md) | [Flow 2 ERD](erd/flow-2-knowledge-lifecycle.mmd) |
| 3. Discovery and retrieval | Opens authorized publications from **Home** and **Knowledge Base** (`/knowledge-base`, refined under `ADR 0047`), Knowledge Graph, search, or citations, and renders governed modular Ask Arden surfaces. | [Home and discovery](../knowledge-lifecycle.md#f10-publication-and-activation), [Discovery and AI](../graph-ai-and-work.md), [Graph & Modular Agent diagrams](flow-3-graph-and-agent.md), [Graph & Agent Capability Map](../../features/graph-and-agent-ui/CAPABILITY-MAP.md) | [Flow 3 ERD](erd/flow-3-discovery-ai.mmd) |
| 4. Knowledge maintenance | Tracks post-publication reports, case review, Core PDF diff and original inspection, bounded AI analysis, hybrid similar-case linking (`ADR 0046`), human resolution, and unified notifications. | [Specification](flow-4-maintenance.md), [sequenced diagrams](flow-4-sequences.md), [In-app notifications](../in-app-notifications.md), [Implementation status](../../features/knowledge-maintenance/STATUS.md), [glossary](../../../GLOSSARY.md) | [Flow 4 ERD](erd/flow-4-maintenance-notifications.mmd) |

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

Organization deletion update, 1–2 December 2026: [ADR 0044](../../decisions/0044-organization-deletion-and-retention.md) and [F02-DEL](../../features/organization-deletion/SPEC.md) track Root-only organization deletion (slices 1–2 landed in `0111`/`0113` with scheduling disabled outside tests; purge remains pending). Existing child relationships are removed only by the future verified purge; there is no blanket cascade-delete contract.

Member removal update, 6 December 2026: [ADR 0050](../../decisions/0050-organization-member-removal.md) and
[F02-REM](../identity-and-access.md#f02-rem-member-removal-accepted-4-december-2026) define the transition to `LEFT` and
fresh membership upon re-invitation. Migration `0119` applies the partial membership uniqueness shown in the Flow 1 ERD.

**Source-of-truth rule:** Product specifications, accepted ADRs, and SQL migrations (`apps/api/migrations/0001`–`0119`) are the source of truth. Mermaid ERDs are derived visual references — never treat an ERD as authority over a spec or migration.

Whenever a new feature or spec change adds, removes, renames, or alters entities, keys, or relationships, update the matching ERD under `docs/product/flows/erd/` in the same PR using Arden's classic monochrome style config ([`mermaid-erd-style.json`](mermaid-erd-style.json)):

- `erDiagram` with `direction TB`
- Physical SQL table and column names (mark pre-implementation additions as `proposed`)
- Explicit `PK`, `FK`, and `UK` markers and quoted relationship labels
- Top `%%` comments noting the flow, source revision/date, and derived-reference disclaimer

Update affected step IDs, diagrams, ERDs, and step catalog whenever a flow, service boundary, permission, state transition, or handoff changes. Keep historical descriptions readable and dated.

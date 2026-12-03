# Graph, agent and work-context coverage

Start with the [feature index](README.md), the [blueprint journeys](../../ARDEN_BLUEPRINT.md#core-journeys) and the [design](../../DESIGN.md). The current AI runtime lives in the monorepo [services/ai](../../services/ai/README.md) under [ADR 0037](../decisions/0037-monorepo-ai-service-and-release-pipeline.md). ARD-50 and ARD-52–61 track related delivery work.

Provenance: ARD-50 records the project lead's graph/chat request and UI ownership; public ADR 0012 records project-lead approval of a separate AI service on a branch. Exact historical individuals beyond recorded evidence are not inferred. Blueprint-only future scope remains proposed, not a new commitment. Delivery owners remain in existing Linear work. The following cases describe evidence to obtain, not a passing implementation report.

## Flow 3 end-to-end

The goal is to help members find, understand and verify knowledge they are currently allowed to read. [Flow 2](knowledge-lifecycle.md#flow-2-end-to-end) supplies the approved current publication and its policy. [Flow 1](identity-and-access.md) supplies current membership and direct shares. A report from the published reader enters [Flow 4](flows/flow-4-maintenance.md). Work handover, external sources and external actions remain covered by F15–F17.

| Entry point | What the member can do | Source boundary |
| --- | --- | --- |
| Home, Master List and search | Browse types and Handbooks, find documents by filters or query, then open the reader. | Master List lists current Organization publications. Other discovery surfaces apply their own scope and reader checks. |
| Workspace | Open an owned Note or PDF, or open a document shared with the user. | Private access follows ownership. Direct shares and restricted publications use their respective policies. See the [navigation rollout](knowledge-lifecycle.md#home-and-workspace-navigation-refinement) for the pending Shared and Private tree. |
| Knowledge Graph | Navigate readable publications, inspect links, open the selected reader or pin sources before asking Arden. | The readable graph and its evidence respect the current publication and both endpoints of each relationship. |
| Ask Arden Company | Ask from the full chat or Company sidebar, inspect the sources and resume a conversation. | Current, permitted Company publications with eligible index generations. Pinned sources narrow that set. |
| Reader and Private Ask Arden | Ask about the open document. Use Summary in the published reader and source links when provided. | Reader actions use the open eligible published version. Private Ask Arden uses the open saved item and requires the organization opt-in. |

1. **Discover and open.** Start from Home, Master List, an authorized shared entry, search or Graph. Opening the result rechecks current access. The reader shows the exact permitted version, with [authorized version history](knowledge-lifecycle.md#published-version-history-and-update-comparison) available from the current publication. [F11](#f11-library-and-search) · [F12](#f12-graph-and-context)
2. **Ask within the selected context.** Company uses the current member's eligible published sources. Reader starts from one available published version. Private starts from the one item already open. Core authorizes the context before retrieval and validates the result before it reaches the member. Arden-AI runs retrieval and generation inside the monorepo's separate Python service. [F13](#f13-grounded-agent)
3. **Check the answer.** Use View sources to open a cited version and its PDF page or text passage. When a valid PDF anchor resolves, the reader highlights the matching text in place. If highlighting fails, it still opens the valid page and shows a short status. The author of a Company source gets the same reader route as any member with the same access. [F13](#f13-grounded-agent)
4. **Continue, give feedback or recover.** Company history reopens under current authorization. Copy uses the displayed answer. Feedback is saved where the answer supports it. On a recoverable failure, Retry preserves the question and request identity. When evidence is insufficient the answer says so. Revoked or unavailable material is withheld. [F13](#f13-grounded-agent) · [F14](#f14-conversation-history)

**Handoff baseline, 3 December 2026.** The maintainer requested the complete workflow and Codex updated the existing owning specification. This uses monorepo staging source `969601d4` and main `fdaba40c`. See the [Flow 2 handoff](knowledge-lifecycle.md#flow-2-end-to-end) and [F13 delivery evidence](#acceptance-and-delivery-evidence) for the distinction between source integration, the observed staging runtime and the pending release. The [Flow 3 diagrams](flows/flow-3-graph-and-agent.md) describe the Graph and Company service boundaries in more detail.

## F11 Library and search

The Master List is the Organization publication register. Its search, type, owner department and Handbook filters use the current authorized catalog. A Handbook organizes publications and conveys no access grant. A member with narrower Read access finds eligible publications through the shared discovery paths. Directly shared workspace items open through the share reader. Personal items remain in Workspace.

A result hands off an exact document or version identity to the matching reader. Core checks the member, publication visibility, validity and readership on open. A stale result or revoked grant gives the appropriate unavailable state. Empty search, loading, and request failure have distinct UI states. When the reader returns to Master List, the preceding filters and search remain available within the session. See [F10](knowledge-lifecycle.md#f10-publication-and-activation) for the catalog, Home layouts and pending navigation checkpoint.

Accepted refinement, requested by the maintainer on **29 November 2026**:
Home `SHARED` excludes the caller's own authored publications at the API using
draft author membership, independently of display names and owner departments.
Own Organization-wide publications remain in Organization; My Contributions,
read permissions, Graph, Search and Ask Arden retain their existing scope.
Notifications for a contribution can open its submission in Publishing. Published
sources open in the reader according to the cited version and reader scope. See
[the KM2-P1-AUTH-3 revision](../engineering/knowledge-organization-phases.md#citation-routing-refinement--2-december-2026).

### Knowledge organization restructuring (KM2, 19 November 2026)

This record preserves the earlier proposal, phase evidence and terminology. F10 and the current F11 text above describe the implemented Handbook model and current journeys.

At the requesting maintainer's explicit direction, keep Home, defer naming and
implement in independently tested/evidenced phases. The accepted target removes
Topic from the new contribution flow; Collections are single-level folders,
created only by Org Admin, containing only Organization-wide published knowledge.
Authors do not choose a Collection during contribution. The common register is
all Organization-wide knowledge, including unassigned documents, not all documents
the current actor can read. Private originals and Department/Selected readership
remain separate. These target rules supersede the corresponding Topic/curated
mixed-readership directions in KM-v1/ADR 0020, not legacy frozen snapshots.

Phase 1 adds an optional authorized publication-list scope with default
compatibility. Phase 2 locally retires Topic from contribution fields, readiness
and API/repository requirements: new saves clear the legacy reference, while
untouched old drafts and frozen snapshots remain compatible. Required Type,
Version, explicit readers and update Change Note remain; Valid until stays
optional under the current form contract. Home/catalog browsing, Collection
storage and AI paths are not restructured yet. Phase 3A locally restricts
Collection list/write/picker contents to explicit Organization publications even
when an Admin can read narrower sources; existing restricted links are hidden,
not silently migrated/deleted. The maintainer subsequently explicitly accepts
zero/one Collection per logical document, Admin-only post-publication placement,
required Name/Allowed types and optional Description. Eligible new versions keep
placement; narrower readership/incompatible Type detaches it. Archive returns
documents to Unassigned without deletion or withdrawal. See [0025](../decisions/0026-flat-organization-collection-placement.md)
and the [phased contract](../engineering/knowledge-organization-phases.md).
P3B.1 adds local schema/constraints/reconciliation only; management API/UI and
legacy mapping are not delivered yet. Naming/layout and release remain separate.
Legacy data is not reclassified or deleted.

P3B.2 now locally implements the separate configuration/placement API and explicit
legacy conversion rehearsal; see [the owning contract](../engineering/collection-legacy-transition.md).
Only converted synthetic associations are removed in tests. Management UI,
approved live mapping and physical Topic/schema contraction remain unfinished.
Old bulk-picker requests are refused, not silently adapted. No live rollout.

P3B.3 supersedes that UI-pending checkpoint locally. F11-KM2/KM3/KM6 now have
separate controlled-Type configuration and one-document conditional placement UI,
Unassigned/folder views, Archive/Cancel/dirty discard and stale/uncertain-result
recovery. Topic browse/filter controls are retired without rewriting provenance.
Production component/client browser checks use labelled synthetic HTTP fixtures;
real DB and HTTP authorization checks remain separately verified layers, not a
combined authenticated or native E2E claim. [Evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p3b3--collection-management-ui).

P4A locally connects Home to independent Organization/Shared scopes. Organization
includes assigned and unassigned common documents; Collections never organize
restricted sources. Shared distinguishes Department and Selected readers without
disclosing selected identities. Readable legacy sources without recorded sharing
remain under Other documents until reviewed mapping. Private notes opens the
existing owner-only workspace, not a new private-file upload surface. Contributions
stay separate. Source failure is not an empty result; stale/denied sources and late
responses are handled without new content authorization or AI retrieval rules.
Per-source filters/search, reader return/focus and keyboard navigation are covered.
See [P4A evidence](../evidence/2026-11-19-knowledge-organization/README.md#km2-p4a--home-composition).
Live mapping, physical contraction and signed-in/native release acceptance remain
unfinished. These local checkpoints are not deployment receipts.

### Knowledge management refinement (KM-v1, accepted 12 November 2026)

This historical record preserves the approved direction and original evidence. Use F10 and the current F11 text for the implemented catalog and screen names.

Decision owner: requesting project maintainer. Origin: maintainer's QMS-informed
Library review and approved interactive reference. Recorded by Codex. The maintainer
explicitly approved applying the reference and subsequently confirmed Org Admin
catalog ownership. Private attribution/discussion remains in Knowledge. Baseline:
Core staging `0e25b71`, main `9fa3d34`; delivery branch `feat/knowledge-management`,
tracking ARD-77. Acceptance is not deployment evidence.

Delivery checkpoint: the maintainer has not accepted the implemented UI and has
handed its revision to the UI owner. The metadata, catalog and authorization
contract below remains accepted. Current screen composition and generated cover
art are candidates, not approved final visuals; F11-KM6 visual acceptance remains
open. This branch is a source handoff, not a staging release.

Keep Arden's Island shell, typography, icons and violet/graphite palette. Library
has Discover, All documents and My Contributions; Reviews remains separate.
Discover contains search, Type groups, optional curated Collections and newly
published documents. All documents is a searchable register with Type and
Owner Department filters. Topics were removed by [ADR0027](../decisions/0027-remove-knowledge-topics.md) (18 November 2026). Returning from a reader preserves the Library selection.
Use original Arden artwork for collection covers, not reference-company assets.

Required **at submission**, not draft save: Title, Type,
Content (editor or text-extractable PDF), business Version and
explicit Target Readers. Types: Policy & Standard, Procedure, Guide, Reference,
Lessons Learned. Expiration Date is optional and inclusive through that UTC calendar day.
An update to previously published knowledge requires a Change Note. Business
Version is not the technical save revision. Document Code is retired
([ADR 0021](../decisions/0021-reader-email-search-and-no-document-code.md), 14 November 2026): documents are
identified by title, version and link, and the explicit Target Readers picker finds members by name or email.
Owner Department follows the author's primary department. Author, Published Date,
Last Updated and current-version identity are system-owned. Published Date means
availability; there is no separate Effective Date input or upcoming-publication
AI mode ([ADR0030](../decisions/0030-published-date-ai-sources.md)). Reader validity
is Current / Expiring soon / Expired, separate from submission/preparation states. Do not introduce a separate
Superseded reader status.

Remove Classification, Team/Project permission tags, redundant Category/Location/
Handbook Type, upload Summary, Keywords and Review Cycle from the standardized
form. Preserve frozen review provenance and existing authorization behind the UI.
Collections are optional reading bundles, not upload requirements or access grants.
Org Admin alone creates/manages Collections. Curators may add only documents they can currently read. Every
collection read, count, cover, title and document projection must be filtered by
current reader authorization; the admin role is not a content-read bypass.

Legacy pending snapshots keep their frozen contract. Do not infer canonical
metadata from PDF names or silently broaden old readers. Legacy publications stay
readable under existing rules until a separately authorized metadata backfill.
No staging reset/re-index, production changes, new AI capability, OCR or image
understanding is part of this implementation. Temporal AI version selection is
separate from the human-readable applicability dates.

| Acceptance ID | Observable case | Delivery evidence |
| --- | --- | --- |
| F11-KM1 | Discover/register use real authorized documents; filters, counts, New/Updated and Back work without mock fallback. | Local UI/pure filtering tests; browser Collection → register → reader → Back. No staging backfill/deploy. |
| F11-KM2 | Admin manages catalog; non-admin and cross-organization writes fail; stale edits conflict without overwrite. | Real runtime PostgreSQL catalog tests, HTTP/precondition tests, post-ownership rerun. |
| F11-KM3 | Collection curation rejects unreadable sources; revocation removes content and derived discovery/counts. | Real active Org Admin denied curation of a real restricted publication; membership/retired-pointer checks. |
| F11-KM4 | Incomplete drafts save; submit requires normalized metadata and explicit readers; date/change-note validation is clear. | Domain/API/real DB cases; browser form. PDF replacement shares the existing optimistic revision path. |
| F11-KM5 | Metadata/code are frozen with review and publication; later draft/catalog edits do not rewrite an approved version. | Actual submit → approve → index activation, pending edits and SQL immutability denial; current Topic label frozen at submit. |
| F11-KM6 | Shared web/desktop UI preserves style, accessible loading/empty/error/cancel paths; original assets are actually consumed. | UI interaction tests and web/desktop builds; local browser art/filter/reader/dirty-Cancel checks. Native runtime not certified. |

Local implementation/verification notes and the separately authorized migration,
backfill and release boundary: [Knowledge management rollout](../engineering/knowledge-management.md).

Path: permitted reader opens current published library → searches/filters → selects a result → reads the correct source/version or sees an understandable empty/denied/error state.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F11-AC1 | List/detail/search return only current eligible content with provenance; hidden titles, snippets, totals and suggestions do not leak. | Master List scope and reader routing are implemented. Verify signed-in results and unavailable states with Organization, Department, selected members and direct-share fixtures. |
| F11-AC2 | Search and agent retrieval use the selected current-publication policy, including immediate access revalidation after revocation. | F04 defines reader authorization and F10 defines the publication pointer. Exercise visibility after narrowing, expiry, withdrawal and membership revocation. |
| F11-AC3 | Empty/error/stale/outage states, accessible filtering and exact-version navigation work without synthetic fallback pretending to be live results. | Link real UI/API evidence for the implemented slice. |

## F12 Graph and context

Graph is available under Work. Graph V1 and the governed agent bridge entered staging source in [#102](https://github.com/Arden-Enterprise/Arden/pull/102). Members can search the graph, pan or zoom, open a document's details, follow readable links and open its reader. The outline supports navigation alongside the canvas. Pinning documents supplies an explicit scope for the next Company question, and Core revalidates those IDs on send. Closing the chat preserves the graph context. The Governance Monitor has its own permission and lifecycle actions. Home remains the default landing screen. [ADR 0022](../decisions/0022-home-start-page-and-reader-validity.md)

V1 uses `@xyflow/react` and `d3-hierarchy`, with ELK loaded on demand for cross-links. It adds opt-in Governance Monitor, dual-endpoint relationship authorization, and modular answers over `/v3/generations`. Flow 3 records local evidence and pending rollout gates. [ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md) · [Capability Map](../features/graph-and-agent-ui/CAPABILITY-MAP.md) · [Flow 3](flows/flow-3-graph-and-agent.md)

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F12-AC1 | Accepted wireframes cover chat closed/open, selected item and narrow screen; opening/closing chat preserves position, zoom, selection and conversation. | ARD-50 records scope; versioned accepted graph/chat design and default landing decision remain. |
| F12-AC2 | Graph controls/details have keyboard and list alternatives, focus restoration, responsive layout and loading/empty/error/unavailable states on supported web/Windows clients. | A canvas mockup or static sample is not live graph acceptance. |
| F12-AC3 | Both endpoints and edges are authorized; explicit context-basket additions/removals show what will be sent and never reveal hidden content/counts/layout hints. | Depends on graph API and F04/F13; client hiding is insufficient. |

## F13 Grounded agent

**Workflow revision 2026-12-03.** Decision accepted by the requesting project maintainer, who requested the gradual presentation and approved publication of the UI change in [PR #172](https://github.com/Arden-Enterprise/Arden/pull/172). The coding agent recorded this follow-up. ARD-52 remains the umbrella issue. The source baseline is Arden monorepo `origin/staging` at `969601d4`, inspected against main `fdaba40c`. The presentation refinement replaces the one-step display of new Company answers.

### Workspace and Ask Arden delivery phases

**Decision checkpoint, 3 December 2026.** Originator and decision owner: requesting project maintainer. Record author: Codex. The maintainer confirmed opening a blank Note with Templates in the editor, removing Explain and delivering Organize note before Rewrite, and including **Company, Private Note and Reader** together in the first orchestration release. The maintainer also confirmed session-only clarification for Private Note and Reader and retiring Explain from both Workspace Notes and Publishing text drafts. Baseline inspected: Arden monorepo staging source `969601d4` and main `fdaba40c`. The order below is an implementation proposal. Phase 2 and Phase 3 can be developed independently after Phase 1. This checkpoint records design and acceptance work.

| Phase | Deliverable | Exit check |
| --- | --- | --- |
| 1 · Note actions | A blank editor on New note. Existing Templates while the Note is empty, an Ask Arden badge and **More with AI** under the editor. [F07](knowledge-lifecycle.md#f07-workspace-note-starter-actions) | Desktop Web and Electron open the correct Note context. Template application preserves title, folder and Type suggestion. Selection actions still work. |
| 2 · Ask Arden orchestration | Shared decision flow for Company page and sidebar, Private Note sidebar and published Reader Q&A. Each surface keeps its authorized source boundary. | All three surfaces pass the same intent and evidence matrix on their respective sources. Test interrupted or expired clarification, access revocation, retry, citations and latency. Release these surfaces together after acceptance. |
| 3 · Organize note | Preview a structured version of a rough Note. Remove Explain from Workspace Note and Publishing text-draft writing menus. [F22](writing-actions.md#workspace-note-writing-update) | Preview leaves the Note untouched. Apply preserves structure and supports undo. Changes made after the preview trigger regeneration. |
| 4 · Rewrite | Instruction-guided editing of a selected passage, using the F22 preview and apply safeguards. | Verify selected ranges, formatting retention, stale responses, clipboard and keyboard operation. |
| 5 · Guided form completion | Find an authorized form in chat, launch the structured form from its document block, collect missing fields together, and generate a copy after confirmation. [Guided form completion](#guided-form-completion) | 5A template and discovery, 5B prefill and review, 5C generate and download. The proposed pilot uses a fillable PDF under Reference. |
| Follow-on proposal | Draft with AI for blank Notes from user-provided facts. | Requires separate scope approval. |

### Ask Arden orchestration behavior

Use the same bounded decision flow on the three included surfaces. Company queries use currently authorized eligible Company publications and any user-selected narrowing. Private Note uses the exact saved Note. Reader Q&A uses the exact readable published version. Existing Summary, action item and citation behavior follows the relevant surface. Core owns authorization, permitted scope and turn progression. Arden-AI can resolve language or propose a reformulated query within those bounds.

| Input or result | Observable behavior |
| --- | --- |
| Meaningful request missing a subject, such as “How to use?” | Ask one focused question about what the user means, before retrieval. Offer likely choices only when the authorized context supports them. |
| Follow-up with a clear reference, such as “What about interns?” after a leave-policy question | Resolve the follow-up to the known subject and proceed to evidence selection. |
| Input with no recognizable request | Prompt the user briefly to ask a question appropriate for the current surface. Skip retrieval. |
| Clear request outside the current source scope | Explain the surface's scope briefly. Skip retrieval and wait for the user to initiate a different search. |
| Scope unavailable, or temporary retrieval/provider failure | Use the appropriate availability response. Retry a recoverable failure with the original question and context. |
| Search succeeds without relevant evidence | Where the surface has a retriever, try one useful reformulation at most in the same authorized scope. If evidence is still missing, name the subject and say no supporting material was found in the accessible scope. |
| Some parts are supported | Answer the supported parts with citations and identify the missing fact. Reject invalid evidence instead of asserting a conclusion from it. |

**Clarification lifetime.** A Company clarification belongs to the current conversation and its source scope. Private Note and Reader keep the pending question and reply in the current client session, bound to the exact item and revision. A change of document or version, a fresh session or leaving the surface clears the pending context and drops late results. The first replayable Company clarification and the short-lived exact-document clarification must each resume in their original scope. They carry no citations before retrieval. Verify that a reply such as “time tracking” resumes “How to use?” in place, and that starting a different topic abandons the pending clarification.

**Integration and contracts.** The current Company handler initializes an insufficient-evidence result before retrieval and may also receive that outcome from generation. Introduce a distinct clarification outcome and handle it before retrieving. Separate routing, no eligible source, retrieval miss, insufficient evidence and service failure in typed outcomes and telemetry. Confirm response and history compatibility across generation contracts, conversation storage, release-supported Electron and System Admin analytics. Existing storage and analytics status checks currently accept only answered and insufficient-evidence outcomes. Decide representation and any migration explicitly when the contract is designed.

Reuse a cheap intent and query-resolution path where possible. Carry only the context needed to clarify, and reauthorize on resume and answer. Measure Send to displayed result and the intent, search and generation stages independently. Use the 5–7 second target for clear answerable questions as a benchmark and report p50/p95 by path. Measure the first clarification response separately from the user's reply interval.

### Guided form completion

**Checkpoint, 3 December 2026.** The requesting maintainer confirmed that Arden groups missing fields into one request and waits for the user to review and explicitly select **Create file**. The Phase 5 design uses the existing typed UI surface for discovery and handoff and an Arden-managed form for editing and confirmation. The proposed pilot uses one fillable business-travel PDF cataloged as **Reference**. Fillability and file layout belong to the exact published template version, independently of Document Type.

#### Workflow

1. The user asks in Company chat for an organizational form. Arden retrieves the readable source and displays a document card with **Open form**. For an eligible, configured version, also show **Fill form**. This opens the form workflow. A search result or a request to find a form starts no file generation.
2. Load the approved field definitions for that exact version. Arden-AI can suggest values from information the user explicitly provided. The form shows those values for editing and presents all remaining required fields together. Unknown values stay blank. Validation flags invalid and missing values in place and retains the other entries.
3. Once the values are valid, show a review with the template name and version and the values to be written. The user may edit or cancel. Selecting **Create file** confirms the reviewed values and starts generation.
4. Core rechecks current access, template eligibility and field validity at generation time. It fills the original configured PDF fields and returns an authorized downloadable copy. Leave signature and approval fields blank. The generated copy has no publishing, submission or approval side effect.

#### Blocks and field definitions

Use the typed document card and reader action for discovery. Extend the allowlisted `workflow_handoff` pattern with a fill-form action bound to the exact readable document and published version. The current renderer displays cards and dispatches known actions. Its model-generated tree has no input controls or validated, editable submission state. The client host opens an Arden-owned form in chat, with a modal for long forms if needed. Core supplies the field IDs, labels, types, required flags, allowed values and bindings to the source PDF fields. Text, dates, amounts and constrained choices are candidate pilot field types, subject to the selected PDF's actual fields.

A model may propose a field mapping when configuring a new template. A human verifies that mapping once for the specific published version before it can be used. At fill time the model proposes values for approved IDs. The model cannot add fields, change requirements, approve values or dispatch generation. Keep values entered into the form out of saved chat blocks and telemetry. The pilot does not need to persist a form submission in Publishing.

#### Implementation order within Phase 5

| Slice | Deliverable | Exit check |
| --- | --- | --- |
| 5A · Template and discovery | Configure the pilot PDF version and its field bindings. Add the authorized document card and fill handoff. | The correct version opens. Read-only or unsupported formats offer Open form. Unreadable versions appear in neither path. |
| 5B · Prefill and review | Bind suggested values to the trusted field definitions. Render the editable form, grouped missing fields, validation and review. | Missing or invalid fields are marked in place. The user can edit and cancel. The final review matches the values selected for generation. |
| 5C · Generate and download | Wire **Create file** to the current reviewed values. Recheck permissions and produce the filled copy. | No file is created during the search, form or review steps. Retry uses the same confirmed request. Permission revocation, stale template versions and changed reviewed values prevent generation. The downloaded PDF matches the source layout and keeps signature and approval fields untouched. |

Phase 5 depends on Phase 2 for governed intent handling and source selection. It can use the existing typed surface and operates independently of Organize note and Rewrite. Verify the complete path on desktop Web and Electron using the configured form and an account with current read access.

### Company question and answer

1. An active member submits a question in the full Ask Arden page or the Company sidebar. Both use eligible current Company publications that Core authorizes for the member. An explicit Context Basket narrows that selection. [Company and Private source policy](../engineering/knowledge-source-contexts.md)
2. The UI shows the question and a pending indicator. It sends one request to `POST /api/v1/organizations/:organizationId/ai/answers`, with the question, conversation identity, request identity, expected revision and optional scope. The Company chat uses one complete JSON response.
3. Core resolves the conversation and authorized source versions. Arden-AI rewrites a question when usable dialogue history is supplied, then performs hybrid retrieval constrained by Core's generation allow-list. Core validates returned evidence against approved versions and manifests. Chroma stores the derived chunks and embeddings for approved generations. Core owns the publication state and reader authority. When evidence can proceed to generation, Arden-AI returns a grounded answer and citations, with optional structured UI. Core validates the result, persists the turn and rechecks access before responding. [Flow 3 sequence](flows/flow-3-graph-and-agent.md#3-scoped-modular-agent-answering-and-bidirectional-actions-f3a) · [ADR 0012](../decisions/0012-separate-python-ai-service-and-chromadb.md) · [Typed UI spec](../features/graph-and-agent-ui/SPEC-typed-chat-ui-blocks.md)
4. The renderer mounts the complete answer when the current request succeeds. The first blocks fade in in reading order, including prose, list items and supported structured blocks. Each fade lasts 220 ms with stagger delays capped at 220 ms per sibling group. Response actions appear as part of the same sequence. Keyboard focus inside the answer or the system's Reduce Motion preference makes the complete answer visible immediately. Opening saved history or loading earlier turns displays the authorized result immediately.
5. A failed request keeps the question available for Retry where permitted. Retry reuses its request identity and source scope. Stop waiting dismisses the local wait and restores the question to the composer. Core may still finish and save an in-flight turn, which can be retrieved through history subject to access checks. Switching context discards late client results from the previous view.

**Exact-document paths.** Private sidebar questions use the exact saved document currently open and require organization opt-in. The context resets when the source or its saved revision changes. Private PDF answering uses extracted text under the [Workspace PDF contract](../decisions/0042-workspace-publishing.md#storage-cutover). The Company presentation change applies to the full Company chat and its sidebar. Reader question, Reader Summary, Reviewer AI and AI Writing have their own presentation flows.

### Acceptance and delivery evidence

| Acceptance ID | Complete path to verify | Evidence and remaining work |
| --- | --- | --- |
| F13-AC1 | Core owns the organization and version allow-list. Retrieval excludes incomplete generations and applies the same restriction when the user narrows the scope. | Existing governed retrieval contract. Staging diagnostics exercised hybrid search over five allowed Company publications. |
| F13-AC2 | Answers cite exact permitted versions and passages. Core validates citations and structured references. Missing evidence produces a safe answer. | Existing governed source checks. Local desktop Web verified available citations with structured and plain answers using synthetic responses. |
| F13-AC3 | Provider failures and access changes preserve safe error and retry behavior. Saved history suppresses a turn if its evidence or bindings lose access. | Existing Core and F14 contracts. The presentation rollout has a separate signed-in staging check. |
| F13-AC4 | A new Company reply begins its visual reveal after the full response arrives. Paragraphs and list items become readable in order, with citation and answer actions usable. | Verified in desktop Chromium locally with synthetic JSON. PR CI passed. |
| F13-AC5 | Saved and paged-in turns display without replay. Reduce Motion and keyboard focus skip the reveal. | Local Chromium covered saved history and Reduce Motion. Native Electron and signed-in staging acceptance remain open. |

- **Source integration.** PR [#172](https://github.com/Arden-Enterprise/Arden/pull/172) merged at `969601d4`. Client code lives in `packages/ui/src/ask-arden/useArdenChat.ts`, `ChatMessages.tsx` and `packages/ui/src/styles/island-ask.css`. The change uses existing API and database contracts.
- **Staging application.** The initial release attempt was blocked by operator migration `0114` from [PR #165](https://github.com/Arden-Enterprise/Arden/pull/165). The [successful rerun](https://github.com/Arden-Enterprise/Arden/actions/runs/47004011338) on 3 December reports Web deployment of `969601d4`. Signed-in and native UI acceptance are separate from the release receipt.
- **Staging inference configuration.** The runtime was healthy on `4e8d1e75` with `ARDEN_AI_OPENAI_REASONING_EFFORT=low`, approved as a direct Coolify change. This is the shared setting for staging inference adapters that consume it. The Company presentation change ships separately from that configuration.
- **Response-time evidence.** The probe measured 0.24–0.69 s for hybrid search against five authorized staging publications. In two paired synthetic generation tests, `low` took 3.29–3.96 s and `high` took 5.19–7.39 s. The 7-second p95 target covers the time from Send to the fully displayed answer and citations. It still needs signed-in end-to-end measurements across lookup, follow-up, multi-document and insufficient-evidence questions.

**Published reader.** In an eligible current publication, the member can open Reader AI and request Summary or ask about the document. Summary uses bounded extraction of that version and provides cited coverage when available. Reader Q&A searches only that version and can abstain when it lacks evidence. Core rechecks access before returning the result. These reader operations are separate from Company history. The author-editable Summary shown with published metadata is a separate field from Reader Summary. Explain selection remains a future slice in the [Reader AI contract](../engineering/reader-ai.md). The contract also records platform acceptance for the exact-document paths.

**Workspace assistance.** With organization opt-in, the member can ask about an open saved Note or PDF. Summary, key points and action items use the same exact-item boundary. Note overviews use the whole text when it fits the evidence budget. Longer notes sample across the note and show that the answer uses selected passages. Topic-specific questions select passages by relevance. A retained PDF can use bounded extraction when no saved text sidecar exists. An unavailable or unextractable item yields an explicit failure or insufficient-evidence state. See the [exact-source and coverage contract](../engineering/knowledge-source-contexts.md). The editable Note also offers [F22 AI Writing](writing-actions.md). An author can preview a supported transformation and explicitly apply it to the editor. Reviewer AI is governed by [F09](knowledge-lifecycle.md#f09-submission-and-review) and reads the exact submitted snapshot.

In the published reader, citations from Ask Arden and Reader AI open the source
and highlight the passage in place. The reader toolbar shows a brief status only
when the highlight is incomplete or unavailable. For PDFs, it still opens the
cited page when the page is valid and the passage cannot be resolved.

Opening an Ask Arden source for a current Organization publication uses the
Master List reader and returns to Master List for any author. This includes
Open primary source when it has no passage anchor. Current restricted publications with recorded readership open the exact reader from the Workspace Shared route. Earlier versions open the exact readable version and return to Home.

### F13-RESIZE Resizable Ask Arden side panel

- Spec revision/date: 1 / 2026-11-24. Originator and decision owner: requesting project maintainer, who asked whether the
  user can resize Ask Arden, reviewed the proposed behavior and said to build it, together with more room between the
  notification bell and the docked panel. Record author: coding agent. Decision state: the feature is **accepted**; the
  limits below are *agent choices*, **proposed — confirmation needed**. Branch `feat/resizable-ask-panel` from `staging`;
  not merged or deployed.
- Scope: while Ask Arden is docked beside the page, its left edge is a splitter. Dragging it changes the panel's width
  and the page narrows or widens beside it. With the keyboard the splitter is focusable (`role="separator"` with its
  current, minimum and maximum width); Left widens and Right narrows by 16 px, Home and End go to the narrowest and
  widest; a double-click returns to the default (360 px, 340 px below 1200 px of window width). The chosen width is
  remembered in this browser only (local storage); when storage is unavailable the default is used. The floating panel
  and the phone sheet are unchanged and have no splitter. With the panel docked the top bar keeps 20 px between the
  notification bell and the panel.
- *Agent choices:* minimum 320 px; maximum 720 px and never so wide that the page has less than 520 px (the width that
  already decides docking versus floating). A saved width wider than the current room is shown at the widest allowed
  and recovers when the window grows. No API, database or dependency change.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F13-RESIZE-AC1 | Dragging the docked panel's edge changes its width within the limits; the page narrows beside it; the width survives a reload in the same browser; double-click restores the default. | Unit tests for limits and storage; UI tests for the splitter. Signed-in browser check not yet run. |
| F13-RESIZE-AC2 | The splitter works by keyboard (Left/Right/Home/End), announces its value, and is absent when the panel floats or is a phone sheet. | UI tests. Screen-reader check not run. |
| F13-RESIZE-AC3 | With the panel docked, the notification bell keeps visible space from the panel edge. | CSS only; not checked in the signed-in app. |

## F14 Conversation history

Company chat starts a new conversation or reopens an existing one under the current organization's membership. Core stores conversations and paged turns for the owner, along with evidence, display sources and any good/bad response vote. Reopening a conversation, loading older turns and reusing context all recheck the applicable evidence. If saved evidence or a bound display source is no longer available, the affected turn is withheld as required by the history contract. Another member cannot load it by ID. Concurrent sends use the expected conversation revision and uncertain retries reuse the request identity.

The Private sidebar keeps its transcript in the current client context. Private good/bad votes use a separate capability and persist an aggregate-ready record without the private question, answer or document. Reader questions are exact-version operations outside Company conversation history. Copy and View sources operate on the currently displayed answer and available source references.

See [GA-v2](../engineering/governed-hybrid-answering.md) for the history and revalidation contract and [ADR 0030](../decisions/0030-published-date-ai-sources.md) for the current-publication default. Related work: ARD-59.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F14-AC1 | Core persists only authorized actor/organization conversation state; another member cannot access history through guessed IDs. | Core conversation-store and governed answering integration cover owner-scoped history. |
| F14-AC2 | Current access revalidates stored messages/evidence; revoked material cannot leak through old messages, citations or context reuse. | Governed-answering and UI-surface tests cover current-source revalidation. Verify denial after revocation on the release target. |
| F14-AC3 | Retry, Stop waiting, a lost session and reopening a saved conversation have explicit outcomes. The visual reveal applies to a new received Company response. | See F13. Signed-in staging and native Electron checks remain open for the new reveal. |

## F15 Work context and handover

Path: open My Work → inspect permitted tasks/context → create/read a work brief or transfer responsibility → recipient receives/acknowledges where accepted. Main has labelled session previews; live persistence/notifications and exact task scope are not established.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F15-AC1 | Each queue/count/brief declares whether it is live, sample or unavailable and preserves source provenance and current permissions. | Current design owns layout; do not present sample activity as server work. |
| F15-AC2 | Accepted handover ownership/receipt rules cover inactive recipients, changed access, duplicates and failed delivery. | Detailed production contract/provenance remains incomplete; obtain it before implementing that promise. |
| F15-AC3 | Selected task/context survives supported navigation without exposing unrelated private notes or claiming official policy status. | Live connectors and storage are separate dependencies. |

## F16 External sources

Proposed blueprint path: connect a scoped Jira/GitHub source → select authorized objects → ingest/version → display source ownership/freshness → resync/revoke. Connector editions, authentication and source-to-Arden audience mapping remain open decisions.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F16-AC1 | The selected connector/authentication and source-audience mapping are accepted; one token never grants every Arden user access to its objects. | Proposed roadmap; no live connector implementation certified. |
| F16-AC2 | Pagination, rate limiting, invalid credentials, partial sync, changed source access/deletion and retries have explicit safe behavior and provenance. | Specify and test the selected supported source slice. |
| F16-AC3 | Revocation removes read/search/graph/agent access immediately, independently of asynchronous cleanup; external context is not silently promoted to official Arden knowledge. | Requires full consumer-path evidence. |

## F17 External actions

Conditional later pilot path: prepare a Jira action → show exact content/destination → user confirms → execute once → reconcile uncertain outcome. GitHub writing and arbitrary external actions are not implicit V1 scope.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F17-AC1 | The action is explicitly selected/authorized and the user sees exact destination and payload before confirmation. | Conditional proposed scope; no implementation claim. |
| F17-AC2 | Expired confirmation, changed payload/destination and denied source permissions prevent execution. | Do not treat AI output or a connector token as authorization. |
| F17-AC3 | Timeout/duplicate retry is reconciled using the selected idempotency/outcome design; cancellation and audit are legible. | Obtain external-effect evidence only within authorized disposable scope. |

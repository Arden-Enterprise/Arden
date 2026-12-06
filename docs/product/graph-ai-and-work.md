# Graph, agent and work-context coverage

Read the [feature index](README.md), especially G1/G2/G4. Sources: [blueprint journeys](../../ARDEN_BLUEPRINT.md#core-journeys), [current design](../../DESIGN.md), main technology/status guides, ARD-50/ARD-52 through ARD-61, the pinned branch ADR 0011/0012 and [Arden-AI at the inspected revision](https://github.com/Arden-Enterprise/Arden-AI/blob/405023927b0256122989da3339e89027934086e5/README.md).

Provenance: ARD-50 records the project lead's graph/chat request and UI ownership; public ADR 0012 records project-lead approval of a separate AI service on a branch. Exact historical individuals beyond recorded evidence are not inferred. Blueprint-only future scope remains proposed, not a new commitment. Delivery owners remain in existing Linear work. The following cases describe evidence to obtain, not a passing implementation report.

## F11 Library and search

Accepted refinement, requested by the maintainer on **29 November 2026**:
Home `SHARED` excludes the caller's own authored publications at the API using
draft author membership, independently of display names and owner departments.
Own Organization-wide publications remain in Organization; My Contributions,
read permissions, Graph, Search and Ask Arden retain their existing scope.
Notifications for a contribution can open its submission in Publishing. Published
sources open in the reader according to the cited version and reader scope. See
[the KM2-P1-AUTH-3 revision](../engineering/knowledge-organization-phases.md#citation-routing-refinement--2-december-2026).

### Knowledge organization restructuring (KM2, 19 November 2026)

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

Keep Arden's Island shell, typography, icons and shared Light and Dark palettes. Library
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
| F11-AC1 | List/detail/search return only current eligible content with provenance; hidden titles, snippets, totals and suggestions do not leak. | Main published-list/detail slices exist; complete search/index integration is not established. |
| F11-AC2 | Search and agent retrieval use the selected current-publication policy, including immediate access revalidation after revocation. | Depends on F04/F10 and G1/G2. |
| F11-AC3 | Empty/error/stale/outage states, accessible filtering and exact-version navigation work without synthetic fallback pretending to be live results. | Link real UI/API evidence for the implemented slice. |

## F12 Graph and context

The local V1 worktree for ARD-50 adds Graph under Work. Members can search, pan, zoom and select a publication, then pin readable documents to the Company Ask Arden panel. Home remains the default landing screen. [ADR 0022](../decisions/0022-home-start-page-and-reader-validity.md)

V1 uses `@xyflow/react` and `d3-hierarchy`, with ELK loaded on demand for cross-links. It adds opt-in Governance Monitor, dual-endpoint relationship authorization, and modular answers over `/v3/generations`. Flow 3 records local evidence and pending rollout gates. [ADR 0036](../decisions/0036-knowledge-graph-and-modular-typed-ui-blocks.md) · [Capability Map](../features/graph-and-agent-ui/CAPABILITY-MAP.md) · [Flow 3](flows/flow-3-graph-and-agent.md)

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F12-AC1 | Accepted wireframes cover chat closed/open, selected item and narrow screen; opening/closing chat preserves position, zoom, selection and conversation. | ARD-50 records scope; versioned accepted graph/chat design and default landing decision remain. |
| F12-AC2 | Graph controls/details have keyboard and list alternatives, focus restoration, responsive layout and loading/empty/error/unavailable states on supported web/Windows clients. | A canvas mockup or static sample is not live graph acceptance. |
| F12-AC3 | Both endpoints and edges are authorized; explicit context-basket additions/removals show what will be sent and never reveal hidden content/counts/layout hints. | Depends on graph API and F04/F13; client hiding is insufficient. |

## F13 Grounded agent

The [Company/Personal context contract](../engineering/knowledge-source-contexts.md)
records the 24 November refinement. Ask Arden uses permitted Company publications.

New Company answers reveal their content in reading order once the complete response arrives. Saved answers and reduced-motion sessions display the complete content immediately.
In Private, the right sidebar answers from the saved note currently open and resets
when the note or its revision changes. PDF imports participate via the text already
saved in the note. Private questions require organization opt-in for the configured
inference destination.

Path: user asks with explicit permitted context → Core calculates allowed versions → routing → clarification or authorized retrieval → permitted evidence → generation → validated answer/citations with final access recheck. ARD-52 is the umbrella; later branch ADR 0012 changes its older architecture wording.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F13-AC1 | Indexing and retrieval apply Core-owned organization/version allow-lists, exclude incomplete generations and never broaden access in the AI service. | Arden-AI service/source exists; paired Core integration and G1/G2 remain unverified here. |
| F13-AC2 | Answers cite exact permitted versions/source blocks, validate structured references and clearly report missing/conflicting evidence; forged citations and injected document instructions grant no authority. | Source tests are not a complete integrated browser-to-provider acceptance result. |
| F13-AC3 | Provider timeout, partial batch, revoked access and observability outage fail safely; external-provider consent/data-flow policy is explicitly reconciled with current Core before changing it. | ADR 0012 is branch-only; do not silently override main's private-inference boundary. |

Reader-on-request Summary, Ask this document and Explain selection are the next
ordered slice after the local citation correction. See the [Reader AI implementation
plan](../engineering/reader-ai.md) for exact-version/coverage/source ownership and
verification requirements. Exact-source preparation and Summary backend are locally
implemented/verified through RA-03. RA-04 adds the Summary reader UI/adapters locally,
with browser and boundary tests; genuine Electron and signed-in paired-service
acceptance remain mandatory before release under the maintainer's sequencing
refinement. RA-05 stateless exact-document Q&A is implemented locally through the
purpose-restricted hybrid path and reader UI; source identity and current access
are rechecked. Selection explanation is not delivered. No general-chat history is
imported into reader Q&A; no live-provider/release acceptance is implied.

In the published reader, citations from Ask Arden and Reader AI open the source
and highlight the passage in place. The reader toolbar shows a brief status only
when the highlight is incomplete or unavailable. For PDFs, it still opens the
cited page when the page is valid and the passage cannot be resolved.

Opening an Ask Arden source for a current Organization publication uses the
Knowledge Base reader (`/knowledge-base/:id`) and returns to Knowledge Base for any author. Restricted publications
open the exact readable version and return to Workspace, where Shared is a sidebar branch.
Earlier Organization versions remain in the published reader with Home as
their return destination.

### Workspace and Ask Arden delivery phases

**Decision checkpoint, 3 December 2026.** Originator and decision owner: requesting project maintainer. Record author: Codex. The maintainer confirmed opening a blank Note with Templates in the editor, removing Explain and delivering Organize note before Rewrite, and including **Company, Private Note and Reader** together in the first orchestration release. The maintainer also confirmed session-only clarification for Private Note and Reader and retiring Explain from both Workspace Notes and Publishing text drafts. Baseline inspected: Arden monorepo staging source `969601d4` and main `fdaba40c`. The order below is an implementation proposal. Phase 2 and Phase 3 can be developed independently after Phase 1. This checkpoint records design and acceptance work.

| Phase | Deliverable | Exit check |
| --- | --- | --- |
| 1 · Note actions | A blank editor on New note. Existing Templates while the Note is empty, an Ask Arden badge and **More with AI** under the editor. [F07](knowledge-lifecycle.md#f07-workspace-note-starter-actions) | Desktop Web and Electron open the correct Note context. Template application preserves title, folder and Type suggestion. Selection actions still work. |
| 2 · Ask Arden orchestration | Shared decision flow for Company page and sidebar, Private Note sidebar and published Reader Q&A. Each surface keeps its authorized source boundary. | All three surfaces pass the same intent and evidence matrix on their respective sources. Test interrupted or expired clarification, access revocation, retry, citations and latency. Release these surfaces together after acceptance. |
| 3 · Organize note | Preview a structured version of a rough Note. Remove Explain from Workspace Note and Publishing text-draft writing menus. [F22](writing-actions.md#workspace-note-writing-update) | Preview leaves the Note untouched. Apply preserves structure and supports undo. Changes made after the preview trigger regeneration. |
| 4 · Rewrite | Instruction-guided editing of a selected passage, using the [F22 inline preview and apply safeguards](writing-actions.md#phase-4--rewrite-a-selection). | Verify selected ranges, formatting retention, stale responses, clipboard and keyboard operation. |
| 5 · Guided form completion | [F13-FORM](#f13-form-guided-form-completion) | 5A template and discovery, 5B prefill and review, 5C generate and download. Recognises eligible published PDFs under Reference at index time. |
| 6 · Staging demo dataset | [Proposed NorthStar Studio dataset](phase-6-staging-demo-dataset.md) | Maintainer confirms data and reset scope after Phase 5 staging verification. |
| Follow-on proposal | Draft with AI for blank Notes from user-provided facts. | Requires separate scope approval. |

### F13-FORM Guided form completion

**Accepted, 4 December 2026.** The requesting maintainer approved automatic PDF field detection during publication, with no author toggle or separate field approval. Record author: Codex. Baseline: staging `249294ff`. Published form results continue to use Type **Reference**.

1. The author submits a PDF in Publishing. A reviewer approves the publication as usual. During approved snapshot indexing, Core requests layout detection from Arden-AI. Python reads AcroForm text fields or recognises labelled placeholders and checkbox groups in a text-based PDF. Static positions come from PDF page geometry. Ambiguous, scan-only, encrypted and unsupported layouts remain available through the existing publication and discovery flow where supported by PDF indexing.
2. Core validates the optional layout and stores it in the existing index generation manifest alongside the immutable PDF hash. Ask Arden shows **Fill form** only for a readable, current Reference publication with a valid layout. Replacing a PDF requires a new analysis at indexing. Previously indexed publications without layout metadata remain readable and discoverable and need reindexing to gain form completion.
3. Open **Fill form**, or explicitly ask Arden to fill a named form. An unambiguous supported result can open the form automatically. The user can enter labelled values in chat or edit the form directly. The client lists remaining required fields together and handles a separate policy question in the same conversation. Form details entered into the open form stay outside saved chat and provider-bound requests.
4. Choose **Review details** to validate and display the values to be printed. Core issues a short-lived confirmation bound to the actor, conversation, exact published version, source hash, layout digest and normalized values. Changes require a fresh review. **Create file** rechecks publication and permissions before returning the PDF.
5. Core writes a copy of the original PDF. It checks that the text fits the discovered region and keeps approval/signature fields outside automatic entry. The requester downloads the result from the same chat. Core leaves the original bytes in storage and does not publish or submit the resulting copy.

**Implementation boundary.** PDF layout detection runs inside the authenticated indexing endpoint only for clients that advertise support. The optional contract field shares the existing generation activation transaction. An absent or invalid layout does not block search indexing. The layout is not a source of read permission. Arden-AI receives no entered form values and does not create the PDF. Deployment needs no database migration.

| Acceptance ID | Local check |
| --- | --- |
| F13-FORM-01 | Publish the actual Leave Request Form and Resignation Letter through review and the Core worker. Both automatically show **Fill form**. Salary Adjustment Decision stays discovery-only. |
| F13-FORM-02 | Search in English or Vietnamese. Existing title and policy follow-up behavior still follows the appropriate route. Labelled values update the correct open form without becoming provider-bound input. |
| F13-FORM-03 | Check required fields and explicit confirmation. Open downloaded copies, verify applicant values, page geometry, source integrity and unchanged approval/signature regions. |
| F13-FORM-04 | Test missing or stale confirmation, unsupported or malformed layout and revoked access. Reject those form actions with no change to the original PDF. |
| F13-FORM-05 | Exact title searches prioritise that form. PDFs without a supported layout remain discoverable with the regular opening and evidence actions. |
| F13-FORM-06 | A combined form and policy request shows the form separately from the cited answer. Explicit fill prepares only an unambiguous eligible version. |
| F13-FORM-07 | Enter a subset of fields in chat, ask a separate policy question and enter the remaining values. The policy question follows the existing retrieval route. An edit after review requires a fresh confirmation. |

### Ask Arden orchestration behavior

Use the same bounded decision flow on the three included surfaces. Company queries use currently authorized eligible Company publications and any user-selected narrowing. Private Note uses the exact saved Note. Reader Q&A uses the exact readable published version. Existing Summary, action item and citation behavior follows the relevant surface. Core owns authorization, permitted scope and turn progression. Arden-AI can resolve language or propose a reformulated query within those bounds.

### Response language

The requesting maintainer approved English output on 5 December 2026 after reviewing
the prompts and Core fallbacks. Arden writes new answers, clarifications, structured
answer text, case findings, review assistance, document summaries and status messages
in English. Input and retrieval can use other languages. Document titles, approved
form labels and values, and citation spans keep their original text. Writing actions
preserve the edited content's language unless the user explicitly requests translation.

Arden-AI checks generated prose locally. Clearly non-English output uses the existing
bounded retry where one exists or the route's safe failure response. A language
failure in an optional structured block falls back to the validated answer. The
question router keeps the intent and uses an English fallback message. Core uses
English for no-match responses. Previously saved turns retain their recorded text.

At Company scope the router distinguishes document lookup, knowledge questions, form lookup, explicit form completion and a form request with an independent knowledge question. Document lookups prioritize an exact authorized title and show up to three results. Knowledge questions produce a cited answer even when the message starts with “Find out”. A combined request searches for form and policy evidence independently within the same authorized scope, with one answer generation for the policy part. Open, prepare, review and generate are dispatched through the existing Core actions. Creating the PDF still requires the form review and an explicit user click.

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

**Phase 2 implementation.** Core calls the authenticated, additive Arden-AI
question-routing endpoint with the question, surface and optional continuation.
Company stores the new outcomes on its existing conversation turns (migration
0115). The pending Company clarification expires after 15 minutes and resumes
only from the latest turn in the same conversation and source selection. Private
Note and Reader pass bounded question context from their current exact-source
session. Regular answer analytics and feedback still cover grounded answers
and model abstentions. Routing, unavailable scope and retrieval misses are
observable as separate outcomes. Question content is omitted from stage and
outcome logs.

When the router supplies an alternate query, Company and Reader try it once
after either an empty retrieval or an answer with insufficient evidence. Core
rechecks current access against the initial source boundary, reranks the new
passages, and asks the original resolved question when generating the answer.
Only the final result is delivered.

**Phase 2 Jev reranking, approved 3 December 2026.** For enabled organizations, Company and Reader run the Jev relevance stage after hybrid RRF. Core checks
live access and exact passage identities before each attempt. Arden-AI batch
scores up to 16 passages with `noul`. Successful scores order up to eight
passages for grounded generation, preserving RRF order on ties. A provider or
network failure, invalid score batch or deadline triggers one retry. Two failures
restore the original RRF evidence batch. Caller disconnect cancels the attempt
without retrying or saving a partial Company turn. Private Note continues to use
its exact-saved-note path. Arden staging supports enabling all organizations for demos. [Engineering contract and rollout](../engineering/governed-hybrid-answering.md#phase-2-optional-jev-reranking)

**Delivery evidence.** Local Core tests cover scope changes, expiration,
idempotent replay, access revocation and search retry. Desktop Web and Electron
exercise the three surfaces with synthetic responses. The 5–7 second target
for clear answerable questions is a live-provider benchmark. Release acceptance
includes measuring its p50/p95 alongside the first clarification latency.

**Reader topic changes and Company latency, 3 December 2026.** The maintainer
requested the Reader continuation fix and a 5–7 second target for clear Company
questions with Jev and validated citations. Reader sends the exact publication
title as a routing hint. A complete question about a new provision takes
precedence over the previous turn. An incomplete follow-up can still use the
current question context. Company uses a concise v3 response for a direct fact
question, with a Core-rendered cited answer. Questions needing a comparison,
steps or multiple parts keep model-generated structured blocks. Both paths use
the same retrieval, Jev ordering and exact source checks. An older routing
response without a style keeps the standard structured path. No migration is required.

Company verifies and saves evidence locations and document bindings in batches
inside the existing conversation transaction. Each location must still match
the authorized publication, snapshot hash and manifest chunk. An invalid
location or binding aborts the entire turn.

### F13 Ask Arden starters and product help

**Accepted, 3 December 2026.** The requesting maintainer selected the three
Company starters below, a built-in guide, and a brief for document actions.
Record author: Codex. Implementation branch: `feat/workspace-note-starter`.
Inspected main: `fdaba40c`. The starters and guide are implemented locally.

| Starter | What happens |
| --- | --- |
| **How do I use Ask Arden?** | Open the built-in guide from the Company page or sidebar. |
| **Find a document** | Fill the composer with “Find a document about ” and focus it for editing. |
| **What is the process for…?** | Fill the composer with “What is the process for ” and focus it for editing. |

Both composer starters use fixed English UI copy and wait for the user to
send. Product help runs locally in the application. Direct help requests that
match supported English or Vietnamese phrases open the same guide from Company,
a saved Private Note, or Reader Q&A. The guide describes the current source
scope. Opening or closing it leaves the draft, chat history, and clarification
session intact. Ambiguous and document-related requests continue through the
normal question router. This update requires no new API or database migration.

| Acceptance | Evidence |
| --- | --- |
| F13 starter prefill | Company page and sidebar show the same three options. The two composer starters only fill and focus the input. |
| F13 product help | The help card and a direct typed product help question open the guide without making an answer request. Reader help keeps the current document Q&A result visible after dismissal. |

### F13 Actions on documents found in chat

**Accepted, 3 December 2026.** The requesting maintainer approved **Open document**,
**Summarize**, and an explicit **Ask about this document** action on each document
result card. Cited answers keep **View sources**. Record author: Codex.
The local implementation uses the existing
[typed chat surface](../features/graph-and-agent-ui/SPEC-typed-chat-ui-blocks.md)
and Core's verified document bindings.

| Action | Behavior |
| --- | --- |
| **Open document** | Open the exact version cited or returned by search using the governed Reader path. Jump to a passage when a verified anchor exists. Use the existing typed `open_reader` action. |
| **Summarize** | On an eligible document card, start a follow-up in the same chat. Bind it to the selected document and exact published version. Return the summary with source references. Reuse exact-source summary preparation and citation validation where compatible. |
| **Ask about this document** | Pin the exact version next to the composer, keep any text already typed, and focus the input. Send a request when the user submits a question. |

Explicit document lookup in Company returns up to three distinct cards from
authorized retrieval results. A card exposes its actions after live metadata
hydration. Each action targets its own card. The summary request carries the
originating request ID and document version, which Core resolves against the
stored result turn's verified bindings. Core rechecks membership, read access, and
version identity on click and before delivery. A version change or revoked
access produces an unavailable state for that action. The renderer derives
the buttons from Core's document-results surface. Evidence covers the same
conversation, exact-version selection, replay, a mismatched version, and
revoked access. The UI preview uses synthetic documents.

**Answer presentation refinement, 5 December 2026.** The requesting project
maintainer directed and approved the change against staging source `a947f6d1`.
Record author: Codex. On the Company page and sidebar, a knowledge question
shows the answer and its verified citations. **View sources** shows only
cited passages and opens the exact readable version at the cited anchor.
The same presentation applies when reopening an older answer. Document cards
appear for explicit document or form requests. A combined form and policy
request shows the cited policy answer and the requested form. Cards omit
the routine **Current** badge and retain expiry notices.

For a knowledge answer, Arden-AI v3 presents passages from the authorized
chunks with short identifiers. The model selects the supporting identifiers,
and Arden-AI resolves them to the original text. This avoids losing an answer
when the model changes the wording of a quotation. Core verifies the original
chunk and publication access before exposing a citation. Explicit document
lookup also recognizes the exact title followed or preceded by its type, such
as “Domestic Business Travel procedure”, and searches the matching publication.

| Acceptance | Expected behavior |
| --- | --- |
| F13 answer with multiple retrieval candidates | Show the answer and cited passages. Opening a citation targets its exact version, page and anchor. |
| F13 explicit search | Show matching document cards and their existing actions. |
| F13 explicit form and policy question | Show the requested form and the cited policy answer. |

During summary generation, show progress on the selected card and suppress
duplicate clicks for the same in-flight version. On a recoverable failure, retry
the same target and use the existing conversation request ID and revision rules
to avoid duplicate turns. Empty results and clarification turns have no
document actions. **Summarize** stays off the Company starter row.

#### Published Note citation anchors

Ask Arden, Reader Question and Reader Summary open the cited published version.
When the reader opens a Note citation, Core checks access, loads the immutable
snapshot and validates its hash and index manifest. Arden-AI verifies the
canonical Markdown quote and its Unicode codepoint offsets before projecting
the quote onto one or more visible block ranges. The Reader verifies each
range against its rendered text before highlighting it. Formatting markers,
escaped punctuation and URL destinations are excluded from the highlight.

If the text cannot be verified, the Reader stays on the cited version and
shows a short notice. The first block in a retrieval chunk and the enclosing
heading are no longer used as substitutes for the cited passage. The lookup
runs without model inference or reindexing. PDF citations still use their
cited page and the PDF text layer.

### F13 Explicit document focus

**Accepted, 3 December 2026.** The requesting maintainer made document focus
opt-in via **Ask about this document**. The chip shows the document title and
version next to the composer and can be removed. **Summarize** returns a
one-off summary and leaves the current composer scope as it was. Record author: Codex.
Implementation branch: `feat/workspace-note-starter`. This adds no DB migration.

| Interaction | Expected behavior |
| --- | --- |
| Ask a question after selecting a document | Start directly from the result card and keep the same published version across successive turns. Resolve short follow-ups from recent questions for this source. |
| Clearly change topics | Clear the temporary document focus and route the new question in Company using the user's active context selection. |
| Ask an ambiguous follow-up | Ask one focused clarification and keep the chip. The clarification uses the existing 15-minute window. |
| Remove the chip or change the Context Basket | Clear the focus and start the next request in the resulting Company scope. |
| Say “đủ rồi” or “thanks” | Acknowledge and clear the chip without starting another retrieval. |
| Lose read access or the exact version | Return an unavailable result and clear the affected chip. |

Core binds each focused request to an earlier authorized document result in the
same conversation. It uses the stored exact version and current read policy.
Only the verified title and previous question context are sent to the router.
The chip belongs to the current UI session. Reopening a saved conversation
starts without a temporary chip. Existing conversation storage preserves the
effective scope, replay identity and the decision to clear focus.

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

The maintainer-approved combined F13/F14 implementation is specified by
[GA-v2](../engineering/governed-hybrid-answering.md), including hybrid retrieval,
staged evidence authorization, current-publication selection and owner-private
history. It is in progress, not a deployment receipt. ADR 0021 records the explicit
current-publication default; ADR0030 retires its temporal modes and lineage.

**Right-sidebar History dropdown refinement (accepted, 4 December 2026).**
Originator and decision owner: requesting project maintainer. Record author: coding
agent. Baseline: `origin/staging` `7ff3a53b` (inspected `origin/main` `fdaba40c`).
PR #189 added a **History** dropdown to the right-sidebar `AgentPanel` header.
On 5 December 2026, the maintainer asked to restore **Open full screen** alongside
**History** for the Company chat. **History** opens `ChatHistoryPopover` inside the
panel for Company chats (searchable owner-private latest-50 list grouped by last
update, loading/empty/error/retry states, layered Escape closing History before
the panel, and reopening saved threads in place without leaving the current page).
Private Note mode keeps no History control because Private Note chat stays
session-only. Direct `/ask` / `/ask/:conversationId` routes and Root's embedded
`AskArdenPage` remain intact. No API, database schema, or ERD change.

Path: start conversation → exchange grounded messages → reopen history → revalidate changed access/version availability → continue or show unavailable evidence. Related work: ARD-59.

| Acceptance ID | Complete path to verify | Evidence / remaining |
| --- | --- | --- |
| F14-AC1 | Core persists only authorized actor/organization conversation state; another member cannot access history through guessed IDs. | Planned; integrated implementation not established by this audit. |
| F14-AC2 | Current access revalidates stored messages/evidence; revoked material cannot leak through old messages, citations or context reuse. | Needs an accepted retention/deletion and redaction contract. |
| F14-AC3 | Retry/cancel, interrupted streaming, lost session and web/desktop resumption have explicit consistent outcomes. | Specify supported behavior rather than inferring it from a chat component. |
| F14-AC4 | Right-sidebar `AgentPanel` includes an in-panel Company **History** dropdown (`ChatHistoryPopover`, searchable owner-private latest-50 list, loading/empty/error/retry states, hidden in Private), closes History cleanly on panel close, send, Sources, and layered `Escape` (even when focus leaves the trigger), and keeps `/ask` History independent while sharing `companyChat`. | Implemented in `AgentPanel.tsx`, `ChatHistoryPopover.tsx`, `useArdenChat.ts`, and `agent-panel.css` (`feat/ask-arden-panel-history-dropdown`, PR `#189`); verified by `@arden/ui` Vitest suites (`agentPanel`, `ardenShellBridge`, `askArdenHistory`, `askArdenSources`, `UiSurfaceRenderer`, `workspaceRouting`) plus Web/Desktop typecheck & build. Live signed-in Web/Electron visual walkthrough remains. |
| F14-AC5 | **Open full screen** in the right-side Company panel opens the existing Ask Arden page. The page takes focus in the composer and continues the same conversation, retaining visible messages, ordinary unsent questions and in-flight requests. On Web a saved thread uses `/ask/:conversationId`. Electron navigates in the current window. Private Note remains a session-only panel. | `ardenShellBridge` covers Web and Electron navigation, saved messages, the unsent question and composer focus. |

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

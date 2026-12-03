# 0042 My Workspace and Publishing

Accepted by the requesting maintainer on 2 December 2026. The maintainer approved implementing the revised workspace and consolidating new uploads into it. Baseline staging commit `b3bb4db`. The same maintainer approved migration of retained PDF uploads into the workspace on 2 December 2026. This revises the member navigation and share entry points in [ADR 0034](0034-share-button-direct-share-and-private-pdf.md). Extended on 2 December 2026 by [ADR 0045](0045-department-maintained-documents-and-provenance.md) (department-maintained published documents and provenance, shipped in PR `#165` / migration `0114`) and [ADR 0047](0047-document-summary-and-navigation-consolidation.md) (author-editable summary and Ask Arden Topbar consolidation, shipped in PR `#171`; refined on 4 December 2026 to expose **`Knowledge Base`** as a standalone sidebar destination alongside `Home` and keep `Publishing` focused on `Drafts` and `Submissions`).

## Member workflow

- My Workspace is the home for owned originals. Notes can start blank or use a Lesson learned, Incident review, Troubleshooting, Checklist, Runbook, Decision record or FAQ template. The Notes overview includes active notes inside folders and shows their locations. Old and new PDFs use the same workspace records, tree, actions and PDF viewer. The workspace supports folders and Ask Arden scoped to the open item.
- Share with people opens the named-member controls. New workspace shares follow the current saved version. Existing PDF grants keep their original share IDs, pinned bytes and titles. The owner manages both through the same Share dialog.
- Publishing opens from the main navigation. New draft chooses an owned saved source and copies it into the working editor. A source action on an open item takes the author to the same picker with that source selected. Drafts lists editable work and Submissions lists review requests. Reviewers apply the existing Read access and publication workflow.
- Templates provide an editable Type suggestion. Runbook suggests Procedure. Troubleshooting and Checklist suggest Guide. Lesson learned and Incident review suggest Case Study. Decision record and FAQ suggest Reference. Core derives this from the saved starter headings during the copy, and the author can change the Type.
- My Workspace and Publishing lists show 10 results per page. Search and available filters apply while typing or changing a control. Changing the search or filter returns to the first page. The My Workspace sidebar previews 10 root items, including folders, notes and PDFs. Opening a folder in the tree keeps its contents visible. View all searches the owned workspace inventory and links to the full workspace.

## Compatibility

Web bookmarks for `/private`, `/release-document`, `/release-document/contributions`, `/new` and `/drafts/:id` resolve to the new locations. Root keeps its separate organization work area and direct PDF submission form. PDF bookmarks under `/workspace/pdfs/:id` open the corresponding workspace item. Released clients and Root can continue using the uploaded-PDF endpoints. Those endpoints operate on `private_document` and `private_version`. Direct shares made through the older routes still pin a PDF version.

## Storage cutover

Migration `0110` inserts the existing PDF IDs into their owners’ workspaces. It preserves the existing object URIs, timestamps, idempotency keys and removed-item tombstones, then drops `uploaded_pdf`. Existing shares pin the exact private or working version. The canonical workspace Trash revokes both. Draft, review and publication copies own separate content objects.

For a retained PDF without a saved text sidecar, the question endpoint extracts its text on demand using the existing bounded PDF parser. Parser output stays in memory for that operation. Each request still rechecks the same PDF version before returning an answer.

See the [operator procedure](../engineering/mainflow-2-workflow.md#workspace-pdfs-and-direct-sharing) for rehearsal and recovery.

Acceptance and verification are tracked in [F07](../product/knowledge-lifecycle.md#f07-creation-and-contribution).

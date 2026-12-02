# 0042 My Workspace and Publishing

Accepted by the requesting maintainer on 2 December 2026. The maintainer approved implementing the revised workspace and consolidating new uploads into it. Baseline staging commit `b3bb4db`. This revises the member navigation and share entry points in [ADR 0034](0034-share-button-direct-share-and-private-pdf.md). Extended on 2 December 2026 by [ADR 0044](0044-department-maintained-documents-and-provenance.md) (`Publishing → Department` active update drafts) and [ADR 0046](0046-document-summary-and-navigation-consolidation.md) (merging `Master List` into `Home` and consolidating `Ask Arden` into the Topbar; both not yet implemented).

## Member workflow

- My Workspace is the home for owned originals. Notes can start blank or use a Lesson learned, Incident review, Troubleshooting, Checklist, Runbook, Decision record or FAQ template. The Notes overview includes active notes inside folders and shows their locations. The PDFs tab includes retained originals from My Documents, which also open directly from Uploaded PDFs in the sidebar. New uploads use the workspace PDF path, with folder support and Ask Arden scoped to the open item.
- Share with people opens the named-member controls. A workspace Note or PDF share follows the saved current version. A grant on a PDF from the uploaded-PDF library continues to use the file pinned when shared.
- Publishing opens from the main navigation. New draft chooses an owned saved source and copies it into the working editor. A source action on an open item takes the author to the same picker with that source selected. Drafts lists editable work and Submissions lists review requests. Reviewers apply the existing Read access and publication workflow.
- Templates provide an editable Type suggestion. Runbook suggests Procedure. Troubleshooting and Checklist suggest Guide. Lesson learned and Incident review suggest Case Study. Decision record and FAQ suggest Reference. Core derives this from the saved starter headings during the copy, and the author can change the Type.
- My Workspace and Publishing lists show 10 results per page. Search and available filters apply while typing or changing a control. Changing the search or filter returns to the first page. The My Workspace sidebar previews 10 root items, including folders and uploaded originals. Opening a folder in the tree keeps its contents visible. View all searches the owned workspace inventory and links to the full workspace.

## Compatibility

Web bookmarks for `/private`, `/release-document`, `/release-document/contributions`, `/new` and `/drafts/:id` resolve to the new locations. Root keeps its separate organization work area and direct PDF submission form. Existing clients use the same Core endpoints, source identifiers, metadata codes and snapshot grants. This change uses the current database schema.

Acceptance and verification are tracked in [F07](../product/knowledge-lifecycle.md#f07-creation-and-contribution).

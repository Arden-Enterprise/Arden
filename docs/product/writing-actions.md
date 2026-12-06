# F22: Writing actions in editable text

- Spec revision/date: 5 / 2026-11-26
- Decision state: accepted for the requested Arden UI and Core integration
- Originator and decision owner: requesting maintainer in this task; individual attribution unknown
- Record author: Arden implementation agent
- Approval evidence: maintainer specified the three actions and asked to implement the Arden UI on 2026-11-24. On 2026-11-25 the maintainer requested a smaller menu beside the selection with standard clipboard commands. Later on 2026-11-25 the maintainer asked for basic text formatting (bold, italic and similar, no more) in the Private note selection menu, shown with the AI skills in a Notion-like box. On 2026-11-26 the maintainer reported that Bold and Italic left visible `**`/`_` markers in Private notes and chose the rich editor over a Markdown preview mode (revision 5, replacing revision 4's Markdown-marker formatting).
- Source baseline: Arden `origin/staging` `871e96012ec519acc6002e537bfea2872e46cc21`; approved Arden `origin/main` `9fa3d34a19a559318eff87b4487f2113e6ee5a49`; Arden-AI `origin/main` `34fc6f9d639215c8b23ea7da93e1d1d4db979dbe`
- Affected repositories: Arden; consumes Arden-AI's merged writing-action contract
- Related Linear issue: none found in available task context; tracking remains to be assigned

## Revision 5 scope and paths

Members editing an owner-private note or a shared text draft can select text to open Improve Writing, Reformat and Explain in a compact menu beside the selection. Right-click or Shift+F10 opens a context menu with Cut, Copy and Paste in addition to available AI actions. Cut and Copy require a selection. Paste replaces the selected range or inserts at the caret. Web paste uses the browser clipboard permission and pastes plain text. The desktop menu invokes the native paste command for the focused editor. When the browser blocks clipboard access, the menu shows the keyboard alternative.

In Private notes the body uses the same rich editor as shared drafts (revision 5). Bold, Italic, Strikethrough and Inline code show as formatting, not as Markdown markers. The editor toolbar offers text size, Bold, Italic, Underline, Strikethrough, Inline code, bulleted and numbered lists and quote; Ctrl+B, Ctrl+I, Ctrl+Shift+S and Ctrl+E work in the text. When AI writing is enabled, the selection menu also shows Bold, Italic, Strikethrough and Inline code above the AI actions, keeps the text selected and shows the active state. Without AI writing the selection menu does not open; the toolbar and shortcuts still format. In a note with no selection, Explain uses the full text. Improve Writing and Reformat can replace an entire note of plain paragraphs. In a note with formatting, select text in one paragraph to edit it with AI. The selection may be formatted when every character shares the same style (for example all bold, or all bold and italic): Improve Writing keeps that style on the new text, and Reformat applies the formatting it suggests to the whole paragraph. A selection that mixes styles or contains a link keeps Explain only, because one style cannot be applied to the new text without losing part of the original (maintainer request, 27 November 2026). Notes saved by the rich editor are stored as Arden Semantic Documents within the existing 100,000-byte note limit, measured on the stored encoding. Notes written before revision 5 are Markdown text: they open formatted (headings, lists, quotes and `**bold**`, `_italic_`, `~~strike~~`, `` `code` `` per line) and are rewritten as a Semantic Document only when the owner edits them. Notes that exceed the rich editor limits stay editable as plain text. There is no bulk migration. Private note AI questions, contribution copies, direct-share readers and PDF import read the document's text or blocks, never the encoding. Selection Explain in published readers remains deferred under RA-06.

The UI sends only the selected text or current note body to Arden Core. Core checks active organization membership, organization AI opt-in, the request shape and the bounded Arden-AI response. It checks membership again after inference. Because renderer-provided text has no verifiable provenance, the existing `ARDEN_PRIVATE_NOTE_AI_ORGANIZATIONS` opt-in gates **all** writing actions, including shared drafts. The deployment owner must approve the configured inference destination and handling before enabling an organization. No text is stored by this route or included in Core error logs.

Improve Writing preserves meaning, formatting, links, code and inline structures while improving clarity and correctness. Reformat changes structure without changing source words. Explain returns a short chat response and never edits the page; page explanations include an exact quote from the supplied note. Improve and Reformat display a suggestion and require an explicit Replace. A stale editor body cannot receive the replacement. In the rich editor, edits to marked text or selections spanning blocks are disabled when exact safe replacement is unavailable; Explain remains available. No AI action runs simply from opening the menu.

## Acceptance and evidence

| ID | Observable requirement | Current evidence | Remaining |
| --- | --- | --- | --- |
| F22-AC1 | The compact menu opens beside the selected text and stays inside the viewport. Right-click and Shift+F10 offer Cut, Copy and Paste as well as available AI actions. Demo notes retain their native context behavior. | Both editors checked in Electron at normal size, plus a 400 px viewport for notes and focused UI tests for clipboard commands | Signed-in acceptance and system clipboard verification |
| F22-AC2 | Improve/Reformat return a preview; only explicit Replace changes selected text, leaving outside text intact | Focused UI test; rich editor uses captured ProseMirror range and body fingerprint | Browser acceptance for rich formatting and multiline text |
| F22-AC3 | Explain answers in panel without editing and cites an exact note quote for page scope | Focused UI and Core tests | Provider-quality check |
| F22-AC4 | Unauthenticated, nonmember, unapproved organization, malformed (including non-string status), stale-access and invalid-output paths do not release content | Focused Core, UI API parser and desktop allowlist tests | Live provider and deployment configuration check |
| F22-AC5 | Empty/unchanged, loading, retry, Escape and stale selection are understandable and safe; changing or discarding the page draft clears its previous writing result | UI state and cancellation implementation; focused no-change, stale-response, discarded-body and Escape tests | Keyboard, small-screen and native walkthrough |
| F22-AC6 | Private notes edit in the rich editor: Bold, Italic, Strikethrough and Inline code from the toolbar, shortcuts or selection menu show as formatting (no visible markers); the selection menu keeps the text selected and shows the active state; legacy Markdown notes open formatted without an automatic save; AI reads note text, not the stored encoding | Domain Markdown-conversion and text tests, API rich-note question tests, UI note editor/PDF import tests with a stubbed editor, panel tests; synthetic browser preview of the real editor | Signed-in web and desktop walkthrough; BlockNote behavior is not unit-tested in jsdom |

## Workspace Note writing update

**Phase 3 decision, 3 December 2026.** The requesting maintainer approved
Organize note for Workspace and approved splitting a paragraph at validated
sentence boundaries when its sentences belong in different groups. Codex
proposed the split and recorded the decision. The requesting maintainer owns
the decision. Phase 3 is implemented locally on `feat/workspace-organize-note`
against Arden staging `21629260` and main `fdaba40c`. Phase 3 removes Explain
from the Workspace Note and Publishing text-draft writing menus. Existing
clients can still call the Explain API. Phase 4 owns instruction-guided Rewrite.

1. The Note owner chooses **Organize note** from **More with AI**. The editor
   captures the current Note content, including pending local edits, and its
   body fingerprint. Core applies the existing membership and organization
   AI opt-in checks.
2. The editor prepares source block references. For a paragraph with multiple
   sentences, the editor identifies safe sentence boundaries and offers
   references to exact slices of that paragraph. Arden-AI returns a structured
   plan using those references. The model can group, order and label sections
   or present leaf paragraphs as bullets. Arden reconstructs each content
   segment from the captured original blocks. Each request supports up to
   160 references and 12,000 UTF-16 code units of source text. A plan can
   contain up to 24 sections.
3. Validate the plan before rendering a preview. Each original block or its
   complete set of slices must appear exactly once. Unknown, duplicate,
   overlapping or incomplete references invalidate the plan. Keep a paragraph
   intact if its structure, inline marks or links cannot survive a split.
   Keep other rich blocks intact when offering them as references.
4. Show suggestions directly in the Note canvas, following the maintainer's
   Google Docs editing reference from the local Phase 3 walkthrough. Mark
   removed text in red with strikethrough and proposed text in green with a
   subtle underline. Unchanged content keeps its usual styling and document
   spacing. Reordered content can appear at both its original and proposed positions.
5. **Apply** checks the body fingerprint again and commits only the proposed
   layout in one undoable editor transaction. **Cancel** or **Escape** from the
   preview leaves the Note body untouched. A changed body invalidates the plan
   and requires a new preview. **Undo organization** restores the original
   Note, and the existing autosave persists the resulting body.

| ID | Observable requirement | Evidence |
| --- | --- | --- |
| F22-ORG-AC1 | A Note with three sentences in one paragraph about training, registration and practice shows the old paragraph struck through and marks the three suggestions directly in the document text. The applied Note contains each original sentence exactly once. Unchanged blocks appear once with normal styling. | Desktop Web and Electron with a Vietnamese QA fixture and simulated inference. |
| F22-ORG-AC2 | The preview and applied Note preserve inline formatting and link destinations. A sentence boundary inside a link or another structure that cannot be safely split leaves the paragraph intact. Invalid provider references leave the editor unchanged. | Domain, Core, and Arden-AI tests. Link and formatting checked on desktop Web and Electron. |
| F22-ORG-AC3 | Cancel and Escape leave the editor unchanged. Apply commits one edit and Undo restores the original Note. Editing after preview invalidates Apply until a new preview is ready. | Cancel, Escape, Apply, Undo and autosave verified in the desktop Web and Electron editors with a local API fixture. Stale preview covered by a UI test. |
| F22-ORG-AC4 | Workspace exposes Organize note in More with AI. Workspace Note and Publishing text-draft writing menus omit Explain. | Menu verified on both entry points in the local web editor and in UI tests. |

The desktop Web walkthrough also covered a Vietnamese handover Note with 16
sentences spread across four paragraphs. The local API fixture proposed four
sections. Apply preserved every sentence, the bold deployment time and the
checklist link. Undo restored the original four paragraphs and autosave persisted
the restored body.

Live inference remains to be verified.

## Phase 4 · Rewrite a selection

The requesting maintainer confirmed Phase 4 as Rewrite on 3 December 2026.
It follows Organize note and precedes guided form completion. The implementation
uses Arden staging `21629260` and inspected main `fdaba40c`.

1. In a Workspace Note or Publishing text draft, select a passage inside one
   text block and choose **Rewrite…** from the writing menu. The selection must
   have uniform inline formatting and contain no rich links or inline code.
   Existing clipboard actions still work.
2. Enter an instruction and choose **Preview rewrite**. Core accepts up to
   12,000 UTF-16 units of selected text and 1,000 of instruction. The opt-in
   writing route checks active membership before and after inference. The
   provider receives the selected text and the instruction as separate fields.
   It returns a single inline replacement or a short no-change response.
3. Review the original with strikethrough and the proposed replacement next to
   it directly in the editor. **Apply** rechecks the captured body and applies
   the replacement with the original marks in one editor transaction.
   **Cancel** or **Escape** discards the preview. A body edit invalidates the
   pending rewrite and requires a fresh selection.
4. **Undo rewrite** or the normal editor undo restores the original passage.
   The editor uses the existing save behavior. The AI route does not store or
   apply document content. The API addition needs no database migration.

| ID | Observable requirement |
| --- | --- |
| F22-RW-AC1 | The author explicitly requests a rewrite using their instruction and sees an inline preview before any content edit. |
| F22-RW-AC2 | Apply changes only the captured selection, preserves the selection's uniform marks, and leaves surrounding content intact. Undo restores it in one step. |
| F22-RW-AC3 | Whole-page, malformed, over-limit and multiline replacement requests cannot alter the document. Cancellation, late responses, stale content and organization denial leave the current content intact. |
| F22-RW-AC4 | The Web and Electron editors use the same route. The Rewrite affordance coexists with Improve Writing, Reformat and clipboard operations. |

Local Web and Electron walkthroughs used a synthetic Workspace Note and a simulated
provider response. They verified the exact selected payload, inline preview, Escape,
Apply, unchanged surrounding text, retained bold formatting, Undo and autosave.
UI, Core, Electron bridge and Arden-AI tests cover stale responses, cancellation,
invalid scope, request bounds and multiline output. Live inference remains a
staging acceptance check.

## Private Note Rewrite and guided organization · 6 December 2026

**Accepted.** The requesting project maintainer defined and approved the
replacement in the 6 December implementation request. Decision record author
is Codex. Inspected main `fdaba40c` and implementation base staging `f29a0057`.
For Private Notes, this replaces the inline-only Rewrite rule from Phase 4
and the standalone Improve Writing and Reformat entries. Publishing text
drafts and clients using the existing writing contracts keep their actions.

- **F22-RW-AC1/AC3.** Rewrite requires the author's plain-language instruction.
  The entry shows Selected text or Whole note. Selection can cross blocks
  and style boundaries, and a caret opens Whole note. Stable segment IDs map
  changes back to the editable source, preserving unselected content, inline
  marks, links and code. Arden-AI returns replacements only. A custom title
  and the selection's heading are optional context. The default Untitled
  title is omitted. Apply only against the exact document from the preview.
- **F22-ORG-AC1/AC2.** Organize provides Group by topic, Turn into steps, and
  Use a template before preview. Existing templates suggest their own template.
  With template mapping, declared headings receive source material, unused
  headings stay empty or retain their existing placeholders, and unmatched
  content remains visible. Other organization goals retain existing template
  sections. Source references cover the input exactly once. Original words
  and all content outside a selected section are preserved.
- **F22-RW/ORG empty states.** Notes without authored text and untouched starter
  templates do not send an AI request. Template blocks retain stable IDs so
  their unchanged headings and prompts can be distinguished from authored
  content, including already saved templates with their original headings.
- **Budgets.** Rewrite uses a 24,000 character and source-token batching
  threshold, with a completion cap of 12,288 tokens per provider call.
  Longer Notes are processed in bounded batches and return a single preview.
  The instruction remains capped at 1,000 characters. Guided Organization
  keeps a 4,096 completion cap and can organize up to 24,000 source characters
  at a time. It groups nearby passages for high block counts and can work on
  selected blocks in longer Notes. The existing 100,000-byte storage limit
  is checked on the proposed full Note before Apply.
- **F22-RW/ORG preview.** The editor shows a document diff and explicit Apply
  and Cancel actions, followed by Undo after application. Cancel and stale
  requests leave the saved contents intact. The existing organization opt-in
  and active membership are checked on the Core route before inference and
  access is checked again before returning results.

Local Web verification in Edge exercised multiple selected blocks, a
33,219-character Vietnamese Note, unchanged and partially filled starters,
all organization goals, and Apply, Cancel and Undo. The browser used
deterministic AI responses. Core and Arden-AI tests verified request
validation, protected segments, batching and output limits separately.
Live provider evaluation remains open. The maintainer deferred Electron
verification. This change requires no database migration.

## December 4 refinement · Improve Writing across blocks

The requesting maintainer reported that **Improve Writing** was unavailable on a
selection spanning separate blocks or inline styles and requested support for
those selections. This refines the Revision 5 selection restriction for
**Improve Writing** in Workspace Notes and Publishing text drafts. The source
baseline is Arden staging `0caa0b28` and main `fdaba40c`.

- Send the selected passages in a single Improve Writing request. The payload
  uses ordered boundaries for the eligible passages and keeps selected links
  and inline code locked. The editor retains the block structure, marks and
  selection offsets. Text outside the selection stays intact.
- Show a readable suggestion before replacement. Validate the returned
  boundaries and locked text, confirm the source document still matches, and
  enforce the document limit. Apply selected changes in one editor transaction
  so a single undo restores the original. Invalid output leaves the note intact.
- **More with AI** displays the writing actions applicable to the current note
  or selection, with brief action descriptions. The contextual selection menu
  retains its formatting controls. The existing Reformat and instruction-guided
  Rewrite constraints still apply.

### Workspace Note preview in the document

The maintainer requested this follow-up to the deployed F22 revision on 4
December 2026. In Workspace Notes, Improve Writing closes the action menu and
shows **Working…** and **Cancel** in the bottom toolbar while the request runs.
When a suggestion is ready, the Note shows the same document diff as Organize
note, with removed blocks struck through and proposed blocks underlined.
**Apply** saves the proposed wording. **Dismiss** or Escape returns to the
unchanged Note. Editing the source while the request runs invalidates the
preview. Cancel and navigation abort the request. The loading animation respects
reduced motion. Publishing text drafts continue using the selection panel.

## Delivery

The original Arden UI and Core integration reached `staging` in PR #76. Revision 3 updates the menu and clipboard commands on `fix/editor-action-menu`, based on `staging` `6c9a93d`. Revision 4 adds the Private note formatting row and Notion-style menu on `feat/notion-selection-menu`, based on `staging` `c62b2f6`. Revision 5 moves Private notes to the rich editor on `feat/private-note-rich-editor`, based on `main` `b4fcd49`.

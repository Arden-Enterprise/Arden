"""Project a verified canonical Markdown range onto the visible Note text."""

from collections.abc import Iterator
from dataclasses import dataclass

from arden_ai.domain.compiler import (
    CompiledMarkdown,
    _code_parts,
    _escape_text,
    _link_suffix,
    _text_affixes,
)
from arden_ai.domain.semantic_document import (
    AssetBlock,
    BulletListItemBlock,
    CodeBlock,
    HeadingBlock,
    Inline,
    Link,
    NumberedListItemBlock,
    QuoteBlock,
    SemanticBlock,
    SemanticDocument,
    TableBlock,
)

Piece = tuple[str, str]  # Markdown and the corresponding visible codepoint, if any.


@dataclass(frozen=True, slots=True)
class CitationAnchor:
    block_id: str
    start_offset: int
    end_offset: int
    text: str


def _inlines(inlines: list[Inline]) -> Iterator[Piece]:
    for inline in inlines:
        if isinstance(inline, Link):
            yield "[", ""
        for run in inline.content if isinstance(inline, Link) else [inline]:
            before, after = _text_affixes(run)
            yield before, ""
            for character in run.text:
                yield character if run.styles.code else _escape_text(character), character
            yield after, ""
        if isinstance(inline, Link):
            yield _link_suffix(inline), ""


def _block_pieces(block: SemanticBlock, depth: int) -> Iterator[Piece]:
    if isinstance(block, CodeBlock):
        before, code, after = _code_parts(block)
        yield before, ""
        yield from ((character, character) for character in code)
        yield after, ""
        return
    if isinstance(block, TableBlock):
        for row_index, row in enumerate(block.content):
            if row_index:
                yield "\n", ""
            yield "| ", ""
            for cell_index, cell in enumerate(row.cells):
                if cell_index:
                    yield " | ", ""
                for raw, visible in _inlines(cell):
                    yield raw.replace("\n", "<br>"), visible
            yield " |", ""
            if row_index == 0:
                yield "\n| " + " | ".join(["---"] * block.props.columns) + " |", ""
        return
    if isinstance(block, AssetBlock):
        return
    if isinstance(block, HeadingBlock):
        yield "#" * block.props.level + " ", ""
    if isinstance(block, BulletListItemBlock):
        yield "  " * depth + "- ", ""
    if isinstance(block, NumberedListItemBlock):
        yield "  " * depth + "1. ", ""
    if isinstance(block, QuoteBlock):
        yield "> ", ""
        for raw, visible in _inlines(block.content):
            yield raw.replace("\n", "\n> "), visible
    else:
        yield from _inlines(block.content)


def _walk(blocks: list[SemanticBlock]) -> Iterator[SemanticBlock]:
    for block in blocks:
        yield block
        yield from _walk(block.children)


def resolve_citation_anchors(
    document: SemanticDocument, compiled: CompiledMarkdown, start: int, end: int, excerpt: str
) -> list[CitationAnchor]:
    if start < 0 or end - start != len(excerpt) or compiled.markdown[start:end] != excerpt:
        return []
    anchors: list[CitationAnchor] = []
    for block, span in zip(_walk(document.blocks), compiled.source_map, strict=True):
        if span.end_offset <= start or end <= span.start_offset:
            continue
        if isinstance(block, AssetBlock):
            return []
        pieces = list(_block_pieces(block, len(span.ancestor_block_ids)))
        # Refuse to highlight if the projection and the index compiler ever diverge.
        canonical_block = compiled.markdown[span.start_offset:span.end_offset]
        if "".join(raw for raw, _ in pieces) != canonical_block:
            return []
        cursor, visible_offset = span.start_offset, 0
        matched: list[str] = []
        first = 0
        for raw, visible in pieces:
            next_cursor = cursor + len(raw)
            if visible:
                if cursor < end and next_cursor > start:
                    if not matched:
                        first = visible_offset
                    matched.append(visible)
                visible_offset += 1
            cursor = next_cursor
        passage = "".join(matched)
        if passage.strip():
            anchors.append(CitationAnchor(block.id, first, first + len(passage), passage))
    return anchors

"""Pure source preparation: no store, provider credentials or model required."""

import hashlib
import json

from arden_ai.application.indexing import prepare_generation
from arden_ai.contracts.reader import (
    ReaderCitationRequest,
    ReaderCitationResponse,
    ReaderSourceRequest,
    ReaderSourceResponse,
)
from arden_ai.domain.chunking import CHUNKING_VERSION
from arden_ai.domain.citation_anchors import CitationAnchor, resolve_citation_anchors
from arden_ai.domain.compiler import COMPILER_VERSION, compile_markdown


def resolve_reader_citation(request: ReaderCitationRequest) -> ReaderCitationResponse:
    snapshot = request.snapshot
    anchors: list[CitationAnchor] = []
    if snapshot.snapshot_mime_type == "text/plain" and request.compiler_version == COMPILER_VERSION:
        document = snapshot.semantic_document()
        compiled = compile_markdown(document)
        if compiled.content_hash == request.markdown_content_hash:
            anchors = resolve_citation_anchors(
                document, compiled, request.start_offset, request.end_offset, request.excerpt
            )
    return ReaderCitationResponse.model_validate({
        "requestId": request.request_id,
        "organizationId": snapshot.organization_id,
        "publishedVersionId": request.published_version_id,
        "snapshotContentHash": snapshot.snapshot_content_hash,
        "markdownContentHash": request.markdown_content_hash,
        "anchors": [
            {"blockId": anchor.block_id, "startOffset": anchor.start_offset,
             "endOffset": anchor.end_offset, "text": anchor.text}
            for anchor in anchors
        ],
    })


def prepare_reader_source(request: ReaderSourceRequest) -> ReaderSourceResponse:
    prepared = prepare_generation(request.snapshot)
    inventory = [
        {
            "chunkId": chunk.chunk_id,
            "ordinal": chunk.ordinal,
            "contentHash": chunk.content_hash,
            "startOffset": chunk.start_offset,
            "endOffset": chunk.end_offset,
            "sourceBlockIds": list(chunk.source_block_ids),
            "parentSectionBlockId": chunk.parent_section_block_id,
        }
        for chunk in prepared.chunks
    ]
    digest = hashlib.sha256(
        json.dumps(inventory, separators=(",", ":"), sort_keys=True).encode()
    ).hexdigest()
    return ReaderSourceResponse.model_validate(
        {
            "contractVersion": 1,
            "purpose": request.purpose,
            "requestId": str(request.request_id),
            "organizationId": str(request.snapshot.organization_id),
            "publishedVersionId": str(request.published_version_id),
            "generationId": str(request.snapshot.generation_id),
            "snapshotVersionId": str(request.snapshot.snapshot_version_id),
            "snapshotContentHash": request.snapshot.snapshot_content_hash,
            "compilerVersion": prepared.compiled.compiler_version,
            "chunkingVersion": CHUNKING_VERSION,
            "markdownContentHash": prepared.compiled.content_hash,
            "chunksDigest": digest,
            "markdown": prepared.compiled.markdown,
            "chunks": [
                {**entry, "content": chunk.text}
                for entry, chunk in zip(inventory, prepared.chunks, strict=True)
            ],
        }
    )

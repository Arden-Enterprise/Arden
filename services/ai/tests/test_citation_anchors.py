import json
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.contracts.reader import ReaderSourceRequest
from arden_ai.domain import SemanticDocument, compile_markdown
from arden_ai.domain.citation_anchors import CitationAnchor, resolve_citation_anchors
from arden_ai.presentation.api import create_api


def test_published_note_anchor_uses_offsets_across_formatted_and_repeated_text() -> None:
    def paragraph(block_id: str) -> dict:
        return {
            "id": block_id, "type": "paragraph", "props": {}, "children": [],
            "content": [
                {"type": "text", "text": "🧪 Problem: ", "styles": {"bold": True}},
                {"type": "link", "href": "https://example.test", "content": [
                    {"type": "text", "text": "Roll back & verify.", "styles": {"italic": True}}
                ]},
            ],
        }

    document = SemanticDocument.model_validate({
        "schemaVersion": 1, "blocks": [paragraph("first"), paragraph("second"), paragraph("third")],
    })
    compiled = compile_markdown(document)
    first, second, third = compiled.source_map
    start = second.start_offset + len("**🧪 ")
    end = third.start_offset + len("**🧪 Problem")
    quote = compiled.markdown[start:end]
    assert resolve_citation_anchors(document, compiled, start, end, quote) == [
        CitationAnchor("second", 2, 30, "Problem: Roll back & verify."),
        CitationAnchor("third", 0, 9, "🧪 Problem"),
    ]
    assert resolve_citation_anchors(document, compiled, first.start_offset, end, quote) == []


def test_citation_endpoint_is_model_free_and_checks_the_canonical_hash() -> None:
    data = json.loads(
        (Path(__file__).parent / "fixtures" / "reader-source-v1.json").read_text(encoding="utf-8")
    )
    request = ReaderSourceRequest.model_validate(data["request"])
    compiled = compile_markdown(request.snapshot.semantic_document())
    excerpt = "Only approved readers"
    start = compiled.markdown.index(excerpt)
    payload = {
        "requestId": str(request.request_id),
        "publishedVersionId": str(request.published_version_id),
        "snapshot": data["request"]["snapshot"], "compilerVersion": compiled.compiler_version,
        "markdownContentHash": compiled.content_hash, "excerpt": excerpt,
        "startOffset": start, "endOffset": start + len(excerpt),
    }

    def forbidden() -> None:
        raise AssertionError("No provider or index may run for citation anchors")

    app = create_api(service_token=SecretStr("test-only"), indexer_factory=forbidden,
                     answerer_factory=forbidden, governed_factory=forbidden)
    endpoint = "/v1/reader-citation-anchors"
    headers = {"Authorization": "Bearer test-only"}
    with TestClient(app) as client:
        assert client.post(endpoint, json=payload).status_code == 401
        response = client.post(endpoint, json=payload, headers=headers)
        drift = client.post(endpoint, json={**payload, "markdownContentHash": "0" * 64},
                            headers=headers)
        invalid = client.post(endpoint, json={**payload, "startOffset": start + 1}, headers=headers)
    assert response.status_code == 200
    assert [entry["text"] for entry in response.json()["anchors"]] == [excerpt]
    assert drift.json()["anchors"] == []
    assert invalid.json()["anchors"] == []

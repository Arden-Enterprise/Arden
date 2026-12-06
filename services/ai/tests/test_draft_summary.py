import json
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.contracts.draft_summary import (
    MAX_DRAFT_SUMMARY_CHARS,
    DraftSummaryRequest,
    DraftSummaryResponse,
)
from arden_ai.contracts.usage import ProviderOutputRejectedError, UsageEvent
from arden_ai.infrastructure.draft_summary import normalize_draft_summary
from arden_ai.presentation.api import create_api


def test_draft_summary_v1_validates_fixture_auth_bounds_and_usage() -> None:
    fixture = json.loads(
        Path("tests/fixtures/draft-summary-v1.json").read_text(encoding="utf-8")
    )
    req = DraftSummaryRequest.model_validate(fixture["request"])
    res = DraftSummaryResponse.model_validate(fixture["response"])
    assert req.contract_version == 1
    assert res.usage_events[0].operation == "DRAFT_SUMMARY"

    client = TestClient(create_api(service_token=SecretStr("synthetic-test")))
    headers = {"Authorization": "Bearer synthetic-test"}
    path = "/v1/draft-summaries"
    assert client.post(path, json=fixture["request"]).status_code == 401
    assert client.post(path, json=fixture["request"], headers=headers).status_code == 503

    usage_event = UsageEvent.model_validate(fixture["response"]["usageEvents"][0])
    returned_summary = fixture["response"]["summary"]

    async def fake_summarizer(request: DraftSummaryRequest) -> tuple[object, UsageEvent]:
        assert request.title
        return {"summary": returned_summary}, usage_event

    enabled = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            draft_summary_factory=lambda: fake_summarizer,
        )
    )
    ok = enabled.post(path, json=fixture["request"], headers=headers)
    assert ok.status_code == 200
    assert ok.json() == fixture["response"]

    multilingual = {**fixture["request"], "title": "Procédure de réponse",
                    "text": "Les employés doivent signaler immédiatement tout incident."}
    english = enabled.post(path, json=multilingual, headers=headers)
    assert english.status_code == 200
    assert english.json()["summary"] == returned_summary
    returned_summary = "Les employés doivent signaler immédiatement tout incident."
    foreign = enabled.post(path, json=multilingual, headers=headers)
    assert foreign.status_code == 502
    assert foreign.json()["detail"]["code"] == "INVALID_OUTPUT"
    assert foreign.json()["usageEvents"] == fixture["response"]["usageEvents"]

    # Rejects blank text with sanitized 422 (no echo of private title/text).
    blank = enabled.post(
        path,
        headers=headers,
        json={**fixture["request"], "text": "   \n  "},
    )
    assert blank.status_code == 422
    assert "Incident Response Runbook" not in blank.text

    # Rejects oversized text (> 20,000 chars) with sanitized 422.
    too_long = enabled.post(
        path,
        headers=headers,
        json={**fixture["request"], "text": "a" * 20_001},
    )
    assert too_long.status_code == 422

    # Rejects blank provider output with 502 while preserving usageEvents for telemetry.
    returned_summary = "   "
    bad_output = enabled.post(path, json=fixture["request"], headers=headers)
    assert bad_output.status_code == 502
    assert bad_output.json()["usageContractVersion"] == 1
    assert bad_output.json()["usageEvents"] == fixture["response"]["usageEvents"]

    # Preserves usageEvents on 502 when provider output fails schema validation.
    async def rejected_summarizer(_request: DraftSummaryRequest) -> tuple[object, UsageEvent]:
        raise ProviderOutputRejectedError("Invalid draft summary output", usage_event)

    rejected_client = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            draft_summary_factory=lambda: rejected_summarizer,
        )
    )
    rejected = rejected_client.post(path, json=fixture["request"], headers=headers)
    assert rejected.status_code == 502
    assert rejected.json()["usageContractVersion"] == 1
    assert rejected.json()["usageEvents"] == fixture["response"]["usageEvents"]

    # Rejects wrong usage operation with 502 without forwarding the wrong-operation event.
    returned_summary = fixture["response"]["summary"]
    usage_event = UsageEvent.model_validate({
        **fixture["response"]["usageEvents"][0],
        "operation": "READER_SUMMARY",
    })
    wrong_op = enabled.post(path, json=fixture["request"], headers=headers)
    assert wrong_op.status_code == 502
    assert "usageEvents" not in wrong_op.json()


def test_normalize_draft_summary_respects_600_char_cap() -> None:
    assert normalize_draft_summary("  One\n\ttwo   three.  ") == "One two three."
    long_text = " ".join(["sentence"] * 120)
    normalized = normalize_draft_summary(long_text)
    assert len(normalized) <= MAX_DRAFT_SUMMARY_CHARS
    assert normalized.endswith("sentence")

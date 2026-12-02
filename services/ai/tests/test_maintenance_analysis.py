import json
from collections.abc import Sequence
from hashlib import sha256
from pathlib import Path
from uuid import UUID

from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.contracts.maintenance_analysis import (
    MaintenanceAnalysisRequest,
    MaintenanceAnalysisV3Request,
    MaintenanceAnalysisV3Response,
    MaintenanceEvidence,
)
from arden_ai.contracts.usage import UsageEvent, build_openai_usage_event
from arden_ai.presentation.api import create_api


def test_maintenance_analysis_fixture_matches_the_bounded_contract() -> None:
    payload = json.loads(
        Path("tests/fixtures/maintenance-analysis-v1.json").read_text(encoding="utf-8")
    )
    request = MaintenanceAnalysisRequest.model_validate(payload)
    assert request.contract_version == 1
    assert len(request.version_ids) == 1


def test_maintenance_routes_keep_v1_and_require_explicit_v2_provider() -> None:
    data = json.loads(
        Path("tests/fixtures/maintenance-analysis-v1.json").read_text(encoding="utf-8")
    )
    client = TestClient(create_api(service_token=SecretStr("synthetic-test")))
    headers = {"Authorization": "Bearer synthetic-test"}
    controlled = client.post("/v1/maintenance-analyses", json=data, headers=headers)
    assert controlled.status_code == 200
    assert controlled.json()["findings"][0]["versionId"] == data["versionIds"][0]

    text = "A synthetic installation step."
    source = {
        "versionId": data["versionIds"][0],
        "text": text,
        "textHash": sha256(text.encode()).hexdigest(),
    }
    payload = {
        "contractVersion": 2,
        "requestId": "10000000-0000-4000-8000-000000000099",
        "caseId": data["caseId"],
        "sources": [source],
    }
    path = "/v2/maintenance-analyses"
    assert client.post(path, json=payload).status_code == 401
    assert client.post(path, json=payload, headers=headers).status_code == 503

    calls: list[UUID] = []
    quote = "installation step"

    async def fake_provider(sources: Sequence[MaintenanceEvidence]) -> object:
        calls.extend(item.version_id for item in sources)
        return {
            "findings": [
                {
                    "versionId": str(sources[0].version_id),
                    "summary": "Explains installation.",
                    "quote": quote,
                }
            ]
        }

    enabled = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            maintenance_factory=lambda: fake_provider,
        )
    )
    invalid = enabled.post(
        path,
        headers=headers,
        json={**payload, "sources": [{**source, "textHash": "0" * 64}]},
    )
    assert invalid.status_code == 422
    assert text not in invalid.text
    assert calls == []

    accepted = enabled.post(path, json=payload, headers=headers)
    assert accepted.status_code == 200
    assert calls == [UUID(str(source["versionId"]))]
    body = accepted.json()
    assert body["contractVersion"] == 2
    assert body["state"] == "succeeded"
    assert body["findings"][0]["textHash"] == source["textHash"]
    assert body["findings"][0]["quote"] == quote

    without_request_id = {k: v for k, v in payload.items() if k != "requestId"}
    assert enabled.post(path, json=without_request_id, headers=headers).status_code == 200

    quote = "Fabricated passage"
    rejected = enabled.post(path, json=payload, headers=headers)
    assert rejected.status_code == 502
    assert quote not in rejected.text


def test_maintenance_v3_validates_fixture_quotes_20k_cap_and_usage_envelope() -> None:
    fixture = json.loads(
        Path("tests/fixtures/maintenance-analysis-v3.json").read_text(encoding="utf-8")
    )
    parsed_req = MaintenanceAnalysisV3Request.model_validate(fixture["request"])
    parsed_res = MaintenanceAnalysisV3Response.model_validate(fixture["response"])
    assert parsed_req.contract_version == 3
    assert parsed_res.usage_contract_version == 1
    assert parsed_res.usage_events[0].operation == "MAINTENANCE_ANALYSIS"

    client = TestClient(create_api(service_token=SecretStr("synthetic-test")))
    headers = {"Authorization": "Bearer synthetic-test"}
    path = "/v3/maintenance-analyses"
    assert client.post(path, json=fixture["request"]).status_code == 401
    assert client.post(path, json=fixture["request"], headers=headers).status_code == 503

    quote = "Restart the synthetic test client."
    usage_event = UsageEvent.model_validate(fixture["response"]["usageEvents"][0])

    async def fake_v3(request: MaintenanceAnalysisV3Request) -> tuple[object, UsageEvent]:
        return (
            {
                "findings": [
                    {
                        "versionId": str(request.sources[0].version_id),
                        "summary": (
                            "The supplied version instructs restarting the synthetic test client."
                        ),
                        "quote": quote,
                    }
                ]
            },
            usage_event,
        )

    enabled = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            maintenance_v3_factory=lambda: fake_v3,
        )
    )
    ok = enabled.post(path, json=fixture["request"], headers=headers)
    assert ok.status_code == 200
    assert ok.json() == fixture["response"]

    # 20,000-char source succeeds, 20,001-char source is rejected with 422 without text leak.
    prefix = "Restart the synthetic test client."
    text_20k = prefix + ("a" * (20_000 - len(prefix)))
    big_ok = enabled.post(
        path,
        headers=headers,
        json={
            **fixture["request"],
            "sources": [{
                "versionId": fixture["request"]["sources"][0]["versionId"],
                "versionLabel": "v2.0",
                "text": text_20k,
                "textHash": sha256(text_20k.encode()).hexdigest(),
            }],
        },
    )
    assert big_ok.status_code == 200
    too_big = "x" * 20_001
    big_bad = enabled.post(
        path,
        headers=headers,
        json={
            **fixture["request"],
            "sources": [{
                "versionId": fixture["request"]["sources"][0]["versionId"],
                "text": too_big,
                "textHash": sha256(too_big.encode()).hexdigest(),
            }],
        },
    )
    assert big_bad.status_code == 422
    assert too_big[:20] not in big_bad.text

    # Fabricated quote -> 502 without leaking quote, while preserving validated provider usage.
    quote = "Not present in evidence"
    bad_quote = enabled.post(path, json=fixture["request"], headers=headers)
    assert bad_quote.status_code == 502
    assert quote not in bad_quote.text
    assert bad_quote.json()["usageContractVersion"] == 1
    assert bad_quote.json()["usageEvents"] == fixture["response"]["usageEvents"]


def test_build_openai_usage_event_uses_camel_case_contract_aliases() -> None:
    class FakeRawMessage:
        def __init__(self) -> None:
            self.usage_metadata = {"input_tokens": 120, "output_tokens": 45}

    event = build_openai_usage_event(
        operation="MAINTENANCE_ANALYSIS",
        model="gpt-6-luna",
        raw_message=FakeRawMessage(),
        latency_ms=340,
    )
    assert event.provider == "OPENAI"
    assert event.input_tokens == 120
    assert event.output_tokens == 45
    assert event.usage_complete is True

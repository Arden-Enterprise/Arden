import json
import logging
from collections.abc import Sequence
from hashlib import sha256
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from langchain_core.exceptions import OutputParserException
from pydantic import SecretStr

from arden_ai.contracts.maintenance_analysis import (
    MaintenanceAnalysisRequest,
    MaintenanceAnalysisV3Request,
    MaintenanceAnalysisV3Response,
    MaintenanceEvidence,
)
from arden_ai.contracts.usage import (
    ProviderOutputRejectedError,
    UsageEvent,
    build_openai_usage_event,
)
from arden_ai.presentation.api import create_api
from arden_ai.presentation.summary_failures import summary_failure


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

    quote = "従業員は端末を再起動してください。"
    source = fixture["request"]["sources"][0]
    multilingual = {
        **fixture["request"],
        "reportedDescription": "端末が起動しません。",
        "sources": [{**source, "text": quote, "textHash": sha256(quote.encode()).hexdigest()}],
    }
    checked = enabled.post(path, json=multilingual, headers=headers)
    assert checked.status_code == 200
    assert checked.json()["findings"][0]["quote"] == quote
    assert checked.json()["findings"][0]["summary"].startswith("The supplied version")

    # 20,000-char source succeeds, 20,001-char source is rejected with 422 without text leak.
    prefix = "Restart the synthetic test client."
    quote = prefix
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


def test_maintenance_v2_and_v3_recover_pdf_wrapped_quotes_and_log_invalid_output(
    caplog: pytest.LogCaptureFixture,
) -> None:
    headers = {"Authorization": "Bearer synthetic-test"}
    version_a = "78787878-7878-4787-8787-787878787878"
    version_b = "89898989-8989-4898-8898-898989898989"
    pdf_text = (
        "Page 1 \n"
        "4.1  Urgent trips (requested less than 5 working days ahead) need the head of "
        "department\u2019s \nconfirmation by email. \n"
        "Step 1  Submit request  Within 5 working \ndays before departure. \n"
        "Step 6  Submit settlement  Within 5 working \ndays after return. \n"
        "Sample document \u2013 synthetic data."
    )
    other_text = "Only present in version B."
    pdf_hash = sha256(pdf_text.encode()).hexdigest()
    other_hash = sha256(other_text.encode()).hexdigest()

    v2_quotes = [
        (
            "Urgent trips (requested less than 5 working days ahead) "
            "need the head of department's confirmation by email."
        ),
        "Within 5 working days",
        "Sample document - synthetic data.",
    ]

    async def fake_v2(sources: Sequence[MaintenanceEvidence]) -> object:
        return {
            "findings": [
                {
                    "versionId": str(sources[0].version_id),
                    "summary": f"Grounded finding {index + 1}.",
                    "quote": quote,
                }
                for index, quote in enumerate(v2_quotes)
            ]
        }

    usage = UsageEvent.model_validate({
        "eventId": "11111111-1111-4111-8111-111111111111",
        "operation": "MAINTENANCE_ANALYSIS",
        "provider": "OPENAI",
        "model": "gpt-6-luna",
        "inputTokens": 120,
        "outputTokens": 45,
        "latencyMs": 340,
        "usageComplete": True,
    })
    v3_findings: list[dict[str, str]] = [
        {
            "versionId": version_a,
            "summary": "Matches PDF-wrapped note.",
            "quote": v2_quotes[0],
        },
        {
            "versionId": version_a,
            "summary": "Matches repeated PDF-wrapped deadline.",
            "quote": "Within 5 working days",
        },
    ]

    async def fake_v3(_request: MaintenanceAnalysisV3Request) -> tuple[object, UsageEvent]:
        return {"findings": v3_findings}, usage

    client = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            maintenance_factory=lambda: fake_v2,
            maintenance_v3_factory=lambda: fake_v3,
        )
    )

    v2_payload = {
        "contractVersion": 2,
        "requestId": "10000000-0000-4000-8000-000000000101",
        "caseId": "2787171f-9777-42c2-be47-40d538821eee",
        "sources": [
            {"versionId": version_a, "text": pdf_text, "textHash": pdf_hash},
            {"versionId": version_b, "text": other_text, "textHash": other_hash},
        ],
    }
    v2_res = client.post("/v2/maintenance-analyses", json=v2_payload, headers=headers)
    assert v2_res.status_code == 200
    v2_body = v2_res.json()
    assert len(v2_body["findings"]) == 3
    for finding in v2_body["findings"]:
        assert finding["quote"] in pdf_text
        assert len(finding["quote"]) <= 240
        assert finding["textHash"] == pdf_hash
    assert v2_body["findings"][0]["quote"] == (
        "Urgent trips (requested less than 5 working days ahead) need the head of "
        "department\u2019s \nconfirmation by email."
    )
    assert v2_body["findings"][1]["quote"] == "Within 5 working \ndays"
    assert v2_body["findings"][2]["quote"] == "Sample document \u2013 synthetic data."

    v3_payload = {
        "contractVersion": 3,
        "requestId": "10000000-0000-4000-8000-000000000102",
        "caseId": "2787171f-9777-42c2-be47-40d538821eee",
        "reportedDescription": "Verify travel deadlines.",
        "anchorPage": 1,
        "anchorPassage": "Domestic business travel",
        "sources": [
            {
                "versionId": version_a,
                "versionLabel": "1.0",
                "text": pdf_text,
                "textHash": pdf_hash,
            },
            {
                "versionId": version_b,
                "versionLabel": "1.1",
                "text": other_text,
                "textHash": other_hash,
            },
        ],
    }
    v3_res = client.post("/v3/maintenance-analyses", json=v3_payload, headers=headers)
    assert v3_res.status_code == 200
    v3_body = v3_res.json()
    for finding in v3_body["findings"]:
        assert finding["quote"] in pdf_text
        assert len(finding["quote"]) <= 240

    # Cross-version citation must still fail with 502 and log INVALID_OUTPUT (not UNAVAILABLE).
    v3_findings[:] = [
        {"versionId": version_a, "summary": "Wrong version.", "quote": other_text}
    ]
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        cross_version = client.post("/v3/maintenance-analyses", json=v3_payload, headers=headers)
    assert cross_version.status_code == 502
    assert other_text not in cross_version.text
    assert cross_version.json()["usageContractVersion"] == 1
    assert len(cross_version.json()["usageEvents"]) == 1
    events = [
        json.loads(record.message)
        for record in caplog.records
        if record.message.startswith('{"event": "maintenance_analysis_v3_failed"')
    ]
    assert len(events) == 1 and events[0]["code"] == "INVALID_OUTPUT"

    # Oversize recovered span (> 240 chars in source) must fail with 502 and keep usage on v3.
    padded = "Start" + (" " * 250) + "end."
    padded_hash = sha256(padded.encode()).hexdigest()
    v3_findings[:] = [
        {"versionId": version_a, "summary": "Spans giant gap.", "quote": "Start end."}
    ]
    oversize_res = client.post(
        "/v3/maintenance-analyses",
        headers=headers,
        json={
            **v3_payload,
            "sources": [{"versionId": version_a, "text": padded, "textHash": padded_hash}],
        },
    )
    assert oversize_res.status_code == 502
    assert oversize_res.json()["usageContractVersion"] == 1

    # Provider output rejection & LangChain parser errors classify as INVALID_OUTPUT.
    assert summary_failure(ProviderOutputRejectedError("private detail", usage)) == "INVALID_OUTPUT"
    assert summary_failure(OutputParserException("private parse detail")) == "INVALID_OUTPUT"

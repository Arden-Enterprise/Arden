import json
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.contracts.maintenance_similarity import (
    MaintenanceSimilarityRequest,
    MaintenanceSimilarityResponse,
)
from arden_ai.contracts.usage import UsageEvent
from arden_ai.presentation.api import create_api


def test_maintenance_similarity_v1_validates_fixture_auth_and_candidate_ids() -> None:
    fixture = json.loads(
        Path("tests/fixtures/maintenance-similarity-v1.json").read_text(encoding="utf-8")
    )
    req = MaintenanceSimilarityRequest.model_validate(fixture["request"])
    res = MaintenanceSimilarityResponse.model_validate(fixture["response"])
    assert req.contract_version == 1
    assert res.usage_events[0].operation == "MAINTENANCE_SIMILARITY"

    client = TestClient(create_api(service_token=SecretStr("synthetic-test")))
    headers = {"Authorization": "Bearer synthetic-test"}
    path = "/v1/maintenance-similarities"
    assert client.post(path, json=fixture["request"]).status_code == 401
    assert client.post(path, json=fixture["request"], headers=headers).status_code == 503

    usage_event = UsageEvent.model_validate(fixture["response"]["usageEvents"][0])
    returned_suggestions = list(fixture["response"]["suggestions"])

    async def fake_matcher(
        request: MaintenanceSimilarityRequest,
    ) -> tuple[object, UsageEvent]:
        assert len(request.candidates) == 2
        return {"suggestions": returned_suggestions}, usage_event

    enabled = TestClient(
        create_api(
            service_token=SecretStr("synthetic-test"),
            maintenance_similarity_factory=lambda: fake_matcher,
        )
    )
    ok = enabled.post(path, json=fixture["request"], headers=headers)
    assert ok.status_code == 200
    assert ok.json() == fixture["response"]

    returned_suggestions[0] = {
        **returned_suggestions[0],
        "reason": "Ces rapports décrivent le même incident après la mise à jour.",
    }
    multilingual = {**fixture["request"], "sourceCase": {
        **fixture["request"]["sourceCase"], "description": "Le portail ne fonctionne plus.",
    }}
    foreign = enabled.post(path, json=multilingual, headers=headers)
    assert foreign.status_code == 200
    assert foreign.json()["suggestions"] == []
    assert foreign.json()["usageEvents"] == fixture["response"]["usageEvents"]

    # Rejects self-candidate with 422 and no description leak.
    self_bad = enabled.post(
        path,
        headers=headers,
        json={
            **fixture["request"],
            "candidates": [fixture["request"]["sourceCase"]],
        },
    )
    assert self_bad.status_code == 422
    assert "retired token portal" not in self_bad.text

    # Rejects invented candidate ID from provider fail-closed while preserving usageEvents.
    returned_suggestions = [
        {
            "caseId": "77777777-7777-4777-8777-777777777777",
            "score": 0.9,
            "reason": "Invented case.",
        }
    ]
    invented = enabled.post(path, json=fixture["request"], headers=headers)
    assert invented.status_code == 200
    assert invented.json()["suggestions"] == []
    assert invented.json()["usageEvents"] == fixture["response"]["usageEvents"]

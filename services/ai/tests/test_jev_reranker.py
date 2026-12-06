import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.contracts.passage_reranking import PassageRerankRequest, PassageRerankResponse
from arden_ai.infrastructure.jev_reranker import JevReranker
from arden_ai.presentation.api import create_api, score_until_disconnect

REQUEST_ID = "10000000-0000-4000-8000-000000000001"
QUERY = "Nhân viên thử việc có được nghỉ phép năm không?"


def request(count: int = 16) -> PassageRerankRequest:
    return PassageRerankRequest.model_validate(
        {
            "requestId": REQUEST_ID,
            "query": QUERY,
            "timeoutMs": 100,
            "passages": [
                {"id": f"p{i:02d}", "text": f"Điều {i}. Nghỉ phép. " + '\n"Được nghỉ. "' * 700}
                for i in range(1, count + 1)
            ],
        }
    )


def test_shared_rerank_contract_fixture() -> None:
    fixture = json.loads(
        (Path(__file__).parent / "fixtures/passage-rerank-v2.json").read_text(encoding="utf-8")
    )
    expected = PassageRerankResponse.model_validate(fixture["response"])
    asked = PassageRerankRequest.model_validate(fixture["request"])
    fake_provider = {
        "answers": {key: {"type": "noul", "noul": score} for key, score in expected.scores.items()}
    }
    assert JevReranker._parse_answers(fake_provider, asked) == expected


def test_uses_one_bounded_system_one_request_with_full_batch_and_decimal_scores() -> None:
    value = request()
    calls: list[httpx.Request] = []

    def send(outbound: httpx.Request) -> httpx.Response:
        calls.append(outbound)
        payload = json.loads(outbound.content)
        assert outbound.url == "https://openrouter.ai/api/v1/systemone"
        assert outbound.headers["authorization"] == "Bearer test-only"
        assert len(outbound.content) <= 32_000
        assert set(payload) == {"model", "state", "questions", "provider"}
        assert payload["state"]["query"] == QUERY
        assert payload["provider"] == {
            "only": ["typesafe/zdr"],
            "allow_fallbacks": False,
            "data_collection": "deny",
            "zdr": True,
        }
        assert len(payload["questions"]) == len(payload["state"]["passages"]) == 16
        for passage in value.passages:
            assert payload["questions"][passage.id]["type"] == "noul"
            assert payload["state"]["passages"][passage.id].startswith("Điều ")
            assert passage.text.startswith(payload["state"]["passages"][passage.id])
        return httpx.Response(200, json={"answers": {
            passage.id: {"type": "noul", "noul": index / 16}
            for index, passage in enumerate(value.passages)
        }})

    async def score() -> PassageRerankResponse:
        async with httpx.AsyncClient(transport=httpx.MockTransport(send)) as client:
            reranker = JevReranker(client, SecretStr("test-only"), "typesafe/jev-1.14")
            return await reranker.score(value)

    result = asyncio.run(score())
    assert len(calls) == 1
    assert result.request_id == value.request_id
    assert result.scores["p16"] == 0.9375


@pytest.mark.parametrize("failure", ["refusal", "wrong_id", "bool", "string", "out_of_range"])
def test_rejects_an_incomplete_or_invalid_batch(failure: str) -> None:
    first = {"type": "noul", "noul": 0.25}
    second = {
        "refusal": {"type": "refusal"},
        "bool": {"type": "noul", "noul": True},
        "string": {"type": "noul", "noul": "0.8"},
        "out_of_range": {"type": "noul", "noul": 1.1},
    }.get(failure, first)
    answers = {"p01": first, "other" if failure == "wrong_id" else "p02": second}
    with pytest.raises(ValueError, match="rerank response"):
        JevReranker._parse_answers({"answers": answers}, request(2))


def test_service_auth_timeout_and_provider_failure_are_closed() -> None:
    value = request(2).model_dump(by_alias=True, mode="json")
    calls: list[str] = []

    async def score(input: PassageRerankRequest) -> PassageRerankResponse:
        calls.append(input.query)
        if len(calls) == 1:
            raise httpx.ReadError("possible sensitive provider error")
        raise TimeoutError("possible sensitive timeout detail")

    app = create_api(service_token=SecretStr("test-only"), passage_reranker_factory=lambda _: score)
    with TestClient(app) as client:
        assert client.post("/v2/passage-reranks", json=value).status_code == 401
        headers = {"Authorization": "Bearer test-only"}
        failed = client.post("/v2/passage-reranks", json=value, headers=headers)
        assert failed.status_code == 502
        assert failed.json() == {"detail": "Passage reranking failed"}
        assert client.post("/v2/passage-reranks", json=value, headers=headers).status_code == 504
    assert calls == [QUERY, QUERY]


def test_provider_deadline_and_disconnect_cancel_http_work() -> None:
    async def run(disconnect: bool) -> None:
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def send(outbound: httpx.Request) -> httpx.Response:
            started.set()
            try:
                await asyncio.sleep(10)
            finally:
                cancelled.set()
            return httpx.Response(200)

        async def receive() -> dict[str, object]:
            await started.wait()
            return {"type": "http.disconnect"}

        async with httpx.AsyncClient(transport=httpx.MockTransport(send)) as client:
            adapter = JevReranker(client, SecretStr("test-only"), "typesafe/jev-1.14")
            if disconnect:
                with pytest.raises(HTTPException) as error:
                    await score_until_disconnect(
                        Request({"type": "http"}, receive), lambda: adapter.score(request(2))
                    )
                assert error.value.status_code == 499
            else:
                with pytest.raises(TimeoutError):
                    await adapter.score(request(2))
        assert cancelled.is_set()

    asyncio.run(run(disconnect=False))
    asyncio.run(run(disconnect=True))

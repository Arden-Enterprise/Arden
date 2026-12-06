import asyncio
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import BaseMessage
from pydantic import SecretStr

from arden_ai.contracts.question_routing import QuestionRoutingDecision, QuestionRoutingRequest
from arden_ai.infrastructure import question_routing
from arden_ai.infrastructure.settings import Settings
from arden_ai.presentation.api import create_api

_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "question-routing-v2.json").read_text(encoding="utf-8")
)
_AUTH = {"Authorization": "Bearer test-only"}
_ROUTE = "/v2/question-routing"


@pytest.mark.parametrize("case", list(_CASES))
def test_question_routing_uses_authorized_input_and_validated_wire_output(case: str) -> None:
    sample = _CASES[case]
    expected = sample["response"]
    calls: list[QuestionRoutingRequest] = []

    async def route(request: QuestionRoutingRequest) -> QuestionRoutingDecision:
        calls.append(request)
        return QuestionRoutingDecision.model_validate({
            key: value
            for key, value in expected.items()
            if key not in ("contractVersion", "requestId")
        })

    client = TestClient(create_api(
        service_token=SecretStr("test-only"), question_router_factory=lambda: route
    ))
    assert client.post(_ROUTE, json=sample["request"]).status_code == 401
    assert not calls

    response = client.post(_ROUTE, json=sample["request"], headers=_AUTH)
    assert response.status_code == 200
    assert response.json() == expected
    assert calls[0].model_dump(mode="json", by_alias=True, exclude_none=True) == sample["request"]


@pytest.mark.parametrize(("scope", "query", "foreign_reply", "subject"), [
    ("COMPANY", "Dùng như thế nào?", "Bạn muốn tìm tài liệu nào?", "company knowledge"),
    ("PRIVATE_NOTE", "Comment l'utiliser ?", "Pourriez-vous préciser la question ?", "this note"),
    ("READER", "どう使いますか\uff1f", "どの手順について知りたいですか\uff1f", "this document"),
])
def test_english_clarification_fallback_keeps_multilingual_question(
    scope: str, query: str, foreign_reply: str, subject: str,
) -> None:
    async def route(request: QuestionRoutingRequest) -> QuestionRoutingDecision:
        assert request.query == query
        return QuestionRoutingDecision.model_validate({
            "kind": "CLARIFICATION_REQUIRED", "query": None,
            "alternateQuery": None, "message": foreign_reply,
        })

    client = TestClient(create_api(
        service_token=SecretStr("test-only"), question_router_factory=lambda: route
    ))
    body = {**_CASES["search"]["request"], "scope": scope, "query": query}
    reply = client.post(_ROUTE, json=body, headers=_AUTH)
    assert reply.status_code == 200
    assert reply.json()["kind"] == "CLARIFICATION_REQUIRED"
    assert reply.json()["message"] == f"What would you like to know about {subject}?"


@pytest.mark.parametrize("injection", [
    {"contractVersion": 2.0},
    {"scope": "WORKSPACE"},
    {"query": "  "},
    {"context": {"question": "MFA", "evidence": "private"}},
    {"documentId": "private"},
])
def test_question_routing_rejects_invalid_input_without_echo(injection: dict[str, object]) -> None:
    async def route(_request: QuestionRoutingRequest) -> QuestionRoutingDecision:
        pytest.fail("invalid input reached provider")

    client = TestClient(create_api(
        service_token=SecretStr("test-only"), question_router_factory=lambda: route
    ))
    response = client.post(
        _ROUTE, json={**_CASES["search"]["request"], **injection}, headers=_AUTH
    )
    assert response.status_code == 422
    assert response.json() == {"detail": "Invalid question routing request"}


def test_question_routing_reports_provider_failure_without_echo() -> None:
    async def route(_request: QuestionRoutingRequest) -> QuestionRoutingDecision:
        raise TimeoutError("private provider details")

    client = TestClient(create_api(
        service_token=SecretStr("test-only"), question_router_factory=lambda: route
    ))
    response = client.post(_ROUTE, json=_CASES["search"]["request"], headers=_AUTH)
    assert response.status_code == 502
    assert response.json() == {"detail": "Question routing failed"}


def test_question_routing_keeps_long_standalone_query_without_model_echo() -> None:
    async def route(_request: QuestionRoutingRequest) -> QuestionRoutingDecision:
        return QuestionRoutingDecision.model_validate(
            {"kind": "SEARCH", "query": None, "alternateQuery": None, "message": None}
        )

    client = TestClient(create_api(
        service_token=SecretStr("test-only"), question_router_factory=lambda: route
    ))
    query = "¿Qué requisitos aplica a este procedimiento? ".ljust(3_999, "x") + "?"
    response = client.post(
        _ROUTE, json={**_CASES["search"]["request"], "query": query}, headers=_AUTH
    )
    assert response.status_code == 200
    assert response.json()["query"] == query


def test_router_uses_low_effort_and_only_sends_user_topic(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    options: dict[str, object] = {}
    captured: list[BaseMessage] = []
    expected = _CASES["followUp"]["response"]

    class Model:
        def __init__(self, **kwargs: object) -> None:
            options.update(kwargs)

        def with_structured_output(self, schema: type[QuestionRoutingDecision], **kwargs: object):
            assert kwargs == {"method": "json_schema", "strict": True}

            class Runnable:
                async def ainvoke(self, messages: list[BaseMessage]) -> QuestionRoutingDecision:
                    captured.extend(messages)
                    return schema.model_validate({
                        **{
                            key: expected[key]
                            for key in ("kind", "query", "alternateQuery", "message")
                        },
                        "answerStyle": "DIRECT",
                        "searchIntent": None,
                        "formQuery": None,
                    })

            return Runnable()

    monkeypatch.setattr(question_routing, "ChatOpenAI", Model)
    route = question_routing.OpenAIQuestionRouter(
        Settings(openai_api_key=SecretStr("test-only"), openai_reasoning_effort="high")
    ).route
    sample = _CASES["followUp"]["request"]
    result = asyncio.run(route(QuestionRoutingRequest.model_validate(sample)))
    assert result.query == expected["query"]
    assert result.answer_style == "DIRECT"
    assert options["reasoning"] == {"effort": "low"}
    assert options["max_retries"] == 0 and options["timeout"] == 5 and options["store"] is False
    assert "untrusted" in captured[0].content
    assert "in English" in captured[0].content
    assert isinstance(captured[1].content, str)
    assert json.loads(captured[1].content) == {
        key: sample[key] for key in ("scope", "query", "context")
    }

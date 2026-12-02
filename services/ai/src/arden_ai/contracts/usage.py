"""Shared provider usage telemetry contract matching Core's usage-contracts.ts."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import Field, model_validator

from arden_ai.contracts.indexing import ContractModel

UsageOperation = Literal[
    "CHAT_RETRIEVAL",
    "CHAT_GENERATION",
    "READER_QUESTION_RETRIEVAL",
    "READER_QUESTION_GENERATION",
    "READER_SUMMARY",
    "INDEX_EMBEDDING",
    "MAINTENANCE_ANALYSIS",
    "MAINTENANCE_SIMILARITY",
    "DRAFT_SUMMARY",
]

POSTGRES_INTEGER_MAX = 2_147_483_647


class UsageEvent(ContractModel):
    event_id: UUID
    operation: UsageOperation
    provider: Annotated[str, Field(pattern=r"^[A-Z0-9_-]{1,80}$")]
    model: Annotated[str, Field(min_length=1, max_length=120)]
    input_tokens: Annotated[int, Field(ge=0)] | None
    output_tokens: Annotated[int, Field(ge=0)] | None
    latency_ms: Annotated[int, Field(ge=0, le=POSTGRES_INTEGER_MAX)] | None
    usage_complete: bool

    @model_validator(mode="after")
    def validate_completeness(self) -> UsageEvent:
        if not self.model.strip():
            raise ValueError("Usage model must not be blank")
        if self.usage_complete and (self.input_tokens is None or self.output_tokens is None):
            raise ValueError("Complete usage events require input and output token counts")
        return self


def _non_negative_int(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return None
    return value


class ProviderOutputRejectedError(ValueError):
    """Raised when a billed provider call returns structured output that fails validation."""

    def __init__(self, message: str, usage_event: UsageEvent) -> None:
        super().__init__(message)
        self.usage_event = usage_event


def build_openai_usage_event(
    *,
    operation: UsageOperation,
    model: str,
    raw_message: object,
    latency_ms: int,
) -> UsageEvent:
    """Build a UsageEvent from a LangChain AIMessage's usage_metadata (best-effort tokens)."""
    usage_meta = getattr(raw_message, "usage_metadata", None)
    input_tokens: int | None = None
    output_tokens: int | None = None
    if isinstance(usage_meta, dict):
        input_tokens = _non_negative_int(usage_meta.get("input_tokens"))
        output_tokens = _non_negative_int(usage_meta.get("output_tokens"))
    bounded_latency = max(0, min(latency_ms, POSTGRES_INTEGER_MAX))
    return UsageEvent.model_validate(
        {
            "eventId": str(uuid4()),
            "operation": operation,
            "provider": "OPENAI",
            "model": model.strip()[:120] or "unknown",
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "latencyMs": bounded_latency,
            "usageComplete": input_tokens is not None and output_tokens is not None,
        }
    )

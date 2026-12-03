"""Versioned contracts for bounded authoring-time Document summary generation (ADR 0046)."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from arden_ai.contracts.indexing import ContractModel
from arden_ai.contracts.usage import UsageEvent

MAX_DRAFT_SUMMARY_INPUT_CHARS = 20_000
MAX_DRAFT_SUMMARY_CHARS = 600


class DraftSummaryRequest(ContractModel):
    contract_version: Literal[1]
    request_id: UUID
    title: Annotated[str, Field(min_length=1, max_length=200)]
    document_type: Annotated[str, Field(min_length=1, max_length=80)] | None = None
    text: Annotated[str, Field(min_length=1, max_length=MAX_DRAFT_SUMMARY_INPUT_CHARS)]

    @model_validator(mode="after")
    def validate_non_blank(self) -> DraftSummaryRequest:
        if not self.title.strip():
            raise ValueError("Draft title must not be blank")
        if not self.text.strip():
            raise ValueError("Draft text must not be blank")
        return self


class DraftSummaryOutput(ContractModel):
    summary: Annotated[str, Field(min_length=1, max_length=MAX_DRAFT_SUMMARY_CHARS)]


class DraftSummaryResponse(ContractModel):
    contract_version: Literal[1]
    request_id: UUID
    summary: Annotated[str, Field(min_length=1, max_length=MAX_DRAFT_SUMMARY_CHARS)]
    usage_contract_version: Literal[1] = 1
    usage_events: Annotated[list[UsageEvent], Field(min_length=1, max_length=1)]

    @model_validator(mode="after")
    def validate_response(self) -> DraftSummaryResponse:
        if not self.summary.strip():
            raise ValueError("Generated summary must not be blank")
        if self.usage_events[0].operation != "DRAFT_SUMMARY":
            raise ValueError("Draft summary usage event must use DRAFT_SUMMARY operation")
        return self

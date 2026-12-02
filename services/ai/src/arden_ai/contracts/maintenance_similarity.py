"""Versioned contracts for bounded opt-in Maintenance case similarity suggestions."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from arden_ai.contracts.indexing import ContractModel
from arden_ai.contracts.usage import UsageEvent


class SimilarityCaseSummary(ContractModel):
    case_id: UUID
    document_id: UUID
    title: Annotated[str, Field(min_length=1, max_length=240)]
    description: Annotated[str, Field(min_length=1, max_length=1_000)]
    anchor_page: Annotated[int, Field(ge=1, le=10_000)] | None = None
    anchor_passage: Annotated[str, Field(min_length=1, max_length=500)] | None = None


class MaintenanceSimilarityRequest(ContractModel):
    contract_version: Literal[1]
    request_id: UUID
    source_case: SimilarityCaseSummary
    candidates: Annotated[list[SimilarityCaseSummary], Field(min_length=1, max_length=25)]

    @model_validator(mode="after")
    def validate_candidates(self) -> MaintenanceSimilarityRequest:
        if not self.source_case.description.strip() or not self.source_case.title.strip():
            raise ValueError("Source case title and description must not be blank")
        seen: set[UUID] = set()
        for candidate in self.candidates:
            if candidate.case_id == self.source_case.case_id:
                raise ValueError("Candidate case must differ from source case")
            if candidate.case_id in seen:
                raise ValueError("Candidate cases must be distinct")
            if not candidate.description.strip() or not candidate.title.strip():
                raise ValueError("Candidate title and description must not be blank")
            seen.add(candidate.case_id)
        return self


class MaintenanceSimilaritySuggestion(ContractModel):
    case_id: UUID
    score: Annotated[float, Field(ge=0.0, le=1.0)]
    reason: Annotated[str, Field(min_length=1, max_length=240)]


class MaintenanceSimilaritySuggestions(ContractModel):
    suggestions: Annotated[list[MaintenanceSimilaritySuggestion], Field(max_length=10)]


class MaintenanceSimilarityResponse(ContractModel):
    contract_version: Literal[1]
    suggestions: Annotated[list[MaintenanceSimilaritySuggestion], Field(max_length=10)]
    usage_contract_version: Literal[1] = 1
    usage_events: Annotated[list[UsageEvent], Field(min_length=1, max_length=1)]

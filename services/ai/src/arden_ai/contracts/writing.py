"""Internal, bounded writing actions. Core remains responsible for user access."""

import re
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from arden_ai.contracts.indexing import ContractModel

WritingAction = Literal["IMPROVE", "REFORMAT", "EXPLAIN"]
OrganizationSourceId = Annotated[str, Field(pattern=r"^S[1-9][0-9]{0,2}$")]
_INLINE_BREAK = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")


def is_inline_rewrite_text(value: str) -> bool:
    return (
        bool(value.strip())
        and len(value.encode("utf-16-le")) <= 24_000
        and not _INLINE_BREAK.search(value)
    )


class OrganizationSource(ContractModel):
    id: OrganizationSourceId
    text: Annotated[str, Field(max_length=24_000)]


class OrganizeNoteRequest(ContractModel):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: Literal["ORGANIZE"]
    sources: Annotated[list[OrganizationSource], Field(min_length=1, max_length=160)]
    goal: Literal["TOPICS", "STEPS", "TEMPLATE"] | None = None
    title: Annotated[str, Field(max_length=200)] | None = None
    template_headings: Annotated[list[Annotated[str, Field(min_length=1, max_length=80)]],
                                 Field(min_length=1, max_length=12)] | None = None

    @model_validator(mode="after")
    def validate_sources(self) -> "OrganizeNoteRequest":
        text_units = sum(len(source.text.encode("utf-16-le")) // 2 for source in self.sources)
        if text_units > (24_000 if self.goal else 12_000) or not any(
            source.text.strip() for source in self.sources
        ):
            raise ValueError("organization sources must contain text within the writing limits")
        if len({source.id for source in self.sources}) != len(self.sources):
            raise ValueError("organization source IDs must be unique")
        if (self.goal == "TEMPLATE") != bool(self.template_headings):
            raise ValueError("template organization requires a fixed heading list")
        return self


class OrganizationSection(ContractModel):
    heading: Annotated[str, Field(min_length=1, max_length=80)] | None
    layout: Literal["KEEP", "BULLETS", "NUMBERED"]
    source_ids: Annotated[list[OrganizationSourceId], Field(min_length=1, max_length=160)]


class NoteOrganizationPlan(ContractModel):
    sections: Annotated[list[OrganizationSection], Field(max_length=24)]


class OrganizeNoteResponse(NoteOrganizationPlan):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: Literal["ORGANIZE"]


class WritingRequest(ContractModel):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: WritingAction
    scope: Literal["SELECTION", "PAGE"]
    text: Annotated[str, Field(min_length=1, max_length=12_000)]

    @model_validator(mode="after")
    def nonblank(self) -> "WritingRequest":
        if not self.text.strip():
            raise ValueError("writing text cannot be blank")
        return self


class RewriteRequest(ContractModel):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: Literal["REWRITE"]
    scope: Literal["SELECTION"]
    text: Annotated[str, Field(min_length=1, max_length=12_000)]
    instruction: Annotated[str, Field(min_length=1, max_length=1_000)]

    @model_validator(mode="after")
    def validate_selection(self) -> "RewriteRequest":
        if not is_inline_rewrite_text(self.text):
            raise ValueError("rewrite requires a single inline selection")
        if not self.instruction.strip() or len(self.instruction.encode("utf-16-le")) > 2_000:
            raise ValueError("rewrite instruction is outside the writing limits")
        return self


class WritingResponse(ContractModel):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: WritingAction | Literal["REWRITE"]
    status: Literal["CHANGED", "UNCHANGED", "EXPLAINED"]
    text: Annotated[str, Field(min_length=1, max_length=24_000)]
    source_quote: Annotated[str, Field(max_length=300)] = ""


RewriteSegmentId = Annotated[str, Field(pattern=r"^R[1-9][0-9]{0,3}$")]


class NoteRewriteSegment(ContractModel):
    id: RewriteSegmentId
    text: Annotated[str, Field(min_length=1, max_length=6_000)]
    editable: bool


class NoteRewriteRequest(ContractModel):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: Literal["REWRITE_NOTE"]
    scope: Literal["SELECTION", "PAGE"]
    instruction: Annotated[str, Field(min_length=1, max_length=1_000)]
    title: Annotated[str, Field(max_length=200)] | None = None
    context: Annotated[str, Field(max_length=1_500)] | None = None
    segments: Annotated[list[NoteRewriteSegment], Field(min_length=1, max_length=2_000)]

    @model_validator(mode="after")
    def validate_segments(self) -> "NoteRewriteRequest":
        if not self.instruction.strip() or not any(
            segment.editable and segment.text.strip() for segment in self.segments
        ):
            raise ValueError("rewrite needs an instruction and editable text")
        if len({s.id for s in self.segments}) != len(self.segments):
            raise ValueError("rewrite segment IDs must be unique")
        if sum(len(s.text.encode("utf-16-le")) // 2 for s in self.segments) > 100_000:
            raise ValueError("rewrite exceeds the note budget")
        return self


class NoteRewriteChange(ContractModel):
    id: RewriteSegmentId
    text: Annotated[str, Field(min_length=1, max_length=100_000)]


class NoteRewritePlan(ContractModel):
    changes: Annotated[list[NoteRewriteChange], Field(max_length=2_000)]


class NoteRewriteResponse(NoteRewritePlan):
    contract_version: Literal[1] = 1
    request_id: UUID
    action: Literal["REWRITE_NOTE"]

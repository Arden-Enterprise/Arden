from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator, model_validator

from arden_ai.contracts.indexing import ContractModel

RoutingQuestion = Annotated[
    str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=4_000)
]
RoutingMessage = Annotated[
    str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=500)
]
RoutingSourceTitle = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=800)]
RoutingScope = Literal["COMPANY", "PRIVATE_NOTE", "READER"]
RoutingKind = Literal["SEARCH", "CLARIFICATION_REQUIRED", "NEEDS_QUESTION", "OUT_OF_SCOPE"]
RoutingAnswerStyle = Literal["DIRECT", "STRUCTURED"]


class QuestionRoutingContext(ContractModel):
    question: RoutingQuestion
    clarification: RoutingMessage | None = None


class QuestionRoutingRequest(ContractModel):
    contract_version: Literal[2]
    request_id: UUID
    scope: RoutingScope
    query: RoutingQuestion
    context: QuestionRoutingContext | None = None
    source_title: RoutingSourceTitle | None = None

    @field_validator("contract_version", mode="before")
    @classmethod
    def validate_version_type(cls, value: object) -> object:
        if type(value) is not int:
            raise ValueError("invalid question routing contract version")
        return value


class QuestionRoutingDecision(ContractModel):
    """Provider output. For SEARCH, a null query keeps the latest question verbatim."""

    kind: RoutingKind
    query: RoutingQuestion | None
    alternate_query: RoutingQuestion | None
    message: RoutingMessage | None
    answer_style: RoutingAnswerStyle | None = None


class ProviderQuestionRoutingDecision(QuestionRoutingDecision):
    answer_style: RoutingAnswerStyle | None = Field(...)


class QuestionRoutingResponse(QuestionRoutingDecision):
    contract_version: Literal[2]
    request_id: UUID

    @model_validator(mode="after")
    def validate_decision(self) -> "QuestionRoutingResponse":
        if self.kind == "SEARCH":
            if self.query is None or self.message is not None:
                raise ValueError("a search requires a query and no message")
            if self.alternate_query is not None and (
                self.alternate_query.casefold() == self.query.casefold()
            ):
                raise ValueError("the alternate query must differ from the primary query")
        elif (
            self.query is not None or self.alternate_query is not None
            or self.message is None or self.answer_style is not None
        ):
            raise ValueError("a conversational result requires a message and no search queries")
        return self

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from arden_ai.contracts.indexing import ContractModel

PassageId = Annotated[str, Field(pattern=r"^p(?:0[1-9]|1[0-6])$")]


class RerankPassage(ContractModel):
    id: PassageId
    text: Annotated[str, Field(min_length=1, max_length=16_000)]


class PassageRerankRequest(ContractModel):
    contract_version: Literal[2] = 2
    request_id: UUID
    query: Annotated[str, Field(min_length=1, max_length=4_000)]
    passages: Annotated[list[RerankPassage], Field(min_length=2, max_length=16)]
    timeout_ms: Annotated[int, Field(strict=True, ge=100, le=10_000)]

    @model_validator(mode="after")
    def validate_input(self) -> "PassageRerankRequest":
        if not self.query.strip() or len({p.id for p in self.passages}) != len(self.passages):
            raise ValueError("invalid rerank question or passage identities")
        return self


class PassageRerankResponse(ContractModel):
    contract_version: Literal[2] = 2
    request_id: UUID
    scores: Annotated[
        dict[PassageId, Annotated[float, Field(strict=True, ge=0, le=1, allow_inf_nan=False)]],
        Field(min_length=2, max_length=16),
    ]

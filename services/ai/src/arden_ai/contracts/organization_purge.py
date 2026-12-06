from typing import Literal
from uuid import UUID

from .indexing import ContractModel


class OrganizationPurgeRequest(ContractModel):
    contract_version: Literal[1]
    environment: Literal["development", "test", "staging", "production"]
    organization_id: UUID
    operation_id: UUID


class OrganizationPurgeResponse(OrganizationPurgeRequest):
    result: Literal["FENCED_AND_EMPTY"]

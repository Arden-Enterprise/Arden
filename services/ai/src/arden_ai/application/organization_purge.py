from typing import Protocol
from uuid import UUID


class OrganizationFenced(Exception):
    pass


class OrganizationPurgeUnavailable(Exception):
    pass


class OrganizationPurgeFence(Protocol):
    def start(self) -> None: ...
    async def close(self) -> None: ...
    @property
    def ready(self) -> bool: ...
    async def drain(self, organization: UUID, operation: UUID) -> None: ...

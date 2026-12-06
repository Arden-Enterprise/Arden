import asyncio
import sqlite3
from collections.abc import Awaitable, Callable
from pathlib import Path
from uuid import UUID

from arden_ai.application.organization_purge import OrganizationFenced, OrganizationPurgeUnavailable


class OrganizationFence:
    """Durable write admission for the single writer process sharing this Chroma collection."""

    def __init__(self, path: Path, binding: str) -> None:
        self._path = path
        self._binding = binding
        self._lock: sqlite3.Connection | None = None
        self._state: sqlite3.Connection | None = None
        self._writers: dict[UUID, asyncio.Task[None]] = {}

    def start(self) -> None:
        # A second worker on the same volume must fail startup before it can admit writes.
        lock = sqlite3.connect(f"{self._path}.lock", timeout=0)
        state = None
        try:
            lock.execute("BEGIN EXCLUSIVE")
            state = sqlite3.connect(self._path, isolation_level=None)
            state.execute("PRAGMA synchronous = FULL")
            state.execute(
                "CREATE TABLE IF NOT EXISTS binding "
                "(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT)"
            )
            state.execute("INSERT OR IGNORE INTO binding VALUES (1, ?)", (self._binding,))
            if state.execute("SELECT value FROM binding WHERE id=1").fetchone() != (self._binding,):
                raise OrganizationPurgeUnavailable(
                    "The fence volume belongs to a different Chroma target"
                )
            state.execute(
                "CREATE TABLE IF NOT EXISTS fence (org TEXT PRIMARY KEY, operation TEXT NOT NULL)"
            )
            state.execute("CREATE TABLE IF NOT EXISTS writing (org TEXT PRIMARY KEY)")
        except BaseException:
            if state is not None:
                state.close()
            lock.close()
            raise
        self._lock, self._state = lock, state

    async def close(self) -> None:
        await asyncio.gather(*self._writers.values(), return_exceptions=True)
        if self._state is not None:
            self._state.close()
            self._state = None
        if self._lock is not None:
            self._lock.close()
            self._lock = None

    @property
    def ready(self) -> bool:
        return self._state is not None

    def _database(self) -> sqlite3.Connection:
        if self._state is None:
            raise OrganizationPurgeUnavailable("The fence volume is unavailable")
        return self._state

    def check_admission(self, organization: UUID) -> None:
        state = self._database()
        if state.execute("SELECT 1 FROM fence WHERE org=?", (str(organization),)).fetchone():
            raise OrganizationFenced()

    async def write(self, organization: UUID, work: Callable[[], Awaitable[None]]) -> None:
        while current := self._writers.get(organization):
            await asyncio.shield(current)
        self.check_admission(organization)
        state = self._database()
        key = str(organization)
        # Keep the marker when a crash or transport failure leaves the outcome unknown.
        if not state.execute("INSERT OR IGNORE INTO writing VALUES (?)", (key,)).rowcount:
            raise OrganizationPurgeUnavailable("A Chroma write has an unknown outcome")

        async def writing() -> None:
            try:
                await work()
                state.execute("DELETE FROM writing WHERE org=?", (key,))
            finally:
                self._writers.pop(organization, None)

        task = asyncio.create_task(writing())
        self._writers[organization] = task
        # A disconnected Core client must not cancel an admitted Chroma mutation.
        await asyncio.shield(task)

    async def drain(self, organization: UUID, operation: UUID) -> None:
        state = self._database()
        key = str(organization)
        state.execute("INSERT OR IGNORE INTO fence VALUES (?, ?)", (key, str(operation)))
        if state.execute("SELECT operation FROM fence WHERE org=?", (key,)).fetchone() != (
            str(operation),
        ):
            raise OrganizationFenced()
        if current := self._writers.get(organization):
            await asyncio.shield(current)
        if state.execute("SELECT 1 FROM writing WHERE org=?", (key,)).fetchone():
            raise OrganizationPurgeUnavailable("A Chroma write has an unknown outcome")

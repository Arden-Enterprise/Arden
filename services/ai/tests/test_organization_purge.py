import asyncio
import json
from pathlib import Path
from uuid import UUID, uuid4

import chromadb
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from arden_ai.application.organization_purge import OrganizationFenced, OrganizationPurgeUnavailable
from arden_ai.infrastructure.chroma import erase_organization_vectors
from arden_ai.infrastructure.organization_fence import OrganizationFence
from arden_ai.infrastructure.settings import Settings
from arden_ai.presentation import create_api


def test_only_target_vectors_are_erased_and_fence_survives_api_restart(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fixture = Path(__file__).with_name("fixtures") / "organization-purge-v1.json"
    body = json.loads(fixture.read_text(encoding="utf-8"))
    target, survivor = UUID(body["organizationId"]), uuid4()
    path = tmp_path / "fence.sqlite"
    settings = Settings(environment="test", _env_file=None)
    chroma = chromadb.PersistentClient(path=str(tmp_path / "chroma"))
    collection = chroma.create_collection(settings.chroma_collection, embedding_function=None)
    collection.add(
        ids=["target", "orphan", "survivor"],
        embeddings=[[1, 1], [2, 2], [3, 3]],
        metadatas=[{"organization_id": str(org)} for org in (target, target, survivor)],
    )
    monkeypatch.setattr(chromadb, "HttpClient", lambda **_: chroma)

    async def erase(organization_id: str) -> None:
        await erase_organization_vectors(settings, organization_id)

    headers = {"Authorization": "Bearer synthetic-test-token"}
    for _ in range(2):
        fence = OrganizationFence(path, "synthetic-test")
        api = create_api(
            service_token=SecretStr("synthetic-test-token"),
            organization_fence=fence,
            erase_organization_vectors=erase,
            environment="test",
        )
        with TestClient(api) as client:
            assert client.post("/v1/organization-purge", json=body).status_code == 401
            assert (
                client.post(
                    "/v1/organization-purge",
                    headers=headers,
                    json={**body, "environment": "staging"},
                ).status_code
                == 409
            )
            result = client.post("/v1/organization-purge", headers=headers, json=body)
            assert result.status_code == 200
            assert result.json() == {**body, "result": "FENCED_AND_EMPTY"}
            assert collection.get()["ids"] == ["survivor"]

    async def stale_writer() -> None:
        fence = OrganizationFence(path, "synthetic-test")
        fence.start()
        try:

            async def write() -> None:
                raise AssertionError("The fenced writer reached the index")

            with pytest.raises(OrganizationFenced):
                await fence.write(target, write)

            async def update_survivor() -> None:
                collection.upsert(
                    ids=["new-survivor"],
                    embeddings=[[4, 4]],
                    metadatas=[{"organization_id": str(survivor)}],
                )

            await fence.write(survivor, update_survivor)
            assert set(collection.get()["ids"]) == {"survivor", "new-survivor"}
        finally:
            await fence.close()

    asyncio.run(stale_writer())


def test_drain_waits_for_disconnected_writer_and_blocks_unknown_outcome(tmp_path: Path) -> None:
    async def scenario() -> None:
        target, survivor, operation = uuid4(), uuid4(), uuid4()
        fence = OrganizationFence(tmp_path / "fence.sqlite", "synthetic-test")
        fence.start()
        other = OrganizationFence(tmp_path / "fence.sqlite", "synthetic-test")
        with pytest.raises(Exception, match="locked"):
            other.start()
        started, release = asyncio.Event(), asyncio.Event()

        async def write() -> None:
            started.set()
            await release.wait()

        caller = asyncio.create_task(fence.write(target, write))
        await started.wait()
        caller.cancel()
        with pytest.raises(asyncio.CancelledError):
            await caller
        drain = asyncio.create_task(fence.drain(target, operation))
        await asyncio.sleep(0)
        assert not drain.done()
        release.set()
        await drain

        async def uncertain() -> None:
            raise TimeoutError("synthetic Chroma transport failure")

        with pytest.raises(TimeoutError):
            await fence.write(survivor, uncertain)
        await fence.close()
        other.start()
        try:
            with pytest.raises(OrganizationPurgeUnavailable):
                await other.drain(survivor, uuid4())
        finally:
            await other.close()

    asyncio.run(scenario())

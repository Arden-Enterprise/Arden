from typing import Protocol

from arden_ai.application.reader_question import reader_question_payload
from arden_ai.contracts.governed import (
    CandidateRetrievalResponse,
    DialogueTurn,
    Evidence,
    GenerationRequest,
    GenerationResponse,
    RetrievalRequest,
    RetrievalResponse,
)
from arden_ai.domain.quotations import recover_source_quote
from arden_ai.domain.response_language import require_english


class GovernedRetriever(Protocol):
    async def retrieve(
        self, request: RetrievalRequest, query: str
    ) -> tuple[list[Evidence], str]: ...

    async def retrieve_candidates(
        self, request: RetrievalRequest, query: str
    ) -> tuple[list[Evidence], str, list[Evidence]]: ...


class GovernedGenerator(Protocol):
    async def contextualize(self, query: str, history: list[DialogueTurn]) -> str: ...
    async def generate_grounded(self, request: GenerationRequest) -> GenerationResponse: ...


class GovernedAnswerer:
    """Two independent operations. Core alone authorizes the handoff between them."""

    def __init__(self, retriever: GovernedRetriever, generator: GovernedGenerator) -> None:
        self._retriever = retriever
        self._generator = generator

    async def _standalone_query(self, request: RetrievalRequest) -> str:
        query = (
            await self._generator.contextualize(request.query, request.history)
            if request.history
            else request.query
        )
        if not query.strip() or len(query) > 4_000:
            raise ValueError("invalid standalone question")
        return query

    async def retrieve(self, request: RetrievalRequest) -> RetrievalResponse:
        query = await self._standalone_query(request)
        evidence, mode = await self._retriever.retrieve(request, query)
        self._validate_evidence(request, evidence)
        return RetrievalResponse.model_validate(
            {
                "requestId": str(request.request_id),
                "standaloneQuery": query,
                "retrievalMode": mode,
                "evidence": evidence,
            }
        )

    async def retrieve_candidates(self, request: RetrievalRequest) -> CandidateRetrievalResponse:
        query = await self._standalone_query(request)
        evidence, mode, candidates = await self._retriever.retrieve_candidates(request, query)
        self._validate_evidence(request, evidence)
        self._validate_evidence(request, candidates)
        return CandidateRetrievalResponse.model_validate(
            {
                "requestId": str(request.request_id),
                "standaloneQuery": query,
                "retrievalMode": mode,
                "evidence": evidence,
                "candidates": candidates,
            }
        )

    @staticmethod
    def _validate_evidence(request: RetrievalRequest, evidence: list[Evidence]) -> None:
        if len({chunk.chunk_id for chunk in evidence}) != len(evidence):
            raise ValueError("duplicate retrieved identities")
        if any(chunk.generation_id not in request.allowed_generation_ids for chunk in evidence):
            raise ValueError("retrieval exceeded the Core allow-list")

    async def generate(self, request: GenerationRequest) -> GenerationResponse:
        if request.purpose == "READER_QUESTION":
            reader_question_payload(request)  # Before even an injected generator can run.
        expected = {chunk.chunk_id for chunk in request.evidence}
        by_id = {chunk.chunk_id: chunk for chunk in request.evidence}
        # One bounded repair attempt, always the identical Core-authorized input set.
        for attempt in range(2):
            try:
                response = await self._generator.generate_grounded(request)
                if (
                    response.request_id != request.request_id
                    or set(response.used_evidence) != expected
                ):
                    raise ValueError("generation input identity mismatch")
                citations = [
                    {
                        "chunkId": citation.chunk_id,
                        "quote": recover_source_quote(
                            citation.quote, by_id[citation.chunk_id].content
                        ),
                    }
                    for citation in response.citations
                ]
                require_english(
                    response.answer,
                    source_literals=[chunk.label for chunk in request.evidence]
                    + [citation["quote"] for citation in citations],
                )
                # Revalidate the original schema/bounds after raw-span recovery.
                # Core still receives a literal source quote, not normalized text.
                return GenerationResponse.model_validate(
                    {**response.model_dump(by_alias=True), "citations": citations}
                )
            except (ValueError, KeyError):
                if attempt:
                    raise
        raise RuntimeError("unreachable generation retry")

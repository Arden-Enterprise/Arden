import asyncio
import hmac
import json
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping, Sequence
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import SecretStr

from arden_ai import __version__
from arden_ai.application import GenerationIndexer, PermissionAwareAnswerer
from arden_ai.application.governed import GovernedAnswerer
from arden_ai.application.governed_v3 import GovernedV3Answerer
from arden_ai.application.organization_purge import OrganizationFenced, OrganizationPurgeFence
from arden_ai.application.reader_question import UnsupportedReaderQuestion
from arden_ai.application.reader_sources import prepare_reader_source, resolve_reader_citation
from arden_ai.application.reader_summary import ReaderSummarizer, UnsupportedSummary
from arden_ai.application.submission_review import (
    InvalidSubmissionReview,
    SubmissionReviewer,
    UnsupportedSubmission,
)
from arden_ai.application.writing import InvalidWritingOutput, Writer
from arden_ai.contracts import (
    AnswerRequest,
    AnswerResponse,
    IndexGenerationManifest,
    IndexGenerationRequest,
)
from arden_ai.contracts.draft_summary import (
    MAX_DRAFT_SUMMARY_CHARS,
    DraftSummaryOutput,
    DraftSummaryRequest,
    DraftSummaryResponse,
)
from arden_ai.contracts.governed import (
    CandidateRetrievalResponse,
    GenerationRequest,
    GenerationResponse,
    RetrievalRequest,
    RetrievalResponse,
)
from arden_ai.contracts.governed_v3 import GenerationV3Request, GenerationV3Response
from arden_ai.contracts.maintenance_analysis import (
    InvalidMaintenanceOutput,
    MaintenanceAnalysisRequest,
    MaintenanceAnalysisResponse,
    MaintenanceAnalysisV3Request,
    MaintenanceAnalysisV3Response,
    MaintenanceEvidence,
    MaintenanceEvidenceV3,
    MaintenanceProviderFindings,
    MaintenanceProviderRequest,
    MaintenanceProviderResponse,
    controlled_maintenance_analysis,
)
from arden_ai.contracts.maintenance_similarity import (
    MaintenanceSimilarityRequest,
    MaintenanceSimilarityResponse,
    MaintenanceSimilaritySuggestions,
)
from arden_ai.contracts.organization_purge import (
    OrganizationPurgeRequest,
    OrganizationPurgeResponse,
)
from arden_ai.contracts.passage_reranking import PassageRerankRequest, PassageRerankResponse
from arden_ai.contracts.question_routing import (
    QuestionRoutingDecision,
    QuestionRoutingRequest,
    QuestionRoutingResponse,
)
from arden_ai.contracts.reader import (
    ReaderCitationRequest,
    ReaderCitationResponse,
    ReaderSourceRequest,
    ReaderSourceResponse,
)
from arden_ai.contracts.reader_summary import ReaderSummaryResponse
from arden_ai.contracts.submission_review import (
    SubmissionReviewRequest,
    SubmissionReviewRequestV2,
    SubmissionReviewResponse,
    SubmissionReviewResponseV2,
)
from arden_ai.contracts.usage import ProviderOutputRejectedError, UsageEvent
from arden_ai.contracts.writing import (
    NoteRewriteRequest,
    NoteRewriteResponse,
    OrganizeNoteRequest,
    OrganizeNoteResponse,
    RewriteRequest,
    WritingRequest,
    WritingResponse,
)
from arden_ai.domain.pdf_forms import detect_pdf_form
from arden_ai.domain.quotations import recover_verbatim_quote
from arden_ai.domain.response_language import NonEnglishResponse, require_english
from arden_ai.presentation.summary_failures import summary_failure

logger = logging.getLogger(__name__)
MaintenanceAnalyze = Callable[[Sequence[MaintenanceEvidence]], Awaitable[object]]
MaintenanceAnalyzeV3 = Callable[
    [MaintenanceAnalysisV3Request], Awaitable[tuple[object, UsageEvent]]
]
MaintenanceSimilarityMatch = Callable[
    [MaintenanceSimilarityRequest], Awaitable[tuple[object, UsageEvent]]
]
DraftSummarize = Callable[[DraftSummaryRequest], Awaitable[tuple[object, UsageEvent]]]
RouteQuestion = Callable[[QuestionRoutingRequest], Awaitable[QuestionRoutingDecision]]
ScorePassages = Callable[[PassageRerankRequest], Awaitable[PassageRerankResponse]]


def _verify_maintenance_findings(
    result: MaintenanceProviderFindings,
    sources: Mapping[UUID, MaintenanceEvidence | MaintenanceEvidenceV3],
) -> list[dict[str, object]]:
    verified: list[dict[str, object]] = []
    for finding in result.findings:
        source = sources.get(finding.version_id)
        if source is None or not finding.summary.strip() or not finding.quote.strip():
            raise InvalidMaintenanceOutput("Unverifiable maintenance citation")
        try:
            quote = recover_verbatim_quote(finding.quote, source.text, max_length=240)
        except ValueError as error:
            raise InvalidMaintenanceOutput("Unverifiable maintenance citation") from error
        require_english(finding.summary, source_literals=[quote])
        verified.append({
            "versionId": finding.version_id,
            "summary": finding.summary,
            "quote": quote,
            "textHash": source.text_hash,
        })
    return verified


async def wait_for_disconnect(request: Request) -> None:
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def score_until_disconnect(
    request: Request, work: Callable[[], Awaitable[PassageRerankResponse]]
) -> PassageRerankResponse:
    async def score() -> PassageRerankResponse:
        return await work()

    scoring = asyncio.create_task(score())
    disconnected = asyncio.create_task(wait_for_disconnect(request))
    try:
        done, _ = await asyncio.wait((scoring, disconnected), return_when=asyncio.FIRST_COMPLETED)
        if disconnected in done:
            raise HTTPException(status_code=499, detail="Rerank request was cancelled")
        return scoring.result()
    finally:
        for task in (scoring, disconnected):
            task.cancel()
        await asyncio.gather(scoring, disconnected, return_exceptions=True)


def create_api(
    *,
    service_token: SecretStr | None,
    organization_fence: OrganizationPurgeFence | None = None,
    erase_organization_vectors: Callable[[str], Awaitable[None]] | None = None,
    organization_purge_health: Callable[[], Awaitable[None]] | None = None,
    environment: str = "development",
    indexer: GenerationIndexer | None = None,
    indexer_factory: Callable[[], GenerationIndexer] | None = None,
    answerer: PermissionAwareAnswerer | None = None,
    answerer_factory: Callable[[], PermissionAwareAnswerer] | None = None,
    governed: GovernedAnswerer | None = None,
    governed_factory: Callable[[], GovernedAnswerer] | None = None,
    governed_v3: GovernedV3Answerer | None = None,
    governed_v3_factory: Callable[[], GovernedV3Answerer] | None = None,
    question_router_factory: Callable[[], RouteQuestion] | None = None,
    summaries: ReaderSummarizer | None = None,
    summaries_factory: Callable[[], ReaderSummarizer] | None = None,
    writer: Writer | None = None,
    writer_factory: Callable[[], Writer] | None = None,
    submission_reviewer: SubmissionReviewer | None = None,
    submission_reviewer_factory: Callable[[], SubmissionReviewer] | None = None,
    maintenance_factory: Callable[[], MaintenanceAnalyze] | None = None,
    maintenance_v3_factory: Callable[[], MaintenanceAnalyzeV3] | None = None,
    maintenance_similarity_factory: Callable[[], MaintenanceSimilarityMatch] | None = None,
    draft_summary_factory: Callable[[], DraftSummarize] | None = None,
    passage_reranker_factory: Callable[[httpx.AsyncClient], ScorePassages] | None = None,
) -> FastAPI:
    score_passages: ScorePassages | None = None

    @asynccontextmanager
    async def lifespan(_application: FastAPI) -> AsyncIterator[None]:
        if organization_fence is not None:
            organization_fence.start()
        try:
            async with reranker_lifespan():
                yield
        finally:
            if organization_fence is not None:
                await organization_fence.close()

    @asynccontextmanager
    async def reranker_lifespan() -> AsyncIterator[None]:
        nonlocal score_passages
        if passage_reranker_factory is None:
            yield
            return
        async with httpx.AsyncClient(trust_env=False) as client:
            score_passages = passage_reranker_factory(client)
            try:
                yield
            finally:
                score_passages = None

    application = FastAPI(
        title="Arden AI",
        summary="Internal permission-aware retrieval and generation service",
        version=__version__,
        lifespan=lifespan,
    )
    application.state.generation_indexer = indexer
    application.state.permission_aware_answerer = answerer
    application.state.governed_answerer = governed
    application.state.governed_v3_answerer = governed_v3
    application.state.question_router = None
    application.state.reader_summarizer = summaries
    application.state.writer = writer
    application.state.submission_reviewer = submission_reviewer
    application.state.maintenance_analyzer = None
    application.state.maintenance_analyzer_v3 = None
    application.state.maintenance_similarity_matcher = None
    application.state.draft_summarizer = None

    def runtime_submission_reviewer() -> SubmissionReviewer:
        current: SubmissionReviewer | None = application.state.submission_reviewer
        if current is None:
            if submission_reviewer_factory is None:
                raise HTTPException(status_code=503, detail="Submission review is unavailable")
            try:
                current = submission_reviewer_factory()
            except ValueError as error:
                raise HTTPException(
                    status_code=503, detail="Submission review is unavailable"
                ) from error
            application.state.submission_reviewer = current
        return current

    def runtime_writer() -> Writer:
        current: Writer | None = application.state.writer
        if current is None:
            if writer_factory is None:
                raise HTTPException(status_code=503, detail="Writing is unavailable")
            try:
                current = writer_factory()
            except ValueError as error:
                raise HTTPException(status_code=503, detail="Writing is unavailable") from error
            application.state.writer = current
        return current

    def runtime_summaries() -> ReaderSummarizer:
        current: ReaderSummarizer | None = application.state.reader_summarizer
        if current is None:
            if summaries_factory is None:
                raise HTTPException(status_code=503, detail="Summary is unavailable")
            try:
                current = summaries_factory()
            except ValueError as error:
                raise HTTPException(status_code=503, detail="Summary is unavailable") from error
            application.state.reader_summarizer = current
        return current

    def authorize_service(
        authorization: Annotated[str | None, Header()] = None,
    ) -> None:
        if service_token is None:
            raise HTTPException(status_code=503, detail="Service authentication is not configured")
        scheme, separator, credential = (authorization or "").partition(" ")
        if not (
            separator
            and scheme.lower() == "bearer"
            and hmac.compare_digest(credential, service_token.get_secret_value())
        ):
            raise HTTPException(
                status_code=401,
                detail="Invalid service credentials",
                headers={"WWW-Authenticate": "Bearer"},
            )

    @application.exception_handler(RequestValidationError)
    async def validation_failure(
        request: Request, error: RequestValidationError
    ) -> JSONResponse:
        if request.url.path == "/v1/submission-reviews":
            return JSONResponse(status_code=422, content={"detail": "Invalid submission source"})
        if request.url.path in ("/v2/maintenance-analyses", "/v3/maintenance-analyses"):
            return JSONResponse(status_code=422, content={"detail": "Invalid maintenance evidence"})
        if request.url.path == "/v1/maintenance-similarities":
            return JSONResponse(
                status_code=422, content={"detail": "Invalid maintenance similarity request"}
            )
        if request.url.path == "/v1/draft-summaries":
            return JSONResponse(
                status_code=422, content={"detail": "Invalid draft summary request"}
            )
        if request.url.path == "/v2/passage-reranks":
            return JSONResponse(status_code=422, content={"detail": "Invalid rerank request"})
        if request.url.path == "/v2/question-routing":
            return JSONResponse(
                status_code=422, content={"detail": "Invalid question routing request"}
            )
        return await request_validation_exception_handler(request, error)

    def runtime_maintenance() -> MaintenanceAnalyze:
        current: MaintenanceAnalyze | None = application.state.maintenance_analyzer
        if current is None:
            if maintenance_factory is None:
                raise HTTPException(
                    status_code=503, detail="Maintenance analysis provider is unavailable"
                )
            try:
                current = maintenance_factory()
            except ValueError:
                raise HTTPException(
                    status_code=503, detail="Maintenance analysis provider is unavailable"
                ) from None
            application.state.maintenance_analyzer = current
        return current

    def runtime_maintenance_v3() -> MaintenanceAnalyzeV3:
        current: MaintenanceAnalyzeV3 | None = application.state.maintenance_analyzer_v3
        if current is None:
            if maintenance_v3_factory is None:
                raise HTTPException(
                    status_code=503, detail="Maintenance analysis provider is unavailable"
                )
            try:
                current = maintenance_v3_factory()
            except ValueError:
                raise HTTPException(
                    status_code=503, detail="Maintenance analysis provider is unavailable"
                ) from None
            application.state.maintenance_analyzer_v3 = current
        return current

    def runtime_maintenance_similarity() -> MaintenanceSimilarityMatch:
        current: MaintenanceSimilarityMatch | None = (
            application.state.maintenance_similarity_matcher
        )
        if current is None:
            if maintenance_similarity_factory is None:
                raise HTTPException(
                    status_code=503, detail="Maintenance similarity provider is unavailable"
                )
            try:
                current = maintenance_similarity_factory()
            except ValueError:
                raise HTTPException(
                    status_code=503, detail="Maintenance similarity provider is unavailable"
                ) from None
            application.state.maintenance_similarity_matcher = current
        return current

    def runtime_draft_summary() -> DraftSummarize:
        current: DraftSummarize | None = application.state.draft_summarizer
        if current is None:
            if draft_summary_factory is None:
                raise HTTPException(
                    status_code=503, detail="Draft summary provider is unavailable"
                )
            try:
                current = draft_summary_factory()
            except ValueError:
                raise HTTPException(
                    status_code=503, detail="Draft summary provider is unavailable"
                ) from None
            application.state.draft_summarizer = current
        return current

    @application.post(
        "/v1/draft-summaries",
        response_model=DraftSummaryResponse,
        response_model_by_alias=True,
        dependencies=[Depends(authorize_service)],
        tags=["draft-summary-v1"],
    )
    async def summarize_draft(
        request: DraftSummaryRequest,
        summarizer: Annotated[DraftSummarize, Depends(runtime_draft_summary)],
    ) -> DraftSummaryResponse | JSONResponse:
        started = time.monotonic()
        validated_usage: UsageEvent | None = None
        try:
            async with asyncio.timeout(40):
                try:
                    raw_result, usage = await summarizer(request)
                except ProviderOutputRejectedError as rejected_error:
                    candidate_usage = UsageEvent.model_validate(rejected_error.usage_event)
                    if candidate_usage.operation == "DRAFT_SUMMARY":
                        validated_usage = candidate_usage
                    raise
                usage_event = UsageEvent.model_validate(usage)
                if usage_event.operation != "DRAFT_SUMMARY":
                    raise ValueError("Invalid draft summary usage operation")
                validated_usage = usage_event
                output = DraftSummaryOutput.model_validate(raw_result)
            cleaned = " ".join(output.summary.split()).strip()
            if not cleaned or len(cleaned) > MAX_DRAFT_SUMMARY_CHARS:
                raise ValueError("Invalid draft summary output")
            require_english(cleaned, source_literals=[request.title])
            return DraftSummaryResponse.model_validate({
                "contractVersion": 1,
                "requestId": str(request.request_id),
                "summary": cleaned,
                "usageContractVersion": 1,
                "usageEvents": [validated_usage.model_dump(by_alias=True)],
            })
        except Exception as error:
            code = summary_failure(error)
            logger.warning(
                json.dumps(
                    {
                        "event": "draft_summary_failed",
                        "operationId": str(request.request_id),
                        "code": code,
                        "durationMs": round((time.monotonic() - started) * 1_000),
                    }
                )
            )
            if validated_usage is not None:
                return JSONResponse(
                    status_code=502,
                    content={
                        "detail": {"code": code},
                        "usageContractVersion": 1,
                        "usageEvents": [validated_usage.model_dump(mode="json", by_alias=True)],
                    },
                )
            raise HTTPException(status_code=502, detail={"code": code}) from None

    @application.post(
        "/v1/maintenance-analyses",
        response_model=MaintenanceAnalysisResponse,
        response_model_by_alias=True,
        tags=["maintenance"],
        dependencies=[Depends(authorize_service)],
    )
    async def analyze_maintenance(
        request: MaintenanceAnalysisRequest,
    ) -> MaintenanceAnalysisResponse:
        return controlled_maintenance_analysis(request)

    @application.post(
        "/v2/maintenance-analyses",
        response_model=MaintenanceProviderResponse,
        response_model_by_alias=True,
        dependencies=[Depends(authorize_service)],
        tags=["maintenance"],
    )
    async def analyze_maintenance_evidence(
        request: MaintenanceProviderRequest,
        analyze: Annotated[MaintenanceAnalyze, Depends(runtime_maintenance)],
    ) -> MaintenanceProviderResponse:
        started = time.monotonic()
        try:
            async with asyncio.timeout(24):
                result = MaintenanceProviderFindings.model_validate(await analyze(request.sources))
            sources = {source.version_id: source for source in request.sources}
            verified_findings = _verify_maintenance_findings(result, sources)
            return MaintenanceProviderResponse.model_validate({
                "contractVersion": 2,
                "state": "succeeded",
                "findings": verified_findings,
            })
        except Exception as error:
            code = summary_failure(error)
            logger.warning(
                json.dumps(
                    {
                        "event": "maintenance_analysis_failed",
                        "operationId": str(request.request_id) if request.request_id else None,
                        "caseId": str(request.case_id),
                        "code": code,
                        "durationMs": round((time.monotonic() - started) * 1_000),
                    }
                )
            )
            raise HTTPException(status_code=502, detail="Maintenance analysis failed") from None

    @application.post(
        "/v3/maintenance-analyses",
        response_model=MaintenanceAnalysisV3Response,
        response_model_by_alias=True,
        dependencies=[Depends(authorize_service)],
        tags=["maintenance"],
    )
    async def analyze_maintenance_v3(
        request: MaintenanceAnalysisV3Request,
        analyze: Annotated[MaintenanceAnalyzeV3, Depends(runtime_maintenance_v3)],
    ) -> MaintenanceAnalysisV3Response | JSONResponse:
        started = time.monotonic()
        validated_usage: UsageEvent | None = None
        try:
            async with asyncio.timeout(24):
                try:
                    raw_findings, usage = await analyze(request)
                except ProviderOutputRejectedError as rejected_error:
                    validated_usage = UsageEvent.model_validate(rejected_error.usage_event)
                    raise
                validated_usage = UsageEvent.model_validate(usage)
                result = MaintenanceProviderFindings.model_validate(raw_findings)
            sources = {source.version_id: source for source in request.sources}
            verified_findings = _verify_maintenance_findings(result, sources)
            return MaintenanceAnalysisV3Response.model_validate({
                "contractVersion": 3,
                "state": "succeeded",
                "findings": verified_findings,
                "usageContractVersion": 1,
                "usageEvents": [validated_usage.model_dump(by_alias=True)],
            })
        except Exception as error:
            code = summary_failure(error)
            logger.warning(
                json.dumps(
                    {
                        "event": "maintenance_analysis_v3_failed",
                        "operationId": str(request.request_id),
                        "caseId": str(request.case_id),
                        "code": code,
                        "durationMs": round((time.monotonic() - started) * 1_000),
                    }
                )
            )
            if validated_usage is not None:
                return JSONResponse(
                    status_code=502,
                    content={
                        "detail": "Maintenance analysis failed",
                        "usageContractVersion": 1,
                        "usageEvents": [validated_usage.model_dump(mode="json", by_alias=True)],
                    },
                )
            raise HTTPException(status_code=502, detail="Maintenance analysis failed") from None

    @application.post(
        "/v1/maintenance-similarities",
        response_model=MaintenanceSimilarityResponse,
        response_model_by_alias=True,
        dependencies=[Depends(authorize_service)],
        tags=["maintenance"],
    )
    async def match_maintenance_similarities(
        request: MaintenanceSimilarityRequest,
        matcher: Annotated[
            MaintenanceSimilarityMatch, Depends(runtime_maintenance_similarity)
        ],
    ) -> MaintenanceSimilarityResponse:
        started = time.monotonic()
        try:
            async with asyncio.timeout(22):
                try:
                    raw_result, usage = await matcher(request)
                except ProviderOutputRejectedError as rejected_error:
                    usage_event = UsageEvent.model_validate(rejected_error.usage_event)
                    logger.warning(
                        json.dumps(
                            {
                                "event": "maintenance_similarity_rejected_output",
                                "operationId": str(request.request_id),
                                "caseId": str(request.source_case.case_id),
                                "durationMs": round((time.monotonic() - started) * 1_000),
                            }
                        )
                    )
                    return MaintenanceSimilarityResponse.model_validate({
                        "contractVersion": 1,
                        "suggestions": [],
                        "usageContractVersion": 1,
                        "usageEvents": [usage_event.model_dump(by_alias=True)],
                    })
                usage_event = UsageEvent.model_validate(usage)
                try:
                    result = MaintenanceSimilaritySuggestions.model_validate(raw_result)
                except Exception:
                    logger.warning(
                        json.dumps(
                            {
                                "event": "maintenance_similarity_rejected_output",
                                "operationId": str(request.request_id),
                                "caseId": str(request.source_case.case_id),
                                "durationMs": round((time.monotonic() - started) * 1_000),
                            }
                        )
                    )
                    return MaintenanceSimilarityResponse.model_validate({
                        "contractVersion": 1,
                        "suggestions": [],
                        "usageContractVersion": 1,
                        "usageEvents": [usage_event.model_dump(by_alias=True)],
                    })
            allowed = {candidate.case_id for candidate in request.candidates}
            titles = [
                request.source_case.title, *(candidate.title for candidate in request.candidates)
            ]
            seen: set[object] = set()
            valid = []
            rejected = False
            for item in result.suggestions:
                if (
                    item.case_id not in allowed
                    or item.case_id in seen
                    or not item.reason.strip()
                ):
                    rejected = True
                    break
                try:
                    require_english(item.reason, source_literals=titles)
                except NonEnglishResponse:
                    rejected = True
                    break
                seen.add(item.case_id)
                valid.append(item)
            if rejected:
                logger.warning(
                    json.dumps(
                        {
                            "event": "maintenance_similarity_rejected_output",
                            "operationId": str(request.request_id),
                            "caseId": str(request.source_case.case_id),
                            "durationMs": round((time.monotonic() - started) * 1_000),
                        }
                    )
                )
                valid = []
            valid.sort(key=lambda item: item.score, reverse=True)
            return MaintenanceSimilarityResponse.model_validate({
                "contractVersion": 1,
                "suggestions": [item.model_dump(by_alias=True) for item in valid],
                "usageContractVersion": 1,
                "usageEvents": [usage_event.model_dump(by_alias=True)],
            })
        except Exception as error:
            code = summary_failure(error)
            logger.warning(
                json.dumps(
                    {
                        "event": "maintenance_similarity_failed",
                        "operationId": str(request.request_id),
                        "caseId": str(request.source_case.case_id),
                        "code": code,
                        "durationMs": round((time.monotonic() - started) * 1_000),
                    }
                )
            )
            raise HTTPException(
                status_code=502, detail="Maintenance similarity matching failed"
            ) from None

    @application.post(
        "/v1/submission-reviews",
        response_model=SubmissionReviewResponse | SubmissionReviewResponseV2,
        dependencies=[Depends(authorize_service)],
        tags=["submission-review-v1"],
    )
    async def review_submission(
        request: SubmissionReviewRequest | SubmissionReviewRequestV2,
        service: Annotated[SubmissionReviewer, Depends(runtime_submission_reviewer)],
    ) -> SubmissionReviewResponse | SubmissionReviewResponseV2:
        try:
            async with asyncio.timeout(55):
                return await service.run(request)
        except UnsupportedSubmission:
            raise HTTPException(status_code=422, detail="Unsupported submission text") from None
        except InvalidSubmissionReview:
            code = "INVALID_OUTPUT"
        except Exception as error:
            code = summary_failure(error)
        logger.warning("Submission review failed", extra={
            "operation_id": str(request.request_id), "failure_code": code,
        })
        raise HTTPException(status_code=502, detail={"code": code}) from None

    @application.post(
        "/v1/writing-actions",
        response_model=WritingResponse | OrganizeNoteResponse | NoteRewriteResponse,
        dependencies=[Depends(authorize_service)],
        tags=["writing-v1"],
    )
    async def writing_action(
        request: WritingRequest | OrganizeNoteRequest | RewriteRequest | NoteRewriteRequest,
        service: Annotated[Writer, Depends(runtime_writer)],
    ) -> WritingResponse | OrganizeNoteResponse | NoteRewriteResponse:
        started = time.monotonic()
        try:
            async with asyncio.timeout(120 if isinstance(request, NoteRewriteRequest) else 60):
                if isinstance(request, NoteRewriteRequest):
                    return await service.rewrite_note(request)
                if isinstance(request, OrganizeNoteRequest):
                    return await service.organize(request)
                return await service.run(request)
        except InvalidWritingOutput:
            code = "INVALID_OUTPUT"
        except Exception as error:
            code = summary_failure(error)
        logger.warning(
            json.dumps(
                {
                    "event": "writing_action_failed",
                    "operationId": str(request.request_id),
                    "action": request.action,
                    "code": code,
                    "durationMs": round((time.monotonic() - started) * 1_000),
                }
            )
        )
        raise HTTPException(status_code=502, detail={"code": code}) from None

    def runtime_governed() -> GovernedAnswerer:
        current: GovernedAnswerer | None = application.state.governed_answerer
        if current is None:
            if governed_factory is None:
                raise HTTPException(status_code=503, detail="Governed answering is unavailable")
            try:
                current = governed_factory()
            except ValueError as error:
                raise HTTPException(
                    status_code=503, detail="Governed answering is unavailable"
                ) from error
            application.state.governed_answerer = current
        return current

    @application.post(
        "/v1/reader-summaries", response_model=ReaderSummaryResponse,
        dependencies=[Depends(authorize_service)], tags=["reader-v1"],
    )
    async def summarize_reader(
        request: ReaderSourceResponse,
        service: Annotated[ReaderSummarizer, Depends(runtime_summaries)],
    ) -> ReaderSummaryResponse:
        started = time.monotonic()
        try:
            return await service.summarize(request)
        except UnsupportedSummary as error:
            raise HTTPException(status_code=422, detail="Summary source is unsupported") from error
        except Exception as error:
            code = summary_failure(error)
            logger.warning(json.dumps({
                "event": "reader_summary_failed", "operationId": str(request.request_id),
                "stage": "GENERATION", "code": code,
                "durationMs": round((time.monotonic() - started) * 1_000),
            }))
            raise HTTPException(status_code=502, detail={"code": code}) from None

    @application.post(
        "/v1/reader-sources",
        response_model=ReaderSourceResponse,
        dependencies=[Depends(authorize_service)],
        tags=["reader-v1"],
    )
    async def prepare_reader(request: ReaderSourceRequest) -> ReaderSourceResponse:
        try:
            return await asyncio.to_thread(prepare_reader_source, request)
        except Exception as error:
            logger.warning(
                "Reader source preparation failed",
                extra={
                    "request_id": str(request.request_id),
                    "error_type": type(error).__name__,
                },
            )
            raise HTTPException(status_code=422, detail="Reader source unavailable") from error

    @application.post(
        "/v1/reader-citation-anchors",
        response_model=ReaderCitationResponse,
        dependencies=[Depends(authorize_service)],
        tags=["reader-v1"],
    )
    def reader_citation_anchors(request: ReaderCitationRequest) -> ReaderCitationResponse:
        return resolve_reader_citation(request)

    def runtime_question_router() -> RouteQuestion:
        route: RouteQuestion | None = application.state.question_router
        if route is None:
            if question_router_factory is None:
                raise HTTPException(status_code=503, detail="Question routing is unavailable")
            try:
                route = question_router_factory()
            except ValueError:
                raise HTTPException(
                    status_code=503, detail="Question routing is unavailable"
                ) from None
            application.state.question_router = route
        return route

    @application.post(
        "/v2/question-routing",
        response_model=QuestionRoutingResponse,
        response_model_exclude_unset=True,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v2"],
    )
    async def route_question(
        request: QuestionRoutingRequest,
        route: Annotated[RouteQuestion, Depends(runtime_question_router)],
    ) -> QuestionRoutingResponse:
        try:
            decision = await route(request)
            query = decision.query
            alternate = decision.alternate_query
            if decision.kind == "SEARCH":
                query = query or request.query
                if alternate is not None and alternate.casefold() == query.casefold():
                    alternate = None
            style = decision.answer_style
            message = decision.message
            if message is not None:
                try:
                    require_english(message, source_literals=[request.source_title or ""])
                except NonEnglishResponse:
                    if decision.kind == "OUT_OF_SCOPE":
                        message = "I can help with knowledge you have access to in Arden."
                    else:
                        subject = {
                            "COMPANY": "company knowledge",
                            "PRIVATE_NOTE": "this note",
                            "READER": "this document",
                        }[request.scope]
                        message = f"What would you like to know about {subject}?"
            include_intent = (
                decision.kind == "SEARCH" and request.scope == "COMPANY"
                and "search_intent" in decision.model_fields_set
            )
            return QuestionRoutingResponse.model_validate(
                {
                    "contractVersion": request.contract_version,
                    "requestId": request.request_id,
                    "kind": decision.kind,
                    "query": query,
                    "alternateQuery": alternate,
                    "message": message,
                    **({"answerStyle": style} if style is not None else {}),
                    **({"searchIntent": decision.search_intent} if include_intent else {}),
                    **({"formQuery": decision.form_query}
                       if include_intent and decision.form_query is not None else {}),
                }
            )
        except Exception as error:
            logger.warning(
                "Question routing failed",
                extra={"request_id": str(request.request_id), "error_type": type(error).__name__},
            )
            raise HTTPException(status_code=502, detail="Question routing failed") from None

    @application.post(
        "/v2/retrievals",
        response_model=RetrievalResponse,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v2"],
    )
    async def retrieve_evidence(
        request: RetrievalRequest, service: Annotated[GovernedAnswerer, Depends(runtime_governed)]
    ) -> RetrievalResponse:
        try:
            if request.purpose == "READER_QUESTION":
                async with asyncio.timeout(60):
                    return await service.retrieve(request)
            return await service.retrieve(request)
        except Exception as error:
            logger.warning(
                "Governed retrieval failed",
                extra={"request_id": str(request.request_id), "error_type": type(error).__name__},
            )
            raise HTTPException(status_code=502, detail="Authorized retrieval failed") from error

    @application.post(
        "/v2/retrieval-candidates",
        response_model=CandidateRetrievalResponse,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v2"],
    )
    async def retrieve_candidates(
        request: RetrievalRequest, service: Annotated[GovernedAnswerer, Depends(runtime_governed)]
    ) -> CandidateRetrievalResponse:
        try:
            async with asyncio.timeout(60 if request.purpose == "READER_QUESTION" else None):
                return await service.retrieve_candidates(request)
        except Exception as error:
            logger.warning(
                "Governed candidate retrieval failed",
                extra={"request_id": str(request.request_id), "error_type": type(error).__name__},
            )
            raise HTTPException(status_code=502, detail="Authorized retrieval failed") from None

    @application.post(
        "/v2/passage-reranks",
        response_model=PassageRerankResponse,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v2"],
    )
    async def rerank_passages(
        request: PassageRerankRequest, transport: Request
    ) -> PassageRerankResponse:
        scorer = score_passages
        if scorer is None:
            raise HTTPException(status_code=503, detail="Passage reranking is unavailable")
        try:
            return await score_until_disconnect(transport, lambda: scorer(request))
        except HTTPException:
            raise
        except (TimeoutError, httpx.TimeoutException):
            raise HTTPException(status_code=504, detail="Passage reranking timed out") from None
        except (httpx.HTTPError, ValueError) as error:
            logger.warning("Passage rerank failed", extra={"error_type": type(error).__name__})
            raise HTTPException(status_code=502, detail="Passage reranking failed") from None

    @application.post(
        "/v2/generations",
        response_model=GenerationResponse,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v2"],
    )
    async def generate_answer(
        request: GenerationRequest, service: Annotated[GovernedAnswerer, Depends(runtime_governed)]
    ) -> GenerationResponse:
        try:
            if request.purpose == "READER_QUESTION":
                async with asyncio.timeout(110):
                    return await service.generate(request)
            return await service.generate(request)
        except UnsupportedReaderQuestion as error:
            raise HTTPException(
                status_code=422, detail="Document question input is unsupported"
            ) from error
        except Exception as error:
            logger.warning(
                "Governed generation failed",
                extra={"request_id": str(request.request_id), "error_type": type(error).__name__},
            )
            raise HTTPException(status_code=502, detail="Grounded generation failed") from error

    def runtime_governed_v3() -> GovernedV3Answerer:
        current: GovernedV3Answerer | None = application.state.governed_v3_answerer
        if current is None:
            if governed_v3_factory is None:
                raise HTTPException(status_code=503, detail="Governed v3 answering is unavailable")
            try:
                current = governed_v3_factory()
            except ValueError as error:
                raise HTTPException(
                    status_code=503, detail="Governed v3 answering is unavailable"
                ) from error
            application.state.governed_v3_answerer = current
        return current

    @application.post(
        "/v3/generations",
        response_model=GenerationV3Response,
        response_model_by_alias=True,
        dependencies=[Depends(authorize_service)],
        tags=["answers-v3"],
    )
    async def generate_answer_v3(
        request: GenerationV3Request,
        service: Annotated[GovernedV3Answerer, Depends(runtime_governed_v3)],
    ) -> GenerationV3Response:
        try:
            return await service.generate_v3(request)
        except Exception as error:
            logger.warning(
                "Governed v3 generation failed",
                extra={"request_id": str(request.request_id), "error_type": type(error).__name__},
            )
            raise HTTPException(status_code=502, detail="Grounded generation failed") from error

    def runtime_indexer() -> GenerationIndexer:
        current: GenerationIndexer | None = application.state.generation_indexer
        if current is not None:
            return current
        if indexer_factory is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Indexing provider is not configured",
            )
        try:
            current = indexer_factory()
        except ValueError as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Indexing provider is not configured",
            ) from error
        application.state.generation_indexer = current
        return current

    def runtime_answerer() -> PermissionAwareAnswerer:
        current: PermissionAwareAnswerer | None = application.state.permission_aware_answerer
        if current is not None:
            return current
        if answerer_factory is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Answer provider is not configured",
            )
        try:
            current = answerer_factory()
        except ValueError as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Answer provider is not configured",
            ) from error
        application.state.permission_aware_answerer = current
        return current

    @application.get("/health/live", tags=["health"])
    async def live() -> dict[str, str]:
        return {"status": "ok"}

    @application.get("/health/ready", tags=["health"])
    async def ready() -> dict[str, str]:
        return {"status": "ready", "version": __version__}

    @application.get("/v1/organization-purge", dependencies=[Depends(authorize_service)])
    async def organization_purge_capability() -> dict[str, object]:
        if (
            organization_fence is None
            or not organization_fence.ready
            or erase_organization_vectors is None
        ):
            raise HTTPException(status_code=503, detail="Organization purge unavailable")
        if organization_purge_health is not None:
            try:
                await organization_purge_health()
            except Exception as error:
                raise HTTPException(
                    status_code=503, detail="Organization purge unavailable"
                ) from error
        return {"contractVersion": 1, "environment": environment}

    @application.post(
        "/v1/organization-purge",
        response_model=OrganizationPurgeResponse,
        dependencies=[Depends(authorize_service)],
    )
    async def purge_organization(request: OrganizationPurgeRequest) -> OrganizationPurgeResponse:
        await organization_purge_capability()
        if request.environment != environment:
            raise HTTPException(status_code=409, detail="Organization purge environment mismatch")
        assert organization_fence is not None and erase_organization_vectors is not None
        try:
            await organization_fence.drain(request.organization_id, request.operation_id)
            await erase_organization_vectors(str(request.organization_id))
        except OrganizationFenced as error:
            raise HTTPException(
                status_code=409, detail="Organization purge operation mismatch"
            ) from error
        except Exception as error:
            logger.warning(
                "Organization purge unavailable", extra={"error_type": type(error).__name__}
            )
            raise HTTPException(status_code=503, detail="Organization purge unavailable") from error
        return OrganizationPurgeResponse.model_validate(
            {**request.model_dump(by_alias=True), "result": "FENCED_AND_EMPTY"}
        )

    @application.post(
        "/v1/index-generations",
        response_model=IndexGenerationManifest,
        response_model_exclude_unset=True,
        response_model_by_alias=True,
        tags=["indexing"],
        dependencies=[Depends(authorize_service)],
    )
    async def index_generation(
        request: IndexGenerationRequest,
        http_request: Request,
        generation_indexer: Annotated[GenerationIndexer, Depends(runtime_indexer)],
    ) -> IndexGenerationManifest:
        try:
            manifest = await generation_indexer.index(request)
            if (
                request.snapshot_mime_type == "application/pdf"
                and http_request.headers.get("x-arden-form-layout") == "1"
            ):
                layout = await asyncio.to_thread(detect_pdf_form, request.pdf_bytes())
                if layout is not None:
                    manifest = manifest.model_copy(update={"form_layout": layout})
            return manifest
        except OrganizationFenced as error:
            raise HTTPException(
                status_code=409, detail="Organization indexing is closed"
            ) from error
        except ValueError as error:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(error),
            ) from error
        except Exception as error:
            logger.exception(
                "Candidate generation indexing failed",
                extra={"generation_id": str(request.generation_id)},
            )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Candidate generation indexing failed",
            ) from error

    @application.post(
        "/v1/answers",
        response_model=AnswerResponse,
        response_model_by_alias=True,
        tags=["answers"],
        dependencies=[Depends(authorize_service)],
    )
    async def answer_question(
        request: AnswerRequest,
        permission_aware_answerer: Annotated[PermissionAwareAnswerer, Depends(runtime_answerer)],
    ) -> AnswerResponse:
        try:
            return await permission_aware_answerer.answer(request)
        except Exception as error:
            logger.exception(
                "Permission-aware answer failed",
                extra={"request_id": str(request.request_id)},
            )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Permission-aware answer failed",
            ) from error

    return application

import httpx
from fastapi import FastAPI

from arden_ai.application import GenerationIndexer, PermissionAwareAnswerer
from arden_ai.application.governed import GovernedAnswerer
from arden_ai.application.governed_v3 import GovernedV3Answerer
from arden_ai.application.reader_summary import ReaderSummarizer
from arden_ai.application.submission_review import SubmissionReviewer
from arden_ai.application.writing import Writer
from arden_ai.infrastructure import (
    ChromaCandidateGenerationStore,
    ChromaPermissionAwareRetriever,
    OpenAIGroundedAnswerGenerator,
    Settings,
    get_settings,
)
from arden_ai.infrastructure.chroma import erase_organization_vectors
from arden_ai.infrastructure.draft_summary import OpenAIDraftSummarizer
from arden_ai.infrastructure.hybrid import HybridRetriever
from arden_ai.infrastructure.jev_reranker import JevReranker
from arden_ai.infrastructure.maintenance_analysis import OpenAIMaintenanceAnalyzer
from arden_ai.infrastructure.maintenance_similarity import OpenAIMaintenanceSimilarityMatcher
from arden_ai.infrastructure.organization_fence import OrganizationFence
from arden_ai.infrastructure.question_routing import OpenAIQuestionRouter
from arden_ai.infrastructure.reader_summary import OpenAISummaryGenerator
from arden_ai.infrastructure.submission_review import OpenAISubmissionReviewProvider
from arden_ai.infrastructure.writing import OpenAIWritingProvider
from arden_ai.presentation import create_api
from arden_ai.presentation.api import ScorePassages


def create_app(
    *,
    settings: Settings | None = None,
    indexer: GenerationIndexer | None = None,
    answerer: PermissionAwareAnswerer | None = None,
    governed: GovernedAnswerer | None = None,
    governed_v3: GovernedV3Answerer | None = None,
    summaries: ReaderSummarizer | None = None,
    writer: Writer | None = None,
    submission_reviewer: SubmissionReviewer | None = None,
) -> FastAPI:
    """Compose infrastructure with the HTTP presentation layer."""
    service_settings = settings or get_settings()
    openrouter_key = service_settings.openrouter_api_key
    fence = (
        OrganizationFence(
            service_settings.organization_fence_path,
            f"{service_settings.environment}:{service_settings.chroma_url}:{service_settings.chroma_collection}",
        )
        if service_settings.organization_fence_path is not None
        else None
    )

    async def erase_vectors(organization_id: str) -> None:
        await erase_organization_vectors(service_settings, organization_id)

    def passage_reranker(client: httpx.AsyncClient) -> ScorePassages:
        assert openrouter_key is not None
        return JevReranker(client, openrouter_key, service_settings.jev_model).score

    async def purge_ready() -> None:
        heartbeat = service_settings.chroma_url.rstrip("/") + "/api/v2/heartbeat"
        async with httpx.AsyncClient(timeout=1.5, trust_env=False) as client:
            (await client.get(heartbeat)).raise_for_status()

    return create_api(
        passage_reranker_factory=passage_reranker if openrouter_key else None,
        service_token=service_settings.service_token,
        indexer=indexer,
        indexer_factory=lambda: GenerationIndexer(
            ChromaCandidateGenerationStore(service_settings, fence)
        ),
        organization_fence=fence,
        erase_organization_vectors=erase_vectors if fence is not None else None,
        organization_purge_health=purge_ready if fence is not None else None,
        environment=service_settings.environment,
        answerer=answerer,
        governed=governed,
        governed_v3=governed_v3,
        summaries=summaries,
        writer=writer,
        writer_factory=lambda: Writer(OpenAIWritingProvider(service_settings)),
        submission_reviewer=submission_reviewer,
        submission_reviewer_factory=lambda: SubmissionReviewer(
            OpenAISubmissionReviewProvider(service_settings)
        ),
        summaries_factory=lambda: ReaderSummarizer(OpenAISummaryGenerator(service_settings)),
        maintenance_factory=(
            (lambda: OpenAIMaintenanceAnalyzer(service_settings).analyze)
            if service_settings.maintenance_provider_enabled
            else None
        ),
        maintenance_v3_factory=(
            (lambda: OpenAIMaintenanceAnalyzer(service_settings).analyze_v3)
            if service_settings.maintenance_provider_enabled
            else None
        ),
        maintenance_similarity_factory=(
            (lambda: OpenAIMaintenanceSimilarityMatcher(service_settings).match)
            if service_settings.maintenance_provider_enabled
            else None
        ),
        draft_summary_factory=lambda: OpenAIDraftSummarizer(service_settings).summarize,
        question_router_factory=lambda: OpenAIQuestionRouter(service_settings).route,
        governed_factory=lambda: GovernedAnswerer(
            HybridRetriever(ChromaPermissionAwareRetriever(service_settings)),
            OpenAIGroundedAnswerGenerator(service_settings),
        ),
        governed_v3_factory=lambda: GovernedV3Answerer(
            OpenAIGroundedAnswerGenerator(service_settings),
        ),
        answerer_factory=lambda: PermissionAwareAnswerer(
            ChromaPermissionAwareRetriever(service_settings),
            OpenAIGroundedAnswerGenerator(service_settings),
        ),
    )


app = create_app()

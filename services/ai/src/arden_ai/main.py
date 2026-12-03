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
from arden_ai.infrastructure.draft_summary import OpenAIDraftSummarizer
from arden_ai.infrastructure.hybrid import HybridRetriever
from arden_ai.infrastructure.jev_reranker import JevReranker
from arden_ai.infrastructure.maintenance_analysis import OpenAIMaintenanceAnalyzer
from arden_ai.infrastructure.maintenance_similarity import OpenAIMaintenanceSimilarityMatcher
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

    def passage_reranker(client: httpx.AsyncClient) -> ScorePassages:
        assert openrouter_key is not None
        return JevReranker(client, openrouter_key, service_settings.jev_model).score

    return create_api(
        passage_reranker_factory=passage_reranker if openrouter_key else None,
        service_token=service_settings.service_token,
        indexer=indexer,
        indexer_factory=lambda: GenerationIndexer(ChromaCandidateGenerationStore(service_settings)),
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

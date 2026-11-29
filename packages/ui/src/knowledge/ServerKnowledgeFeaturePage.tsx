import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError, submittableVersion, validKnowledgeMetadata, validityStatus, plainTextToSemanticDocument, serializeSemanticDocument, parseSemanticDocument, semanticDocumentHasText,
  type KnowledgeMetadata, type SubmissionReviewPoint } from "@arden/domain";
import { WorkspaceTopbar, type ContextControlProps } from "../shared/WorkspaceTopbar";
import { SearchField } from "../shared/SearchField";
import { KnowledgeHeading, KnowledgeNotice } from "./KnowledgePrimitives";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import {
  ApiError, createNewKnowledgeDraft, createPdfKnowledgeDraft, decideKnowledgeReview, loadKnowledgeDraft,
  withdrawKnowledgeSubmission, retryKnowledgePublication,
  listPublishedVersions, type PublishedVersionChoice, loadKnowledgeReview, loadPublishedKnowledge, type PublicationRenewalState, saveKnowledgeDraft, replaceKnowledgePdf,
  submitKnowledgeDraft, type KnowledgeDraftRecord, type KnowledgeReviewDetail,
  type KnowledgeSubmission, type PublishedKnowledge, type TargetReaders,
  loadKnowledgeDraftVersion,
  type KnowledgeDraftVersionRecord,
} from "../shared/api-client";
import type { Platform } from "../shared/types";
import { PdfDocument, pdfFileName, pdfSizeLabel, usePdfObjectUrl } from "./PdfDocument";
import { PdfReader, type PdfReaderFocus } from "./PdfReader";
import { clearHighlight, paintHighlight, quoteRanges } from "./citationHighlight";
import { ReviewChangesSection } from "./ReviewChangesSection";
import { ReviewList, initialsOf } from "./ReviewList";
import { SubmissionReviewAi } from "./SubmissionReviewAi";
import { reviewRequestPresentation } from "./reviewRequest";
import { libraryDateLabel } from "./libraryDisplay";
import { ownerDepartment } from "./readerSelection";
import { KnowledgeCatalogEditor } from "./KnowledgeCatalogEditor";
import { emptyLibraryFilters, todayIso, type LibraryFilters } from "./KnowledgeLibraryBrowse";
import { KnowledgeHomeBrowse } from "./KnowledgeHomeBrowse";
import { useHomePublications, type HomeSource } from "./useHomePublications";
import { useKnowledgeScreenData } from "./useKnowledgeScreenData";
import { KnowledgeHomeNavigation, type HomeTab } from "./KnowledgeHomeNavigation";
import { DirectSharesSection, SharedItemReader } from "./DirectShares";
import { KnowledgeMetadataFields, editableKnowledgeMetadata, effectiveVersion, minimumVersion, targetReadersLabel } from "./KnowledgeMetadataFields";
import { targetReadersComplete } from "./TargetReadersField";
import { ActionToast } from "../shared/ActionToast";
import { DiscardChangesDialog } from "../shared/DiscardChangesDialog";
import { draftStatus, statusLabel, validatePdfFile } from "./knowledgeStatus";
import { KnowledgeDocumentDetail } from "./KnowledgeDocumentDetail";
import { ClosedPublicationReportsPanel } from "./PublicationGovernance";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { ReportIssueDialog } from "../maintenance/ReportIssueDialog";
import { MyReports } from "../maintenance/MyReports";
import { MaintenanceQueue } from "../maintenance/MaintenanceQueue";
import { MaintenanceCaseScreen, type MaintenanceOriginalView } from "../maintenance/MaintenanceCaseScreen";
import { caseLoadVisible, startCaseLoad } from "../maintenance/case-load";
import { describeVersionPair, type VersionPair } from "../maintenance/version-pair";
import {
  cancelMaintenanceAnalysis, claimMaintenanceCase, compareMaintenanceCase, confirmMaintenancePublication, createMaintenanceCase, getMaintenanceCase, linkMaintenanceCase, linkMaintenancePublication, listEligibleReviewers, listMaintenanceCases,
  listMaintenanceHistory, listMaintenanceLinks, listMaintenanceVersions, postMaintenanceMessage, readMaintenanceAnalysis, readMaintenanceOriginal, reassignMaintenanceCase, resolveMaintenanceCase, startMaintenanceAnalysis, type AnalysisRun, type EligibleReviewer, type MaintenanceCase, type MaintenanceComparison, type MaintenanceHistory, type MaintenanceOriginal, type MaintenanceVersion, type RelatedCase,
} from "../maintenance/maintenance-client";
import { ApprovedReadersField, approvedReadersReady } from "./ApprovedReadersField";
import { PublicationChangeDialog, publicationChangeSentMessage, type PublicationChangeType } from "./PublicationChangeDialog";
import { OnBehalfRenewalDecision, RenewPublicationDialog, renewalStatus } from "./RenewPublicationDialog";
import type { KnowledgeReaderTarget, KnowledgeCitationReference } from "./knowledgeCitation";
import type { KnowledgeHomeLocation, KnowledgeLocation, KnowledgeReviewLocation, KnowledgeRoute, KnowledgeRouteRequest } from "./knowledgeRoute";
import { useShellBridge } from "../app/ShellBridgeContext";
import { GraphRelationshipDialog } from "../graph/GraphRelationshipDialog";

const ArdenRichTextEditor = lazy(() => import("./ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenRichTextEditor })));
const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenDocumentView })));

/** Reader status from the optional expiration date; publications are in force from approval. */
/** Minimum time between window-focus refreshes of Home (deliberate Refresh and actions are not limited). */
export const focusReloadIntervalMs = 30_000;
const emptyRenewals = new Map<string, PublicationRenewalState>();

function readerValidity(item: PublishedKnowledge): { status: "EFFECTIVE" | "EXPIRING" | "EXPIRED"; expiresInDays?: number } {
  const { status, daysLeft } = validityStatus(item.management, new Date().toLocaleDateString("en-CA"));
  if (status === "Expiring soon") return { status: "EXPIRING", expiresInDays: daysLeft ?? 0 };
  return { status: status === "Current" ? "EFFECTIVE" : "EXPIRED" };
}

function DocumentSurfaceLoading() {
  return <div className="arden-document-loading" role="status">Loading document…</div>;
}

type Props = ContextControlProps & {
  platform: Platform;
  organizationId: string;
  organizationName: string;
  /** Signed-in member; only the author edits a draft, so this is the draft's author. */
  authorName?: string;
  authorEmail?: string;
  view: "knowledge" | "review-queue";
  /** Opens Reviews, where Maintenance cases are worked. */
  onOpenReviews?: () => void;
  active: boolean;
  createdDraftId: string | null;
  citationTarget?: KnowledgeReaderTarget | null;
  requestedReviewId?: string | null;
  onReviewTargetHandled?: () => void;
  /** Decision 0032: open My Contributions with this document selected. */
  requestedContributionId?: string | null;
  onContributionTargetHandled?: () => void;
  /** Shows a location from the address bar (browser Back/Forward or an opened link). */
  routeRequest?: KnowledgeRouteRequest | null;
  /** Reports what Home and Reviews show so the shell can keep the address bar in step. */
  onRouteChange?: (route: KnowledgeRoute, options: { replace: boolean }) => void;
  /** Called once a route request has been shown, refused or has failed. */
  onRouteSettled?: () => void;
  onAssignedReviewCount?: (count: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  awaitingAssignment?: boolean;
  isAdmin?: boolean;
  onOpenPrivateNotes?: () => void;
  canUsePrivateWorkspace?: boolean;
};

type EditorValues = Pick<KnowledgeDraftRecord, "title" | "body" | "classification" | "responsibleDepartmentId"> & {
  management: KnowledgeMetadata; targetReaders: TargetReaders | null;
};

function valuesFromDraft(draft: KnowledgeDraftRecord): EditorValues {
  return {
    title: draft.title, body: draft.body, classification: draft.classification,
    responsibleDepartmentId: draft.responsibleDepartmentId,
    management: editableKnowledgeMetadata(draft.management ?? emptyKnowledgeMetadata()), targetReaders: draft.targetReaders ?? null,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Couldn’t complete this action.";
}

/** A failed case action keeps the case on screen, so the message says what changed and that notes are kept. */
function caseActionError(error: unknown): string {
  if (error instanceof ApiError && error.code === "MAINTENANCE_STALE") {
    return "This case changed while you were working. It now shows the latest state, and your notes are kept.";
  }
  return errorMessage(error);
}

type CommandKey = { payload: string; key: string };

/** One idempotency key per exact command: an identical retry replays it; a new revision, payload or case gets a new key. */
function commandKey(slot: { current: CommandKey | null }, ...payload: unknown[]): string {
  const text = JSON.stringify(payload);
  if (slot.current?.payload !== text) slot.current = { payload: text, key: crypto.randomUUID() };
  return slot.current.key;
}

export function ServerKnowledgeFeaturePage(props: Props) {
  return <ConnectedKnowledgePage key={`${props.platform}:${props.organizationId}`} {...props} />;
}
function ConnectedKnowledgePage({ platform, organizationId, organizationName, authorName = "", authorEmail = "",
  view, active, createdDraftId, citationTarget, requestedReviewId, onReviewTargetHandled,
  requestedContributionId, onContributionTargetHandled, routeRequest, onRouteChange, onRouteSettled,
  onAssignedReviewCount, onDirtyChange, awaitingAssignment = false,
  onOpenPrivateNotes, canUsePrivateWorkspace = false, contextOpen, onToggleContext, onOpenReviews }: Props) {
  const shellBridge = useShellBridge();
  const [manageLinksOpen, setManageLinksOpen] = useState(false);
  const home = useHomePublications(platform, organizationId);
  const [managingCatalog, setManagingCatalog] = useState(false);
  const [filtersBySource, setFiltersBySource] = useState<Record<HomeSource, LibraryFilters>>(() => ({
    organization: emptyLibraryFilters(), shared: emptyLibraryFilters(), other: emptyLibraryFilters() }));
  const [draft, setDraft] = useState<KnowledgeDraftRecord | null>(null);
  const [editor, setEditor] = useState<EditorValues | null>(null);
  const [replacementPdf, setReplacementPdf] = useState<File | null>(null);
  const [replacementError, setReplacementError] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<{ message: string; recovery: "retry" | "edit" | "blocked" } | null>(null);
  const draftWorkspace = useRef<HTMLDivElement>(null);
  const draftFieldId = useId();
  const [review, setReview] = useState<KnowledgeReviewDetail | null>(null);
  const [readerVersions, setReaderVersions] = useState<PublishedVersionChoice[]>([]);
  const [readerVersionsError, setReaderVersionsError] = useState(false);
  const [readerVersionsAttempt, setReaderVersionsAttempt] = useState(0);
  const [reviewContentTab, setReviewContentTab] = useState<"document" | "changes">("document");
  const [document, setDocument] = useState<PublishedKnowledge | null>(null);
  const [openedCitation, setOpenedCitation] = useState<(KnowledgeCitationReference & { navigationId: string }) | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState(() => serializeSemanticDocument(
    plainTextToSemanticDocument("", () => crypto.randomUUID()),
  ));
  const [newFile, setNewFile] = useState<File | null>(null);
  const [newFileError, setNewFileError] = useState("");
  const [newTitleError, setNewTitleError] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [createMode, setCreateMode] = useState<"text" | "pdf">("text");
  const [screen, setScreen] = useState<"library" | "create" | "editor" | "document" | "shared">("library");
  /** Decision 0034: the directly shared private item open in the read-only reader. */
  const [sharedItemId, setSharedItemId] = useState<string | null>(null);
  const [directShareRefresh, setDirectShareRefresh] = useState(0);
  const [libraryTab, setLibraryTab] = useState<HomeTab>("organization");
  const [organizationView, setOrganizationView] = useState<"overview" | "all">("overview");
  const [reportOpen, setReportOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reports, setReports] = useState<MaintenanceCase[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState("");
  const [reviewSection, setReviewSection] = useState<"publication" | "maintenance">("publication");
  const [maintenanceQueue, setMaintenanceQueue] = useState<MaintenanceCase[]>([]);
  const [maintenanceFocus, setMaintenanceFocus] = useState<{ documentId: string; navigationId: string } | null>(null);
  const [maintenanceQueueLoading, setMaintenanceQueueLoading] = useState(false);
  const [maintenanceQueueError, setMaintenanceQueueError] = useState("");
  const [maintenanceCase, setMaintenanceCase] = useState<MaintenanceCase | null>(null);
  const [reviewerChoices, setReviewerChoices] = useState<EligibleReviewer[]>([]);
  const [maintenanceHistory, setMaintenanceHistory] = useState<MaintenanceHistory | null>(null);
  const [relatedCases, setRelatedCases] = useState<RelatedCase[]>([]);
  const [analysisRun, setAnalysisRun] = useState<AnalysisRun | null>(null);
  const analysisKey = useRef<{ evidence: string; key: string } | null>(null);
  const analysisEpoch = useRef(0);
  const caseLoad = useRef({ request: 0 });
  const [maintenanceOriginal, setMaintenanceOriginal] = useState<MaintenanceOriginalView>(null);
  const linkKey = useRef<CommandKey | null>(null);
  const [maintenanceComparison, setMaintenanceComparison] = useState<MaintenanceComparison | null>(null);
  const [versionPair, setVersionPair] = useState<VersionPair | null>(null);
  const maintenanceVersions = useRef<MaintenanceVersion[]>([]);
  const maintenancePairIndex = useRef(0);
  const maintenancePairTo = useRef(1);
  // The case the reader asked for, kept even when its first read fails, so Retry reopens that case.
  const requestedCaseId = useRef<string | null>(null);
  const historyEpoch = useRef(0);
  const comparisonRequest = useRef(0);
  const originalRequest = useRef(0);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState("");
  // A failed load replaces the case; a failed action stays inline so the case and typed notes remain.
  const [maintenanceActionError, setMaintenanceActionError] = useState("");
  // Reviews and Home → My reports share the case state; each shows only a case opened from it.
  const [caseSurface, setCaseSurface] = useState<"reviews" | "reports">("reviews");
  const claimKey = useRef<CommandKey | null>(null);
  const decisionKey = useRef<CommandKey | null>(null);
  const publicationKey = useRef<CommandKey | null>(null);
  const publicationLinkKey = useRef<CommandKey | null>(null);
  const publicationRequestKey = useRef<CommandKey | null>(null);
  const reassignKey = useRef<CommandKey | null>(null);
  const messageRequest = useRef<{ caseId: string; text: string; revision: number; key: string } | null>(null);
  const [selectedContributionId, setSelectedContributionId] = useState<string | null>(null);
  const [viewedVersion, setViewedVersion] = useState<(KnowledgeDraftVersionRecord & { label: string }) | null>(null);
  const viewedVersionRequest = useRef(0);
  const [queries, setQueries] = useState<Record<HomeTab, string>>({ organization: "", shared: "", other: "", drafts: "", reports: "" });
  const query = queries[libraryTab];
  const setQuery = (value: string) => setQueries(previous => ({ ...previous, [libraryTab]: value }));
  const source: HomeSource = libraryTab === "drafts" || libraryTab === "reports" ? "organization" : libraryTab;
  const libraryFilters = filtersBySource[source];
  const setLibraryFilters = (value: LibraryFilters) => setFiltersBySource(previous => ({ ...previous, [source]: value }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [autosave, setAutosave] = useState<{ state: "idle" | "saving" | "saved" | "error" | "conflict"; message?: string }>({ state: "idle" });
  /** Changes only when a draft is loaded, so the text editor is not rebuilt by its own saves. */
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [comment, setComment] = useState("");
  const [commentSubmitted, setCommentSubmitted] = useState(false);
  const [decisionToConfirm, setDecisionToConfirm] = useState<"APPROVE" | "REJECT" | null>(null);
  /** T2.2: null approves the proposed readers as they are; otherwise the narrowed selection. */
  const [approvedReaders, setApprovedReaders] = useState<TargetReaders | null>(null);
  const createRequestKey = useRef<string | null>(null);
  const newBodyBaseline = useRef(newBody);
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  const [withdrawConfirmId, setWithdrawConfirmId] = useState<string | null>(null);
  /** T6.4: the change the author is asking a reviewer to make to a published document. */
  const [changeRequest, setChangeRequest] = useState<PublicationChangeType | null>(null);
  const submitRequestKey = useRef<string | null>(null);
  const decisionRequest = useRef<{ action: "APPROVE" | "REJECT"; readers: string; key: string } | null>(null);
  const openedCreatedDraftId = useRef<string | null>(null);
  const openedCitationId = useRef<string | null>(null);
  const requestedReviewHandled = useRef<string | null>(null);
  const handledRoute = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseFileButton = useRef<HTMLButtonElement>(null);
  const decisionReason = useRef<HTMLTextAreaElement>(null);
  const reviewBodyRef = useRef<HTMLDivElement>(null);
  const [reviewSource, setReviewSource] = useState<{
    key: string; citation: SubmissionReviewPoint["citation"]; focus: PdfReaderFocus;
  } | null>(null);
  const [missingReviewSource, setMissingReviewSource] = useState<PdfReaderFocus | null>(null);
  const pendingNextReview = useRef<string | null>(null);
  const readerReturnId = useRef<string | null>(null);
  const replaceRoute = useRef(false);
  useEffect(() => {
    if (screen !== "library" || !readerReturnId.current) return;
    const id = readerReturnId.current;
    readerReturnId.current = null;
    const opener = [...window.document.querySelectorAll<HTMLButtonElement>("button[data-publication-id]")]
      .find(button => button.dataset.publicationId === id);
    (opener ?? window.document.getElementById("arden-main"))?.focus();
  }, [screen]);

  const [renewing, setRenewing] = useState<PublicationRenewalState | null>(null);
  const incomingRoute = routeRequest?.navigationId !== handledRoute.current ? routeRequest?.location.kind : undefined;
  const homeActive = active && view === "knowledge";
  const openingCreatedDraft = Boolean(createdDraftId && openedCreatedDraftId.current !== createdDraftId);
  const onLibrary = homeActive && screen === "library" && !openingCreatedDraft
    && (!incomingRoute || incomingRoute === "home");
  const homeBrowse = onLibrary && libraryTab !== "drafts" && libraryTab !== "reports";
  const contributionList = onLibrary && libraryTab === "drafts";
  const publicationReviews = active && view === "review-queue" && reviewSection === "publication"
    && incomingRoute !== "maintenance" && incomingRoute !== "maintenance-case";
  const { reviewBoard, contributions, drafts: draftRequest, renewals: renewalRequest, catalog: catalogRequest, options: optionsRequest } =
    useKnowledgeScreenData(platform, organizationId, {
      reviews: publicationReviews,
      contributions: contributionList || (homeActive && screen === "editor"),
      documentOwnership: homeActive && screen === "document",
      contributionList,
      home: homeBrowse,
      metadata: homeActive || (active && view === "review-queue" && (Boolean(review) || reviewSection === "maintenance")),
    });
  const drafts = contributions.data?.drafts ?? [];
  const submissions = contributions.data?.submissions ?? [];
  const reviews = reviewBoard.data?.items ?? [];
  const decidedReviews = reviewBoard.data?.decided ?? [];
  const options = optionsRequest.data;
  const catalog = catalogRequest.data ?? null;
  const catalogError = catalogRequest.error ? "Catalog is unavailable. You can still browse documents." : "";
  const renewals = renewalRequest.data ?? emptyRenewals;
  const refreshReviews = reviewBoard.refresh;
  const refreshHome = useCallback(async () => {
    await Promise.all([home.refresh(), catalogRequest.refresh()]);
  }, [home.refresh, catalogRequest.refresh]);
  const refreshContributions = async () => {
    await contributions.refresh();
    void renewalRequest.refresh();
  };
  useEffect(() => { if (homeBrowse) void home.refresh(); }, [homeBrowse, home.refresh]);
  useEffect(() => {
    if (publicationReviews && reviewBoard.data) onAssignedReviewCount?.(reviewBoard.data.items.length);
    if (publicationReviews && reviewBoard.error) onAssignedReviewCount?.(0);
  }, [publicationReviews, reviewBoard.data, reviewBoard.error, onAssignedReviewCount]);
  useEffect(() => {
    if (managingCatalog && !catalogRequest.loading && !catalog?.canManage) setManagingCatalog(false);
  }, [managingCatalog, catalogRequest.loading, catalog?.canManage]);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsError("");
    try { setReports(await listMaintenanceCases(platform, organizationId, "mine")); }
    catch (caught) { setReportsError(errorMessage(caught)); }
    finally { setReportsLoading(false); }
  }, [platform, organizationId]);
  const loadMaintenanceQueue = useCallback(async () => {
    setMaintenanceQueueLoading(true);
    setMaintenanceQueueError("");
    try { setMaintenanceQueue(await listMaintenanceCases(platform, organizationId, "queue")); }
    catch (caught) { setMaintenanceQueueError(errorMessage(caught)); }
    finally { setMaintenanceQueueLoading(false); }
  }, [platform, organizationId]);
  const applyVersionPair = useCallback(async (caseId: string, items: MaintenanceVersion[], index: number, request: number,
    reportedVersionId?: string, toIndex = index + 1) => {
    if (caseLoad.current.request !== request) return;
    const pair = describeVersionPair(items, index, reportedVersionId, toIndex);
    const from = items[index];
    const to = items[toIndex];
    if (!pair || !from || !to) {
      maintenancePairIndex.current = Math.max(0, index);
      maintenancePairTo.current = Math.max(0, index);
      setVersionPair(null);
      setMaintenanceComparison(null);
      return;
    }
    maintenancePairIndex.current = index;
    maintenancePairTo.current = toIndex;
    const comparing = ++comparisonRequest.current;
    originalRequest.current += 1;
    const current = () => caseLoad.current.request === request && comparisonRequest.current === comparing;
    setMaintenanceOriginal(null);
    setMaintenanceComparison(null);
    setVersionPair(pair);
    try {
      const comparison = await compareMaintenanceCase(platform, organizationId, caseId, from.publishedVersionId, to.publishedVersionId);
      if (current()) setMaintenanceComparison(comparison);
    } catch {
      if (current()) setMaintenanceComparison({ unavailable: true });
    }
  }, [platform, organizationId]);
  const moveVersionPair = useCallback((action: "previous" | "next" | "current") => {
    if (!maintenanceCase) return;
    const items = maintenanceVersions.current;
    const request = caseLoad.current.request;
    if (action === "current") {
      // The reported version against the applicable current version, even when they are not adjacent.
      const reportedIndex = items.findIndex((version) => version.publishedVersionId === maintenanceCase.publishedVersionId);
      const currentIndex = items.findIndex((version) => version.current);
      void applyVersionPair(maintenanceCase.caseId, items, reportedIndex, request, maintenanceCase.publishedVersionId, currentIndex);
      return;
    }
    const index = action === "previous" ? maintenancePairIndex.current - 1 : maintenancePairIndex.current + 1;
    void applyVersionPair(maintenanceCase.caseId, items, index, request, maintenanceCase.publishedVersionId);
  }, [maintenanceCase, applyVersionPair]);
  const openExactOriginal = useCallback((versionId: string, label: string) => {
    if (!maintenanceCase) return;
    const request = caseLoad.current.request;
    const opening = ++originalRequest.current;
    const caseId = maintenanceCase.caseId;
    const current = () => caseLoad.current.request === request && originalRequest.current === opening;
    void readMaintenanceOriginal(platform, organizationId, caseId, versionId)
      .then((result: MaintenanceOriginal) => {
        if (!current()) return;
        if (result.unavailable) {
          setMaintenanceOriginal({ unavailable: true, label });
          return;
        }
        if (result.mimeType === "application/pdf" && result.pdfBase64) {
          setMaintenanceOriginal({ unavailable: false, label, mimeType: "application/pdf", pdfBase64: result.pdfBase64 });
          return;
        }
        setMaintenanceOriginal({ unavailable: false, label, text: result.text ?? "" });
      })
      .catch(() => { if (current()) setMaintenanceOriginal({ unavailable: true, label }); });
  }, [maintenanceCase, organizationId, platform]);
  const openOriginal = (which: "earlier" | "later") => {
    const version = maintenanceVersions.current[which === "later" ? maintenancePairTo.current : maintenancePairIndex.current];
    if (version) openExactOriginal(version.publishedVersionId, `Version ${version.versionNo}`);
  };
  const openReported = () => {
    const pinned = maintenanceCase?.publishedVersionId;
    if (!pinned) return;
    const version = maintenanceVersions.current.find((item) => item.publishedVersionId === pinned);
    openExactOriginal(pinned, version ? `Version ${version.versionNo}` : "Reported version");
  };
  const openCitation = (versionId: string) => {
    const version = maintenanceVersions.current.find((item) => item.publishedVersionId === versionId);
    openExactOriginal(versionId, version ? `Version ${version.versionNo}` : "Cited version");
  };
  /** Reads a queued or running analysis until it settles; a newer start, another case or leaving stops it. */
  const followAnalysis = useCallback(async (caseId: string, request: number, waitFirst = false) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (waitFirst || attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (analysisEpoch.current !== request) return;
      }
      const next = await readMaintenanceAnalysis(platform, organizationId, caseId);
      if (analysisEpoch.current !== request) return;
      setAnalysisRun(next);
      if (next?.state !== "queued" && next?.state !== "running") return;
    }
  }, [platform, organizationId]);
  const clearMaintenanceCaseView = useCallback(() => {
    historyEpoch.current += 1;
    const request = startCaseLoad(caseLoad.current);
    analysisEpoch.current += 1;
    originalRequest.current += 1;
    setMaintenanceCase(null);
    setMaintenanceHistory(null);
    setRelatedCases([]);
    setAnalysisRun(null);
    setMaintenanceComparison(null);
    setMaintenanceOriginal(null);
    setVersionPair(null);
    maintenanceVersions.current = [];
    setReviewerChoices([]);
    return request;
  }, []);
  const openMaintenanceCase = useCallback(async (caseId: string, surface: "reviews" | "reports") => {
    requestedCaseId.current = caseId;
    setCaseSurface(surface);
    const request = clearMaintenanceCaseView();
    const analysisRequest = analysisEpoch.current;
    setMaintenanceLoading(true);
    setMaintenanceError("");
    setMaintenanceActionError("");
    claimKey.current = null;
    decisionKey.current = null;
    publicationKey.current = null;
    reassignKey.current = null;
    messageRequest.current = null;
    publicationLinkKey.current = null;
    publicationRequestKey.current = null;
    linkKey.current = null;
    try {
      const [item, history] = await Promise.all([
        getMaintenanceCase(platform, organizationId, caseId),
        listMaintenanceHistory(platform, organizationId, caseId),
      ]);
      const loaded = caseLoadVisible(caseLoad.current, request, item, history);
      if (!loaded) return;
      setMaintenanceCase(loaded.item);
      setMaintenanceHistory(loaded.history);
      if (loaded.item.kind === "minimal") return;
      if (loaded.item.kind === "queue" || loaded.item.kind === "assigned") {
        try {
          const links = await listMaintenanceLinks(platform, organizationId, loaded.item.caseId);
          if (caseLoad.current.request !== request) return;
          setRelatedCases(links.items);
        } catch {
          if (caseLoad.current.request !== request) return;
          setRelatedCases([]);
        }
        if (loaded.item.kind === "assigned") {
          try {
            const run = await readMaintenanceAnalysis(platform, organizationId, loaded.item.caseId);
            if (caseLoad.current.request !== request) return;
            setAnalysisRun(run);
            if (run?.state === "queued" || run?.state === "running") {
              void followAnalysis(loaded.item.caseId, analysisRequest, true).catch(() => undefined);
            }
          } catch {
            if (caseLoad.current.request !== request) return;
            setAnalysisRun(null);
          }
        }
        try {
          const versions = await listMaintenanceVersions(platform, organizationId, loaded.item.caseId);
          if (caseLoad.current.request !== request) return;
          maintenanceVersions.current = versions.items;
          const reported = versions.items.findIndex((version) => version.publishedVersionId === loaded.item.publishedVersionId);
          const start = reported >= 0 && reported < versions.items.length - 1 ? reported : Math.max(0, reported - 1);
          await applyVersionPair(loaded.item.caseId, versions.items, start, request, loaded.item.publishedVersionId);
        } catch {
          if (caseLoad.current.request !== request) return;
          setVersionPair(null);
          setMaintenanceComparison({ unavailable: true });
        }
      }
      if (caseLoad.current.request !== request) return;
      if (!loaded.item.canReassign) setReviewerChoices([]);
      else {
        try {
          const choices = await listEligibleReviewers(platform, organizationId, loaded.item.caseId);
          if (caseLoad.current.request !== request) return;
          setReviewerChoices(choices);
        } catch {
          if (caseLoad.current.request !== request) return;
          setReviewerChoices([]);
        }
      }
    } catch (caught) {
      if (caseLoad.current.request === request) setMaintenanceError(errorMessage(caught));
    } finally { if (caseLoad.current.request === request) setMaintenanceLoading(false); }
  }, [platform, organizationId, applyVersionPair, followAnalysis, clearMaintenanceCaseView]);
  /** Applies a write's result only while its own case is still open; `request` is captured when the write starts. */
  const refreshMaintenance = useCallback(async (next: MaintenanceCase, request: number) => {
    if (caseLoad.current.request !== request || next.caseId !== requestedCaseId.current) return;
    const history = await listMaintenanceHistory(platform, organizationId, next.caseId);
    const loaded = caseLoadVisible(caseLoad.current, request, next, history);
    if (!loaded) return;
    historyEpoch.current += 1;
    setMaintenanceCase(loaded.item);
    setMaintenanceHistory(loaded.history);
  }, [platform, organizationId]);
  /**
   * After a failed action, shows the case as it is now without unmounting it, so typed notes survive. When the
   * caller's access changed, for example a removed reviewer grant, the case reopens so no loaded source stays.
   */
  const reloadMaintenanceInPlace = async (request: number, message: string) => {
    setMaintenanceActionError(message);
    const caseId = requestedCaseId.current;
    const previous = maintenanceCase;
    if (!caseId || caseLoad.current.request !== request) return;
    try {
      const [item, history] = await Promise.all([
        getMaintenanceCase(platform, organizationId, caseId),
        listMaintenanceHistory(platform, organizationId, caseId),
      ]);
      const loaded = caseLoadVisible(caseLoad.current, request, item, history);
      if (!loaded) return;
      if (!previous || previous.kind !== loaded.item.kind
        || Boolean(previous.needsReassignment) !== Boolean(loaded.item.needsReassignment)) {
        await openMaintenanceCase(caseId, caseSurface);
        if (requestedCaseId.current === caseId) setMaintenanceActionError(message);
        return;
      }
      historyEpoch.current += 1;
      setMaintenanceCase(loaded.item);
      setMaintenanceHistory(loaded.history);
    } catch (caught) {
      if (caseLoad.current.request !== request) return;
      if (caught instanceof ApiError && [401, 403, 404].includes(caught.status)) {
        clearMaintenanceCaseView();
        setMaintenanceLoading(false);
        setMaintenanceActionError("");
        setMaintenanceError(errorMessage(caught));
      }
      // A temporary reload failure keeps the current view and inline error.
    }
  };
  const leaveMaintenanceCase = () => {
    clearMaintenanceCaseView();
    requestedCaseId.current = null;
    setMaintenanceError(""); setMaintenanceActionError(""); setMaintenanceLoading(false);
  };
  const retryMaintenanceCase = (fallback: () => Promise<void>) => {
    if (requestedCaseId.current) void openMaintenanceCase(requestedCaseId.current, caseSurface);
    else void fallback();
  };
  /** One case write: stale results and errors never reach a different case opened meanwhile. */
  const runCaseWrite = (write: () => Promise<MaintenanceCase>, after?: (next: MaintenanceCase, request: number) => Promise<void>) => {
    const request = caseLoad.current.request;
    setBusy(true);
    setMaintenanceActionError("");
    void write()
      .then(async (next) => { await refreshMaintenance(next, request); await after?.(next, request); })
      .catch((caught) => {
        if (caseLoad.current.request === request) void reloadMaintenanceInPlace(request, caseActionError(caught));
      })
      .finally(() => setBusy(false));
  };
  const sendMaintenanceMessage = useCallback(async (text: string) => {
    if (!maintenanceCase?.revision) return;
    const { caseId, revision } = maintenanceCase;
    const request = caseLoad.current.request;
    if (messageRequest.current?.text !== text || messageRequest.current.caseId !== caseId) {
      messageRequest.current = { caseId, text, revision, key: crypto.randomUUID() };
    }
    const command = messageRequest.current;
    setBusy(true);
    setMaintenanceActionError("");
    try {
      const next = await postMaintenanceMessage(platform, organizationId, caseId, {
        expectedRevision: command.revision, message: text,
      }, command.key);
      if (caseLoad.current.request !== request) return;
      await refreshMaintenance(next, request);
      if (messageRequest.current === command) messageRequest.current = null;
    } catch (caught) {
      // Only a definite stale rejection lets us rebase without risking a duplicate message.
      if (messageRequest.current === command && caught instanceof ApiError && caught.code === "MAINTENANCE_STALE") {
        messageRequest.current = null;
      }
      if (caseLoad.current.request === request) void reloadMaintenanceInPlace(request, caseActionError(caught));
      throw caught;
    } finally { setBusy(false); }
  }, [maintenanceCase, platform, organizationId, refreshMaintenance, reloadMaintenanceInPlace]);
  useEffect(() => { setReportOpen(false); setMaintenanceCase(null); setMaintenanceHistory(null); setRelatedCases([]); setMaintenanceComparison(null); setVersionPair(null); setReviewerChoices([]); }, [organizationId]);
  useEffect(() => { if (onLibrary && libraryTab === "reports") void loadReports(); }, [onLibrary, libraryTab, loadReports]);
  useEffect(() => {
    if (active && view === "review-queue" && reviewSection === "maintenance" && (!maintenanceCase || caseSurface !== "reviews")) void loadMaintenanceQueue();
  }, [active, view, reviewSection, maintenanceCase, caseSurface, loadMaintenanceQueue]);

  const lastFocusRefresh = useRef(0);
  useEffect(() => {
    if (!homeBrowse && !publicationReviews && !contributionList) return;
    lastFocusRefresh.current = Date.now();
    const onFocus = () => {
      if (Date.now() - lastFocusRefresh.current < focusReloadIntervalMs) return;
      lastFocusRefresh.current = Date.now();
      if (homeBrowse) void refreshHome();
      if (publicationReviews) void refreshReviews();
      if (contributionList) { void contributions.refresh(); void renewalRequest.refresh(); }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [homeBrowse, publicationReviews, contributionList, refreshHome, refreshReviews, contributions.refresh, renewalRequest.refresh]);

  const historyDraftId = screen === "editor" ? draft?.id ?? null
    : screen === "library" && libraryTab === "drafts" ? selectedContributionId : null;
  const historyContext = useRef({ active, organizationId, historyDraftId });
  historyContext.current = { active, organizationId, historyDraftId };
  useEffect(() => {
    viewedVersionRequest.current += 1;
    setViewedVersion(null);
  }, [active, historyDraftId, organizationId]);

  useEffect(() => {
    if (!active || !createdDraftId || openedCreatedDraftId.current === createdDraftId) return;
    openedCreatedDraftId.current = createdDraftId;
    let present = true;
    void loadKnowledgeDraft(platform, organizationId, createdDraftId)
      .then((loaded) => {
        if (!present) return;
        setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
        setDraft(loaded); setEditor(valuesFromDraft(loaded)); setScreen("editor");
        setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
        setMessage("Draft created");
      })
      .catch((cause) => { if (present) setError(errorMessage(cause)); });
    return () => { present = false; };
  }, [active, createdDraftId, organizationId, platform]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setMessage("");
    try { await action(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };

  const openDraft = (id: string) => run(async () => {
    const loaded = await loadKnowledgeDraft(platform, organizationId, id);
    setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
    submitRequestKey.current = null;
    setDraft(loaded); setEditor(valuesFromDraft(loaded)); setScreen("editor");
    setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
  });
  const openHistoryVersion = (draftId: string, versionId: string, label: string) => {
    const request = ++viewedVersionRequest.current;
    const requestedOrganizationId = organizationId;
    void loadKnowledgeDraftVersion(platform, requestedOrganizationId, draftId, versionId)
      .then((loaded) => {
        const current = historyContext.current;
        if (request === viewedVersionRequest.current && current.active
          && current.organizationId === requestedOrganizationId && current.historyDraftId === draftId) {
          setViewedVersion({ ...loaded, label });
        }
      })
      .catch((cause) => {
        const current = historyContext.current;
        if (request === viewedVersionRequest.current && current.active
          && current.organizationId === requestedOrganizationId && current.historyDraftId === draftId) {
          setError(errorMessage(cause));
        }
      });
  };

  const createDraft = () => void run(async () => {
    if (!newTitle.trim()) { setNewTitleError("Enter a title."); window.document.getElementById("knowledge-new-title")?.focus(); return; }
    const pdfError = createMode === "pdf" ? validatePdfFile(newFile) : "";
    if (pdfError) { setNewFileError(pdfError); chooseFileButton.current?.focus(); return; }
    const key = createRequestKey.current ?? crypto.randomUUID();
    createRequestKey.current = key;
    const created = createMode === "pdf" && newFile
      ? await createPdfKnowledgeDraft(platform, organizationId,
        { title: newTitle.trim(), file: newFile }, key)
      : await createNewKnowledgeDraft(platform, organizationId,
        { title: newTitle.trim(), body: newBody }, key);
    createRequestKey.current = null;
    replaceRoute.current = true;
    setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
    setDraft(created); setEditor(valuesFromDraft(created)); setScreen("editor");
    setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
    setNewTitle(""); setNewBody(serializeSemanticDocument(
      plainTextToSemanticDocument("", () => crypto.randomUUID()),
    )); setNewFile(null); setNewFileError(""); setNewTitleError("");
    setMessage("Draft created");
  });

  // Decision 0040: the editor saves itself and Submit is the author's only action. A save overwrites the
  // draft's open version, so frequent saves add no versions; a save never resets what was typed meanwhile.
  const latestDraft = useRef(draft); latestDraft.current = draft;
  const latestEditor = useRef(editor); latestEditor.current = editor;
  const latestPdf = useRef(replacementPdf); latestPdf.current = replacementPdf;
  const savingDraft = useRef<Promise<KnowledgeDraftRecord | null> | null>(null);
  /** What the server last accepted for a draft revision, so normalised server values never look unsaved. */
  const savedValues = useRef<{ key: string; json: string } | null>(null);
  /** The values and file whose save failed: autosave waits for a new change (or Retry) instead of repeating it. */
  const failedValues = useRef<{ values: unknown; pdf: File | null } | null>(null);
  const persistDraft = (force = false): Promise<KnowledgeDraftRecord | null> => {
    if (savingDraft.current) return savingDraft.current.then(saved => saved ? persistDraft() : null);
    const current = latestDraft.current;
    const values = latestEditor.current;
    const pdf = latestPdf.current;
    if (!current || !values) return Promise.resolve(null);
    if (!values.title.trim()) {
      failedValues.current = { values, pdf };
      setAutosave({ state: "error" });
      return Promise.resolve(null);
    }
    const sent = withVersion(values);
    const sentJson = JSON.stringify(sent);
    if (!force && !pdf && savedValues.current?.key === `${current.id}:${current.currentVersion.version}`
      && savedValues.current.json === sentJson) return Promise.resolve(current);
    // With a derived owner the client sends no department; the server applies the author's primary department.
    const outgoing = options?.primaryDepartmentId !== undefined ? { ...sent, responsibleDepartmentId: null } : sent;
    const { body, targetReaders, ...metadata } = outgoing;
    const patch = { ...metadata, ...(targetReaders ? { targetReaders } : {}),
      ...(current.currentVersion.mimeType === "application/pdf" ? {} : { body }) };
    setAutosave({ state: "saving" });
    const request = (pdf
      ? replaceKnowledgePdf(platform, organizationId, current.id, current.currentVersion.version, pdf, patch)
      : saveKnowledgeDraft(platform, organizationId, current.id, current.currentVersion.version, patch))
      .then((saved) => {
        submitRequestKey.current = null;
        savedValues.current = { key: `${saved.id}:${saved.currentVersion.version}`, json: sentJson };
        latestDraft.current = saved;
        setDraft(saved);
        if (latestPdf.current === pdf) {
          latestPdf.current = null;
          setReplacementPdf(null);
        }
        setAutosave({ state: "saved" });
        void refreshContributions();
        return saved;
      }, (cause: unknown) => {
        failedValues.current = { values, pdf };
        setAutosave(cause instanceof ApiError && cause.status === 412
          ? { state: "conflict", message: "This draft changed in another window." }
          : { state: "error" });
        return null;
      })
      .finally(() => { savingDraft.current = null; });
    savingDraft.current = request;
    return request;
  };

  const submitDraft = () => {
    if (!draft || !editor) return;
    setSubmitError(null);
    setSubmitAttempted(true);
    if (!ownerDepartmentId || invalidMetadata || dateError || titleError || typeError || versionError || changeNoteError || readerError || !hasContent || replacementError) {
      requestAnimationFrame(() => {
        const invalid = draftWorkspace.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-draft-invalid]');
        (invalid?.querySelector<HTMLElement>('[contenteditable="true"]') ?? invalid)?.focus();
      });
      return;
    }
    void run(async () => {
      let current = draft;
      if (dirty || detailsOutOfSync || savingDraft.current) {
        const saved = await persistDraft(detailsOutOfSync);
        if (!saved) return;
        current = saved;
      }
      const key = submitRequestKey.current ?? crypto.randomUUID();
      submitRequestKey.current = key;
      try {
        const submission = await submitKnowledgeDraft(platform, organizationId, current.id, current.currentVersion.version, key);
        submitRequestKey.current = null;
        setSubmitAttempted(false);
        setDraft({ ...current, hasPendingSubmission: true });
        setMessage(statusLabel(submission.status));
        await refreshContributions();
      } catch (cause) {
        if (cause instanceof ApiError && (cause.code === "SUBMISSION_CONFLICT" || cause.status === 412)) {
          setAutosave({ state: "conflict", message: "This draft changed in another window." });
        } else if (cause instanceof ApiError && cause.code === "DRAFT_NOT_READY") {
          setSubmitError({ message: "Check the document details and try again.", recovery: "edit" });
        } else if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403 || cause.status === 404)) {
          setSubmitError({ message: cause.status === 401 ? "Sign in again to continue." : "This draft is unavailable.", recovery: "blocked" });
        } else {
          setSubmitError({ message: "Couldn’t submit this draft.", recovery: "retry" });
        }
      }
    });
  };

  const withdrawSubmission = (submissionId: string) => void run(async () => {
    const withdrawn = await withdrawKnowledgeSubmission(platform, organizationId, submissionId);
    setWithdrawConfirmId(null);
    setMessage(`Request ${statusLabel(withdrawn.status).toLowerCase()}`);
    await refreshContributions();
  });

  const retryPublication = (submissionId: string) => void run(async () => {
    await retryKnowledgePublication(platform, organizationId, submissionId);
    setMessage("Publication restarted");
    await refreshContributions();
  });

  const openReview = (id: string) => guardDiscard(Boolean(comment.trim()), () => { void run(async () => {
    const loaded = await loadKnowledgeReview(platform, organizationId, id);
    setReview(loaded); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
  }); });

  useEffect(() => {
    if (!requestedReviewId) { requestedReviewHandled.current = null; return; }
    if (!active || view !== "review-queue" || requestedReviewHandled.current === requestedReviewId) return;
    requestedReviewHandled.current = requestedReviewId;
    onReviewTargetHandled?.();
    openReview(requestedReviewId);
  }, [active, view, requestedReviewId, onReviewTargetHandled]);

  useEffect(() => {
    if (!requestedContributionId || !active || view !== "knowledge") return;
    onContributionTargetHandled?.();
    setScreen("library"); setLibraryTab("drafts"); setSelectedContributionId(requestedContributionId);
  }, [active, view, requestedContributionId, onContributionTargetHandled]);

  const requireDecisionReason = () => {
    setCommentSubmitted(true);
    if (comment.trim()) return true;
    decisionReason.current?.focus();
    return false;
  };
  const decide = (action: "APPROVE" | "REJECT") => void run(async () => {
    if (!review) return;
    const readers = action === "APPROVE" ? approvedReaders : null;
    const signature = readers ? JSON.stringify(readers) : "";
    // A retry reuses the key only for the same decision; changed readers are a different request.
    const existing = decisionRequest.current;
    const key = existing?.action === action && existing.readers === signature ? existing.key : crypto.randomUUID();
    decisionRequest.current = { action, readers: signature, key };
    const result = await decideKnowledgeReview(platform, organizationId, review, action, comment.trim() || null, key,
      readers ?? undefined);
    replaceRoute.current = true;
    decisionRequest.current = null; setReview(null); setDecisionToConfirm(null);
    await refreshReviews();
    setMessage(result.status === "APPROVED"
      ? reviewRequestPresentation(result.requestType ?? review.requestType).success
      : "Submission rejected");
  });

  // A newly opened submission starts at the top of its document, and a pending confirmation never carries over to it.
  useEffect(() => { setReviewContentTab("document"); reviewBodyRef.current?.scrollTo?.({ top: 0 }); setDecisionToConfirm(null); setApprovedReaders(null); }, [review?.id]);
  // After a decision clears the submission and the queue refreshes, open its neighbour if it is still listed.
  useEffect(() => {
    if (busy) return;
    const next = pendingNextReview.current;
    if (review) { pendingNextReview.current = null; return; }
    if (!next) return;
    pendingNextReview.current = null;
    if (!reviews.some((item) => item.submissionId === next)) return;
    // Loaded directly rather than through run(), which would clear the decision's status-island message.
    let present = true;
    void loadKnowledgeReview(platform, organizationId, next).then((loaded) => {
      if (!present) return;
      replaceRoute.current = true;
      setReview(loaded); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
    }).catch((cause: unknown) => { if (present) setError(errorMessage(cause)); });
    return () => { present = false; };
  }, [busy, review, reviews, platform, organizationId]);

  useEffect(() => {
    setReaderVersions([]); setReaderVersionsError(false);
    if (!document || screen !== "document") return;
    let present = true;
    void listPublishedVersions(platform, organizationId, document.draftId).then(result => {
      if (present) setReaderVersions(result.items);
    }, () => { if (present) setReaderVersionsError(true); });
    return () => { present = false; };
  }, [platform, organizationId, document?.id, screen, readerVersionsAttempt]);

  const publicationRequest = useRef(0);
  useEffect(() => () => { publicationRequest.current += 1; }, [screen, active, organizationId, view]);
  const openPublished = (id: string) => {
    const request = ++publicationRequest.current;
    return run(async () => {
    try {
      const loaded = await loadPublishedKnowledge(platform, organizationId, id);
      if (request !== publicationRequest.current) return;
      setOpenedCitation(null); setDocument(loaded); setScreen("document");
    } catch (cause) {
      if (request !== publicationRequest.current) return;
      // 410: the document expired (decision 0032); the server message names the date and owner department.
      if (cause instanceof ApiError && [401, 403, 404, 410].includes(cause.status)) { home.forget(id); void home.refresh(); }
      throw cause;
    }
    });
  };

  useEffect(() => {
    if (!active || view !== "knowledge" || !citationTarget || openedCitationId.current === citationTarget.navigationId) return;
    publicationRequest.current += 1;
    openedCitationId.current = citationTarget.navigationId;
    let present = true;
    let loading = false;
    const open = () => {
      if (!present) return;
      loading = true;
      setBusy(true); setError("");
      void loadPublishedKnowledge(platform, organizationId, citationTarget.versionId)
        .then((loaded) => {
          if (!present) return;
          if (loaded.id !== citationTarget.versionId) throw new Error("citation-version-mismatch");
          setLibraryTab(loaded.isAuthor === true ? "drafts" : loaded.targetReaders?.mode === "ORGANIZATION" ? "organization"
            : loaded.targetReaders == null ? "other" : "shared");
          setOrganizationView("all");
          setOpenedCitation("documentId" in citationTarget ? citationTarget : null);
          setDocument(loaded); setScreen("document");
        })
        .catch((cause: unknown) => {
          if (!present) return;
          setOpenedCitation(null);
          setError(cause instanceof ApiError && cause.status === 410 ? cause.message : "Source unavailable.");
        })
        .finally(() => { loading = false; if (present) setBusy(false); });
    };
    if ("kind" in citationTarget && unsaved) setDiscardAction(() => open);
    else open();
    return () => {
      present = false;
      if (loading) { openedCitationId.current = null; setBusy(false); }
    };
  }, [active, citationTarget, organizationId, platform, view]);

  const latestByDraft = new Map<string, KnowledgeSubmission>();
  for (const submission of submissions) {
    const previous = latestByDraft.get(submission.draftId);
    if (!previous || Date.parse(submission.submittedAt) > Date.parse(previous.submittedAt)) latestByDraft.set(submission.draftId, submission);
  }
  // Versions step by 0.1 from 1.0, or from 0.1 above the highest published label of this document.
  const publishedOfDraft = draft ? submissions.filter(item => item.draftId === draft.id
    && ["PREPARING", "ACTIVE", "SUPERSEDED", "WITHDRAWN"].includes(item.publicationState)) : [];
  const publishedLabels = publishedOfDraft.map(item => item.management?.version);
  const versionFloor = minimumVersion(publishedLabels);
  const publishedVersion = publishedOfDraft.find(item => item.publicationState === "ACTIVE")?.management?.version ?? null;
  // Decision 0014: a server that reports the member's primary department derives the responsible department itself.
  const { derived: ownerDerived, departmentId: ownerDepartmentId } = ownerDepartment(options?.primaryDepartmentId, editor?.responsibleDepartmentId ?? null);
  // Department readers are always the author's department (maintainer rule, 28 November 2026).
  const withVersion = (values: EditorValues): EditorValues => ({ ...values,
    management: { ...values.management, version: effectiveVersion(values.management.version, versionFloor) },
    targetReaders: values.targetReaders?.mode === "DEPARTMENT" && ownerDepartmentId
      ? { ...values.targetReaders, departmentId: ownerDepartmentId } : values.targetReaders });
  const savedJson = draft ? (savedValues.current?.key === `${draft.id}:${draft.currentVersion.version}`
    ? savedValues.current.json : JSON.stringify(withVersion(valuesFromDraft(draft)))) : "";
  const dirty = Boolean(replacementPdf || (draft && editor && JSON.stringify(withVersion(editor)) !== savedJson));
  const savedVersion = draft?.management?.version ?? "";
  // A stale saved label (or a missing one on an otherwise saved draft) must be saved before submitting.
  const versionOutOfSync = Boolean(draft && savedVersion !== effectiveVersion(savedVersion, versionFloor)
    && (savedVersion.trim() || (draft.management?.type && draft.targetReaders)));
  const readersOutOfSync = Boolean(draft?.targetReaders?.mode === "DEPARTMENT" && ownerDepartmentId
    && draft.targetReaders.departmentId !== ownerDepartmentId);
  const creationDirty = Boolean(newTitle || newFile || newBody !== newBodyBaseline.current);
  const unsaved = (screen === "create" && creationDirty) || (screen === "editor" && dirty) || Boolean(review && comment.trim());
  useEffect(() => { onDirtyChange?.(unsaved); }, [unsaved, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const guardDiscard = (changed: boolean, action: () => void) => {
    if (busy) return;
    if (changed) setDiscardAction(() => action); else action();
  };
  const resetCreation = () => {
    const body = serializeSemanticDocument(plainTextToSemanticDocument("", () => crypto.randomUUID()));
    newBodyBaseline.current = body; setNewBody(body); setNewTitle(""); setNewFile(null);
    setNewFileError(""); setNewTitleError(""); setDragActive(false); createRequestKey.current = null;
  };
  const cancelCreation = () => guardDiscard(creationDirty, () => { resetCreation(); setError(""); setScreen("library"); });
  const leaveEditor = () => {
    if (draft) setEditor(valuesFromDraft(draft));
    setReplacementPdf(null); setAutosave({ state: "idle" });
    setError(""); setLibraryTab("drafts"); setScreen("library"); void refreshContributions();
  };
  const cancelEditing = () => {
    if (busy) return;
    if (!dirty && !savingDraft.current) { leaveEditor(); return; }
    void run(async () => {
      const saved = await persistDraft();
      if (saved) leaveEditor();
      else setDiscardAction(() => leaveEditor);
    });
  };
  const latest = draft ? latestByDraft.get(draft.id) : undefined;
  const currentDraftStatus = draft ? draftStatus({ hasPendingSubmission: draft.hasPendingSubmission,
    responsibleDepartmentId: draft.responsibleDepartmentId,
    targetReaders: draft.targetReaders, versionId: draft.currentVersion.id }, latest) : null;
  const snapshotAlreadySubmitted = Boolean(latest && draft && latest.snapshotVersionId === draft.currentVersion.id);
  // A draft saved before decision 0014 (or before the author changed department) must be saved once to adopt it.
  const ownerOutOfSync = Boolean(ownerDerived && ownerDepartmentId && draft && draft.responsibleDepartmentId !== ownerDepartmentId);
  const detailsOutOfSync = ownerOutOfSync || versionOutOfSync || readersOutOfSync;
  const submittedValues = editor ? withVersion(editor) : null;
  const invalidMetadata = Boolean(submittedValues && !validKnowledgeMetadata(submittedValues.management));
  const dateError = submittedValues ? expirationDateError(submittedValues.management, todayIso()) : null;
  const typeError = editor && !editor.management.type ? "Choose a type." : "";
  const changeNoteError = draft?.hasPublishedVersion && !editor?.management.changeNote.trim() ? "Add a change note." : "";
  const titleError = editor && !editor.title.trim() ? "Enter a title." : "";
  const versionError = submittedValues && !submittableVersion(submittedValues.management.version,
    publishedLabels)
    ? "Choose a newer version." : "";
  const readers = submittedValues?.targetReaders ?? null;
  const readerError = targetReadersComplete(readers) ? ""
    : readers?.mode === "SELECTED_MEMBERS"
      ? (readers.memberIds.length > 100 ? "Select up to 100 members." : "Select at least 2 members.")
      : "Choose who can read this document.";
  const parsedEditor = editor ? parseSemanticDocument(editor.body) : null;
  const hasContent = Boolean(draft?.currentVersion.mimeType === "application/pdf" || (parsedEditor?.ok ? semanticDocumentHasText(parsedEditor.document) : editor?.body.trim()));
  const saveFailed = autosave.state === "error" && failedValues.current?.values === editor
    && failedValues.current.pdf === replacementPdf;
  const showTitleError = Boolean(titleError && (submitAttempted || saveFailed));
  const showBodyError = submitAttempted && !hasContent;
  const departmentName = (id: string | null) => options?.departments.find((item) => item.id === id)?.name ?? "Unassigned";
  const publicationDepartmentName = (item: PublishedKnowledge) =>
    item.responsibleDepartmentName?.trim() || departmentName(item.responsibleDepartmentId);
  /** Plain-language readers; member identities are never sent to the reader. */
  const publishedReadersLabel = (item: PublishedKnowledge): string | undefined => {
    const readers = item.targetReaders;
    if (!readers) return undefined;
    if (readers.mode === "ORGANIZATION") return "Whole organization";
    if (readers.mode === "SELECTED_MEMBERS") return "Selected members";
    const name = readers.departmentId === item.responsibleDepartmentId ? publicationDepartmentName(item)
      : options?.departments.find((entry) => entry.id === readers.departmentId)?.name;
    return name ? `${name} department` : "One department";
  };
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredDrafts = drafts.filter((item) => item.title.toLocaleLowerCase().includes(normalizedQuery));
  const autosaveLabel = !draft || draft.hasPendingSubmission ? ""
    : saveFailed ? (titleError ? "" : "Couldn’t save changes.")
      : autosave.state === "conflict" ? autosave.message ?? ""
        : autosave.state === "saving" || dirty || detailsOutOfSync ? "Saving…"
          : autosave.state === "saved" ? "All changes saved" : "";
  // Save shortly after the author stops typing. A failed save waits for the next change or Retry.
  useEffect(() => {
    if (!active || screen !== "editor" || !draft || !editor || draft.hasPendingSubmission || busy) return;
    if (!(dirty || detailsOutOfSync) || autosave.state === "conflict" || autosave.state === "saving") return;
    // A new title, field or chosen PDF is a new change, so it is saved even after a failed attempt.
    if (saveFailed) return;
    // Typing waits for a pause; choosing a replacement PDF is a single deliberate action and saves at once.
    const timer = window.setTimeout(() => { void persistDraft(detailsOutOfSync); }, replacementPdf ? 0 : 1200);
    return () => window.clearTimeout(timer);
    // persistDraft reads the latest values through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, screen, draft, editor, replacementPdf, dirty, detailsOutOfSync, busy, autosave.state, saveFailed]);
  const chooseFile = (file: File | null) => { setNewFile(file); setNewFileError(file ? validatePdfFile(file) : ""); createRequestKey.current = null; };

  const selectedContribution = drafts.find((item) => item.id === selectedContributionId) ?? null;
  const selectedContributionLatest = selectedContribution ? latestByDraft.get(selectedContribution.id) : undefined;
  // T6.4: only a document with a current publication and no open request can ask for a reader change or withdrawal.
  const selectedContributionPublished = Boolean(selectedContribution && submissions.some(item => item.draftId === selectedContribution.id
    && item.status === "APPROVED" && item.publicationState === "ACTIVE"));
  const canRequestPublicationChange = selectedContributionPublished && !selectedContribution?.hasPendingSubmission
    && selectedContributionLatest?.status !== "PENDING_REVIEW";
  const pendingChangeRequest = selectedContributionLatest?.status === "PENDING_REVIEW"
    && selectedContributionLatest.requestType && selectedContributionLatest.requestType !== "CONTENT"
    ? selectedContributionLatest.requestType : null;
  const activeReview = review ? reviews.find((item) => item.submissionId === review.id) : undefined;
  const reviewIndex = review ? reviews.findIndex((item) => item.submissionId === review.id) : -1;
  const noteRequired = commentSubmitted && !comment.trim();
  /** Decides, then opens the neighbouring submission once the queue has refreshed. */
  const decideAndAdvance = (action: "APPROVE" | "REJECT") => {
    const neighbour = reviews[reviewIndex + 1] ?? reviews[reviewIndex - 1];
    pendingNextReview.current = neighbour?.submissionId ?? null;
    decide(action);
  };
  const openCreate = (mode: "text" | "pdf") => { resetCreation(); setCreateMode(mode); setScreen("create"); };
  const readerPdfUrl = usePdfObjectUrl(screen === "document" && !document?.earlier && document?.mimeType === "application/pdf" ? document.pdfBase64 : null);
  const reviewPdfUrl = usePdfObjectUrl(view === "review-queue" && review?.mimeType === "application/pdf" ? review.pdfBase64 : null);
  const reviewKey = review && view === "review-queue" ? `${organizationId}:${review.id}:${review.snapshotVersionId}` : null;
  const activeReviewSource = reviewSource?.key === reviewKey ? reviewSource : null;
  const reviewTextFocus = review?.mimeType === "text/plain" ? activeReviewSource?.focus : null;
  useEffect(() => {
    setReviewSource(null);
    setMissingReviewSource(null);
  }, [reviewKey]);
  useEffect(() => {
    const body = reviewBodyRef.current;
    if (!reviewTextFocus || !body) return;
    const highlightName = "arden-review-source";
    let fallback: HTMLElement | null = null;
    const reveal = () => {
      const content = body.querySelector<HTMLElement>(".arden-blocknote-document");
      if (!content?.textContent?.trim()) return false;
      const ranges = quoteRanges(content, reviewTextFocus.excerpt);
      const anchor = ranges[0]?.startContainer.parentElement;
      if (!anchor) { setMissingReviewSource(reviewTextFocus); return true; }
      if (!paintHighlight(highlightName, ranges)) {
        fallback = anchor;
        fallback.classList.add("is-review-source");
      }
      anchor.scrollIntoView?.({ block: "center", behavior: "instant" });
      return true;
    };
    const clear = () => { clearHighlight(highlightName); fallback?.classList.remove("is-review-source"); };
    if (reveal()) return clear;
    const timeout = window.setTimeout(() => {
      observer.disconnect();
      setMissingReviewSource(reviewTextFocus);
    }, 5_000);
    const observer = new MutationObserver(() => {
      if (reveal()) { observer.disconnect(); window.clearTimeout(timeout); }
    });
    observer.observe(body, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); window.clearTimeout(timeout); clear(); };
  }, [reviewTextFocus]);
  const openReviewSource = (citation: SubmissionReviewPoint["citation"], additionalExcerpts: readonly string[]) => {
    if (!reviewKey) return;
    setReviewSource({ key: reviewKey, citation, focus: {
      page: citation.page ?? undefined, excerpt: citation.excerpt, additionalExcerpts, samePage: review?.mimeType === "application/pdf",
    } });
    if (review?.mimeType === "application/pdf") reviewBodyRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  };
  /** REV-03/04 breadcrumb "Reviews": back to the REV-02 list, keeping an unsent note behind the discard guard. */
  const backToAllReviews = () => guardDiscard(Boolean(comment.trim()), () => {
    setReview(null); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
  });
  // Full-page screens have their own address; tabs, filters and dialogs stay in memory.
  const homeLocation: KnowledgeHomeLocation = screen === "shared" && sharedItemId ? { kind: "shared", id: sharedItemId }
    : screen === "document" && document ? { kind: "document", id: document.id }
    : screen === "editor" && draft ? { kind: "draft", id: draft.id }
      : screen === "create" ? { kind: "create" }
        : libraryTab === "reports" && caseSurface === "reports" && maintenanceCase ? { kind: "report", caseId: maintenanceCase.caseId }
          : { kind: "home" };
  const reviewLocation: KnowledgeReviewLocation = reviewSection === "maintenance"
    ? caseSurface === "reviews" && maintenanceCase ? { kind: "maintenance-case", caseId: maintenanceCase.caseId } : { kind: "maintenance" }
    : review ? { kind: "review", id: review.id } : { kind: "reviews" };
  const routeKey = JSON.stringify([homeLocation, reviewLocation]);
  useEffect(() => {
    // A screen that replaces the one before it (a created draft, the next review after a decision) takes its history entry.
    onRouteChange?.({ home: homeLocation, reviews: reviewLocation }, { replace: replaceRoute.current });
    replaceRoute.current = false;
  }, [routeKey, onRouteChange]);

  const closeHomeScreen = () => {
    publicationRequest.current += 1;
    if (screen === "document" && document) readerReturnId.current = document.id;
    if (screen === "editor") {
      if (draft) setEditor(valuesFromDraft(draft));
      setReplacementPdf(null); setLibraryTab("drafts"); void refreshContributions();
    }
    if (screen === "create") resetCreation();
    if (caseSurface === "reports" && maintenanceCase) leaveMaintenanceCase();
    setOpenedCitation(null); setError(""); setScreen("library");
  };
  const closeReview = () => { setReview(null); setComment(""); setCommentSubmitted(false); decisionRequest.current = null; };
  const showLocation = (location: KnowledgeLocation, focusDocumentId?: string, navigationId?: string) => {
    const settle = () => onRouteSettled?.();
    const homeDirty = screen === "create" && creationDirty;
    const reviewDirty = Boolean(review && comment.trim());
    // Unsaved work keeps its screen behind the discard dialog; the shell restores the address meanwhile.
    const show = (changed: boolean, action: () => void | Promise<void>, leavingEditor = false) => {
      if (busy) { settle(); return; }
      if (leavingEditor && screen === "editor" && (dirty || savingDraft.current)) {
        void run(async () => {
          const saved = await persistDraft();
          if (saved) await action();
          else setDiscardAction(() => () => { void action(); });
        }).finally(settle);
        return;
      }
      if (changed) { setDiscardAction(() => () => { void action(); }); settle(); return; }
      void Promise.resolve(action()).finally(settle);
    };
    switch (location.kind) {
      case "home": return show(homeDirty, closeHomeScreen, true);
      case "document": return show(homeDirty, () => openPublished(location.id), true);
      case "draft": return show(homeDirty, () => openDraft(location.id), true);
      case "shared": return show(homeDirty, () => { closeHomeScreen(); setLibraryTab("shared"); setSharedItemId(location.id); setScreen("shared"); }, true);
      case "create": return show(homeDirty, () => { if (screen !== "create") openCreate("text"); }, true);
      case "report": return show(homeDirty, async () => {
        closeHomeScreen(); setLibraryTab("reports");
        await openMaintenanceCase(location.caseId, "reports");
      }, true);
      case "reviews": return show(reviewDirty, () => { closeReview(); setReviewSection("publication"); leaveMaintenanceCase(); });
      case "review": return show(reviewDirty, () => run(async () => {
        const loaded = await loadKnowledgeReview(platform, organizationId, location.id);
        setReviewSection("publication"); leaveMaintenanceCase();
        setReview(loaded); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
      }));
      case "maintenance": return show(reviewDirty, () => {
        closeReview();
        setReviewSection("maintenance");
        setMaintenanceFocus(focusDocumentId && navigationId ? { documentId: focusDocumentId, navigationId } : null);
        if (caseSurface === "reviews") leaveMaintenanceCase();
      });
      case "maintenance-case": return show(false, async () => {
        setReviewSection("maintenance");
        await openMaintenanceCase(location.caseId, "reviews");
      });
    }
  };
  useEffect(() => {
    if (!routeRequest || handledRoute.current === routeRequest.navigationId) return;
    handledRoute.current = routeRequest.navigationId;
    showLocation(routeRequest.location, routeRequest.focusDocumentId, routeRequest.navigationId);
  }, [routeRequest]);
  const loadMoreHistory = () => {
    if (!maintenanceCase || !maintenanceHistory?.nextCursor) return;
    const request = caseLoad.current.request;
    const epoch = historyEpoch.current;
    const caseId = maintenanceCase.caseId;
    const cursor = maintenanceHistory.nextCursor;
    const current = maintenanceHistory.items;
    void listMaintenanceHistory(platform, organizationId, caseId, cursor)
      .then((page) => {
        // A refresh while this page loaded already has newer history; drop the stale page.
        if (caseLoad.current.request !== request || historyEpoch.current !== epoch) return;
        setMaintenanceHistory({ items: [...current, ...page.items], nextCursor: page.nextCursor });
      })
      .catch((caught) => { if (caseLoad.current.request === request) setMaintenanceActionError(errorMessage(caught)); });
  };
  const librarySearch = view === "knowledge" && screen === "library" && !managingCatalog && libraryTab !== "reports"
    ? <SearchField value={query} onChange={setQuery} placeholder={libraryTab === "drafts" ? "Filter my contributions…" : "Search documents…"} /> : undefined;
  const breadcrumb = view === "review-queue" ? `${organizationName} / Knowledge / Reviews${reviewSection === "maintenance" ? " / Maintenance" : ""}`
    : screen === "library" ? `${organizationName} / Home${libraryTab === "drafts" ? " / My Contributions" : libraryTab === "reports" ? " / My reports" : ""}`
      : screen === "create" ? `${organizationName} / Home / New draft`
        : screen === "shared" ? `${organizationName} / Home / Shared with me`
        : `${organizationName} / Home / ${screen === "document" ? document?.title ?? "Publication" : draft?.title ?? "Draft"}`;

  return <main id={active ? "arden-main" : undefined} className="workspace-page" tabIndex={-1}>
    <WorkspaceTopbar breadcrumb={breadcrumb} contextOpen={contextOpen} onToggleContext={onToggleContext}
      search={librarySearch} searchActive={Boolean(librarySearch && query)} chrome={screen === "document" && document ? "reader" : "full"} />
    <div className={`knowledge-feature-page knowledge-live-page${view === "review-queue" ? " is-review" : ""}`}>
      {error && <p role="alert" className="knowledge-live-error">{error}</p>}
      {view === "review-queue" && reviewSection === "maintenance" ? <>
        <div className="island-seg maintenance-section-switch" role="group" aria-label="Review sections">
          <button type="button" aria-pressed={false} onClick={() => { setReviewSection("publication"); leaveMaintenanceCase(); }}>Publications</button>
          <button type="button" aria-pressed={true} onClick={() => setReviewSection("maintenance")}>Maintenance</button>
        </div>
        {(maintenanceCase || maintenanceLoading || maintenanceError) && caseSurface === "reviews" ? <MaintenanceCaseScreen key={maintenanceCase?.caseId ?? "maintenance-case"} item={maintenanceCase} history={maintenanceHistory}
          comparison={maintenanceComparison} versionPair={versionPair} onVersionPair={moveVersionPair}
          original={maintenanceOriginal} onOpenOriginal={openOriginal} onOpenReported={openReported}
          loading={maintenanceLoading} error={maintenanceError} actionError={maintenanceActionError} busy={busy} reviewers={reviewerChoices}
          analysis={analysisRun}
          onStartAnalysis={() => {
            if (!maintenanceCase?.publishedVersionId) return;
            const request = ++analysisEpoch.current;
            const pinnedVersion = maintenanceCase.publishedVersionId;
            const pairStart = maintenancePairIndex.current;
            const pairEnd = maintenancePairTo.current;
            const versionIds = maintenanceVersions.current
              .filter((version, index) => version.publishedVersionId === pinnedVersion
                || (versionPair && (index === pairStart || index === pairEnd)))
              .map((version) => version.publishedVersionId);
            if (!versionIds.includes(pinnedVersion)) versionIds.unshift(pinnedVersion);
            const evidence = [maintenanceCase.caseId, ...versionIds].join(":");
            if (analysisKey.current?.evidence !== evidence) analysisKey.current = { evidence, key: crypto.randomUUID() };
            setBusy(true);
            setMaintenanceActionError("");
            void startMaintenanceAnalysis(platform, organizationId, maintenanceCase.caseId, versionIds, analysisKey.current.key)
              .then(async (queued) => {
                if (analysisEpoch.current !== request) return;
                analysisKey.current = null;
                setAnalysisRun(queued);
                setBusy(false);
                await followAnalysis(maintenanceCase.caseId, request);
              })
              .catch((caught) => { if (analysisEpoch.current === request) setMaintenanceActionError(errorMessage(caught)); setBusy(false); });
          }}
          onOpenCitation={openCitation}
          onCancelAnalysis={() => {
            if (!maintenanceCase) return;
            const request = ++analysisEpoch.current;
            const key = crypto.randomUUID();
            setBusy(true);
            setMaintenanceActionError("");
            void cancelMaintenanceAnalysis(platform, organizationId, maintenanceCase.caseId, key)
              .then((next) => { if (analysisEpoch.current === request) setAnalysisRun(next); })
              .catch((caught) => { if (analysisEpoch.current === request) setMaintenanceActionError(errorMessage(caught)); })
              .finally(() => setBusy(false));
          }}
          relatedCases={relatedCases}
          onOpenRelated={(caseId) => void openMaintenanceCase(caseId, "reviews")}
          onLinkRelated={(relatedCaseId) => {
            if (!maintenanceCase) return;
            const caseId = maintenanceCase.caseId;
            const key = commandKey(linkKey, caseId, relatedCaseId);
            runCaseWrite(async () => {
              const next = await linkMaintenanceCase(platform, organizationId, caseId, relatedCaseId, key);
              linkKey.current = null;
              return next;
            }, async (next, request) => {
              const links = await listMaintenanceLinks(platform, organizationId, next.caseId);
              if (caseLoad.current.request === request) setRelatedCases(links.items);
            });
          }}
          onBack={leaveMaintenanceCase}
          onRetry={() => retryMaintenanceCase(loadMaintenanceQueue)}
          onMoreHistory={loadMoreHistory}
          onAsk={(message) => sendMaintenanceMessage(message)}
          onClaim={() => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(claimKey, caseId, revision);
            runCaseWrite(async () => {
              const next = await claimMaintenanceCase(platform, organizationId, caseId, revision, key);
              claimKey.current = null;
              return next;
            });
          }}
          onLinkPublicationRequest={(submissionId) => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(publicationRequestKey, caseId, revision, submissionId);
            runCaseWrite(async () => {
              const next = await linkMaintenancePublication(platform, organizationId, caseId, {
                expectedRevision: revision, submissionId, reason: "The author request applies to this report.",
              }, key);
              publicationRequestKey.current = null;
              return next;
            });
          }}
          onLinkPublication={() => {
            const evidence = maintenanceCase?.publicationProof?.publishedVersionId;
            if (!maintenanceCase?.revision || !evidence) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(publicationLinkKey, caseId, revision, evidence);
            runCaseWrite(async () => {
              const next = await linkMaintenancePublication(platform, organizationId, caseId, {
                expectedRevision: revision, publishedVersionId: evidence, reason: "The current publication applies to this report.",
              }, key);
              publicationLinkKey.current = null;
              return next;
            });
          }}
          onConfirmPublication={(explanation, rationale) => {
            const evidence = maintenanceCase?.publicationProof?.publishedVersionId;
            if (!maintenanceCase?.revision || !evidence) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(publicationKey, caseId, revision, evidence, explanation, rationale);
            runCaseWrite(async () => {
              const next = await confirmMaintenancePublication(platform, organizationId, caseId, {
                expectedRevision: revision, reporterExplanation: explanation, reviewerRationale: rationale,
                evidencePublishedVersionId: evidence,
              }, key);
              publicationKey.current = null;
              return next;
            });
          }}
          onResolve={(explanation, rationale) => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(decisionKey, caseId, revision, explanation, rationale);
            runCaseWrite(async () => {
              const next = await resolveMaintenanceCase(platform, organizationId, caseId, {
                expectedRevision: revision, reporterExplanation: explanation, reviewerRationale: rationale,
              }, key);
              decisionKey.current = null;
              return next;
            });
          }}
          onReassign={(membershipId, reason) => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(reassignKey, caseId, revision, membershipId, reason);
            runCaseWrite(async () => {
              const next = await reassignMaintenanceCase(platform, organizationId, caseId, {
                expectedRevision: revision, membershipId, reason,
              }, key);
              reassignKey.current = null;
              return next;
            });
          }} /> : <MaintenanceQueue key={maintenanceFocus?.navigationId} focusDocumentId={maintenanceFocus?.documentId}
          items={maintenanceQueue} loading={maintenanceQueueLoading} error={maintenanceQueueError}
            onOpen={(caseId) => void openMaintenanceCase(caseId, "reviews")} onRetry={() => void loadMaintenanceQueue()} />}
      </> : view === "review-queue" && !review ? <>
        <div className="island-seg maintenance-section-switch" role="group" aria-label="Review sections">
          <button type="button" aria-pressed={true}>Publications</button>
          <button type="button" aria-pressed={false} onClick={() => { setMaintenanceFocus(null); setReviewSection("maintenance"); }}>Maintenance</button>
        </div>
        {reviewBoard.loading ? <div className="island island-empty" role="status">Loading reviews…</div>
          : reviewBoard.error ? <div className="island island-empty">
            <p role="alert">{reviewBoard.error instanceof ApiError ? reviewBoard.error.message : "Couldn’t load reviews."}</p>
            <button type="button" className="secondary-button" onClick={() => void refreshReviews()}>Retry</button>
          </div> : <>
            <ClosedPublicationReportsPanel key={organizationId} platform={platform} organizationId={organizationId} />
            <ReviewList pending={reviews} decided={decidedReviews}
              departmentName={departmentName} busy={busy} onOpen={openReview}
              onRefresh={() => { setError(""); void refreshReviews(); }} />
          </>}</>
      : view === "review-queue" && review ? <section className="island review-detail" aria-labelledby="review-detail-title">
        <header className="review-detail-bar">
          <nav className="review-detail-crumbs" aria-label="Breadcrumb">
            <button type="button" className="review-crumb-link" disabled={busy} onClick={backToAllReviews}>Reviews</button>
            <span className="review-crumb-separator" aria-hidden="true"><Icon name="chevron" size={11} /></span>
            <span className="review-crumb-current" aria-current="page" title={review.title}>
              <span>{review.title}</span>
            </span>
          </nav>
          {reviewIndex >= 0 && <span className="review-detail-position">{reviewIndex + 1} / {reviews.length}</span>}
          <span className="review-detail-nav">
            <button type="button" className="island-icon-button" aria-label="Next submission" disabled={busy || reviewIndex < 0 || reviewIndex >= reviews.length - 1}
              onClick={() => { const next = reviews[reviewIndex + 1]; if (next) openReview(next.submissionId); }}><Icon name="arrow-down" size={14} /></button>
            <button type="button" className="island-icon-button" aria-label="Previous submission" disabled={busy || reviewIndex <= 0}
              onClick={() => { const previous = reviews[reviewIndex - 1]; if (previous) openReview(previous.submissionId); }}><Icon name="arrow-up" size={14} /></button>
          </span>
        </header>
        {(!review.requestType || review.requestType === "CONTENT") && <div className="review-content-switch" role="group" aria-label="Review content">
          <button type="button" className="secondary-button" aria-pressed={reviewContentTab === "document"} onClick={() => setReviewContentTab("document")}>Document</button>
          <button type="button" className="secondary-button" aria-pressed={reviewContentTab === "changes"} onClick={() => setReviewContentTab("changes")}>Changes</button>
        </div>}
        <div className="review-detail-body">
          {reviewContentTab === "changes" ? <div className="review-detail-document review-changes-document">
            <h1 id="review-detail-title">{review.title}</h1>
            <ReviewChangesSection key={review.id} platform={platform} organizationId={organizationId} submissionId={review.id} title={review.title} />
          </div> : review.mimeType === "application/pdf" && review.pdfBase64
            ? <div ref={reviewBodyRef} className="review-detail-document is-pdf" aria-label={`Submitted PDF: ${review.title}`}>
              <h1 id="review-detail-title" className="sr-only">{review.title}</h1>
              <div className="review-pdf-toolbar">
                <span className="review-pdf-icon" aria-hidden="true"><Icon name="pdf" size={14} /></span>
                <span className="review-pdf-name" title={pdfFileName(review.title)}>{pdfFileName(review.title)}</span>
                <span className="review-pdf-size">{pdfSizeLabel(review.pdfBase64)}</span>
                <span className="review-pdf-spacer" />
                {reviewPdfUrl && <>
                  <a className="island-icon-button" href={reviewPdfUrl} download={pdfFileName(review.title)} aria-label="Download PDF" title="Download PDF"><Icon name="download" size={14} /></a>
                  <a className="island-icon-button" href={reviewPdfUrl} target="_blank" rel="noopener noreferrer" aria-label="Open PDF in a new tab" title="Open in a new tab"><Icon name="open-external" size={14} /></a>
                </>}
              </div>
              <div className="review-pdf-canvas">
                <PdfReader key={reviewKey} base64={review.pdfBase64} title={review.title} focus={activeReviewSource?.focus} />
              </div>
            </div>
            : <div ref={reviewBodyRef} className="review-detail-document" tabIndex={0} aria-label={`Submitted document: ${review.title}`}>
              <article className="review-detail-text">
                <h1 id="review-detail-title">{review.title}</h1>
                <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
                  key={`review:${review.id}:${review.snapshotVersionId}`} body={review.body}
                  instanceKey={`review:${review.id}:${review.snapshotVersionId}`} /></Suspense>
              </article>
            </div>}
          <aside className="review-detail-side" aria-label="Review decision">
            <div className="review-detail-side-body">
              <section aria-labelledby="review-properties-title">
                <h2 id="review-properties-title" className="review-properties-label">Properties</h2>
                <ul className="review-properties">
                  <li><Icon name="branch" size={13} /><span>{review.management?.version
                    ? `Version ${review.management.version}${review.management.releaseKind === "NEW" ? " · new document" : review.management.releaseKind === "UPDATED" ? " · update" : ""}`
                    : "Submitted version"}</span></li>
                  <li>{activeReview?.authorName
                    ? <><span className="review-row-avatar" aria-hidden="true">{initialsOf(activeReview.authorName)}</span><span>{activeReview.authorName}</span></>
                    : <><Icon name="people" size={13} /><span className="review-property-muted">Author unavailable</span></>}</li>
                  <li><Icon name="calendar" size={13} /><span>Submitted {libraryDateLabel(review.submittedAt)}</span></li>
                </ul>
              </section>
              <section aria-labelledby="review-frozen-title">
                <h3 id="review-frozen-title" className="review-section-label">SUBMITTED DETAILS</h3>
                <dl className="review-frozen">
                  {review.requestType && review.requestType !== "CONTENT" && <>
                    <div><dt>Request</dt><dd>{reviewRequestPresentation(review.requestType).label}</dd></div>
                    <div><dt>Reason</dt><dd>{review.requestReason || "—"}</dd></div>
                  </>}
                  <div><dt>Department</dt><dd title={departmentName(review.responsibleDepartmentId)}>{departmentName(review.responsibleDepartmentId)}</dd></div>
                  {review.requestType !== "WITHDRAWAL" && <div><dt>Readers</dt><dd>{review.proposedTargetReaders
                    ? targetReadersLabel(review.proposedTargetReaders, departmentName)
                    : review.requestType === "RENEWAL" ? "Existing readers" : "Unavailable"}</dd></div>}
                  {review.management ? <>
                    <div><dt>Type</dt><dd>{review.management.type ?? "—"}</dd></div>
                    <div><dt>Version</dt><dd>{review.management.version}</dd></div>
                    {review.management.expirationDate && <div><dt>Expiration Date</dt><dd>{review.management.expirationDate}</dd></div>}
                    {review.management.changeNote && <div><dt>Change Note</dt><dd>{review.management.changeNote}</dd></div>}
                  </> : (
                    <div><dt>Within</dt><dd>{review.targetScopeType === "DEPARTMENT" ? departmentName(review.targetDepartmentId ?? review.responsibleDepartmentId) : "Across departments"}</dd></div>
                  )}
                </dl>
              </section>
              {review.reviewAiAvailable && <SubmissionReviewAi key={reviewKey}
                review={review} platform={platform} organizationId={organizationId} disabled={busy}
                activeSource={activeReviewSource?.citation} onOpenSource={openReviewSource}
                sourceMessage={reviewTextFocus && missingReviewSource === reviewTextFocus
                  ? "The cited passage could not be highlighted in this preview." : ""} />}
              <ApprovedReadersField review={review} value={approvedReaders} departments={options?.departments ?? []}
                departmentName={departmentName} busy={busy} platform={platform} organizationId={organizationId}
                onChange={value => { setApprovedReaders(value); setDecisionToConfirm(null); }} />
              {activeReview?.approvalBlocked && <p className="island-note is-warning review-blocked-note" role="note"><Icon name="warning" size={14} /><span>Reader selection is no longer valid. You can still reject.</span></p>}
              <label className="review-note">
                <span className="review-note-label"><span>Note to the author</span>
                  {noteRequired ? <small className="is-required">Required to reject</small> : <small>Optional to approve</small>}</span>
                <textarea ref={decisionReason} rows={5} maxLength={2000} value={comment} disabled={busy} aria-invalid={noteRequired} aria-describedby="knowledge-decision-help"
                  onChange={(event) => setComment(event.target.value)} placeholder="Explain what needs to change" />
              </label>
            </div>
            <footer className="review-decision-footer" role="group" aria-label="Review decision"
              onKeyDown={(event) => { if (event.key === "Escape" && decisionToConfirm && !busy) { event.stopPropagation(); setDecisionToConfirm(null); } }}>
              {decisionToConfirm ? <div className="review-confirm" role="alertdialog" aria-labelledby="review-confirm-title" aria-describedby="review-confirm-body">
                <strong id="review-confirm-title">{decisionToConfirm === "APPROVE" ? reviewRequestPresentation(review.requestType).title : "Reject this submission?"}</strong>
                <p id="review-confirm-body">{decisionToConfirm === "APPROVE"
                  ? reviewRequestPresentation(review.requestType).effect
                  : "Your note will be sent to the author."}
                  {decisionToConfirm === "APPROVE" && approvedReaders
                    && <> Readers: <strong>{approvedReadersLabel(approvedReaders, departmentName, review)}</strong>.</>}</p>
                {error && <p role="alert" className="knowledge-live-error">{error}</p>}
                <div className="review-decision-actions">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => setDecisionToConfirm(null)}>Cancel</button>
                  <button type="button" className={decisionToConfirm === "REJECT" ? "admin-danger-button review-confirm-action" : "primary-button review-confirm-action"} disabled={busy}
                    onClick={() => decideAndAdvance(decisionToConfirm)}>{busy ? "Saving…" : decisionToConfirm === "APPROVE" ? "Approve" : "Reject"}</button>
                </div>
              </div> : <>
                <div className="review-decision-actions">
                  <button type="button" className="secondary-button review-reject" disabled={busy} onClick={() => { if (requireDecisionReason()) setDecisionToConfirm("REJECT"); }}>Reject</button>
                  <button type="button" className="primary-button review-approve" disabled={busy || activeReview?.approvalBlocked || !approvedReadersReady(approvedReaders)} onClick={() => setDecisionToConfirm("APPROVE")}><Icon name="check" size={14} />Approve</button>
                </div>
                <small id="knowledge-decision-help" className="field-error" role={noteRequired ? "alert" : undefined}>{noteRequired ? "Enter a reason." : ""}</small>
              </>}
            </footer>
          </aside>
        </div>
      </section> : screen === "create" ? <>
        <button type="button" className="knowledge-back-button knowledge-live-back" disabled={busy} onClick={cancelCreation}>← Back to library</button>
        <KnowledgeHeading eyebrow="KNOWLEDGE" title="New draft" />
        <form className="island island-panel knowledge-create-island" onSubmit={(event) => { event.preventDefault(); createDraft(); }}>
          <fieldset className="knowledge-create-source" disabled={busy}><legend>Content source</legend>
            <label className={createMode === "pdf" ? "is-selected" : ""}><input type="radio" name="knowledge-create-mode" checked={createMode === "pdf"} onChange={() => { setCreateMode("pdf"); createRequestKey.current = null; }} /><span className="island-tile" aria-hidden="true"><Icon name="pdf" size={16} /></span><span><strong>Upload a PDF</strong></span></label>
            <label className={createMode === "text" ? "is-selected" : ""}><input type="radio" name="knowledge-create-mode" checked={createMode === "text"} onChange={() => { setCreateMode("text"); createRequestKey.current = null; }} /><span className="island-tile" aria-hidden="true"><Icon name="document" size={16} /></span><span><strong>Write a document</strong></span></label>
          </fieldset>
          <div className="knowledge-create-fields">
            <label className="island-field"><span>Title *</span><input aria-label="Title" id="knowledge-new-title" maxLength={160} value={newTitle} disabled={busy} aria-invalid={Boolean(newTitleError)} aria-describedby="knowledge-new-title-help" onChange={(event) => { setNewTitle(event.target.value); setNewTitleError(""); createRequestKey.current = null; }} /><small id="knowledge-new-title-help" className={newTitleError ? "field-error" : ""} role={newTitleError ? "alert" : undefined}>{newTitleError}</small></label>
          </div>
          {createMode === "pdf" ? <div className={`knowledge-pdf-choose${dragActive ? " is-drag-active" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragActive(true); }} onDragLeave={() => setDragActive(false)} onDrop={(event) => { event.preventDefault(); setDragActive(false); chooseFile(event.dataTransfer.files[0] ?? null); }}>
            <span className="island-tile" aria-hidden="true"><Icon name="pdf" size={18} /></span>
            <span>PDF · Max 5 MB</span>
            <input ref={fileInput} className="knowledge-hidden-file-input" tabIndex={-1} type="file" accept=".pdf,application/pdf" disabled={busy} aria-label="Choose PDF file" onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
            <button ref={chooseFileButton} type="button" className="secondary-button" disabled={busy} aria-invalid={Boolean(newFileError)} aria-describedby="knowledge-pdf-help" onClick={() => fileInput.current?.click()}>Choose file</button>
            <small id="knowledge-pdf-help" className={newFileError ? "field-error" : ""} role={newFileError ? "alert" : undefined}>{newFileError}</small>
            {newFile && !newFileError && <div className="knowledge-selected-pdf"><strong>{newFile.name}</strong><span>{(newFile.size / 1024 / 1024).toFixed(1)} MB · ready to upload</span><button type="button" disabled={busy} onClick={() => { chooseFile(null); if (fileInput.current) fileInput.current.value = ""; }}>Remove</button></div>}
          </div> : <div className="arden-document-field"><span>Document text</span>
            <Suspense fallback={<DocumentSurfaceLoading />}><ArdenRichTextEditor key="new-shared-knowledge"
              body={newBody} instanceKey="new-shared-knowledge" disabled={busy} platform={platform} organizationId={organizationId}
              onChange={(body) => { setNewBody(body); createRequestKey.current = null; }} /></Suspense>
          </div>}
          <div className="knowledge-live-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save draft"}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={cancelCreation}>Cancel</button>
          </div>
        </form>
      </> : screen === "editor" && draft && editor ? <>
        <button type="button" className="knowledge-back-button knowledge-live-back" disabled={busy} onClick={cancelEditing}>← My Contributions</button>
        <h1 className="sr-only">{draft.title}</h1>
        <div ref={draftWorkspace} className="draft-workspace">
          <section className="island island-panel draft-details knowledge-live-form" aria-labelledby="draft-metadata-title">
            <header className="draft-details-header">
              <div className="draft-details-heading">
                <h2 id="draft-metadata-title">Document details</h2>
                <span className={`island-chip has-dot ${chipTone(currentDraftStatus?.tone ?? "")}`}>{currentDraftStatus?.label}</span>
              </div>
              <div className="draft-actions" role="group" aria-label="Draft actions">
                <button type="button" className="secondary-button" disabled={busy} onClick={cancelEditing}>Back</button>
                <button type="button" className="primary-button" disabled={busy || draft.hasPendingSubmission
                  || !options || !contributions.data || !ownerDepartmentId || autosave.state === "conflict"
                  || submitError?.recovery === "blocked" || (snapshotAlreadySubmitted && !dirty && !detailsOutOfSync)}
                  aria-describedby={submitError ? `${draftFieldId}-submit` : undefined} onClick={submitDraft}>
                  {submitError?.recovery === "retry" ? "Retry submission" : "Submit for review"}
                </button>
              </div>
              <p className="island-meta draft-details-hint" aria-live="polite">
                {autosaveLabel && <span className={`draft-save-state is-${autosave.state}`}>{autosaveLabel}</span>}
                {saveFailed && !titleError && <button type="button" className="island-link-button" onClick={() => void persistDraft()}>Retry</button>}
                {autosave.state === "conflict" && <button type="button" className="island-link-button" onClick={() => guardDiscard(dirty, () => { void openDraft(draft.id); })}>Reload</button>}
              </p>
              {submitError && <p id={`${draftFieldId}-submit`} className="field-error" role="alert">{submitError.message}</p>}
              {submitAttempted && invalidMetadata && <p className="field-error" role="alert">Check the document details.</p>}
            </header>
            <section className="km-form-section" aria-label="Author">
              <h3>Author</h3>
              <dl className="km-form-grid km-readonly-fields">
                <div><dt>Author</dt><dd>{authorName || "—"}{authorEmail && <small>{authorEmail}</small>}</dd></div>
                <div><dt>Department</dt><dd className={ownerDepartmentId ? undefined : "is-missing"}>
                  {ownerDepartmentId ? departmentName(ownerDepartmentId) : <><Icon name="warning" size={14} />Ask an admin to assign your department.</>}
                </dd></div>
              </dl>
            </section>
            <KnowledgeMetadataFields value={editor.management} readers={editor.targetReaders}
              departments={options?.departments ?? []} busy={busy} isUpdate={draft.hasPublishedVersion ?? false}
              platform={platform} organizationId={organizationId} versionFloor={versionFloor} publishedVersion={publishedVersion}
              documentFields={<label className="island-field"><span className="sr-only">Title</span><span aria-hidden="true">Title *</span>
                <input aria-label="Title" maxLength={160} disabled={busy} value={editor.title}
                  aria-invalid={showTitleError || undefined} aria-describedby={showTitleError ? `${draftFieldId}-title` : undefined}
                  onChange={(event) => setEditor({ ...editor, title: event.target.value })} />
                {showTitleError && <small id={`${draftFieldId}-title`} className="field-error" role="alert">{titleError}</small>}</label>}
              errors={submitAttempted ? {
                type: typeError || undefined,
                version: versionError || undefined,
                changeNote: changeNoteError || undefined,
                readers: readerError || undefined,
              } : undefined}
              readerDepartment={ownerDepartmentId ? { id: ownerDepartmentId, name: departmentName(ownerDepartmentId) } : null}
              readersNote={<>
                <dl className="km-readonly-fields"><div><dt>Reviewer</dt><dd>{editor.targetReaders?.mode === "ORGANIZATION"
                  ? "Organization reviewer" : ownerDepartmentId ? `${departmentName(ownerDepartmentId)} reviewer` : "Department reviewer"}</dd></div></dl>
                {editor.targetReaders?.mode === "ORGANIZATION"
                  && options?.organizationReviewerAvailable === false
                  && <p className="island-note is-warning" role="note"><Icon name="warning" size={14} />
                    <span>No organization reviewer assigned.</span></p>}
              </>}
              onChange={management => setEditor({ ...editor, management })} onReaders={targetReaders => setEditor({ ...editor, targetReaders })} />
            {Boolean(optionsRequest.error) && <p role="alert">Couldn’t load document options. <button type="button" className="island-link-button" onClick={() => void optionsRequest.refresh()}>Retry options</button></p>}
            {Boolean(contributions.error) && <p role="alert">Couldn’t load submission history. <button type="button" className="island-link-button" onClick={() => void refreshContributions()}>Retry history</button></p>}
            <section className="km-form-section" aria-label="Versions"><h3>Versions</h3>
              <div><DocumentVersions draftId={draft.id} submissions={submissions} busy={busy} onOpen={openHistoryVersion} /></div>
            </section>
          </section>
          <article className="island draft-document" aria-label="Draft">
            <div className="draft-document-toolbar">
              <span className="island-meta">{draft.currentVersion.mimeType === "application/pdf" ? "PDF" : "Text"}</span>
              {draft.currentVersion.mimeType === "application/pdf" && <label className="km-replace-pdf secondary-button">
                {replacementPdf ? replacementPdf.name : "Replace PDF"}<input type="file" accept=".pdf,application/pdf" disabled={busy}
                  aria-label="Replace PDF" aria-invalid={Boolean(replacementError) || undefined}
                  aria-describedby={replacementError ? `${draftFieldId}-pdf` : undefined}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    const validation = validatePdfFile(file);
                    setReplacementError(validation);
                    if (!validation) setReplacementPdf(file);
                    event.target.value = "";
                  }} />
              </label>}
              {replacementError && <><small id={`${draftFieldId}-pdf`} className="field-error" role="alert">{replacementError}</small>
                <button type="button" className="island-link-button" onClick={() => setReplacementError("")}>
                  {replacementPdf ? "Keep selected PDF" : "Keep current PDF"}
                </button></>}
            </div>
            {latest?.status === "REJECTED" && latest.decisionComment && <KnowledgeNotice title="Reviewer note" tone="danger">
              {latest.decisionComment}
            </KnowledgeNotice>}
            <div className="draft-document-body knowledge-live-form">
              {draft.currentVersion.mimeType === "application/pdf" && draft.pdfBase64
                ? <PdfDocument base64={draft.pdfBase64} title={draft.title} />
                : <div className="arden-document-field" role="group" aria-label="Document text"
                  data-draft-invalid={showBodyError || undefined} tabIndex={showBodyError ? -1 : undefined}
                  aria-describedby={showBodyError ? `${draftFieldId}-body` : undefined}>
                {showBodyError && <small id={`${draftFieldId}-body`} className="field-error" role="alert">Add text to the document.</small>}
                <Suspense fallback={<DocumentSurfaceLoading />}><ArdenRichTextEditor
                  key={`${draft.id}:${editorEpoch}`} body={editor.body}
                  instanceKey={`${draft.id}:${editorEpoch}`}
                  disabled={busy} platform={platform} organizationId={organizationId}
                  onChange={(body) => setEditor({ ...editor, body })} /></Suspense>
              </div>}
            </div>
          </article>
        </div>
      </> : screen === "document" && document ? <KnowledgeDocumentDetail
        key={document.id}
        focusTarget={document.earlier ? null : openedCitation}
        onVersionChange={id => void openPublished(id)}
        versionBusy={busy}
        versionError={readerVersionsError}
        onRetryVersions={() => setReaderVersionsAttempt(value => value + 1)}
        summaryOptions={document.earlier ? undefined : { platform, active: active && view === "knowledge", context: { organizationId,
          documentId: document.draftId, versionId: document.id, contentHash: document.contentHash },
          onCitation: citation => setOpenedCitation(previous => citation ? { ...citation, navigationId: `reader-summary:${crypto.randomUUID()}` }
            : previous?.navigationId.startsWith("reader-summary:") ? null : previous),
          onAccessLost: () => { home.forget(document.id); void home.refresh(); setOpenedCitation(null); setManageLinksOpen(false); setDocument(null); setScreen("library"); setError("This document is unavailable."); } }}
        metadata={{
          title: document.title,
          ownerDepartment: publicationDepartmentName(document),
          summary: document.summary ?? "",
          type: document.management?.type ?? undefined,
          publishedDate: document.publishedAt, expirationDate: document.management?.expirationDate ?? undefined,
          readers: publishedReadersLabel(document),
          earlier: document.earlier, currentPublishedVersionId: document.currentPublishedVersionId,
          activeVersionId: document.id,
          versions: readerVersions.length ? readerVersions.map(version => ({ id: version.publishedVersionId,
            label: version.label || "", publishedAt: version.publishedAt,
            ...(version.publishedVersionId === document.id && !document.earlier ? readerValidity(document)
              : { status: version.current ? "PUBLISHED" as const : "EARLIER" as const }) }))
            : [{ id: document.id, label: document.management?.version || document.versionLabel || "", publishedAt: document.publishedAt,
              ...(document.earlier ? { status: "EARLIER" as const } : readerValidity(document)) }],
        }}
        onBack={() => { publicationRequest.current += 1; readerReturnId.current = document.id; setOpenedCitation(null); setManageLinksOpen(false); setScreen("library"); }}
        informationActions={!document.earlier && (shellBridge || document.canEditRelationships) ? <>
          {shellBridge && <button type="button" className="secondary-button" onClick={() => shellBridge.dispatchGraphIntent({ type: "focus_nodes", documentIds: [document.draftId] })}>
            <Icon name="graph" size={13} />View in Graph</button>}
          {document.canEditRelationships && <button type="button" className="secondary-button" onClick={() => setManageLinksOpen(true)}>
            <Icon name="branch" size={13} />Manage links</button>}
        </> : undefined}
        surfaceActions={document.earlier ? undefined : <>
          {readerPdfUrl && <a className="secondary-button" href={readerPdfUrl} download={pdfFileName(document.title)}><Icon name="download" size={13} />Download</a>}
          <button type="button" className="secondary-button" onClick={() => setReportOpen(true)}>
            <Icon name="flag" size={13} />Report an issue</button>
          {draftRequest.data && !draftRequest.data.some(draft => draft.id === document.draftId)
            && <button type="button" className="secondary-button" onClick={() => setReviewOpen(true)}>Start review</button>}</>}
        content={document.mimeType === "application/pdf" && document.pdfBase64
          ? <PdfReader base64={document.pdfBase64} title={document.title} focus={document.earlier ? null : openedCitation} />
          : <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={`published:${document.id}:${document.contentHash}`} body={document.body ?? ""}
            instanceKey={`published:${document.id}:${document.contentHash}`} /></Suspense>}
      /> : screen === "shared" && sharedItemId ? <SharedItemReader key={sharedItemId} platform={platform} organizationId={organizationId}
        itemId={sharedItemId}
        onBack={() => { setSharedItemId(null); setScreen("library"); setLibraryTab("shared"); }}
        onLost={() => setDirectShareRefresh((value) => value + 1)}
        // Private notes are plain text unless they hold an Arden document; show them as the owner wrote them.
        renderText={(item) => item.body.startsWith("arden-document:")
          ? <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={`shared:${item.id}:${item.version}`} body={item.body} instanceKey={`shared:${item.id}:${item.version}`} /></Suspense>
          : <div className="shared-item-text">{item.body.trim() ? item.body : "Nothing is written in this note yet."}</div>} />
      : <>
        {awaitingAssignment && <p className="island-note knowledge-awaiting-assignment" role="status">
          Waiting for an admin to assign your department. You can read documents shared with the whole organization.</p>}
        <KnowledgeHeading eyebrow="KNOWLEDGE" title={libraryTab === "drafts" ? "My Contributions" : libraryTab === "reports" ? "My reports" : "Home"}
          description=""
          action={!managingCatalog && <div className="knowledge-live-actions"><button type="button" className="island-icon-button" aria-label="Refresh" title="Refresh" disabled={busy} onClick={() => {
            setError("");
            if (libraryTab === "drafts") void refreshContributions();
            else if (libraryTab === "reports") void loadReports();
            else void refreshHome();
            if (libraryTab === "shared") setDirectShareRefresh(value => value + 1);
          }}><Icon name="refresh" size={16} /></button>
            {catalog?.canManage && libraryTab === "organization" && (organizationView === "all" || query.trim() || home.views.organization.status !== "ready")
              && <button type="button" className="secondary-button" onClick={() => setManagingCatalog(true)}>Manage collections</button>}
            <button type="button" className="secondary-button" onClick={() => openCreate("text")}>New draft</button>
            <button type="button" className="primary-button" onClick={() => openCreate("pdf")}><Icon name="plus" size={14} />Create from PDF</button></div>} />
        {!managingCatalog && <KnowledgeHomeNavigation tab={libraryTab} onTab={setLibraryTab} views={home.views} draftCount={contributions.data?.drafts.length}
          onPrivateNotes={onOpenPrivateNotes} canUsePrivateWorkspace={canUsePrivateWorkspace} />}
        {managingCatalog && catalog?.canManage ? <KnowledgeCatalogEditor platform={platform} organizationId={organizationId}
          catalog={catalog} publications={home.views.organization.items} publicationsUnavailable={home.views.organization.status === "error"}
          onSaved={refreshHome} onClose={() => setManagingCatalog(false)} />
          : libraryTab !== "drafts" && libraryTab !== "reports" && <KnowledgeHomeBrowse source={source} state={{ ...home.views[source],
              items: home.views[source].items.map(item => ({ ...item, responsibleDepartmentName: publicationDepartmentName(item) })) }}
            catalog={catalog} catalogError={catalogError} query={query} filters={libraryFilters} onFilters={setLibraryFilters}
            organizationView={organizationView} onOrganizationView={value => { setOrganizationView(value); if (value === "overview") setQuery(""); }} onOpen={openPublished}
            onViewInGraph={shellBridge ? (documentId) => shellBridge.dispatchGraphIntent({ type: "focus_nodes", documentIds: [documentId] }) : undefined}
            onManage={() => setManagingCatalog(true)} onRetry={() => void home.refresh()} />}
        {!managingCatalog && libraryTab === "shared" && <DirectSharesSection platform={platform} organizationId={organizationId}
          refreshKey={directShareRefresh} onOpen={(itemId) => { setSharedItemId(itemId); setScreen("shared"); }} />}
        {!managingCatalog && libraryTab === "reports" && <section role="tabpanel" aria-labelledby="home-tab-reports">{(maintenanceCase || maintenanceLoading || maintenanceError) && caseSurface === "reports"
          ? <MaintenanceCaseScreen key={maintenanceCase?.caseId ?? "report-case"} item={maintenanceCase} history={maintenanceHistory} loading={maintenanceLoading} error={maintenanceError} actionError={maintenanceActionError} busy={busy}
            onBack={leaveMaintenanceCase}
            onRetry={() => retryMaintenanceCase(loadReports)}
            reviewers={reviewerChoices}
            onAsk={(message) => sendMaintenanceMessage(message)}
            onMoreHistory={loadMoreHistory} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined} />
          : <MyReports items={reports} loading={reportsLoading} error={reportsError}
            onOpen={(caseId) => void openMaintenanceCase(caseId, "reports")} onRetry={() => void loadReports()} />}</section>}
        {!managingCatalog && libraryTab === "drafts" && <section role="tabpanel" aria-labelledby="home-tab-drafts">{contributions.loading
          ? <div className="island island-empty" role="status">Loading contributions…</div>
          : contributions.error ? <div className="island island-empty">
            <p role="alert">{contributions.error instanceof ApiError ? contributions.error.message : "Couldn’t load contributions."}</p>
            <button type="button" className="secondary-button" onClick={() => void refreshContributions()}>Retry</button>
          </div> : filteredDrafts.length ? <div className="island-split">
          <div className="island-main"><IslandTable label="My contributions" minWidth={620} columns="minmax(240px, 1.8fr) minmax(110px, 1fr) 110px minmax(150px, auto)"
            headers={["DOCUMENT", "DEPARTMENT", "UPDATED", "STATUS"]}>
            {filteredDrafts.map((item) => {
              const status = contributionStatus(item, latestByDraft.get(item.id), renewals.get(item.id));
              return <IslandRow key={item.id} selected={selectedContributionId === item.id} className="library-row">
                <IslandCell className="island-row-cell is-name"><button type="button" className="island-row-name library-row-name" onClick={() => setSelectedContributionId(item.id)}
                  aria-label={`Open details for ${item.title}`} title={item.title}>
                  <span className="library-row-icon" aria-hidden="true"><Icon name={item.mimeType === "application/pdf" ? "pdf" : "document"} size={16} /></span>
                  <span className="library-row-copy">
                    <span className="library-row-heading"><strong className="library-row-title">{item.title}</strong>{item.management?.version && <span className="library-row-version">{item.management.version}</span>}</span>
                    <span className="library-row-meta"><span className="library-row-audience">{targetReadersLabel(item.targetReaders, departmentName)}</span></span>
                  </span></button></IslandCell>
                <IslandCell className="island-row-cell library-row-secondary">{departmentName(item.responsibleDepartmentId)}</IslandCell>
                <IslandCell className="island-row-cell library-row-date">{libraryDateLabel(item.updatedAt)}</IslandCell>
                <IslandCell><span className={`island-chip has-dot ${chipTone(status.tone)}`}>{status.label}</span></IslandCell>
              </IslandRow>;
            })}
          </IslandTable></div>
          {selectedContribution && <aside className="island island-panel island-side contribution-side" aria-labelledby="contribution-title">
            <div className="island-side-header"><div>
              <span className="island-chip-row"><span className={`island-chip has-dot ${chipTone(contributionStatus(selectedContribution, selectedContributionLatest, renewals.get(selectedContribution.id)).tone)}`}>{contributionStatus(selectedContribution, selectedContributionLatest, renewals.get(selectedContribution.id)).label}</span><span className="island-meta">{selectedContribution.management?.version}</span></span>
              <h2 id="contribution-title">{selectedContribution.title}</h2></div>
              <button type="button" className="island-icon-button" onClick={() => setSelectedContributionId(null)} aria-label="Close contribution details"><Icon name="close" size={14} /></button></div>
            {selectedContributionLatest?.decisionComment && <blockquote className="island-box contribution-reason"><strong>Reviewer note</strong><p>{selectedContributionLatest.decisionComment}</p></blockquote>}
            <dl className="island-kv">
              <dt>Type</dt><dd>{selectedContribution.management?.type ?? "—"}</dd>
              <dt>Department</dt><dd>{departmentName(selectedContribution.responsibleDepartmentId)}</dd>
              <dt>Readers</dt><dd>{targetReadersLabel(selectedContribution.targetReaders, departmentName)}</dd>
              {pendingChangeRequest && <><dt>Request</dt><dd>{reviewRequestPresentation(pendingChangeRequest).label} · awaiting review</dd></>}
            </dl>
            {renewals.get(selectedContribution.id)?.pending?.canDecide
              && <OnBehalfRenewalDecision key={renewals.get(selectedContribution.id)!.pending!.submissionId}
                pending={renewals.get(selectedContribution.id)!.pending!} platform={platform} organizationId={organizationId}
                onDecided={(action) => { setMessage(action === "APPROVE" ? "Renewal approved" : "Renewal rejected"); void refreshContributions(); }} />}
            {selectedContributionLatest?.withdrawal && <blockquote className="island-box contribution-reason">
              <strong>{selectedContributionLatest.withdrawal.by === "REVIEWER" ? "Withdrawn by a reviewer" : "Withdrawn by an administrator"}</strong>
              <p>{selectedContributionLatest.withdrawal.reason}</p></blockquote>}
            {selectedContributionLatest?.status === "APPROVED" && selectedContributionLatest.publicationState === "FAILED"
              && <PublicationFailureNotice failure={selectedContributionLatest.publicationFailure ?? "SYSTEM"} busy={busy}
                onRetry={() => retryPublication(selectedContributionLatest.id)} />}
            <section className="island-detail-section" aria-label="Versions"><h3>Versions</h3>
              <DocumentVersions draftId={selectedContribution.id} submissions={submissions} busy={busy} onOpen={openHistoryVersion} />
            </section>
            {selectedContributionLatest?.status === "PENDING_REVIEW" && withdrawConfirmId === selectedContributionLatest.id
              && <div className="island-box contribution-withdraw" role="alertdialog" aria-labelledby="withdraw-title" aria-describedby="withdraw-body">
                <strong id="withdraw-title">Withdraw this review request?</strong>
                <p id="withdraw-body">{pendingChangeRequest
                  ? "Reviewers will no longer see this request. The published document does not change."
                  : "Reviewers will no longer see this version. Your draft stays, and you can submit it again."}</p>
                <div className="contribution-withdraw-actions">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => setWithdrawConfirmId(null)}>Keep request</button>
                  <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy} onClick={() => withdrawSubmission(selectedContributionLatest.id)}>{busy ? "Withdrawing…" : "Withdraw request"}</button>
                </div>
              </div>}
            <div className="island-side-footer contribution-actions"><button type="button" className="primary-button" disabled={busy} onClick={() => openDraft(selectedContribution.id)}>Open draft</button>
              {selectedContributionLatest?.status === "PENDING_REVIEW" && withdrawConfirmId !== selectedContributionLatest.id
                && <button type="button" className="secondary-button" disabled={busy} onClick={() => setWithdrawConfirmId(selectedContributionLatest.id)}>Withdraw request</button>}
              {canRequestPublicationChange && renewals.get(selectedContribution.id)?.canRenew
                && <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => setRenewing(renewals.get(selectedContribution.id) ?? null)}>Renew</button>}
              {canRequestPublicationChange && <>
                <button type="button" className="secondary-button" disabled={busy} onClick={() => setChangeRequest("READER_CHANGE")}>Change readers</button>
                <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy} onClick={() => setChangeRequest("WITHDRAWAL")}>Withdraw document</button>
              </>}
              </div>
          </aside>}
        </div> : <div className="island island-empty"><h3>{drafts.length ? "No matching drafts" : "No contributions yet"}</h3>{drafts.length > 0 && <p>Try another title.</p>}<button type="button" className="secondary-button" onClick={() => openCreate("text")}>New draft</button></div>}</section>}
      </>}
    </div>
    <ActionToast message={message} onDismiss={() => setMessage("")} />
    {reportOpen && document && <ReportIssueDialog title={document.title} versionLabel={document.management?.version || document.versionLabel || "Published version"}
      busy={busy} onClose={() => setReportOpen(false)} onViewReports={() => { setReportOpen(false); setScreen("library"); setLibraryTab("reports"); }}
      onSubmit={async (description, requestKey, anchor) => {
        setBusy(true);
        try {
          const created = await createMaintenanceCase(platform, organizationId, {
            documentId: document.draftId, publishedVersionId: document.id, description, anchor,
          }, requestKey);
          return created.caseId;
        } finally { setBusy(false); }
      }} />}
    {reviewOpen && document && <ReportIssueDialog purpose="review" title={document.title} versionLabel={document.management?.version || document.versionLabel || "Published version"}
      busy={busy} onClose={() => setReviewOpen(false)} onViewReports={(caseId) => {
        setReviewOpen(false); setReviewSection("maintenance"); onOpenReviews?.(); void openMaintenanceCase(caseId, "reviews");
      }}
      onSubmit={async (description, requestKey, anchor) => {
        setBusy(true);
        try {
          const created = await createMaintenanceCase(platform, organizationId, {
            origin: "REVIEWER_INTAKE", documentId: document.draftId, publishedVersionId: document.id, description, anchor,
          }, requestKey);
          return created.caseId;
        } finally { setBusy(false); }
      }} />}
    {viewedVersion && <KnowledgeDialog title={`Version ${viewedVersion.label}`} onClose={() => setViewedVersion(null)}>
      <p className="island-meta">Read only</p>
      <div className="knowledge-version-preview">
        {viewedVersion.mimeType === "application/pdf" && viewedVersion.pdfBase64
          ? <PdfDocument base64={viewedVersion.pdfBase64} title={`Version ${viewedVersion.label}`} showToolbar={false} />
          : <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={viewedVersion.id} body={viewedVersion.body} instanceKey={viewedVersion.id} /></Suspense>}
      </div>
    </KnowledgeDialog>}
    {changeRequest && selectedContribution && <PublicationChangeDialog type={changeRequest} documentTitle={selectedContribution.title}
      documentId={selectedContribution.id} platform={platform} organizationId={organizationId}
      departments={options?.departments ?? []} onClose={() => setChangeRequest(null)}
      onSent={() => { const sent = changeRequest; setChangeRequest(null); setMessage(publicationChangeSentMessage(sent)); void refreshContributions(); }} />}
    {renewing && <RenewPublicationDialog target={renewing} platform={platform} organizationId={organizationId}
      departmentName={departmentName}
      onClose={() => setRenewing(null)}
      onSent={() => { setRenewing(null); setMessage("Renewal sent for review"); void refreshContributions(); }} />}
    {manageLinksOpen && document && <GraphRelationshipDialog
      platform={platform}
      organizationId={organizationId}
      sourceDocument={{
        documentId: document.draftId,
        title: document.title,
        version: document.management?.version || document.versionLabel || undefined,
      }}
      onClose={() => setManageLinksOpen(false)}
    />}
    {discardAction && <DiscardChangesDialog exiting={false} onCancel={() => setDiscardAction(null)} onDiscard={() => {
      discardAction(); setDiscardAction(null);
    }} />}
  </main>;
}

const publicationFailureCopy = {
  TEMPORARY: "Arden couldn't prepare this approved version because a service was briefly unavailable. Try again; it won't need another review.",
  CONTENT: "Arden couldn't read this file. Fix it in the draft and submit it again.",
  SYSTEM: "Arden couldn't prepare this approved version because of a system problem. Trying again won't help; contact your administrator.",
} as const;

/** T6.3: why an approved version did not publish, and a retry only when trying again can help. */
function PublicationFailureNotice({ failure, busy, onRetry }: {
  failure: NonNullable<KnowledgeSubmission["publicationFailure"]>; busy: boolean; onRetry: () => void;
}) {
  return <div className="island-box publication-failure" role="status">
    <strong>Not published</strong>
    <p>{publicationFailureCopy[failure]}</p>
    {failure === "TEMPORARY" && <button type="button" className="secondary-button" disabled={busy} onClick={onRetry}>
      {busy ? "Trying again…" : "Try again"}</button>}
  </div>;
}

const publicationLabels: Record<KnowledgeSubmission["publicationState"], string> = {
  NONE: "", PREPARING: "Preparing publication", ACTIVE: "Current", FAILED: "Not published",
  SUPERSEDED: "Replaced", WITHDRAWN: "Withdrawn",
};

/**
 * A document's versions are its approved submissions, named by the author's label, plus the one awaiting review.
 * Saves are not versions; rejected and withdrawn requests are not versions either.
 */
function DocumentVersions({ draftId, submissions, busy, onOpen }: {
  draftId: string; submissions: KnowledgeSubmission[]; busy: boolean;
  onOpen: (draftId: string, versionId: string, label: string) => void;
}) {
  const versions = submissions
    .filter(item => item.draftId === draftId && (item.requestType ?? "CONTENT") === "CONTENT"
      && (item.status === "PENDING_REVIEW" || item.status === "APPROVED"))
    .sort((left, right) => Date.parse(right.submittedAt) - Date.parse(left.submittedAt));
  if (!versions.length) return <p className="island-meta">No versions yet. The first approved submission becomes the first version.</p>;
  return <ol className="island-timeline">
    {versions.map((item) => {
      const label = item.management?.version?.trim() || "Not recorded";
      const state = item.status === "PENDING_REVIEW" ? statusLabel(item.status) : publicationLabels[item.publicationState] || statusLabel(item.status);
      return <li key={item.id}><button type="button" className="knowledge-version-link" disabled={busy}
        onClick={() => onOpen(draftId, item.snapshotVersionId, label)} aria-label={`View version ${label}`}>
        <strong>{label}</strong>
        <small>{state} · Submitted {new Date(item.submittedAt).toLocaleDateString()}</small>
      </button></li>;
    })}
  </ol>;
}

/** Names kept members when the reviewer narrowed a selected-member proposal. */
function approvedReadersLabel(readers: TargetReaders, departmentName: (id: string | null) => string,
  review: KnowledgeReviewDetail): string {
  if (readers.mode !== "SELECTED_MEMBERS") return targetReadersLabel(readers, departmentName);
  const names = new Map((review.proposedReaders?.members ?? []).map(member => [member.membershipId, member.displayName]));
  const known = readers.memberIds.map(id => names.get(id)).filter((name): name is string => Boolean(name));
  return known.length === readers.memberIds.length && known.length <= 3 ? known.join(", ") : targetReadersLabel(readers, departmentName);
}

/** Decision 0032: My Contributions shows validity (Expires in N days, Expired, renewal pending) for a current publication. */
export function contributionStatus(item: Parameters<typeof draftStatus>[0], latest: KnowledgeSubmission | undefined,
  renewal: PublicationRenewalState | undefined): { label: string; tone: string } {
  const base = draftStatus(item, latest);
  if (!renewal || item.hasPendingSubmission) return base;
  if (latest?.status === "PENDING_REVIEW" && latest.requestType && latest.requestType !== "RENEWAL") return base;
  const validity = renewalStatus(renewal);
  return validity.label === "Current" ? base : validity;
}

const statusChipTone: Record<string, string> = { "is-info": "tone-info", "is-success": "tone-success", "is-danger": "tone-danger", "is-attention": "tone-warning" };
function chipTone(tone: string): string { return statusChipTone[tone] ?? ""; }

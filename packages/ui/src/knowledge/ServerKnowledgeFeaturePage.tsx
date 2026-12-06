import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError, knowledgeTypeLabel, matchesPublicationScope, submittableVersion, validKnowledgeMetadata, validityStatus, parseSemanticDocument, semanticDocumentHasText,
  type KnowledgeMetadata, type SubmissionReviewPoint } from "@arden/domain";
import { WorkspaceTopbar, type ContextControlProps } from "../shared/WorkspaceTopbar";
import { SearchField } from "../shared/SearchField";
import { IslandPagination } from "../shared/IslandPagination";
import { useListPage } from "../shared/useListPage";
import { KnowledgeHeading, KnowledgeNotice } from "./KnowledgePrimitives";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import {
  ApiError, createKnowledgeDraft, decideKnowledgeReview, discardUpdateDraft, generateDraftSummary, loadKnowledgeDraft,
  withdrawKnowledgeSubmission, retryKnowledgePublication,
  listPublishedVersions, type PublishedVersionChoice, loadKnowledgeReview, loadPublishedKnowledge, type PublicationRenewalState, saveKnowledgeDraft, replaceKnowledgePdf,
  submitKnowledgeDraft, type KnowledgeDraftRecord, type KnowledgeDraftSummary, type KnowledgeReviewDetail,
  type KnowledgeSubmission, type PublishedKnowledge, type TargetReaders,
  loadKnowledgeDraftVersion,
  type KnowledgeDraftVersionRecord,
} from "../shared/api-client";
import type { Platform, PrivateNote } from "../shared/types";
import { downloadPdf, pdfFileName, pdfSizeLabel, usePdfObjectUrl } from "./PdfDocument";
import { PdfReader, type PdfReaderFocus } from "./PdfReader";
import { clearHighlight, paintHighlight, quoteRanges } from "./citationHighlight";
import { ReviewChangesSection } from "./ReviewChangesSection";
import { ReviewList, initialsOf } from "./ReviewList";
import { SubmissionReviewAi } from "./SubmissionReviewAi";
import { reviewRequestPresentation } from "./reviewRequest";
import { libraryDateLabel } from "./libraryDisplay";
import { ownerDepartment, ownerPrimaryDepartment } from "./readerSelection";
import { ResponsibleDepartmentPicker } from "./ResponsibleDepartmentPicker";
import { KnowledgeCatalogEditor } from "./KnowledgeCatalogEditor";
import { KnowledgeMasterList } from "./KnowledgeMasterList";
import { emptyLibraryFilters, todayIso } from "./KnowledgeLibraryBrowse";
import { KnowledgeHomeBrowse } from "./KnowledgeHomeBrowse";
import { SubmissionRegister } from "./SubmissionRegister";
import { PublishingDraftPicker, type PublishingSource } from "./PublishingDraftPicker";
import { NewlyPublishedSection } from "./NewlyPublishedSection";
import { useHomePublications } from "./useHomePublications";
import { useKnowledgeScreenData } from "./useKnowledgeScreenData";
import { SharedItemReader } from "./DirectShares";
import { emptySharedFilters, SharedWorkspaceList, useSharedWorkspaceBrowse } from "../personal-workspace/SharedWorkspaceList";
import { WorkspaceFileViews } from "../personal-workspace/WorkspaceBrowseControls";
import { sharedPublicationEntry, useSharedWorkspace, useSharedWorkspaceState } from "../personal-workspace/sharedWorkspace";
import { DraftAuthorFields, DraftReviewer, KnowledgeMetadataFields, editableKnowledgeMetadata, effectiveVersion, minimumVersion } from "./KnowledgeMetadataFields";
import { readerSelectionError } from "./TargetReadersField";
import { RootPdfSubmissionForm } from "./RootPdfSubmissionForm";
import { ActionToast } from "../shared/ActionToast";
import { DiscardChangesDialog } from "../shared/DiscardChangesDialog";
import { statusLabel, submissionStatus, validatePdfFile } from "./knowledgeStatus";
import { usePdfCorrectionAvailable } from "../maintenance/pdfCorrectionRuntime";
import { KnowledgeDocumentDetail } from "./KnowledgeDocumentDetail";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { DeleteDraftDialog } from "./DeleteDraftDialog";
import { ReportIssueDialog } from "../maintenance/ReportIssueDialog";
import { MyReports } from "../maintenance/MyReports";
import { MaintenanceQueue } from "../maintenance/MaintenanceQueue";
import { MaintenanceCaseScreen, type MaintenanceOriginalView } from "../maintenance/MaintenanceCaseScreen";
import { maintenanceCorrectionTasks, withdrawMaintenanceCorrection, type CorrectionTask } from "../maintenance/maintenance-client";
import { caseLoadVisible, startCaseLoad } from "../maintenance/case-load";
import { useLiveRefresh } from "../shared/useLiveRefresh";
import { useNotifications } from "../notifications/NotificationProvider";
import { describeVersionPair, formatMaintenanceVersionLabel, type VersionPair } from "../maintenance/version-pair";
import {
  cancelMaintenanceAnalysis, claimMaintenanceCase, compareMaintenanceCase, confirmMaintenanceLink, confirmMaintenancePublication, createMaintenanceCase, dismissMaintenanceLink, getMaintenanceCase, handoffMaintenanceToOwnerDepartment, linkMaintenanceCase, linkMaintenancePublication, listEligibleReviewers, listMaintenanceCasesPage,
  listMaintenanceHistory, listMaintenanceLinks, listMaintenanceLinkSuggestions, listMaintenancePublicationRequests, listMaintenanceVersions, postMaintenanceMessage, readMaintenanceAnalysis, readMaintenanceOriginal, reassignMaintenanceCase, resolveMaintenanceCase, startMaintenanceAnalysis, type AnalysisRun, type EligibleReviewer, type LinkableCase, type MaintenanceCase, type MaintenanceComparison, type MaintenanceHistory, type MaintenanceOriginal, type MaintenancePublicationRequest, type MaintenanceVersion, type RelatedCase, type SuggestedCase,
} from "../maintenance/maintenance-client";
import { ApprovedReadersField, reviewReadAccessLabel } from "./ApprovedReadersField";
import { ReviewReadAccessValue } from "./ReviewReadAccessValue";
import { KnowledgeLoading } from "./KnowledgeLoading";
import { PublicationChangeDialog, publicationChangeSentMessage, type PublicationChangeType } from "./PublicationChangeDialog";
import { OnBehalfRenewalDecision, RenewPublicationDialog } from "./RenewPublicationDialog";
import type { KnowledgeReaderTarget, KnowledgeCitationReference } from "./knowledgeCitation";
import type { KnowledgeHomeLocation, KnowledgeReviewLocation, KnowledgeRoute, KnowledgeRouteRequest, SharedWorkspaceGroup } from "./knowledgeRoute";
import { useShellBridge } from "../app/ShellBridgeContext";
import { GraphRelationshipDialog } from "../graph/GraphRelationshipDialog";

const ArdenRichTextEditor = lazy(() => import("./ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenRichTextEditor })));
const CorrectionPdfEditor = lazy(() => import("../maintenance/CorrectionPdfEditor"));
const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenDocumentView })));

function isOrganizationPublication(item: PublishedKnowledge): boolean {
  return !item.earlier && matchesPublicationScope(item.targetReaders?.mode, "ORGANIZATION");
}

/** Minimum time between window-focus refreshes of Home (deliberate Refresh and actions are not limited). */
export const focusReloadIntervalMs = 30_000;
const emptyRenewals = new Map<string, PublicationRenewalState>();

function readerValidity(item: PublishedKnowledge): { status: "EFFECTIVE" | "EXPIRING" | "EXPIRED"; expiresInDays?: number } {
  const { status, daysLeft } = validityStatus(item.management, new Date().toLocaleDateString("en-CA"));
  if (status === "Expiring soon") return { status: "EXPIRING", expiresInDays: daysLeft ?? 0 };
  return { status: status === "Current" ? "EFFECTIVE" : "EXPIRED" };
}

function DocumentSurfaceLoading() {
  return <KnowledgeLoading label="Loading document…" className="arden-document-loading" />;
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
  workspaceNotes?: readonly PrivateNote[];
  workspaceNotesLoading?: boolean;
  onOpenMyWorkspace?: () => void;
  citationTarget?: KnowledgeReaderTarget | null;
  requestedReviewId?: string | null;
  onReviewTargetHandled?: () => void;
  /** Shows a location from the address bar (browser Back/Forward or an opened link). */
  routeRequest?: KnowledgeRouteRequest | null;
  /** Reports what Home and Reviews show so the shell can keep the address bar in step. */
  onRouteChange?: (route: KnowledgeRoute, options: { replace: boolean }) => void;
  /** Called once a route request has been shown, refused or has failed. */
  onRouteSettled?: (history?: "push") => void;
  onAssignedReviewCount?: (count: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBlockingDirtyChange?: (dirty: boolean) => void;
  discardEpoch?: number;
  awaitingAssignment?: boolean;
  isAdmin?: boolean;
  canReview?: boolean;
  /** Root workspace: no own landmark or topbar (the workspace owns both). */
  embedded?: boolean;
  /** Root workspace (RW-AC5): Reviews groups pending submissions by department. */
  groupReviewsByDepartment?: boolean;
  /** Root workspace (RW-AC6): Root has no department and names the responsible department of each draft. */
  chooseResponsibleDepartment?: boolean;
  departmentMemberCounts?: Readonly<Record<string, number>>;
  onOpenAdministration?: () => void;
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
  view, active, workspaceNotes = [], workspaceNotesLoading = false, onOpenMyWorkspace, citationTarget, requestedReviewId, onReviewTargetHandled,
  routeRequest, onRouteChange, onRouteSettled,
  onAssignedReviewCount, onDirtyChange, onBlockingDirtyChange, discardEpoch = 0, awaitingAssignment = false, canReview = true,
  contextOpen, onToggleContext, onOpenReviews, groupReviewsByDepartment = false, chooseResponsibleDepartment = false,
  departmentMemberCounts, onOpenAdministration, embedded = false }: Props) {
  const shellBridge = useShellBridge();
  const subscribeChanges = useNotifications()?.subscribeChanges;
  const [manageLinksOpen, setManageLinksOpen] = useState(false);
  const home = useHomePublications(platform, organizationId);
  const sharedContext = useSharedWorkspace();
  const [managingCatalog, setManagingCatalog] = useState(false);
  const [sharedFilters, setSharedFilters] = useState(emptyLibraryFilters);
  const [draft, setDraft] = useState<KnowledgeDraftRecord | null>(null);
  const [editor, setEditor] = useState<EditorValues | null>(null);
  const [replacementPdf, setReplacementPdf] = useState<File | null>(null);
  const [correction, setCorrection] = useState<(NonNullable<KnowledgeRouteRequest["maintenanceCorrection"]> & { draftId: string }) | null>(null);
  const [draftCorrections, setDraftCorrections] = useState<{ draftId: string; items: CorrectionTask[] } | null>(null);
  const [correctionError, setCorrectionError] = useState("");
  const [correctionRetry, setCorrectionRetry] = useState(0);
  const [chosenCorrection, setChosenCorrection] = useState<{ draftId: string; requestId: string } | null>(null);
  const correctionReadEpoch = useRef(0);
  const [correctionTarget, setCorrectionTarget] = useState<{ draftId: string; version: number } | null>(null);
  const [correctionEditorDirty, setCorrectionEditorDirty] = useState(false);
  const correctionSessionEpoch = useRef(0);
  const closeCorrectionEditor = () => {
    correctionSessionEpoch.current += 1;
    setCorrectionTarget(null);
    setCorrectionEditorDirty(false);
  };
  const openCorrectionEditor = (draftId: string, version: number) => {
    correctionSessionEpoch.current += 1;
    setCorrectionTarget({ draftId, version });
  };
  const lastDiscardEpoch = useRef(discardEpoch);
  const [replacementError, setReplacementError] = useState("");
  const [draftDetailsOpen, setDraftDetailsOpen] = useState(true);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<{ message: string; recovery: "retry" | "edit" | "blocked" } | null>(null);
  const draftWorkspace = useRef<HTMLDivElement>(null);
  const draftFieldId = useId();
  const draftDetailsId = `${draftFieldId}-details`;
  const [review, setReview] = useState<KnowledgeReviewDetail | null>(null);
  const [readerVersions, setReaderVersions] = useState<PublishedVersionChoice[]>([]);
  const [readerVersionsError, setReaderVersionsError] = useState(false);
  const [readerVersionsAttempt, setReaderVersionsAttempt] = useState(0);
  const [editorPublishedVersions, setEditorPublishedVersions] = useState<PublishedVersionChoice[]>([]);
  const draftSessionEpoch = useRef(0);
  const [reviewContentTab, setReviewContentTab] = useState<"document" | "changes">("document");
  const [document, setDocument] = useState<PublishedKnowledge | null>(null);
  const [openedCitation, setOpenedCitation] = useState<(KnowledgeCitationReference & { navigationId: string }) | null>(null);
  const [creationDirty, setCreationDirty] = useState(false);
  const [draftSource, setDraftSource] = useState<{ key?: string; navigationId?: string }>({});
  const draftCreateAttempts = useRef(new Map<string, { key: string; createdId?: string }>());
  const [screen, setScreen] = useState<"library" | "master-list" | "drafts" | "submissions" | "create" | "editor" | "document" | "shared">("library");
  useEffect(() => { setDraftDetailsOpen(true); }, [screen, draft?.id]);
  const [readerBack, setReaderBack] = useState<"library" | "master-list" | "submissions">("library");
  const [editorBack, setEditorBack] = useState<"drafts" | "submissions" | "document">("drafts");
  /** Decision 0034: the directly shared private item open in the read-only reader. */
  const [sharedItemId, setSharedItemId] = useState<string | null>(null);
  const [openingSharedPublicationId, setOpeningSharedPublicationId] = useState<string | null>(null);
  const [sharedGroup, setSharedGroup] = useState<SharedWorkspaceGroup>();
  const [workspaceSharedFilters, setWorkspaceSharedFilters] = useState(emptySharedFilters);
  const [librarySection, setLibrarySection] = useState<"organization" | "shared" | "reports">("organization");
  const standaloneShared = useSharedWorkspaceState(platform, !sharedContext && librarySection === "shared" ? organizationId : null);
  const shared = sharedContext ?? standaloneShared;
  const [reportOpen, setReportOpen] = useState(false);
  const [reports, setReports] = useState<MaintenanceCase[]>([]);
  const [reportsNextCursor, setReportsNextCursor] = useState<string | null>(null);
  const [reportsLoadingMore, setReportsLoadingMore] = useState(false);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState("");
  const [reportsLoadMoreError, setReportsLoadMoreError] = useState("");
  const reportsRequestGen = useRef(0);
  const [reviewSection, setReviewSection] = useState<"publication" | "maintenance">("publication");
  const [maintenanceQueue, setMaintenanceQueue] = useState<MaintenanceCase[]>([]);
  const [maintenanceQueueNextCursor, setMaintenanceQueueNextCursor] = useState<string | null>(null);
  const [maintenanceQueueLoadingMore, setMaintenanceQueueLoadingMore] = useState(false);
  const [maintenanceFocus, setMaintenanceFocus] = useState<{ documentId: string; navigationId: string } | null>(null);
  const [maintenanceQueueLoading, setMaintenanceQueueLoading] = useState(false);
  const [maintenanceQueueError, setMaintenanceQueueError] = useState("");
  const [maintenanceQueueLoadMoreError, setMaintenanceQueueLoadMoreError] = useState("");
  const maintenanceQueueRequestGen = useRef(0);
  const [maintenanceCase, setMaintenanceCase] = useState<MaintenanceCase | null>(null);
  const [reviewerChoices, setReviewerChoices] = useState<EligibleReviewer[]>([]);
  const [maintenanceHistory, setMaintenanceHistory] = useState<MaintenanceHistory | null>(null);
  const [relatedCases, setRelatedCases] = useState<RelatedCase[]>([]);
  const [suggestedCases, setSuggestedCases] = useState<SuggestedCase[]>([]);
  const [linkableCases, setLinkableCases] = useState<LinkableCase[]>([]);
  const [maintenancePublicationRequests, setMaintenancePublicationRequests] = useState<MaintenancePublicationRequest[]>([]);
  const [analysisRun, setAnalysisRun] = useState<AnalysisRun | null>(null);
  const analysisKey = useRef<{ evidence: string; key: string } | null>(null);
  const analysisEpoch = useRef(0);
  const caseLoad = useRef({ request: 0 });
  const [maintenanceOriginal, setMaintenanceOriginal] = useState<MaintenanceOriginalView>(null);
  const linkKey = useRef<CommandKey | null>(null);
  const confirmLinkKey = useRef<CommandKey | null>(null);
  const dismissLinkKey = useRef<CommandKey | null>(null);
  const handoffKey = useRef<{ caseId: string; payload: string; revision: number; key: string } | null>(null);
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
  const suggestionsRequest = useRef(0);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState("");
  // A failed load replaces the case; a failed action stays inline so the case and typed notes remain.
  const [maintenanceActionError, setMaintenanceActionError] = useState("");
  // Reviews and Home → My reports share the case state; each shows only a case opened from it.
  const [caseSurface, setCaseSurface] = useState<"reviews" | "reports">("reviews");
  const claimKey = useRef<CommandKey | null>(null);
  const decisionKey = useRef<CommandKey | null>(null);
  const correctionWithdrawalKey = useRef<CommandKey | null>(null);
  const publicationKey = useRef<CommandKey | null>(null);
  const publicationLinkKey = useRef<CommandKey | null>(null);
  const publicationRequestKey = useRef<CommandKey | null>(null);
  const reassignKey = useRef<CommandKey | null>(null);
  const messageRequest = useRef<{ caseId: string; text: string; revision: number; key: string } | null>(null);
  const [focusContributionDocumentId, setFocusContributionDocumentId] = useState<string | null>(null);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string | null>(null);
  const [draftToDelete, setDraftToDelete] = useState<KnowledgeDraftSummary | null>(null);
  useEffect(() => { setDraftToDelete(null); }, [active, organizationId, screen]);
  const [viewedVersion, setViewedVersion] = useState<(KnowledgeDraftVersionRecord & { label: string }) | null>(null);
  const [loadingVersion, setLoadingVersion] = useState(false);
  const viewedVersionRequest = useRef(0);
  const [queries, setQueries] = useState({ shared: "", drafts: "", submissions: "", "master-list": "" });
  const [masterFilters, setMasterFilters] = useState(emptyLibraryFilters);
  const searchScope = screen === "drafts" || screen === "submissions" || screen === "master-list" ? screen
    : screen === "library" && librarySection === "shared" ? "shared" : null;
  const query = searchScope ? queries[searchScope] : "";
  const setQuery = (value: string) => {
    if (searchScope) setQueries(previous => ({ ...previous, [searchScope]: value }));
  };
  const viewInGraph = shellBridge
    ? (documentId: string) => shellBridge.dispatchGraphIntent({ type: "focus_nodes", documentIds: [documentId] }) : undefined;
  const [busy, setBusy] = useState(false);
  useEffect(() => () => {
    analysisEpoch.current++;
    caseLoad.current.request++;
    reportsRequestGen.current++;
    maintenanceQueueRequestGen.current++;
    // Strict Mode replays setup after cleanup; allow its new reads to own the initial route again.
    handledRoute.current = null;
    requestedReviewHandled.current = null;
  }, [organizationId]);
  const [pendingAction, setPendingAction] = useState<"open-draft" | "open-review" | "submit-draft" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [autosave, setAutosave] = useState<{ state: "idle" | "saving" | "saved" | "error" | "conflict"; message?: string }>({ state: "idle" });
  const [summarizingDraft, setSummarizingDraft] = useState(false);
  const [summaryDraftError, setSummaryDraftError] = useState("");
  const summaryInputRef = useRef<HTMLTextAreaElement>(null);
  const pendingSummaryFocus = useRef(false);
  /** Changes only when a draft is loaded, so the text editor is not rebuilt by its own saves. */
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [comment, setComment] = useState("");
  const [commentSubmitted, setCommentSubmitted] = useState(false);
  const [decisionToConfirm, setDecisionToConfirm] = useState<"APPROVE" | "REJECT" | null>(null);
  /** T2.2: null approves the proposed readers as they are; otherwise the narrowed selection. */
  const [approvedReaders, setApprovedReaders] = useState<TargetReaders | null>(null);
  const [editingReadAccess, setEditingReadAccess] = useState(false);
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  /** T6.4: the change the author is asking a reviewer to make to a published document. */
  const [changeRequest, setChangeRequest] = useState<{ type: PublicationChangeType; id: string; title: string } | null>(null);
  const submitRequestKey = useRef<{ draftId: string; version: number; correctionId?: string; key: string } | null>(null);
  const decisionRequest = useRef<{ action: "APPROVE" | "REJECT"; readers: string; key: string } | null>(null);
  const openedCitationId = useRef<string | null>(null);
  const requestedReviewHandled = useRef<string | null>(null);
  const handledRoute = useRef<string | null>(null);
  const decisionReason = useRef<HTMLTextAreaElement>(null);
  const approveReviewButton = useRef<HTMLButtonElement>(null);
  const rejectReviewButton = useRef<HTMLButtonElement>(null);
  const cancelReviewButton = useRef<HTMLButtonElement>(null);
  const reviewBodyRef = useRef<HTMLDivElement>(null);
  const [reviewSource, setReviewSource] = useState<{
    key: string; citation: SubmissionReviewPoint["citation"]; focus: PdfReaderFocus;
  } | null>(null);
  const [missingReviewSource, setMissingReviewSource] = useState<PdfReaderFocus | null>(null);
  const pendingNextReview = useRef<string | null>(null);
  const readerReturnId = useRef<string | null>(null);
  const replaceRoute = useRef(false);
  useEffect(() => {
    if ((screen !== "library" && screen !== "master-list") || !readerReturnId.current) return;
    const id = readerReturnId.current;
    readerReturnId.current = null;
    const opener = [...window.document.querySelectorAll<HTMLButtonElement>("button[data-publication-id]")]
      .find(button => button.dataset.publicationId === id);
    (opener ?? window.document.getElementById("arden-main"))?.focus();
  }, [screen]);

  const [renewing, setRenewing] = useState<PublicationRenewalState | null>(null);
  const incomingRoute = routeRequest?.navigationId !== handledRoute.current ? routeRequest?.location.kind : undefined;
  const homeActive = active && view === "knowledge";
  const onLibrary = homeActive && screen === "library"
    && (!incomingRoute || incomingRoute === "home");
  const homeBrowse = onLibrary && librarySection !== "reports" && !openingSharedPublicationId;
  const masterBrowse = homeActive && screen === "master-list" && (!incomingRoute || incomingRoute === "master-list");
  const draftList = homeActive && screen === "drafts" && (!incomingRoute || incomingRoute === "drafts");
  const submissionHistory = homeActive && screen === "submissions" && (!incomingRoute || incomingRoute === "submissions");
  const publicationReviews = active && view === "review-queue" && reviewSection === "publication"
    && incomingRoute !== "maintenance" && incomingRoute !== "maintenance-case";
  const trackReviews = canReview && !awaitingAssignment && (publicationReviews || Boolean(onAssignedReviewCount));
  const reviewAllowed = canReview && !awaitingAssignment;
  const reviewAccess = useRef({ allowed: reviewAllowed, epoch: 0 });
  if (reviewAccess.current.allowed !== reviewAllowed) reviewAccess.current = { allowed: reviewAllowed, epoch: reviewAccess.current.epoch + 1 };
  const maintenanceActive = active && ((view === "review-queue" && reviewSection === "maintenance" && reviewAllowed)
    || (onLibrary && librarySection === "reports"));
  const maintenanceVisible = useRef(maintenanceActive);
  maintenanceVisible.current = maintenanceActive;
  const readCurrentReview = useCallback(async (id: string) => {
    if (!reviewAccess.current.allowed) return null;
    const epoch = ++reviewAccess.current.epoch;
    const loaded = await loadKnowledgeReview(platform, organizationId, id);
    return reviewAccess.current.allowed && epoch === reviewAccess.current.epoch ? loaded : null;
  }, [platform, organizationId]);
  useEffect(() => () => { reviewAccess.current.epoch++; }, [organizationId]);
  const { reviewBoard, contributions, drafts: draftRequest, submissions: submissionRequest,
    renewals: renewalRequest, uploads: uploadRequest, catalog: catalogRequest, options: optionsRequest } =
    useKnowledgeScreenData(platform, organizationId, {
      reviews: trackReviews,
      contributions: draftList || (homeActive && screen === "editor"),
      documentOwnership: submissionHistory || (homeActive && screen === "document"),
      uploadedPdfs: embedded && homeActive && screen === "create",
      publicationManagement: submissionHistory && Boolean(selectedSubmissionId || focusContributionDocumentId),
      submissionHistory,
      catalog: (homeBrowse && librarySection === "organization") || masterBrowse,
      metadata: homeActive || (active && view === "review-queue" && (Boolean(review) || reviewSection === "maintenance")),
    });
  const drafts = draftRequest.data ?? [];
  const submissions = submissionRequest.data ?? [];
  const latestByDraft = new Map<string, KnowledgeSubmission>();
  const latestContentByDraft = new Map<string, KnowledgeSubmission>();
  for (const submission of submissions) {
    const previous = latestByDraft.get(submission.draftId);
    if (!previous || Date.parse(submission.submittedAt) > Date.parse(previous.submittedAt)) latestByDraft.set(submission.draftId, submission);
    if ((submission.requestType ?? "CONTENT") === "CONTENT") {
      const previousContent = latestContentByDraft.get(submission.draftId);
      if (!previousContent || Date.parse(submission.submittedAt) > Date.parse(previousContent.submittedAt)) latestContentByDraft.set(submission.draftId, submission);
    }
  }
  const latestContent = draft ? latestContentByDraft.get(draft.id) : undefined;
  const selectedSubmission = focusContributionDocumentId ? latestByDraft.get(focusContributionDocumentId)
    : submissions.find(item => item.id === selectedSubmissionId);
  const selectSubmission = (id: string | null) => {
    setFocusContributionDocumentId(null);
    setSelectedSubmissionId(id);
  };
  const reviews = reviewBoard.data?.items ?? [];
  const decidedReviews = reviewBoard.data?.decided ?? [];
  const options = optionsRequest.data;
  const catalog = catalogRequest.data ?? null;
  const catalogError = catalogRequest.error ? "Couldn’t load handbooks." : "";
  const renewals = renewalRequest.data ?? emptyRenewals;
  const refreshReviews = reviewBoard.refresh;
  const refreshHome = useCallback(async () => {
    await Promise.all([home.refresh("organization"), catalogRequest.refresh()]);
  }, [home.refresh, catalogRequest.refresh]);
  const refreshMasterList = useCallback(async () => {
    await Promise.all([home.refresh("organization"), catalogRequest.refresh()]);
  }, [home.refresh, catalogRequest.refresh]);
  const refreshContributions = async () => {
    await Promise.all([contributions.refresh(), renewalRequest.refresh()]);
  };
  const refreshShared = useCallback(async () => {
    shared.refresh();
    await home.refresh("other");
  }, [home.refresh, shared.refresh]);
  useEffect(() => {
    if (!homeBrowse) return;
    if (librarySection === "shared") void home.refresh("other");
    else void home.refresh("organization");
  }, [homeBrowse, librarySection, home.refresh]);
  useEffect(() => { if (masterBrowse) void home.refresh("organization"); }, [masterBrowse, home.refresh]);
  const clearReviewBoard = reviewBoard.clear;
  useEffect(() => {
    if (!reviewAllowed) {
      clearReviewBoard(); onAssignedReviewCount?.(0); setReview(null); setComment(""); setCommentSubmitted(false);
      setDecisionToConfirm(null); pendingNextReview.current = null; decisionRequest.current = null;
      return;
    }
    if (reviewBoard.data) onAssignedReviewCount?.(reviewBoard.data.items.length);
    if (reviewBoard.error instanceof ApiError && [401, 403, 404].includes(reviewBoard.error.status)) onAssignedReviewCount?.(0);
  }, [reviewAllowed, clearReviewBoard, reviewBoard.data, reviewBoard.error, onAssignedReviewCount]);
  const liveReview = useRef({ review, busy });
  liveReview.current = { review, busy };
  useLiveRefresh(trackReviews ? `${organizationId}:reviews` : null, async (isCurrent) => {
    await refreshReviews();
    if (!isCurrent()) return;
    const selected = liveReview.current.review;
    if (!publicationReviews || !selected || liveReview.current.busy) return;
    try {
      const next = await loadKnowledgeReview(platform, organizationId, selected.id);
      if (isCurrent() && liveReview.current.review === selected && !liveReview.current.busy) setReview(next);
    } catch (caught) {
      if (!isCurrent() || liveReview.current.review !== selected) return;
      if (caught instanceof ApiError && [401, 403, 404].includes(caught.status)) setReview(null);
      else setError(errorMessage(caught));
    }
  }, subscribeChanges);
  useEffect(() => {
    if (managingCatalog && !catalogRequest.loading && !catalog?.canManage) setManagingCatalog(false);
  }, [managingCatalog, catalogRequest.loading, catalog?.canManage]);

  const loadReports = useCallback(async () => {
    const gen = ++reportsRequestGen.current;
    setReportsLoading(true);
    setReportsLoadingMore(false);
    setReportsError("");
    setReportsLoadMoreError("");
    try {
      const page = await listMaintenanceCasesPage(platform, organizationId, "mine", { limit: 50 });
      if (reportsRequestGen.current !== gen) return;
      setReports(page.items);
      setReportsNextCursor(page.nextCursor);
    } catch (caught) {
      if (reportsRequestGen.current !== gen) return;
      setReportsError(errorMessage(caught));
    } finally {
      if (reportsRequestGen.current === gen) setReportsLoading(false);
    }
  }, [platform, organizationId]);
  const loadMoreReports = useCallback(async () => {
    if (!reportsNextCursor || reportsLoading || reportsLoadingMore) return;
    const gen = ++reportsRequestGen.current;
    setReportsLoadingMore(true);
    setReportsLoadMoreError("");
    try {
      const page = await listMaintenanceCasesPage(platform, organizationId, "mine", { cursor: reportsNextCursor, limit: 50 });
      if (reportsRequestGen.current !== gen) return;
      setReports((current) => {
        const seen = new Set(current.map((item) => item.caseId));
        return [...current, ...page.items.filter((item) => !seen.has(item.caseId))];
      });
      setReportsNextCursor(page.nextCursor);
    } catch (caught) {
      if (reportsRequestGen.current !== gen) return;
      setReportsLoadMoreError(errorMessage(caught));
    } finally {
      if (reportsRequestGen.current === gen) setReportsLoadingMore(false);
    }
  }, [platform, organizationId, reportsNextCursor, reportsLoading, reportsLoadingMore]);
  const loadMaintenanceQueue = useCallback(async () => {
    const gen = ++maintenanceQueueRequestGen.current;
    setMaintenanceQueueLoading(true);
    setMaintenanceQueueLoadingMore(false);
    setMaintenanceQueueError("");
    setMaintenanceQueueLoadMoreError("");
    try {
      const page = await listMaintenanceCasesPage(platform, organizationId, "queue", { limit: 50 });
      if (maintenanceQueueRequestGen.current !== gen) return;
      setMaintenanceQueue(page.items);
      setMaintenanceQueueNextCursor(page.nextCursor);
    } catch (caught) {
      if (maintenanceQueueRequestGen.current !== gen) return;
      setMaintenanceQueueError(errorMessage(caught));
    } finally {
      if (maintenanceQueueRequestGen.current === gen) setMaintenanceQueueLoading(false);
    }
  }, [platform, organizationId]);
  const loadMoreMaintenanceQueue = useCallback(async () => {
    if (!maintenanceQueueNextCursor || maintenanceQueueLoading || maintenanceQueueLoadingMore) return;
    const gen = ++maintenanceQueueRequestGen.current;
    setMaintenanceQueueLoadingMore(true);
    setMaintenanceQueueLoadMoreError("");
    try {
      const page = await listMaintenanceCasesPage(platform, organizationId, "queue", { cursor: maintenanceQueueNextCursor, limit: 50 });
      if (maintenanceQueueRequestGen.current !== gen) return;
      setMaintenanceQueue((current) => {
        const seen = new Set(current.map((item) => item.caseId));
        return [...current, ...page.items.filter((item) => !seen.has(item.caseId))];
      });
      setMaintenanceQueueNextCursor(page.nextCursor);
    } catch (caught) {
      if (maintenanceQueueRequestGen.current !== gen) return;
      setMaintenanceQueueLoadMoreError(errorMessage(caught));
    } finally {
      if (maintenanceQueueRequestGen.current === gen) setMaintenanceQueueLoadingMore(false);
    }
  }, [platform, organizationId, maintenanceQueueNextCursor, maintenanceQueueLoading, maintenanceQueueLoadingMore]);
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
  const refreshVersionComparison = useCallback(async (item: MaintenanceCase, request: number, isCurrent: () => boolean = () => true) => {
    const current = () => isCurrent() && caseLoad.current.request === request;
    try {
      const { items } = await listMaintenanceVersions(platform, organizationId, item.caseId);
      if (!current()) return;
      maintenanceVersions.current = items;
      const reported = items.findIndex(version => version.publishedVersionId === item.publishedVersionId);
      const applicable = item.publicationProof?.state === "applicable" && item.publicationProof.outcome === "UPDATED"
        ? items.findIndex(version => version.publishedVersionId === item.publicationProof?.publishedVersionId) : -1;
      const start = reported >= 0 && reported < items.length - 1 ? reported : Math.max(0, reported - 1);
      await applyVersionPair(item.caseId, items, start, request, item.publishedVersionId, applicable > start ? applicable : start + 1);
    } catch {
      if (!current()) return;
      setVersionPair(null);
      setMaintenanceComparison({ unavailable: true });
    }
  }, [platform, organizationId, applyVersionPair]);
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
  const toOriginalView = (
    result: MaintenanceOriginal,
    label: string,
    options?: { focusId?: number; focusQuote?: string; focusPage?: number },
  ): MaintenanceOriginalView => {
    const focusId = options?.focusId;
    const focusQuote = options?.focusQuote?.trim() ? options.focusQuote : undefined;
    const focusPage = options?.focusPage;
    if (result.unavailable) return { unavailable: true, label, ...(focusId !== undefined ? { focusId } : {}) };
    if (result.mimeType === "application/pdf" && result.pdfBase64) {
      return {
        unavailable: false,
        label,
        versionId: result.publishedVersionId,
        mimeType: "application/pdf",
        pdfBase64: result.pdfBase64,
        ...(focusQuote || focusPage ? { focus: { excerpt: focusQuote ?? "", ...(focusPage ? { page: focusPage, samePage: true } : {}) } } : {}),
        ...(focusId !== undefined ? { focusId } : {}),
      };
    }
    return {
      unavailable: false,
      label,
      versionId: result.publishedVersionId,
      text: result.text ?? "",
      ...(focusQuote ? { focusQuote } : {}),
      ...(focusId !== undefined ? { focusId } : {}),
    };
  };
  const openExactOriginal = useCallback((versionId: string, label: string, focusQuote?: string, focusPage?: number) => {
    if (!maintenanceCase) return;
    const request = caseLoad.current.request;
    const opening = ++originalRequest.current;
    const caseId = maintenanceCase.caseId;
    const current = () => caseLoad.current.request === request && originalRequest.current === opening;
    void readMaintenanceOriginal(platform, organizationId, caseId, versionId)
      .then((result: MaintenanceOriginal) => {
        if (!current()) return;
        setMaintenanceOriginal(toOriginalView(result, label, { focusId: opening, focusQuote, focusPage }));
      })
      .catch(() => { if (current()) setMaintenanceOriginal({ unavailable: true, label, focusId: opening }); });
  }, [maintenanceCase, organizationId, platform]);
  const openOriginal = (which: "earlier" | "later", quote?: string) => {
    const version = maintenanceVersions.current[which === "later" ? maintenancePairTo.current : maintenancePairIndex.current];
    if (version) openExactOriginal(version.publishedVersionId, formatMaintenanceVersionLabel(version), quote);
  };
  const openReported = () => {
    const pinned = maintenanceCase?.publishedVersionId;
    if (!pinned) return;
    const version = maintenanceVersions.current.find((item) => item.publishedVersionId === pinned);
    openExactOriginal(pinned, version ? formatMaintenanceVersionLabel(version) : "Reported version");
  };
  const openCitation = (versionId: string, quote?: string) => {
    const version = maintenanceVersions.current.find((item) => item.publishedVersionId === versionId);
    openExactOriginal(versionId, version ? formatMaintenanceVersionLabel(version) : "Cited version", quote);
  };
  /** Reads a queued or running analysis until it settles; a newer start, another case or leaving stops it. */
  const followAnalysis = useCallback(async (caseId: string, request: number, waitFirst = false) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (waitFirst || attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      if (analysisEpoch.current !== request || window.document.hidden || !maintenanceVisible.current) return;
      const next = await readMaintenanceAnalysis(platform, organizationId, caseId);
      if (analysisEpoch.current !== request || window.document.hidden || !maintenanceVisible.current) return;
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
    setSuggestedCases([]);
    setLinkableCases([]);
    setMaintenancePublicationRequests([]);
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
    confirmLinkKey.current = null;
    dismissLinkKey.current = null;
    handoffKey.current = null;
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
        const sugSeq = ++suggestionsRequest.current;
        void listMaintenanceLinkSuggestions(platform, organizationId, loaded.item.caseId)
          .then((result) => {
            if (caseLoad.current.request !== request || suggestionsRequest.current !== sugSeq) return;
            setSuggestedCases(result.suggestions);
            setLinkableCases(result.linkableCases);
          })
          .catch(() => undefined);
        void listMaintenancePublicationRequests(platform, organizationId, loaded.item.caseId)
          .then((result) => {
            if (caseLoad.current.request !== request) return;
            setMaintenancePublicationRequests(result.items);
          })
          .catch(() => undefined);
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
        await refreshVersionComparison(loaded.item, request);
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
  }, [platform, organizationId, refreshVersionComparison, followAnalysis, clearMaintenanceCaseView]);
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
    const caseId = requestedCaseId.current;
    const previous = maintenanceCase;
    if (!caseId || caseLoad.current.request !== request) return;
    setMaintenanceActionError(message);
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
  const currentCaseViewRequest = caseLoad.current.request;
  const reloadDiscussionCase = () => void reloadMaintenanceInPlace(currentCaseViewRequest, "");
  const leaveMaintenanceCase = () => {
    clearMaintenanceCaseView();
    requestedCaseId.current = null;
    setMaintenanceError(""); setMaintenanceActionError(""); setMaintenanceLoading(false);
  };
  const retryMaintenanceCase = (fallback: () => Promise<void>) => {
    if (requestedCaseId.current) void openMaintenanceCase(requestedCaseId.current, caseSurface);
    else void fallback();
  };
  const liveCase = useRef({ item: maintenanceCase, busy });
  liveCase.current = { item: maintenanceCase, busy };
  useEffect(() => {
    if (!reviewAllowed) {
      maintenanceQueueRequestGen.current++;
      setMaintenanceQueue([]); setMaintenanceQueueNextCursor(null); setMaintenanceQueueLoading(false); setMaintenanceQueueLoadingMore(false);
      if (caseSurface === "reviews") {
        clearMaintenanceCaseView();
        setMaintenanceError("Review access is no longer available.");
      }
    }
  }, [reviewAllowed, caseSurface, clearMaintenanceCaseView]);
  useLiveRefresh(maintenanceActive ? `${organizationId}:maintenance:${caseSurface}:${maintenanceCase?.caseId ?? "list"}` : null,
    async (isCurrent) => {
      if (liveCase.current.busy || maintenanceLoading) return;
      const caseId = requestedCaseId.current;
      if (!caseId) {
        // Refresh the loaded pages without remounting the queue or dropping its filters/scroll position.
        const mine = view !== "review-queue";
        if (mine ? reportsLoading || reportsLoadingMore : maintenanceQueueLoading || maintenanceQueueLoadingMore) return;
        const request = mine ? ++reportsRequestGen.current : ++maintenanceQueueRequestGen.current;
        const current = () => isCurrent() && request === (mine ? reportsRequestGen.current : maintenanceQueueRequestGen.current);
        try {
          const items: MaintenanceCase[] = [];
          let cursor: string | null = null;
          const loadedCount = mine ? reports.length : maintenanceQueue.length;
          do {
            const page = await listMaintenanceCasesPage(platform, organizationId, mine ? "mine" : "queue", { limit: 50, ...(cursor ? { cursor } : {}) });
            if (!current()) return;
            items.push(...page.items); cursor = page.nextCursor;
          } while (cursor && items.length < loadedCount);
          if (mine) { setReports(items); setReportsNextCursor(cursor); setReportsError(""); }
          else { setMaintenanceQueue(items); setMaintenanceQueueNextCursor(cursor); setMaintenanceQueueError(""); }
        } catch (caught) {
          if (!current()) return;
          const denied = caught instanceof ApiError && [401, 403, 404].includes(caught.status);
          if (mine) { if (denied) setReports([]); setReportsError(errorMessage(caught)); }
          else { if (denied) setMaintenanceQueue([]); setMaintenanceQueueError(errorMessage(caught)); }
        } finally {
          if (current()) { if (mine) setReportsLoading(false); else setMaintenanceQueueLoading(false); }
        }
        return;
      }
      const request = caseLoad.current.request;
      const previous = liveCase.current.item;
      const analysisRequest = analysisEpoch.current;
      const current = () => isCurrent() && request === caseLoad.current.request && caseId === requestedCaseId.current
        && liveCase.current.item === previous && !liveCase.current.busy;
      try {
        const item = await getMaintenanceCase(platform, organizationId, caseId);
        if (!current()) return;
        if (!previous || previous.kind !== item.kind || Boolean(previous.needsReassignment) !== Boolean(item.needsReassignment)) {
          await openMaintenanceCase(caseId, caseSurface); return;
        }
        const firstPage = await listMaintenanceHistory(platform, organizationId, caseId);
        const history = { items: [...firstPage.items], nextCursor: firstPage.nextCursor };
        // The history API is oldest-first. Reach the newest events instead of replacing loaded history with page one.
        while (history.nextCursor) {
          if (!current()) return;
          const page = await listMaintenanceHistory(platform, organizationId, caseId, history.nextCursor);
          history.items.push(...page.items); history.nextCursor = page.nextCursor;
        }
        if (!current()) return;
        const loaded = caseLoadVisible(caseLoad.current, request, item, history);
        if (!loaded) return;
        historyEpoch.current++;
        setMaintenanceCase(loaded.item); setMaintenanceHistory(loaded.history);
        setMaintenanceActionError("");
        if (item.kind === "assigned" || item.kind === "queue") {
          const versionId = item.publicationProof?.publishedVersionId;
          const proofChanged = versionId !== previous.publicationProof?.publishedVersionId
            || item.publicationProof?.state !== previous.publicationProof?.state;
          const comparisonMissing = Boolean(versionId && item.publicationProof?.state === "applicable"
            && item.publicationProof.outcome === "UPDATED"
            && !maintenanceVersions.current.some(version => version.current && version.publishedVersionId === versionId));
          if (item.kind === "assigned" && (proofChanged || comparisonMissing)) {
            comparisonRequest.current++;
            originalRequest.current++;
            maintenanceVersions.current = [];
            setMaintenanceOriginal(null);
            setVersionPair(null);
            setMaintenanceComparison({ unavailable: true });
            void refreshVersionComparison(item, request, () => isCurrent() && !liveCase.current.busy);
          }
          const [links, suggestions, publications, analysis, reviewers] = await Promise.allSettled([
            listMaintenanceLinks(platform, organizationId, caseId), listMaintenanceLinkSuggestions(platform, organizationId, caseId),
            listMaintenancePublicationRequests(platform, organizationId, caseId), item.kind === "assigned"
              ? readMaintenanceAnalysis(platform, organizationId, caseId) : Promise.resolve(null),
            item.canReassign ? listEligibleReviewers(platform, organizationId, caseId) : Promise.resolve([]),
          ]);
          if (!isCurrent() || request !== caseLoad.current.request || liveCase.current.busy
            || (liveCase.current.item !== previous && liveCase.current.item !== loaded.item)) return;
          if (links.status === "fulfilled") setRelatedCases(links.value.items); else setRelatedCases([]);
          if (suggestions.status === "fulfilled") { setSuggestedCases(suggestions.value.suggestions); setLinkableCases(suggestions.value.linkableCases); }
          else { setSuggestedCases([]); setLinkableCases([]); }
          if (publications.status === "fulfilled") setMaintenancePublicationRequests(publications.value.items); else setMaintenancePublicationRequests([]);
          setReviewerChoices(reviewers.status === "fulfilled" ? reviewers.value : []);
          if (analysis.status === "fulfilled" && analysisEpoch.current === analysisRequest) {
            if (analysis.value?.state !== "queued" && analysis.value?.state !== "running") analysisEpoch.current++;
            setAnalysisRun(analysis.value);
          } else if (analysis.status === "rejected" && analysis.reason instanceof ApiError
            && [401, 403, 404].includes(analysis.reason.status) && analysisEpoch.current === analysisRequest) {
            analysisEpoch.current++; setAnalysisRun(null);
          }
          // A case with no analysis run returns MAINTENANCE_UNAVAILABLE from the optional analysis lookup.
          const analysisReadFailed = analysis.status === "rejected"
            && !(analysis.reason instanceof ApiError && analysis.reason.status === 404
              && analysis.reason.code === "MAINTENANCE_UNAVAILABLE");
          if (analysisReadFailed || [links, suggestions, publications, reviewers].some(result => result.status === "rejected")) {
            setMaintenanceActionError("Some case updates could not be loaded. Updates will retry automatically.");
          }
        }
      } catch (caught) {
        if (!current()) return;
        if (caught instanceof ApiError && [401, 403, 404].includes(caught.status)) {
          clearMaintenanceCaseView(); setMaintenanceError(errorMessage(caught));
        } else setMaintenanceActionError(errorMessage(caught));
      }
    }, subscribeChanges);
  /** One case write: stale results and errors never reach a different case opened meanwhile. */
  const runCaseWrite = async (write: () => Promise<MaintenanceCase>, after?: (next: MaintenanceCase, request: number) => Promise<void>) => {
    const request = caseLoad.current.request;
    setBusy(true);
    setMaintenanceActionError("");
    try {
      const next = await write();
      try {
        await refreshMaintenance(next, request);
        await after?.(next, request);
      } catch {
        if (caseLoad.current.request === request) {
          setMaintenanceCase(next);
          setMaintenanceActionError("The change was saved. Some case details could not refresh.");
        }
      }
      return true;
    } catch (caught) {
      if (caseLoad.current.request === request) void reloadMaintenanceInPlace(request, caseActionError(caught));
      return false;
    } finally {
      setBusy(false);
    }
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
  useEffect(() => { setReportOpen(false); setMaintenanceCase(null); setMaintenanceHistory(null); setRelatedCases([]); setMaintenanceComparison(null); setVersionPair(null); setReviewerChoices([]); setReportsNextCursor(null); setMaintenanceQueueNextCursor(null); }, [organizationId]);
  useEffect(() => { if (onLibrary && librarySection === "reports") void loadReports(); }, [onLibrary, librarySection, loadReports]);
  useEffect(() => {
    if (reviewAllowed && active && view === "review-queue" && reviewSection === "maintenance" && (!maintenanceCase || caseSurface !== "reviews")) void loadMaintenanceQueue();
  }, [reviewAllowed, active, view, reviewSection, maintenanceCase, caseSurface, loadMaintenanceQueue]);

  const lastFocusRefresh = useRef(0);
  useEffect(() => {
    if (!homeBrowse && !masterBrowse && !draftList && !submissionHistory) return;
    lastFocusRefresh.current = Date.now();
    const onFocus = () => {
      if (Date.now() - lastFocusRefresh.current < focusReloadIntervalMs) return;
      lastFocusRefresh.current = Date.now();
      if (homeBrowse && librarySection === "shared") void home.refresh("other");
      else if (homeBrowse) void refreshHome();
      if (masterBrowse) void refreshMasterList();
      if (draftList) void contributions.refresh();
      if (submissionHistory) { void contributions.refresh(); void renewalRequest.refresh(); }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [homeBrowse, masterBrowse, publicationReviews, draftList, submissionHistory, librarySection, home.refresh, refreshHome, refreshMasterList,
    refreshReviews, contributions.refresh, renewalRequest.refresh]);

  const historyDraftId = screen === "editor" ? draft?.id ?? null
    : screen === "submissions" ? selectedSubmission?.draftId ?? null : null;
  const historySubmissionId = screen === "submissions" ? selectedSubmission?.id ?? null : null;
  const historyContext = useRef({ active, organizationId, historyDraftId, historySubmissionId });
  historyContext.current = { active, organizationId, historyDraftId, historySubmissionId };
  useEffect(() => {
    viewedVersionRequest.current += 1;
    setViewedVersion(null);
    setLoadingVersion(false);
  }, [active, historyDraftId, historySubmissionId, organizationId]);

  const run = async (action: () => Promise<void>, kind: typeof pendingAction = null) => {
    setBusy(true); setError(""); setMessage("");
    setPendingAction(kind);
    try { await action(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); setPendingAction(null); }
  };

  const openDraft = (id: string, backTo?: "drafts" | "submissions" | "document", draftOptions?: {
    focusSummary?: boolean; correction?: KnowledgeRouteRequest["maintenanceCorrection"];
  }) => run(async () => {
    draftSessionEpoch.current += 1;
    const loaded = await loadKnowledgeDraft(platform, organizationId, id);
    setCorrection(draftOptions?.correction ? { ...draftOptions.correction, draftId: id } : null);
    setChosenCorrection(null);
    closeCorrectionEditor();
    if (screen !== "editor") setEditorBack(backTo ?? (screen === "submissions" || embedded ? "submissions" : "drafts"));
    setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
    setSummaryDraftError(""); setSummarizingDraft(false);
    submitRequestKey.current = null;
    savedValues.current = null;
    if (draftOptions?.focusSummary) {
      pendingSummaryFocus.current = true;
      setDraftDetailsOpen(true);
    }
    setDraft(loaded); setEditor(valuesFromDraft(loaded)); setScreen("editor");
    setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
  }, "open-draft");

  useEffect(() => {
    if (screen !== "editor" || !pendingSummaryFocus.current) return;
    pendingSummaryFocus.current = false;
    requestAnimationFrame(() => summaryInputRef.current?.focus());
  }, [screen, editorEpoch]);
  const openHistoryVersion = (draftId: string, versionId: string, label: string) => {
    const request = ++viewedVersionRequest.current;
    const requestedOrganizationId = organizationId;
    setLoadingVersion(true);
    setError("");
    void loadKnowledgeDraftVersion(platform, requestedOrganizationId, draftId, versionId)
      .then((loaded) => {
        const current = historyContext.current;
        if (request === viewedVersionRequest.current && current.active
          && current.organizationId === requestedOrganizationId && current.historyDraftId === draftId
          && current.historySubmissionId === historySubmissionId) {
          setViewedVersion({ ...loaded, label });
        }
      })
      .catch((cause) => {
        const current = historyContext.current;
        if (request === viewedVersionRequest.current && current.active
          && current.organizationId === requestedOrganizationId && current.historyDraftId === draftId
          && current.historySubmissionId === historySubmissionId) {
          setError(errorMessage(cause));
        }
      }).finally(() => {
        if (request === viewedVersionRequest.current) setLoadingVersion(false);
      });
  };

  const finishCreation = (saved: KnowledgeDraftRecord, submission?: KnowledgeSubmission) => {
    draftSessionEpoch.current += 1;
    setSummarizingDraft(false);
    setSummaryDraftError("");
    replaceRoute.current = true;
    setEditorBack(embedded ? "submissions" : "drafts");
    setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
    submitRequestKey.current = null;
    savedValues.current = null;
    setDraft(saved); setEditor(valuesFromDraft(saved)); setScreen("editor");
    setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
    setMessage(submission ? statusLabel(submission.status) : "Draft saved");
  };

  const creatingDraft = useRef(false);
  const createPublishingDraft = (source: PublishingSource) => {
    if (creatingDraft.current) return;
    creatingDraft.current = true;
    void run(async () => {
      const request = source.key;
      const attempt = draftCreateAttempts.current.get(request) ?? { key: crypto.randomUUID() };
      draftCreateAttempts.current.set(request, attempt);
      try {
        attempt.createdId ??= (await createKnowledgeDraft(platform, organizationId, source.versionId, undefined, attempt.key)).id;
        const loaded = await loadKnowledgeDraft(platform, organizationId, attempt.createdId);
        draftCreateAttempts.current.delete(request);
        finishCreation(loaded);
      } catch (cause) {
        // If the request completed but the response was lost, the same key reopens that draft.
        if (!attempt.createdId && cause instanceof ApiError && cause.status >= 400 && cause.status < 500) {
          draftCreateAttempts.current.delete(request);
        }
        throw cause;
      }
    }).finally(() => { creatingDraft.current = false; });
  };

  // Decision 0040: the editor saves itself and Submit is the author's only action. A save overwrites the
  // draft's open version, so frequent saves add no versions; a save never resets what was typed meanwhile.
  const latestDraft = useRef(draft); latestDraft.current = draft;
  const correctionDraftId = draft?.hasPublishedVersion ? draft.id : undefined;
  const loadCorrectionTasks = useCallback(async (id: string, isCurrent: () => boolean) => {
    const read = ++correctionReadEpoch.current;
    const current = () => isCurrent() && read === correctionReadEpoch.current && latestDraft.current?.id === id;
    try {
      const result = await maintenanceCorrectionTasks(platform, organizationId, id);
      if (current()) {
        setDraftCorrections({ draftId: id, items: result.items ?? [] });
        setCorrectionError("");
      }
    } catch (cause) {
      if (current()) {
        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) setDraftCorrections(null);
        setCorrectionError(errorMessage(cause));
      }
    }
  }, [platform, organizationId]);
  useEffect(() => {
    if (!correctionDraftId) return;
    let live = true;
    setCorrectionError("");
    void loadCorrectionTasks(correctionDraftId, () => live);
    return () => { live = false; };
  }, [loadCorrectionTasks, correctionDraftId, correctionRetry]);
  useLiveRefresh(active && screen === "editor" && correctionDraftId ? `${organizationId}:correction:${correctionDraftId}` : null,
    async isCurrent => {
      if (!busy && correctionDraftId) await loadCorrectionTasks(correctionDraftId, isCurrent);
    }, subscribeChanges);
  const correctionTasks = draftCorrections && draftCorrections.draftId === draft?.id ? draftCorrections.items : [];
  const chosenRequestId = chosenCorrection?.draftId === draft?.id ? chosenCorrection?.requestId : undefined;
  const routeCorrectionId = correction?.draftId === draft?.id ? correction?.requestId : undefined;
  const requestedCorrectionId = chosenRequestId ?? routeCorrectionId;
  const selectedCorrection = correctionTasks.find(task => task.owned && task.requestId === requestedCorrectionId);
  const correctionLocation = selectedCorrection?.page && draft?.currentVersion.contentHash === selectedCorrection.contentHash
    ? (correction?.requestId === selectedCorrection.requestId && correction.location?.contentHash === selectedCorrection.contentHash
      ? correction.location : { page: selectedCorrection.page, contentHash: selectedCorrection.contentHash, offset: 0, length: 0 })
    : !correction?.requestId && correction?.draftId === draft?.id && correction?.location?.contentHash === draft?.currentVersion.contentHash
      ? correction?.location : undefined;

  const chooseCorrection = (task: CorrectionTask) => {
    if (!draft) return;
    const { id } = draft;
    setSubmitError(null);
    submitRequestKey.current = null;
    if (task.owned) { setChosenCorrection({ draftId: id, requestId: task.requestId }); return; }
    correctionReadEpoch.current++;
    setBusy(true);
    setCorrectionError("");
    void maintenanceCorrectionTasks(platform, organizationId, id, task.requestId).then(result => {
      if (latestDraft.current?.id !== id) return;
      setDraftCorrections({ draftId: id, items: result.items });
      setChosenCorrection({ draftId: id, requestId: task.requestId });
    }).catch(cause => {
      if (latestDraft.current?.id === id) setCorrectionError(errorMessage(cause));
    }).finally(() => setBusy(false));
  };
  const latestEditor = useRef(editor); latestEditor.current = editor;
  const latestPdf = useRef(replacementPdf); latestPdf.current = replacementPdf;
  const savingDraft = useRef<Promise<KnowledgeDraftRecord | null> | null>(null);
  /** What the server last accepted for a draft revision, so normalised server values never look unsaved. */
  const savedValues = useRef<{ key: string; json: string } | null>(null);
  /** The values and file whose save failed: autosave waits for a new change (or Retry) instead of repeating it. */
  const failedValues = useRef<{ values: unknown; pdf: File | null } | null>(null);
  const persistDraft = (force = false, pdfOverride?: File): Promise<KnowledgeDraftRecord | null> => {
    if (savingDraft.current) return savingDraft.current.then(saved => saved ? persistDraft(false, pdfOverride) : null);
    const current = latestDraft.current;
    const values = latestEditor.current;
    const pdf = pdfOverride ?? latestPdf.current;
    if (!current || !values) return Promise.resolve(null);
    if (current.hasPublishedVersion && current.activeEditor && !current.activeEditor.isSelf) {
      return Promise.resolve(null);
    }
    if (!values.title.trim()) {
      failedValues.current = { values, pdf: pdfOverride ? null : pdf };
      setAutosave({ state: "error" });
      return Promise.resolve(null);
    }
    const sent = withVersion(values);
    const sentJson = JSON.stringify(sent);
    if (!force && !pdf && savedValues.current?.key === `${current.id}:${current.currentVersion.version}`
      && savedValues.current.json === sentJson) return Promise.resolve(current);
    // Decision 0044: published documents keep their sticky Owner Department; unpublished drafts derive from primary dept.
    const outgoing = current.hasPublishedVersion
      ? { ...sent, responsibleDepartmentId: current.responsibleDepartmentId }
      : ownerPrimaryDepartment(options, chooseResponsibleDepartment) !== undefined
        ? { ...sent, responsibleDepartmentId: null } : sent;
    const { body, targetReaders, ...metadata } = outgoing;
    const patch = { ...metadata, ...(targetReaders ? { targetReaders } : {}),
      ...(current.currentVersion.mimeType === "application/pdf" ? {} : { body }) };
    const sessionEpoch = draftSessionEpoch.current;
    setAutosave({ state: "saving" });
    const request = (pdf
      ? replaceKnowledgePdf(platform, organizationId, current.id, current.currentVersion.version, pdf, patch)
      : saveKnowledgeDraft(platform, organizationId, current.id, current.currentVersion.version, patch))
      .then((saved) => {
        if (draftSessionEpoch.current !== sessionEpoch) return null;
        submitRequestKey.current = null;
        savedValues.current = { key: `${saved.id}:${saved.currentVersion.version}`, json: sentJson };
        latestDraft.current = saved;
        setDraft(saved);
        if (!pdfOverride && latestPdf.current === pdf) {
          latestPdf.current = null;
          setReplacementPdf(null);
        }
        setAutosave({ state: "saved" });
        void refreshContributions();
        return saved;
      }, (cause: unknown) => {
        if (draftSessionEpoch.current !== sessionEpoch) return null;
        failedValues.current = { values, pdf: pdfOverride ? null : pdf };
        setAutosave(cause instanceof ApiError && cause.code === "DRAFT_LOCKED"
          ? { state: "conflict", message: cause.message || "Another teammate is currently editing this document." }
          : cause instanceof ApiError && (cause.status === 412 || cause.status === 409)
            ? { state: "conflict", message: cause.message || "This draft changed in another window." }
            : { state: "error" });
        return null;
      })
      .finally(() => { if (savingDraft.current === request) savingDraft.current = null; });
    savingDraft.current = request;
    return request;
  };

  const summarizeOpenDraft = async () => {
    if (!draft || !editor || busy || summarizingDraft) return;
    if (draft.hasPendingSubmission) return;
    if (draft.hasPublishedVersion && draft.activeEditor && !draft.activeEditor.isSelf) return;
    const sessionEpoch = draftSessionEpoch.current;
    setSummarizingDraft(true);
    setSummaryDraftError("");
    try {
      let current = draft;
      if (dirty || detailsOutOfSync || savingDraft.current) {
        const saved = await persistDraft(detailsOutOfSync);
        if (!saved || draftSessionEpoch.current !== sessionEpoch) {
          if (draftSessionEpoch.current === sessionEpoch) {
            setSummaryDraftError("Save your draft changes before generating a summary.");
          }
          return;
        }
        current = saved;
      }
      const targetId = current.id;
      const targetContentHash = current.currentVersion.contentHash;
      const targetVersion = current.currentVersion.version;
      const targetBody = latestEditor.current?.body;
      const targetTitle = latestEditor.current?.title;
      const targetType = latestEditor.current?.management.type;
      const targetPdf = latestPdf.current;
      const result = await generateDraftSummary(platform, organizationId, current.id);
      const liveDraft = latestDraft.current;
      const liveEditor = latestEditor.current;
      if (draftSessionEpoch.current !== sessionEpoch) return;
      if (
        !liveDraft
        || !liveEditor
        || liveDraft.id !== targetId
        || liveDraft.currentVersion.contentHash !== targetContentHash
        || liveDraft.currentVersion.version !== targetVersion
        || liveEditor.body !== targetBody
        || liveEditor.title !== targetTitle
        || liveEditor.management.type !== targetType
        || latestPdf.current !== targetPdf
      ) {
        setSummaryDraftError("This draft changed while the summary was generating. Generate again.");
        return;
      }
      setEditor((previous) => previous
        ? { ...previous, management: { ...previous.management, summary: result.summary } }
        : previous);
    } catch (cause) {
      if (draftSessionEpoch.current !== sessionEpoch) return;
      if (cause instanceof ApiError && cause.code === "NO_TEXT") {
        setSummaryDraftError(draft.currentVersion.mimeType === "application/pdf"
          ? "This PDF has no extractable text for AI summary. You can enter a summary manually."
          : "Add document text before generating a summary, or enter one manually.");
      } else if (cause instanceof ApiError && cause.code === "TOO_LARGE") {
        setSummaryDraftError("This PDF is too large for AI summary. You can enter a summary manually.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_SUMMARY_AI_DISABLED") {
        setSummaryDraftError("AI summary is not enabled for this organization. You can still type a summary manually.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_SUMMARY_BUSY") {
        setSummaryDraftError("Please wait a moment before generating another summary.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_CHANGED") {
        setSummaryDraftError("This draft changed while the summary was generating. Generate again.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_LOCKED") {
        setSummaryDraftError(cause.message || "Another teammate is currently editing this document.");
      } else {
        setSummaryDraftError("AI summary is temporarily unavailable. You can still type a summary manually.");
      }
    } finally {
      if (draftSessionEpoch.current === sessionEpoch) setSummarizingDraft(false);
    }
  };

  const discardUpdate = () => {
    if (!draft || !draft.hasPublishedVersion || !draft.canDiscardUpdate || draft.hasPendingSubmission) return;
    void run(async () => {
      let versionToDiscard = draft.currentVersion.version;
      if (savingDraft.current) {
        const settled = await savingDraft.current.catch(() => null);
        if (settled && settled.id === draft.id) versionToDiscard = settled.currentVersion.version;
      }
      draftSessionEpoch.current += 1;
      setSummarizingDraft(false);
      setSummaryDraftError("");
      await discardUpdateDraft(platform, organizationId, draft.id, versionToDiscard);
      const reloaded = await loadKnowledgeDraft(platform, organizationId, draft.id);
      savedValues.current = null;
      failedValues.current = null;
      closeCorrectionEditor();
      setReplacementPdf(null); setReplacementError(""); setSubmitAttempted(false); setSubmitError(null);
      submitRequestKey.current = null;
      latestDraft.current = reloaded;
      setDraft(reloaded); setEditor(valuesFromDraft(reloaded));
      setEditorEpoch(value => value + 1); setAutosave({ state: "idle" });
      setMessage("Update draft discarded");
      await refreshContributions();
    });
  };

  const submitDraft = () => {
    if (!draft || !editor || summarizingDraft || (draft.hasPublishedVersion && draft.activeEditor && !draft.activeEditor.isSelf)) return;
    setSubmitError(null);
    const attempted = submitRequestKey.current;
    const replaying = submitError?.recovery === "retry" && attempted?.draftId === draft.id
      && attempted.version === draft.currentVersion.version && attempted.correctionId === requestedCorrectionId
      && !dirty && !detailsOutOfSync && !savingDraft.current;
    if (requestedCorrectionId && !selectedCorrection && !replaying) {
      setSubmitError({ message: "Take or select the correction this submission addresses.", recovery: "blocked" });
      return;
    }
    setSubmitAttempted(true);
    if (!ownerDepartmentId || invalidMetadata || dateError || titleError || typeError || versionError || changeNoteError || readerError || !hasContent || replacementError) {
      setDraftDetailsOpen(true);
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
      const correctionId = replaying ? attempted?.correctionId : selectedCorrection?.requestId;
      const key = replaying ? attempted.key : crypto.randomUUID();
      submitRequestKey.current = { draftId: current.id, version: current.currentVersion.version, correctionId, key };
      try {
        const version = current.currentVersion.version;
        const submission = correctionId
          ? await submitKnowledgeDraft(platform, organizationId, current.id, version, key, correctionId)
          : await submitKnowledgeDraft(platform, organizationId, current.id, version, key);
        submitRequestKey.current = null;
        setChosenCorrection(null);
        setCorrection(null);
        setSubmitAttempted(false);
        setDraft({ ...current, hasPendingSubmission: true, activeEditor: null });
        if (correctionId) setCorrectionRetry(value => value + 1);
        setMessage(statusLabel(submission.status));
        await refreshContributions();
      } catch (cause) {
        if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500
          && cause.status !== 408 && cause.status !== 429) submitRequestKey.current = null;
        if (cause instanceof ApiError && cause.code === "DRAFT_LOCKED") {
          setAutosave({ state: "conflict", message: cause.message || "Another teammate is currently editing this document." });
        } else if (cause instanceof ApiError && cause.code === "CORRECTION_CONFLICT") {
          setCorrectionRetry(value => value + 1);
          setSubmitError({ message: cause.message, recovery: "blocked" });
        } else if (cause instanceof ApiError && (cause.code === "SUBMISSION_CONFLICT" || cause.status === 412)) {
          setAutosave({ state: "conflict", message: "This draft changed in another window." });
        } else if (cause instanceof ApiError && cause.code === "DRAFT_NOT_READY") {
          setSubmitError({ message: "Check the document details and try again.", recovery: "edit" });
        } else if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403 || cause.status === 404)) {
          setSubmitError({ message: cause.status === 401 ? "Sign in again to continue." : "This draft is unavailable.", recovery: "blocked" });
        } else {
          setSubmitError({ message: "Couldn’t submit this draft.", recovery: "retry" });
        }
      }
    }, "submit-draft");
  };

  const withdrawSubmission = (submissionId: string) => void run(async () => {
    const withdrawn = await withdrawKnowledgeSubmission(platform, organizationId, submissionId);
    setMessage(`Request ${statusLabel(withdrawn.status).toLowerCase()}`);
    await refreshContributions();
  });

  const retryPublication = (submissionId: string) => void run(async () => {
    await retryKnowledgePublication(platform, organizationId, submissionId);
    setMessage("Publication restarted");
    await refreshContributions();
  });

  const openReview = (id: string) => guardDiscard(Boolean(comment.trim()), () => { void run(async () => {
    const loaded = await readCurrentReview(id);
    if (!loaded) return;
    setReview(loaded); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
  }, "open-review"); });

  useEffect(() => {
    if (!requestedReviewId) { requestedReviewHandled.current = null; return; }
    if (!active || view !== "review-queue" || requestedReviewHandled.current === requestedReviewId) return;
    requestedReviewHandled.current = requestedReviewId;
    onReviewTargetHandled?.();
    openReview(requestedReviewId);
  }, [active, view, requestedReviewId, onReviewTargetHandled]);

  const requireDecisionReason = () => {
    setCommentSubmitted(true);
    if (comment.trim()) return true;
    decisionReason.current?.focus();
    return false;
  };
  const closeReviewConfirmation = () => {
    const trigger = decisionToConfirm === "APPROVE" ? approveReviewButton : rejectReviewButton;
    setDecisionToConfirm(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    if (decisionToConfirm) cancelReviewButton.current?.focus({ preventScroll: true });
  }, [decisionToConfirm]);
  const confirmsReadAccess = decisionToConfirm === "APPROVE" && Boolean(review?.proposedTargetReaders)
    && review?.requestType !== "WITHDRAWAL" && review?.requestType !== "RENEWAL";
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
  useEffect(() => {
    setReviewContentTab("document");
    reviewBodyRef.current?.scrollTo?.({ top: 0 });
    setDecisionToConfirm(null);
    setApprovedReaders(null);
    setEditingReadAccess(false);
  }, [review?.id]);
  // After a decision clears the submission and the queue refreshes, open its neighbour if it is still listed.
  useEffect(() => {
    if (busy || !reviewAllowed) return;
    const next = pendingNextReview.current;
    if (review) { pendingNextReview.current = null; return; }
    if (!next) return;
    pendingNextReview.current = null;
    if (!reviews.some((item) => item.submissionId === next)) return;
    // Loaded directly rather than through run(), which would clear the decision's status-island message.
    let present = true;
    void readCurrentReview(next).then((loaded) => {
      if (!present || !loaded) return;
      replaceRoute.current = true;
      setReview(loaded); setComment(""); setCommentSubmitted(false); decisionRequest.current = null;
    }).catch((cause: unknown) => { if (present) setError(errorMessage(cause)); });
    return () => { present = false; };
  }, [busy, review, reviews, readCurrentReview, reviewAllowed]);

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
  const publicationView = `${organizationId}:${view}:${screen}:${active}`;
  const previousPublicationView = useRef(publicationView);
  useEffect(() => {
    // A changed screen supersedes a pending open. A development Strict Mode effect replay does not.
    if (previousPublicationView.current !== publicationView) publicationRequest.current += 1;
    previousPublicationView.current = publicationView;
  }, [publicationView]);
  const openPublished = (id: string, source?: "library" | "home-organization" | "master-list") => {
    const request = ++publicationRequest.current;
    const orgScopedList = source === "master-list" || source === "home-organization";
    return run(async () => {
      try {
        const loaded = await loadPublishedKnowledge(platform, organizationId, id);
        if (request !== publicationRequest.current) return;
        if (orgScopedList && (loaded.id !== id || !isOrganizationPublication(loaded))) {
          const viewLabel = source === "master-list" ? "Knowledge Base" : "Home";
          throw new ApiError(404, `This document is unavailable in ${viewLabel}.`);
        }
        if (source) {
          setReaderBack(source === "master-list" ? "master-list" : "library");
          setLibrarySection("organization");
        }
        closeCorrectionEditor();
        setOpenedCitation(null); setDocument(loaded); setScreen("document");
      } catch (cause) {
        if (request !== publicationRequest.current) return;
        const unavailable = cause instanceof ApiError && [401, 403, 404, 410].includes(cause.status);
        if (unavailable) home.forget(id);
        if (source === "master-list") {
          if (screen === "master-list" && unavailable) void home.refresh("organization");
          setScreen("master-list");
        } else if (source === "home-organization") {
          if (screen === "library" && librarySection === "organization" && unavailable) void home.refresh("organization");
          setLibrarySection("organization"); setScreen("library");
        } else if (unavailable) {
          void home.refresh("organization");
        }
        throw cause;
      }
    });
  };

  useEffect(() => {
    if (!openingSharedPublicationId) return;
    if (!active || view !== "knowledge") { setOpeningSharedPublicationId(null); return; }
    const controller = new AbortController();
    void loadPublishedKnowledge(platform, organizationId, openingSharedPublicationId, controller.signal)
      .then(loaded => {
        if (controller.signal.aborted) return;
        if (loaded.id !== openingSharedPublicationId || loaded.targetReaders?.mode === "ORGANIZATION") {
          throw new ApiError(404, "This document is unavailable in Shared with me.");
        }
        setDocument(loaded);
        setScreen("document");
        setOpeningSharedPublicationId(null);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && [401, 403, 404, 410].includes(cause.status)) {
          home.forget(openingSharedPublicationId);
          void refreshShared();
        }
        replaceRoute.current = true;
        setError(errorMessage(cause));
        setOpeningSharedPublicationId(null);
      });
    return () => controller.abort();
  }, [active, view, platform, organizationId, openingSharedPublicationId]);

  useEffect(() => {
    if (!active || view !== "knowledge" || !citationTarget || openedCitationId.current === citationTarget.navigationId) return;
    publicationRequest.current += 1;
    openedCitationId.current = citationTarget.navigationId;
    let present = true;
    let loading = false;
    const open = () => {
      if (!present) return;
      loading = true;
      setOpeningSharedPublicationId(null);
      setBusy(true); setError("");
      void loadPublishedKnowledge(platform, organizationId, citationTarget.versionId)
        .then((loaded) => {
          if (!present) return;
          if (loaded.id !== citationTarget.versionId) throw new Error("citation-version-mismatch");
          const citation = "documentId" in citationTarget ? citationTarget : null;
          if (citation) {
            setReaderBack(isOrganizationPublication(loaded) && !loaded.earlier ? "master-list" : "library");
            setLibrarySection(!loaded.earlier && loaded.targetReaders && !isOrganizationPublication(loaded) ? "shared" : "organization");
          } else {
            setReaderBack(loaded.isAuthor ? "submissions" : "library");
            setLibrarySection(isOrganizationPublication(loaded) ? "organization" : "shared");
          }
          closeCorrectionEditor();
          setOpenedCitation(citation?.blockId || citation?.page || citation?.excerpt ? citation : null);
          setDocument(loaded); setScreen("document");
        })
        .catch((cause: unknown) => {
          if (!present) return;
          setOpenedCitation(null);
          setError(cause instanceof ApiError && cause.status === 410 ? cause.message : "Source unavailable.");
        })
        .finally(() => { loading = false; if (present) setBusy(false); });
    };
    if (unsaved) setDiscardAction(() => open);
    else open();
    return () => {
      present = false;
      if (loading) { openedCitationId.current = null; setBusy(false); }
    };
  }, [active, citationTarget, organizationId, platform, view]);

  useEffect(() => {
    setEditorPublishedVersions([]);
    if (!draft?.hasPublishedVersion || screen !== "editor") return;
    let present = true;
    void listPublishedVersions(platform, organizationId, draft.id).then(result => {
      if (present) setEditorPublishedVersions(result.items);
    }).catch(() => undefined);
    return () => { present = false; };
  }, [platform, organizationId, draft?.id, draft?.hasPublishedVersion, screen]);

  // Versions step by 0.1 from 1.0, or from 0.1 above the highest published label of this document.
  const publishedOfDraft = draft ? submissions.filter(item => item.draftId === draft.id
    && ["PREPARING", "ACTIVE", "SUPERSEDED", "WITHDRAWN"].includes(item.publicationState)) : [];
  const publishedLabels = [
    ...publishedOfDraft.map(item => item.management?.version),
    ...editorPublishedVersions.map(item => item.label),
  ];
  const versionFloor = minimumVersion(publishedLabels);
  const publishedVersion = publishedOfDraft.find(item => item.publicationState === "ACTIVE")?.management?.version
    ?? editorPublishedVersions.find(item => item.current)?.label
    ?? null;
  // Decision 0014 & 0044: unpublished drafts derive their responsible department from the author's primary
  // department; published documents keep their sticky Owner Department across teammate updates.
  const stickyPublishedOwner = Boolean(draft?.hasPublishedVersion);
  const computedOwner = ownerDepartment(
    ownerPrimaryDepartment(options, chooseResponsibleDepartment), editor?.responsibleDepartmentId ?? null);
  const ownerDerived = stickyPublishedOwner ? false : computedOwner.derived;
  const ownerDepartmentId = stickyPublishedOwner
    ? (draft?.responsibleDepartmentId ?? editor?.responsibleDepartmentId ?? null)
    : computedOwner.departmentId;
  const lockedByOther = Boolean(draft?.hasPublishedVersion && draft.activeEditor && !draft.activeEditor.isSelf);
  // Department readers are always the author's department (maintainer rule, 28 November 2026).
  const withVersion = (values: EditorValues): EditorValues => ({ ...values,
    management: { ...values.management, version: effectiveVersion(values.management.version, versionFloor) },
    targetReaders: values.targetReaders?.mode === "DEPARTMENT" && ownerDepartmentId
      ? { ...values.targetReaders, departmentId: ownerDepartmentId } : values.targetReaders });
  const savedJson = draft ? (savedValues.current?.key === `${draft.id}:${draft.currentVersion.version}`
    ? savedValues.current.json : JSON.stringify(withVersion(valuesFromDraft(draft)))) : "";
  const dirty = !lockedByOther && Boolean(replacementPdf || (draft && editor && JSON.stringify(withVersion(editor)) !== savedJson));
  const savedVersion = draft?.management?.version ?? "";
  // A stale saved label (or a missing one on an otherwise saved draft) must be saved before submitting.
  const versionOutOfSync = Boolean(draft && savedVersion !== effectiveVersion(savedVersion, versionFloor)
    && (savedVersion.trim() || (draft.management?.type && draft.targetReaders)));
  const readersOutOfSync = Boolean(draft?.targetReaders?.mode === "DEPARTMENT" && ownerDepartmentId
    && draft.targetReaders.departmentId !== ownerDepartmentId);
  const pdfCorrectionDirty = screen === "editor" && correctionTarget !== null && correctionEditorDirty;
  const unsaved = (screen === "create" && creationDirty) || (screen === "editor" && (dirty || pdfCorrectionDirty)) || Boolean(review && comment.trim());
  useEffect(() => { onDirtyChange?.(unsaved); }, [unsaved, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => { onBlockingDirtyChange?.(pdfCorrectionDirty); }, [pdfCorrectionDirty, onBlockingDirtyChange]);
  useEffect(() => () => onBlockingDirtyChange?.(false), [onBlockingDirtyChange]);
  useEffect(() => {
    if (discardEpoch === lastDiscardEpoch.current) return;
    lastDiscardEpoch.current = discardEpoch;
    closeCorrectionEditor();
  }, [discardEpoch]);
  const guardDiscard = (changed: boolean, action: () => void) => {
    if (busy) return;
    if (changed) setDiscardAction(() => action); else action();
  };
  const showDrafts = () => { setError(""); setScreen("drafts"); };
  const showMyReports = () => {
    setReportOpen(false);
    setScreen("library");
    setLibrarySection("reports");
  };
  const showSubmissions = (documentId: string | null = null) => {
    setError("");
    setSelectedSubmissionId(null);
    setFocusContributionDocumentId(documentId);
    if (documentId) setQueries(previous => ({ ...previous, submissions: "" }));
    setScreen("submissions");
  };
  const cancelCreation = () => guardDiscard(creationDirty, embedded ? showSubmissions : showDrafts);
  const leaveEditor = () => {
    draftSessionEpoch.current += 1;
    closeCorrectionEditor();
    setSummarizingDraft(false);
    setSummaryDraftError("");
    if (draft) setEditor(valuesFromDraft(draft));
    setReplacementPdf(null); setAutosave({ state: "idle" });
    setError("");
    if (editorBack === "document" && document) {
      setScreen("document");
      void loadPublishedKnowledge(platform, organizationId, document.id).then(setDocument).catch(() => undefined);
    } else {
      setScreen(editorBack === "document" ? "drafts" : editorBack);
    }
    void refreshContributions();
  };
  const cancelEditing = () => {
    if (busy) return;
    if (pdfCorrectionDirty) { setDiscardAction(() => leaveEditor); return; }
    if (lockedByOther || (!dirty && !savingDraft.current)) { leaveEditor(); return; }
    void run(async () => {
      const saved = await persistDraft();
      if (saved) leaveEditor();
      else setDiscardAction(() => leaveEditor);
    });
  };
  const snapshotAlreadySubmitted = Boolean(latestContent && draft && latestContent.snapshotVersionId === draft.currentVersion.id);
  // A draft saved before decision 0014 (or before the author changed department) must be saved once to adopt it.
  const ownerOutOfSync = Boolean(ownerDerived && ownerDepartmentId && draft && draft.responsibleDepartmentId !== ownerDepartmentId);
  const detailsOutOfSync = ownerOutOfSync || versionOutOfSync || readersOutOfSync;
  const alreadySubmitted = snapshotAlreadySubmitted && !dirty && !detailsOutOfSync;
  const submissionHint = draft?.hasPendingSubmission ? "Awaiting review"
    : alreadySubmitted && latestContent ? submissionStatus(latestContent).label : "";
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
  const readerError = readerSelectionError(readers);
  const parsedEditor = editor ? parseSemanticDocument(editor.body) : null;
  const hasContent = Boolean(draft?.currentVersion.mimeType === "application/pdf" || (parsedEditor?.ok ? semanticDocumentHasText(parsedEditor.document) : editor?.body.trim()));
  const saveFailed = autosave.state === "error" && failedValues.current?.values === editor
    && failedValues.current.pdf === replacementPdf;
  const showTitleError = Boolean(titleError && (submitAttempted || saveFailed));
  const showBodyError = submitAttempted && !hasContent;
  const departmentName = (id: string | null) => options?.departments.find((item) => item.id === id)?.name ?? "Unassigned";
  const publicationDepartmentName = (item: PublishedKnowledge) =>
    item.responsibleDepartmentName?.trim() || departmentName(item.responsibleDepartmentId);
  // Keep the current page while the reader replaces the list.
  const sharedBrowse = useSharedWorkspaceBrowse(
    librarySection === "shared"
      ? [...shared.entries, ...home.views.other.items.filter(item => !item.earlier).map(item => sharedPublicationEntry(item))]
        .map(entry => entry.ownerDepartment && !entry.ownerDepartment.name
          ? { ...entry, ownerDepartment: { ...entry.ownerDepartment, name: departmentName(entry.ownerDepartment.id) } } : entry)
      : [],
    queries.shared, workspaceSharedFilters, sharedGroup,
  );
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
  const unsubmittedDrafts = drafts.filter(item => !latestByDraft.has(item.id)
    && item.title.toLocaleLowerCase().includes(normalizedQuery));
  const editableDrafts = drafts.filter(item => {
    const submitted = latestContentByDraft.get(item.id);
    return !item.hasPendingSubmission && (!submitted || submitted.snapshotVersionId !== item.versionId
      || submitted.status === "REJECTED" || submitted.status === "WITHDRAWN")
      && item.title.toLocaleLowerCase().includes(normalizedQuery);
  });
  // Decision 0044: for a clean published document (no active update draft), never claim active_editor_id
  // via background version-only normalization until the user actually edits or submits.
  const shouldAutosaveDetails = detailsOutOfSync && !(draft?.hasPublishedVersion && !draft.activeEditor);
  const autosaveLabel = !draft || draft.hasPendingSubmission || lockedByOther ? ""
    : saveFailed ? (titleError ? "" : "Couldn’t save changes.")
      : autosave.state === "conflict" ? autosave.message ?? ""
        : autosave.state === "saving" || dirty || shouldAutosaveDetails ? "Saving…"
          : autosave.state === "saved" ? "All changes saved" : "";
  // Save shortly after the author stops typing. A failed save waits for the next change or Retry.
  useEffect(() => {
    if (!active || screen !== "editor" || !draft || !editor || draft.hasPendingSubmission || lockedByOther || busy) return;
    if (!(dirty || shouldAutosaveDetails) || autosave.state === "conflict" || autosave.state === "saving") return;
    // A new title, field or chosen PDF is a new change, so it is saved even after a failed attempt.
    if (saveFailed) return;
    // Typing waits for a pause; choosing a replacement PDF is a single deliberate action and saves at once.
    const timer = window.setTimeout(() => { void persistDraft(shouldAutosaveDetails); }, replacementPdf ? 0 : 1200);
    return () => window.clearTimeout(timer);
    // persistDraft reads the latest values through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, screen, draft, editor, replacementPdf, dirty, shouldAutosaveDetails, busy, lockedByOther, autosave.state, saveFailed]);


  const selectedDocument = drafts.find(item => item.id === selectedSubmission?.draftId);
  const selectedRenewal = selectedDocument ? renewals.get(selectedDocument.id) : undefined;
  const isCurrentPublication = Boolean(selectedDocument && selectedSubmission?.status === "APPROVED"
    && selectedSubmission.publicationState === "ACTIVE"
    && (selectedSubmission.requestType ?? "CONTENT") === "CONTENT");
  const canRequestPublicationChange = isCurrentPublication && selectedDocument && !selectedDocument.hasPendingSubmission
    && latestByDraft.get(selectedDocument.id)?.status !== "PENDING_REVIEW";
  const activeReview = review ? reviews.find((item) => item.submissionId === review.id) : undefined;
  // Grouped Reviews (Root workspace) navigate in the order they are shown.
  const orderedReviews = groupReviewsByDepartment ? [...reviews].sort((a, b) =>
    departmentName(a.departmentId).localeCompare(departmentName(b.departmentId))
      || a.departmentId.localeCompare(b.departmentId)) : reviews;
  const reviewIndex = review ? orderedReviews.findIndex((item) => item.submissionId === review.id) : -1;
  const noteRequired = commentSubmitted && !comment.trim();
  /** Decides, then opens the neighbouring submission once the queue has refreshed. */
  const decideAndAdvance = (action: "APPROVE" | "REJECT") => {
    const neighbour = orderedReviews[reviewIndex + 1] ?? orderedReviews[reviewIndex - 1];
    pendingNextReview.current = neighbour?.submissionId ?? null;
    decide(action);
  };
  const openCreate = (source?: string, navigationId?: string) => {
    closeCorrectionEditor();
    setError(""); setDraftSource({ key: source, navigationId }); setScreen("create");
  };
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
  const homeLocation: KnowledgeHomeLocation = openingSharedPublicationId ? { kind: "shared-publication", id: openingSharedPublicationId }
    : screen === "shared" && sharedItemId ? { kind: "shared", id: sharedItemId }
    : screen === "document" && document ? {
      kind: readerBack === "master-list" && isOrganizationPublication(document) ? "master-document"
        : readerBack === "library" && librarySection === "shared" && document.targetReaders?.mode !== "ORGANIZATION" ? "shared-publication"
          : "document", id: document.id,
    }
    : screen === "editor" && draft ? { kind: "draft", id: draft.id }
      : screen === "create" || screen === "drafts" || screen === "submissions" || screen === "master-list" ? { kind: screen }
        : librarySection === "reports" ? (caseSurface === "reports" && maintenanceCase
          ? { kind: "report", caseId: maintenanceCase.caseId } : { kind: "reports" })
          : librarySection === "shared" ? sharedGroup ? { kind: "shared-list", group: sharedGroup } : { kind: "shared-list" } : { kind: "home" };
  const reviewLocation: KnowledgeReviewLocation = reviewSection === "maintenance"
    ? caseSurface === "reviews" && maintenanceCase ? { kind: "maintenance-case", caseId: maintenanceCase.caseId } : { kind: "maintenance" }
    : review ? { kind: "review", id: review.id } : { kind: "reviews" };
  const routeKey = JSON.stringify([homeLocation, reviewLocation]);
  useEffect(() => {
    // A screen that replaces the one before it (a created draft, the next review after a decision) takes its history entry.
    onRouteChange?.({ home: homeLocation, reviews: reviewLocation }, { replace: replaceRoute.current });
    replaceRoute.current = false;
  }, [routeKey, onRouteChange]);

  const closeHomeScreen = (destination: "library" | "master-list" = "library") => {
    publicationRequest.current += 1;
    setOpeningSharedPublicationId(null);
    setManagingCatalog(false);
    if (screen === "document" && document) readerReturnId.current = document.id;
    if (screen === "editor") {
      closeCorrectionEditor();
      if (draft) setEditor(valuesFromDraft(draft));
      setReplacementPdf(null);
    }
    if (caseSurface === "reports" && maintenanceCase) leaveMaintenanceCase();
    setOpenedCitation(null); setError(""); setScreen(destination);
  };
  const openSharedPublication = (id: string) => {
    closeHomeScreen();
    setLibrarySection("shared");
    setReaderBack("library");
    setOpeningSharedPublicationId(id);
  };
  const closeReview = () => { reviewAccess.current.epoch++; setReview(null); setComment(""); setCommentSubmitted(false); decisionRequest.current = null; };
  const showLocation = ({ location, focusDocumentId, navigationId, history, draftSource, maintenanceCorrection }: KnowledgeRouteRequest) => {
    const settle = () => onRouteSettled?.(history);
    const homeDirty = (screen === "create" && creationDirty) || pdfCorrectionDirty;
    const reviewDirty = Boolean(review && comment.trim());
    // Unsaved work keeps its screen behind the discard dialog; the shell restores the address meanwhile.
    const show = (changed: boolean, navigate: () => void | Promise<void>, leavingEditor = false) => {
      const action = () => {
        if (location.kind !== "shared-publication") setOpeningSharedPublicationId(null);
        return navigate();
      };
      if (busy) { settle(); return; }
      if (leavingEditor && pdfCorrectionDirty) {
        setDiscardAction(() => () => { void action(); });
        settle();
        return;
      }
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
      case "home": return show(homeDirty, () => { closeHomeScreen(); setLibrarySection("organization"); }, true);
      case "shared-list": return show(homeDirty, () => {
        closeHomeScreen();
        setLibrarySection("shared");
        setSharedGroup(location.group);
        if (location.group && location.group !== sharedGroup) setWorkspaceSharedFilters(emptySharedFilters);
      }, true);
      case "shared-publication": return show(homeDirty, () => openSharedPublication(location.id), true);
      case "reports": return show(homeDirty, () => { closeHomeScreen(); setLibrarySection("reports"); }, true);
      case "master-list": return show(homeDirty, () => closeHomeScreen("master-list"), true);
      case "master-document": return show(homeDirty, () => openPublished(location.id, "master-list"), true);
      case "document": return show(homeDirty, () => openPublished(location.id, "library"), true);
      case "draft": return show(homeDirty, () => openDraft(location.id, undefined, { correction: maintenanceCorrection }), true);
      case "drafts": return show(homeDirty, () => { closeHomeScreen(); showDrafts(); }, true);
      case "submissions": return show(homeDirty, () => {
        closeHomeScreen();
        showSubmissions(focusDocumentId ?? null);
      }, true);
      case "shared": return show(homeDirty, () => { closeHomeScreen(); setLibrarySection("shared"); setSharedItemId(location.id); setScreen("shared"); }, true);
      case "create": return show(homeDirty, () => { if (screen !== "create" || draftSource) openCreate(draftSource, navigationId); }, true);
      case "report": return show(homeDirty, async () => {
        closeHomeScreen(); setLibrarySection("reports");
        await openMaintenanceCase(location.caseId, "reports");
      }, true);
      case "reviews": return show(reviewDirty, () => { closeReview(); setReviewSection("publication"); leaveMaintenanceCase(); });
      case "review": return show(reviewDirty, () => run(async () => {
        const loaded = await readCurrentReview(location.id);
        if (!loaded) return;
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
    showLocation(routeRequest);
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
  const librarySearch = view === "knowledge" && (screen === "drafts" || screen === "submissions")
    ? <SearchField value={query} onChange={setQuery}
      placeholder={screen === "submissions" ? "Filter submissions…" : screen === "drafts" ? "Filter drafts…" : "Search documents…"} /> : undefined;
  const browseTitle = librarySection === "shared" ? "Shared" : librarySection === "reports" ? "My reports" : "Home";
  const readerBackLabel = readerBack === "master-list" ? "Knowledge Base" : readerBack === "submissions" ? "Submissions"
    : librarySection === "shared" ? "Shared" : "Home";
  const breadcrumb = view === "review-queue" ? `${organizationName} / Knowledge / Reviews${reviewSection === "maintenance" ? " / Maintenance" : ""}`
    : screen === "master-list" ? `${organizationName} / Knowledge Base`
      : openingSharedPublicationId ? `${organizationName} / Workspace / Shared`
      : screen === "library" ? `${organizationName} / ${librarySection === "shared" ? "Workspace / " : ""}${browseTitle}`
      : screen === "create" ? `${organizationName} / Publishing / New draft`
        : screen === "drafts" ? `${organizationName} / Publishing / Drafts`
          : screen === "submissions" ? `${organizationName} / Publishing / Submissions`
          : screen === "editor" ? `${organizationName} / Publishing / ${draft?.title ?? "Draft"}`
        : screen === "shared" ? `${organizationName} / Workspace / Shared`
        : `${organizationName} / ${readerBackLabel} / ${document?.title ?? "Publication"}`;

  const showingMaintenanceCase = Boolean(maintenanceCase || maintenanceLoading || maintenanceError);
  const showingReviewMaintenanceCase = view === "review-queue" && reviewSection === "maintenance"
    && caseSurface === "reviews" && showingMaintenanceCase;
  const showingReportedCase = view === "knowledge" && screen === "library" && librarySection === "reports"
    && !managingCatalog && caseSurface === "reports" && showingMaintenanceCase;
  const showingSharedInventory = view === "knowledge" && screen === "library" && librarySection === "shared" && !openingSharedPublicationId;
  const canUsePdfCorrection = Boolean(active && platform === "web" && screen === "editor" && draft
    && draft.currentVersion.mimeType === "application/pdf"
    && draft.pdfBase64 && !draft.hasPendingSubmission && !lockedByOther);
  const pdfCorrectionAvailable = usePdfCorrectionAvailable(canUsePdfCorrection);
  const Wrapper: "div" | "main" = embedded ? "div" : "main";
  return <Wrapper id={active && !embedded ? "arden-main" : undefined}
    className={showingSharedInventory ? "workspace-page workspace-inventory-page"
      : draftList || submissionHistory ? "workspace-page release-document-register-page" : "workspace-page"} tabIndex={-1}>
    {!embedded && <WorkspaceTopbar breadcrumb={breadcrumb} contextOpen={contextOpen} onToggleContext={onToggleContext}
      search={librarySearch} searchActive={Boolean(librarySearch && query && !draftList && !submissionHistory)}
      chrome={openingSharedPublicationId || (screen === "document" && document) ? "reader" : "full"} />}
    {embedded && librarySearch && <div className="knowledge-embedded-search">{librarySearch}</div>}
    <div className={showingSharedInventory ? "workspace-inventory-scroll" : `knowledge-feature-page knowledge-live-page${screen === "editor" || screen === "create" ? " is-draft-workspace" : ""}${view === "review-queue" && !showingReviewMaintenanceCase ? " is-review" : ""}${publicationReviews && !review ? " is-publication-review-list" : ""}${showingReviewMaintenanceCase || showingReportedCase ? " is-maintenance-case" : ""}`}>
      {!embedded && (draftList || submissionHistory) && <header className="publishing-header">
        <h1>Publishing</h1>
        <div className="publishing-toolbar">
          <nav className="island-seg workspace-section-tabs" aria-label="Publishing">
            <button type="button" aria-current={draftList ? "page" : undefined} disabled={busy} onClick={showDrafts}>Drafts</button>
            <button type="button" aria-current={submissionHistory ? "page" : undefined} disabled={busy} onClick={() => showSubmissions()}>Submissions</button>
          </nav>
          <SearchField value={query} onChange={setQuery} placeholder={draftList ? "Search drafts…" : "Search submissions…"} shortcutHint="" />
          <div className="draft-actions">
            <button type="button" className="island-icon-button" aria-label="Refresh publishing" data-tooltip="Refresh"
              disabled={busy || draftRequest.refreshing || submissionRequest.refreshing}
              onClick={() => void refreshContributions()}><Icon name="refresh" size={16} /></button>
            <button type="button" className="primary-button" disabled={busy} onClick={() => openCreate()}><Icon name="plus" size={16} />New draft</button>
          </div>
        </div>
      </header>}
      {error && <p role="alert" className="knowledge-live-error">{error}</p>}
      {(pendingAction === "open-review" || pendingAction === "open-draft" || loadingVersion) &&
        <KnowledgeLoading className="knowledge-loading-notice"
          label={pendingAction === "open-review" ? "Opening submission…" : pendingAction === "open-draft" ? "Opening draft…" : "Opening version…"} />}
      {view === "knowledge" && openingSharedPublicationId ? <KnowledgeLoading label="Opening shared document…" className="island knowledge-loading-surface" />
      : view === "review-queue" && !reviewAllowed ? <div className="island island-empty"><p role="alert">Review access is no longer available.</p></div>
      : view === "review-queue" && reviewSection === "maintenance" ? <>
        <div className="island-seg maintenance-section-switch" role="group" aria-label="Review sections">
          <button type="button" aria-pressed={false} onClick={() => { setReviewSection("publication"); leaveMaintenanceCase(); }}>Publications</button>
          <button type="button" aria-pressed={true} onClick={() => setReviewSection("maintenance")}>Maintenance</button>
        </div>
        {showingReviewMaintenanceCase ? <MaintenanceCaseScreen key={maintenanceCase?.caseId ?? "maintenance-case"} item={maintenanceCase} history={maintenanceHistory}
          platform={platform} organizationId={organizationId} onDiscussionStale={reloadDiscussionCase}
          onOpenDiscussionAnchor={(anchor) => openExactOriginal(anchor.versionId, "Reported version", anchor.passage, anchor.page)}
          comparison={maintenanceComparison} versionPair={versionPair} onVersionPair={moveVersionPair}
          original={maintenanceOriginal} onOpenOriginal={openOriginal} onOpenReported={openReported}
          onOpenResolvedVersion={id => void openExactOriginal(id, "Corrected version")}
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
          suggestedCases={suggestedCases}
          linkableCases={linkableCases}
          publicationRequests={maintenancePublicationRequests}
          onWithdrawCorrection={async (reason) => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const key = commandKey(correctionWithdrawalKey, caseId, String(revision), reason);
            const saved = await runCaseWrite(async () => {
              const next = await withdrawMaintenanceCorrection(platform, organizationId, caseId,
                { expectedRevision: revision, reason }, key);
              correctionWithdrawalKey.current = null;
              return next;
            });
            if (!saved) throw new Error("The correction request could not be withdrawn.");
          }}
          onHandoffToOwnerDepartment={async (note, anchor) => {
            if (!maintenanceCase?.revision) return;
            const { caseId, revision } = maintenanceCase;
            const request = caseLoad.current.request;
            const payload = JSON.stringify([note, anchor]);
            if (handoffKey.current?.caseId !== caseId || handoffKey.current.payload !== payload) {
              handoffKey.current = { caseId, payload, revision, key: crypto.randomUUID() };
            }
            const command = handoffKey.current;
            setBusy(true);
            setMaintenanceActionError("");
            let next: MaintenanceCase & { handoffNotifiedCount?: number };
            try {
              next = await handoffMaintenanceToOwnerDepartment(platform, organizationId, caseId, {
                expectedRevision: command.revision, note, ...(anchor ? { anchor } : {}),
              }, command.key);
            } catch (caught) {
              // Definitive rejections clear the saved key; uncertain/network failures retain the original
              // revision and key so retrying replays the original command without double-notifying.
              const definitiveRejection = caught instanceof ApiError
                && (caught.status === 400 || caught.status === 401 || caught.status === 403
                  || caught.status === 404 || caught.status === 409 || caught.status === 412 || caught.status === 422);
              if (handoffKey.current === command && definitiveRejection) {
                handoffKey.current = null;
              }
              if (caseLoad.current.request === request) void reloadMaintenanceInPlace(request, caseActionError(caught));
              setBusy(false);
              throw caught;
            }
            if (handoffKey.current === command) handoffKey.current = null;
            const notified = next.handoffNotifiedCount;
            const confirmation = notified === 0
              ? "Update request logged, but no active eligible Owner Department members could be notified."
              : typeof notified === "number" && notified > 0
                ? notified === 1
                  ? "Owner Department notified (1 member)."
                  : `Owner Department notified (${notified} members).`
                : "Owner Department handoff recorded.";
            try {
              await refreshMaintenance(next, request);
              if (caseLoad.current.request === request) setMessage(confirmation);
            } catch {
              // Keep the acknowledged handoff visible without making it look retryable when history reload fails.
              if (caseLoad.current.request === request) {
                setMaintenanceCase(next);
                setMessage(confirmation);
                setMaintenanceActionError("The handoff was saved, but case history could not refresh.");
              }
            } finally {
              setBusy(false);
            }
          }}
          onOpenRelated={(caseId) => void openMaintenanceCase(caseId, "reviews")}
          onLinkRelated={(relatedCaseId) => {
            if (!maintenanceCase) return;
            const caseId = maintenanceCase.caseId;
            const key = commandKey(linkKey, caseId, relatedCaseId);
            const sugSeq = ++suggestionsRequest.current;
            runCaseWrite(async () => {
              const next = await linkMaintenanceCase(platform, organizationId, caseId, relatedCaseId, key);
              linkKey.current = null;
              return next;
            }, async (next, request) => {
              const links = await listMaintenanceLinks(platform, organizationId, next.caseId);
              if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) setRelatedCases(links.items);
              void listMaintenanceLinkSuggestions(platform, organizationId, next.caseId)
                .then((res) => { if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) { setSuggestedCases(res.suggestions); setLinkableCases(res.linkableCases); } })
                .catch(() => undefined);
            });
          }}
          onConfirmRelatedLink={(relatedCaseId) => {
            if (!maintenanceCase) return;
            const caseId = maintenanceCase.caseId;
            const key = commandKey(confirmLinkKey, caseId, relatedCaseId);
            const sugSeq = ++suggestionsRequest.current;
            runCaseWrite(async () => {
              const next = await confirmMaintenanceLink(platform, organizationId, caseId, relatedCaseId, key);
              confirmLinkKey.current = null;
              return next;
            }, async (next, request) => {
              const links = await listMaintenanceLinks(platform, organizationId, next.caseId);
              if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) setRelatedCases(links.items);
              void listMaintenanceLinkSuggestions(platform, organizationId, next.caseId)
                .then((res) => { if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) { setSuggestedCases(res.suggestions); setLinkableCases(res.linkableCases); } })
                .catch(() => undefined);
            });
          }}
          onDismissRelatedLink={(relatedCaseId) => {
            if (!maintenanceCase) return;
            const caseId = maintenanceCase.caseId;
            const key = commandKey(dismissLinkKey, caseId, relatedCaseId);
            const sugSeq = ++suggestionsRequest.current;
            runCaseWrite(async () => {
              const next = await dismissMaintenanceLink(platform, organizationId, caseId, relatedCaseId, key);
              dismissLinkKey.current = null;
              return next;
            }, async (next, request) => {
              const links = await listMaintenanceLinks(platform, organizationId, next.caseId);
              if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) setRelatedCases(links.items);
              void listMaintenanceLinkSuggestions(platform, organizationId, next.caseId)
                .then((res) => { if (caseLoad.current.request === request && suggestionsRequest.current === sugSeq) { setSuggestedCases(res.suggestions); setLinkableCases(res.linkableCases); } })
                .catch(() => undefined);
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
            loadMoreError={maintenanceQueueLoadMoreError}
            hasMore={Boolean(maintenanceQueueNextCursor)} loadingMore={maintenanceQueueLoadingMore}
            onLoadMore={() => void loadMoreMaintenanceQueue()}
            onOpen={(caseId) => void openMaintenanceCase(caseId, "reviews")} onRetry={() => void loadMaintenanceQueue()} />}
      </> : view === "review-queue" && !review ? <>
        <div className="island-seg maintenance-section-switch" role="group" aria-label="Review sections">
          <button type="button" aria-pressed={true}>Publications</button>
          <button type="button" aria-pressed={false} onClick={() => { setMaintenanceFocus(null); setReviewSection("maintenance"); }}>Maintenance</button>
        </div>
        {reviewBoard.loading ? (pendingAction !== "open-review" && <KnowledgeLoading label="Loading reviews…" className="island knowledge-loading-surface" />)
          : reviewBoard.error ? <div className="island island-empty">
            <p role="alert">{reviewBoard.error instanceof ApiError ? reviewBoard.error.message : "Couldn’t load reviews."}</p>
            <button type="button" className="secondary-button" onClick={() => void refreshReviews()}>Retry</button>
          </div> : <>
            <ReviewList pending={orderedReviews} decided={decidedReviews} groupByDepartment={groupReviewsByDepartment}
              departmentName={departmentName} busy={busy} refreshing={reviewBoard.refreshing} onOpen={openReview}
              onRefresh={() => { setError(""); void refreshReviews(); }} />
          </>}</>
      : view === "review-queue" && review ? <section className="island review-detail knowledge-flow-enter"
        aria-busy={pendingAction === "open-review" || undefined} aria-labelledby="review-detail-title">
        <header className="review-detail-bar">
          <nav className="review-detail-crumbs" aria-label="Breadcrumb">
            <button type="button" className="review-crumb-link" disabled={busy} onClick={backToAllReviews}>Reviews</button>
            <span className="review-crumb-separator" aria-hidden="true"><Icon name="chevron" size={11} /></span>
            <span className="review-crumb-current" aria-current="page" data-tooltip={review.title}>
              <span>{review.title}</span>
            </span>
          </nav>
          {reviewIndex >= 0 && <span className="review-detail-position">{reviewIndex + 1} / {reviews.length}</span>}
          <span className="review-detail-nav">
            <button type="button" className="island-icon-button" aria-label="Next submission" disabled={busy || reviewIndex < 0 || reviewIndex >= reviews.length - 1}
              onClick={() => { const next = orderedReviews[reviewIndex + 1]; if (next) openReview(next.submissionId); }}><Icon name="arrow-down" size={14} /></button>
            <button type="button" className="island-icon-button" aria-label="Previous submission" disabled={busy || reviewIndex <= 0}
              onClick={() => { const previous = orderedReviews[reviewIndex - 1]; if (previous) openReview(previous.submissionId); }}><Icon name="arrow-up" size={14} /></button>
          </span>
        </header>
        {(!review.requestType || review.requestType === "CONTENT") && <div className="review-content-switch" role="group" aria-label="Review content">
          <button type="button" className="secondary-button" aria-pressed={reviewContentTab === "document"} onClick={() => setReviewContentTab("document")}>Document</button>
          <button type="button" className="secondary-button" aria-pressed={reviewContentTab === "changes"} onClick={() => setReviewContentTab("changes")}>Changes</button>
        </div>}
        <div className="review-detail-body">
          {reviewContentTab === "changes" ? <div key={`${review.id}:changes`} className="review-detail-document review-changes-document knowledge-flow-enter">
            <h1 id="review-detail-title">{review.title}</h1>
            <ReviewChangesSection key={review.id} platform={platform} organizationId={organizationId} submissionId={review.id} title={review.title} />
          </div> : review.mimeType === "application/pdf" && review.pdfBase64
            ? <div key={review.id} ref={reviewBodyRef} className="review-detail-document is-pdf knowledge-flow-enter" aria-label={`Submitted PDF: ${review.title}`}>
              <h1 id="review-detail-title" className="sr-only">{review.title}</h1>
              <div className="review-pdf-toolbar">
                <span className="review-pdf-icon" aria-hidden="true"><Icon name="pdf" size={14} /></span>
                <span className="review-pdf-name" data-tooltip={pdfFileName(review.title)}>{pdfFileName(review.title)}</span>
                <span className="review-pdf-size">{pdfSizeLabel(review.pdfBase64)}</span>
                <span className="review-pdf-spacer" />
                {reviewPdfUrl && <>
                  <a className="island-icon-button" href={reviewPdfUrl} download={pdfFileName(review.title)} aria-label="Download PDF" data-tooltip="Download PDF"><Icon name="download" size={14} /></a>
                  <a className="island-icon-button" href={reviewPdfUrl} target="_blank" rel="noopener noreferrer" aria-label="Open PDF in a new tab" data-tooltip="Open in a new tab"><Icon name="open-external" size={14} /></a>
                </>}
              </div>
              <div className="review-pdf-canvas">
                <PdfReader key={reviewKey} base64={review.pdfBase64} title={review.title} focus={activeReviewSource?.focus} />
              </div>
            </div>
            : <div key={review.id} ref={reviewBodyRef} className="review-detail-document knowledge-flow-enter" tabIndex={0} aria-label={`Submitted document: ${review.title}`}>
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
                  <div><dt>Department</dt><dd data-tooltip={departmentName(review.responsibleDepartmentId)}>{departmentName(review.responsibleDepartmentId)}</dd></div>
                  {review.management ? <>
                    <div><dt>Type</dt><dd>{knowledgeTypeLabel(review.management.type ?? "—")}</dd></div>
                    <div><dt>Version</dt><dd>{review.management.version}</dd></div>
                    {review.management.expirationDate && <div><dt>Expiration Date</dt><dd>{review.management.expirationDate}</dd></div>}
                    {review.management.summary && <div><dt>Summary</dt><dd>{review.management.summary}</dd></div>}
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
              <ApprovedReadersField key={review.id} review={review} value={approvedReaders} departments={options?.departments ?? []}
                departmentName={departmentName} busy={busy} platform={platform} organizationId={organizationId}
                editing={editingReadAccess} onEditing={editing => {
                  setEditingReadAccess(editing);
                  if (editing) setDecisionToConfirm(null);
                }} onChange={setApprovedReaders} />
              {activeReview?.approvalBlocked && <p className="island-note is-warning review-blocked-note" role="note"><Icon name="warning" size={14} /><span>Reader selection is no longer valid. You can still reject.</span></p>}
              <label className="review-note">
                <span className="review-note-label"><span>Note to the author</span>
                  {noteRequired ? <small className="is-required">Required to reject</small> : <small>Optional to approve</small>}</span>
                <textarea ref={decisionReason} rows={5} maxLength={2000} value={comment} disabled={busy} aria-invalid={noteRequired} aria-describedby="knowledge-decision-help"
                  onChange={(event) => setComment(event.target.value)} placeholder="Explain what needs to change" />
              </label>
            </div>
            <footer className="review-decision-footer" role="group" aria-label="Review decision"
              onKeyDown={(event) => { if (event.key === "Escape" && decisionToConfirm && !busy) { event.stopPropagation(); closeReviewConfirmation(); } }}>
              {decisionToConfirm ? <div className="review-confirm" role="alertdialog" aria-labelledby="review-confirm-title" aria-describedby="review-confirm-body">
                <strong id="review-confirm-title">{decisionToConfirm === "APPROVE" ? reviewRequestPresentation(review.requestType).title : "Reject this submission?"}</strong>
                <div id="review-confirm-body">
                  {confirmsReadAccess ? <>
                    <dl className="review-confirm-access">
                      <dt>{review.requestType === "READER_CHANGE" ? "Who can read after this change" : "Who can read after publication"}</dt>
                      <dd><ReviewReadAccessValue
                        label={reviewReadAccessLabel(review, approvedReaders ?? review.proposedTargetReaders, departmentName)}
                        readers={approvedReaders ?? review.proposedTargetReaders} platform={platform} organizationId={organizationId}
                        listLabel="Approved readers" onApply={setApprovedReaders} disabled={busy} /></dd>
                    </dl>
                    {approvedReaders && <div className="review-confirm-requested">
                      <span>Originally requested for </span><ReviewReadAccessValue
                        label={reviewReadAccessLabel(review, review.proposedTargetReaders, departmentName)}
                        readers={review.proposedTargetReaders} platform={platform} organizationId={organizationId}
                        listLabel="Originally requested readers" />
                    </div>}
                    {approvedReaders && <p className="island-note">The author will be notified that the reader scope was narrowed.</p>}
                  </> : <p>{decisionToConfirm === "APPROVE"
                    ? reviewRequestPresentation(review.requestType).effect
                    : "Your note will be sent to the author."}</p>}
                </div>
                {error && <p role="alert" className="knowledge-live-error">{error}</p>}
                <div className="review-decision-actions">
                  <button ref={cancelReviewButton} type="button" className="secondary-button" disabled={busy} onClick={closeReviewConfirmation}>Cancel</button>
                  <button type="button" className={decisionToConfirm === "REJECT" ? "admin-danger-button review-confirm-action" : "primary-button review-confirm-action"} disabled={busy}
                    aria-busy={busy || undefined} onClick={() => decideAndAdvance(decisionToConfirm)}>{busy
                      ? decisionToConfirm === "APPROVE" ? "Approving…" : "Rejecting…"
                      : decisionToConfirm === "APPROVE" ? "Approve" : "Reject"}</button>
                </div>
              </div> : <>
                <div className="review-decision-actions">
                  <button ref={rejectReviewButton} type="button" className="secondary-button review-reject" disabled={busy} onClick={() => { if (requireDecisionReason()) setDecisionToConfirm("REJECT"); }}>Reject</button>
                  <button ref={approveReviewButton} type="button" className="primary-button review-approve" disabled={busy || activeReview?.approvalBlocked || editingReadAccess} onClick={() => setDecisionToConfirm("APPROVE")}><Icon name="check" size={14} />Approve</button>
                </div>
                <small id="knowledge-decision-help" className="field-error" role={noteRequired ? "alert" : undefined}>{noteRequired ? "Enter a reason." : ""}</small>
              </>}
            </footer>
          </aside>
        </div>
      </section> : screen === "create" ? (embedded ?
        <RootPdfSubmissionForm platform={platform} organizationId={organizationId} authorName={authorName} authorEmail={authorEmail}
          chooseDepartment={chooseResponsibleDepartment} departmentMemberCounts={departmentMemberCounts}
          onOpenAdministration={onOpenAdministration}
          options={options} optionsError={Boolean(optionsRequest.error)} onRetryOptions={() => void optionsRequest.refresh()}
          busy={busy} onBusy={setBusy} onDirty={setCreationDirty} onCancel={cancelCreation}
          uploads={uploadRequest} onSaved={finishCreation} onOpenSaved={id => guardDiscard(creationDirty, () => { void openDraft(id); })} />
        : <PublishingDraftPicker key={draftSource.navigationId ?? "new"} notes={workspaceNotes}
          initialSource={draftSource.key} isLoading={workspaceNotesLoading}
          busy={busy} onCreate={createPublishingDraft} onCancel={showDrafts} onOpenWorkspace={onOpenMyWorkspace} />)
      : screen === "editor" && draft && editor ? <>
        <header className="draft-editor-header">
          <button type="button" className="knowledge-back-button knowledge-live-back" disabled={busy} onClick={cancelEditing}>
            ← {embedded ? "My contributions" : editorBack === "submissions" ? "Submissions" : editorBack === "document" ? "Document" : "Drafts"}
          </button>
          <h1 className="sr-only">{draft.title}</h1>
          <div className="draft-actions" role="group" aria-label="Draft actions">
            <button type="button" className="secondary-button" aria-controls={draftDetailsId} aria-expanded={draftDetailsOpen}
              onClick={() => setDraftDetailsOpen(open => !open)}>
              <Icon name="sidebar" size={15} />{draftDetailsOpen ? "Hide details" : "Show details"}
            </button>
            {draft.hasPublishedVersion && draft.canDiscardUpdate && !draft.hasPendingSubmission && (
              <button type="button" className="secondary-button" disabled={busy} onClick={discardUpdate}>
                Discard update draft
              </button>
            )}
            {!embedded && !draft.hasPendingSubmission && !lockedByOther && <button type="button" className="secondary-button" disabled={busy}
              onClick={cancelEditing}>Save draft</button>}
            <button type="button" className="primary-button" disabled={busy || summarizingDraft || lockedByOther
              || !options || !contributions.data || !ownerDepartmentId || autosave.state === "conflict"
              || submitError?.recovery === "blocked" || ((draft.hasPendingSubmission || alreadySubmitted) && submitError?.recovery !== "retry")}
              aria-busy={pendingAction === "submit-draft" || undefined}
              aria-describedby={submitError ? `${draftFieldId}-submit` : undefined} onClick={submitDraft}>
              {pendingAction === "submit-draft" ? "Submitting…" : submitError?.recovery === "retry" ? "Retry submission" : "Submit for review"}
            </button>
          </div>
          {(autosaveLabel || submissionHint) && <p className="island-meta draft-details-hint" aria-live="polite">
            {submissionHint && <span>{submissionHint}</span>}
            {autosaveLabel && <span className={`draft-save-state is-${autosave.state}`}>{autosaveLabel}</span>}
            {saveFailed && !titleError && <button type="button" className="island-link-button" onClick={() => void persistDraft()}>Retry</button>}
            {autosave.state === "conflict" && <button type="button" className="island-link-button" onClick={() => guardDiscard(dirty, () => { void openDraft(draft.id); })}>Reload</button>}
          </p>}
          {lockedByOther && <p className="island-note is-warning" role="status">
            <Icon name="lock" size={14} />
            {draft.activeEditor?.stale
              ? `Update draft left inactive by ${draft.activeEditor.displayName ?? "a teammate"}. Discard the unfinished update draft to start a new edit.`
              : `Currently being edited by ${draft.activeEditor?.displayName ?? "a teammate"}.`}
          </p>}
          {submitError && <p id={`${draftFieldId}-submit`} className="field-error" role="alert">{submitError.message}</p>}
        </header>
        <div ref={draftWorkspace} className="draft-workspace knowledge-flow-enter" data-details-open={draftDetailsOpen}>
          <article className="island draft-document" aria-label="Draft">
            {correction?.draftId === draft.id && !correction.requestId && <KnowledgeNotice title="Maintenance update request">
              {correction.instruction}
            </KnowledgeNotice>}
            {correctionTasks.map(task => <KnowledgeNotice title="Maintenance correction" key={task.requestId}>
              <span className="draft-correction-instruction">{task.instruction}</span>
              {task.page && <span> · Page {task.page}</span>}
              {task.requestId === selectedCorrection?.requestId ? <span className="draft-correction-status" role="status">This submission will link to the maintenance case.</span>
                : task.owned || task.canClaim ? <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => chooseCorrection(task)}>{task.owned ? "Use for this submission" : "Take correction"}</button>
                : <span className="draft-correction-status">Another maintainer owns this correction.</span>}
            </KnowledgeNotice>)}
            {correctionError && (correction?.requestId || correctionTasks.length > 0) &&
              <KnowledgeNotice title="Correction request unavailable" tone="danger">
                {correctionError} <button type="button" className="secondary-button" onClick={() => setCorrectionRetry(value => value + 1)}>Retry</button>
              </KnowledgeNotice>}
            <div className="draft-document-toolbar">
              <h2>{draft.currentVersion.mimeType === "application/pdf" ? "PDF" : "Document text"}</h2>
              {draft.currentVersion.mimeType === "application/pdf" && draft.pdfBase64 && <button type="button"
                className="secondary-button" onClick={() => downloadPdf(draft.pdfBase64!, draft.title)}>
                <Icon name="download" size={14} />Download PDF
              </button>}
              {pdfCorrectionAvailable && canUsePdfCorrection && <button type="button" className="primary-button"
                  disabled={busy || dirty || autosave.state === "saving"}
                  onClick={() => openCorrectionEditor(draft.id, draft.currentVersion.version)}>Edit PDF</button>}
              {draft.currentVersion.mimeType === "application/pdf" && <label className="km-replace-pdf secondary-button">
                {replacementPdf ? replacementPdf.name : "Replace PDF"}<input type="file" accept=".pdf,application/pdf" disabled={busy || lockedByOther}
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
            {latestContent?.status === "REJECTED" && latestContent.decisionComment && <KnowledgeNotice title="Reviewer note" tone="danger">
              {latestContent.decisionComment}
            </KnowledgeNotice>}
            <div className={`draft-document-body knowledge-live-form${draft.currentVersion.mimeType === "application/pdf" ? " draft-pdf-preview" : ""}`}>
              {draft.currentVersion.mimeType === "application/pdf"
                ? replacementPdf ? <PdfReader file={replacementPdf} title={replacementPdf.name} unavailableMessage="Couldn’t preview the replacement PDF." />
                  : draft.pdfBase64 ? <PdfReader base64={draft.pdfBase64} title={draft.title} />
                    : <p className="island-meta">PDF unavailable.</p>
                : <div className="arden-document-field" role="group" aria-label="Document text"
                  data-draft-invalid={showBodyError || undefined} tabIndex={showBodyError ? -1 : undefined}
                  aria-describedby={showBodyError ? `${draftFieldId}-body` : undefined}>
                {showBodyError && <small id={`${draftFieldId}-body`} className="field-error" role="alert">Add text to the document.</small>}
                <Suspense fallback={<DocumentSurfaceLoading />}><ArdenRichTextEditor
                  key={`${draft.id}:${editorEpoch}`} body={editor.body}
                  instanceKey={`${draft.id}:${editorEpoch}`}
                  disabled={busy || lockedByOther} platform={platform} organizationId={organizationId}
                  onChange={(body) => setEditor({ ...editor, body })} /></Suspense>
              </div>}
            </div>
            {correctionTarget !== null && correctionTarget.draftId === draft.id && platform === "web"
              && draft.currentVersion.mimeType === "application/pdf" && draft.pdfBase64
              && !draft.hasPendingSubmission && !lockedByOther && <Suspense fallback={<DocumentSurfaceLoading />}>
              <CorrectionPdfEditor title={draft.title} base64={draft.pdfBase64} active={active}
                location={correctionLocation}
                onDirtyChange={setCorrectionEditorDirty}
                onClose={closeCorrectionEditor} onSave={async file => {
                  const current = latestDraft.current;
                  if (current?.id !== correctionTarget.draftId || current.currentVersion.version !== correctionTarget.version
                    || current.hasPendingSubmission || savingDraft.current || latestPdf.current) return false;
                  const saveSession = correctionSessionEpoch.current;
                  const saved = await persistDraft(false, file);
                  if (saved && correctionSessionEpoch.current === saveSession) {
                    setCorrectionTarget({ draftId: saved.id, version: saved.currentVersion.version });
                  }
                  return saved !== null;
                }} />
            </Suspense>}
          </article>
          <section id={draftDetailsId} hidden={!draftDetailsOpen} className="island island-panel draft-details knowledge-live-form"
            aria-labelledby={`${draftDetailsId}-title`}>
            <header className="draft-details-header"><div className="draft-details-heading">
              <h2 id={`${draftDetailsId}-title`}>Document details</h2>
            </div></header>
            <DraftAuthorFields name={authorName} email={authorEmail}
              department={ownerDepartmentId ? departmentName(ownerDepartmentId) : undefined} />
            {chooseResponsibleDepartment && !draft.hasPublishedVersion && <ResponsibleDepartmentPicker departments={options?.departments ?? []}
              value={editor.responsibleDepartmentId} memberCounts={departmentMemberCounts} disabled={busy || lockedByOther}
              onChange={(departmentId) => setEditor((value) => value && { ...value, responsibleDepartmentId: departmentId })}
              onOpenAdministration={() => onOpenAdministration?.()} />}
            <KnowledgeMetadataFields value={editor.management} readers={editor.targetReaders}
              departments={options?.departments ?? []} busy={busy || lockedByOther} isUpdate={draft.hasPublishedVersion ?? false}
              platform={platform} organizationId={organizationId} versionFloor={versionFloor} publishedVersion={publishedVersion}
              onSummarize={!draft.hasPendingSubmission && !lockedByOther ? () => void summarizeOpenDraft() : undefined}
              summarizing={summarizingDraft} summaryError={summaryDraftError} summaryInputRef={summaryInputRef}
              documentFields={<label className="island-field"><span className="sr-only">Title</span><span aria-hidden="true">Title *</span>
                <input aria-label="Title" maxLength={160} disabled={busy || lockedByOther} value={editor.title}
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
              readersNote={<DraftReviewer readers={editor.targetReaders} department={ownerDepartmentId ? departmentName(ownerDepartmentId) : undefined}
                organizationReviewerAvailable={options?.organizationReviewerAvailable} />}
              onChange={management => setEditor({ ...editor, management })} onReaders={targetReaders => setEditor({ ...editor, targetReaders })} />
            {Boolean(optionsRequest.error) && <p role="alert">Couldn’t load document options. <button type="button" className="island-link-button" onClick={() => void optionsRequest.refresh()}>Retry options</button></p>}
            {Boolean(contributions.error) && <p role="alert">Couldn’t load submission history. <button type="button" className="island-link-button" onClick={() => void refreshContributions()}>Retry history</button></p>}
            <section className="km-form-section" aria-label="Versions"><h3>Versions</h3>
              <div><DocumentVersions draftId={draft.id} submissions={submissions} busy={busy} onOpen={openHistoryVersion} /></div>
            </section>
          </section>
        </div>
      </> : screen === "document" && document ? <KnowledgeDocumentDetail
        key={document.id}
        formatTag={readerBack === "library" && librarySection === "shared" ? (document.mimeType === "application/pdf" ? "PDF" : "Note") : undefined}
        focusTarget={document.earlier || document.mimeType === "application/pdf" ? null : openedCitation}
        onVersionChange={id => void openPublished(id)}
        versionBusy={busy}
        versionError={readerVersionsError}
        onRetryVersions={() => setReaderVersionsAttempt(value => value + 1)}
        summaryOptions={document.earlier ? undefined : { platform, active: active && view === "knowledge", context: { organizationId,
          documentId: document.draftId, versionId: document.id, contentHash: document.contentHash },
          onCitation: citation => setOpenedCitation(previous => citation ? { ...citation, navigationId: `reader-summary:${crypto.randomUUID()}` }
            : previous?.navigationId.startsWith("reader-summary:") ? null : previous),
          onAccessLost: () => {
            home.forget(document.id);
            if (librarySection === "shared") void refreshShared();
            else if (readerBack !== "master-list") void home.refresh("organization");
            setOpenedCitation(null); setManageLinksOpen(false); setDocument(null);
            setScreen(readerBack === "master-list" ? "master-list" : "library");
            setError("This document is unavailable.");
          } }}
        metadata={{
          title: document.title,
          ownerDepartment: publicationDepartmentName(document),
          summary: document.management?.summary ?? document.summary ?? "",
          type: document.management?.type ?? undefined,
          publishedDate: document.publishedAt, expirationDate: document.management?.expirationDate ?? undefined,
          readers: publishedReadersLabel(document),
          showProvenance: true,
          originalAuthorDisplayName: document.originalAuthorDisplayName !== undefined
            ? document.originalAuthorDisplayName
            : (document.authorName ?? null),
          contributors: document.contributors,
          activeEditor: document.activeEditor,
          earlier: document.earlier, currentPublishedVersionId: document.currentPublishedVersionId,
          activeVersionId: document.id,
          versions: readerVersions.length ? readerVersions.map(version => ({ id: version.publishedVersionId,
            label: version.label || "", publishedAt: version.publishedAt,
            authorDisplayName: version.authorDisplayName,
            ...(version.publishedVersionId === document.id && !document.earlier ? readerValidity(document)
              : { status: version.current ? "PUBLISHED" as const : "EARLIER" as const }) }))
            : [{ id: document.id, label: document.management?.version || document.versionLabel || "", publishedAt: document.publishedAt,
              authorDisplayName: document.authorName ?? null,
              ...(document.earlier ? { status: "EARLIER" as const } : readerValidity(document)) }],
        }}
        backLabel={readerBackLabel}
        onEditSummary={!document.earlier && document.canUpdate
          ? () => void openDraft(document.draftId, "document", { focusSummary: true })
          : undefined}
        onBack={() => {
          publicationRequest.current += 1;
          if (readerBack === "submissions") showSubmissions(document.draftId);
          else readerReturnId.current = document.id;
          setOpenedCitation(null); setManageLinksOpen(false); setScreen(readerBack);
        }}
        informationActions={!document.earlier && (document.canUpdate || shellBridge || document.canEditRelationships) ? <>
          {document.canUpdate && <button type="button" className="primary-button" disabled={busy}
            onClick={() => void openDraft(document.draftId, "document")}>
            <Icon name="document" size={13} />Update document</button>}
          {shellBridge && <button type="button" className="secondary-button" onClick={() => shellBridge.dispatchGraphIntent({ type: "focus_nodes", documentIds: [document.draftId] })}>
            <Icon name="graph" size={13} />View in Graph</button>}
          {document.canEditRelationships && <button type="button" className="secondary-button" onClick={() => setManageLinksOpen(true)}>
            <Icon name="branch" size={13} />Manage links</button>}
        </> : undefined}
        surfaceActions={document.earlier ? undefined : <>
          {readerPdfUrl && <a className="secondary-button" href={readerPdfUrl} download={pdfFileName(document.title)}><Icon name="download" size={13} />Download</a>}
          <button type="button" className="secondary-button" onClick={() => setReportOpen(true)}>
            <Icon name="flag" size={13} />Report an issue</button></>}
        content={document.mimeType === "application/pdf" && document.pdfBase64
          ? <PdfReader base64={document.pdfBase64} title={document.title} focus={document.earlier ? null : openedCitation} />
          : <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={`published:${document.id}:${document.contentHash}`} body={document.body ?? ""}
            instanceKey={`published:${document.id}:${document.contentHash}`} /></Suspense>}
      /> : screen === "shared" && sharedItemId ? <SharedItemReader key={sharedItemId} platform={platform} organizationId={organizationId}
        itemId={sharedItemId}
        backLabel="Back to Shared"
        onBack={() => { setSharedItemId(null); setScreen("library"); setLibrarySection("shared"); }}
        onLost={shared.refresh}
        // Private notes are plain text unless they hold an Arden document; show them as the owner wrote them.
        renderText={(item) => item.body.startsWith("arden-document:")
          ? <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={`shared:${item.id}:${item.version}`} body={item.body} instanceKey={`shared:${item.id}:${item.version}`} /></Suspense>
          : <div className="shared-item-text">{item.body.trim() ? item.body : "Nothing is written in this note yet."}</div>} />
      : screen === "master-list" ? <KnowledgeMasterList
        state={{ ...home.views.organization, items: home.views.organization.items.filter(isOrganizationPublication).map(item => ({
          ...item, responsibleDepartmentName: publicationDepartmentName(item),
        })) }}
        catalog={catalog} catalogError={catalogError}
        query={query} onSearch={setQuery} filters={masterFilters} onFilters={setMasterFilters} busy={busy} onViewInGraph={viewInGraph}
        onRefresh={() => { setError(""); void refreshMasterList(); }}
        onOpen={id => void openPublished(id, "master-list")} />
      : screen === "drafts" ? <section aria-label="Drafts">
        {contributions.loading ? <KnowledgeLoading label="Loading drafts…" className="island knowledge-loading-surface" />
          : contributions.error ? <div className="island island-empty"><p role="alert">Couldn’t load your drafts.</p>
            <button type="button" className="secondary-button" onClick={() => void refreshContributions()}>Retry</button></div>
            : <DraftRegister items={editableDrafts} busy={busy} query={normalizedQuery}
              showStatusChips
              onOpen={id => void openDraft(id)} onDelete={setDraftToDelete} />}
      </section>
      : screen === "submissions" ? <section aria-label="Submissions">
        {embedded && <header className="draft-details-header publishing-history-header">
          <h1>My contributions</h1>
          <button type="button" className="island-icon-button" aria-label="Refresh submissions" data-tooltip="Refresh"
            disabled={busy || draftRequest.refreshing || submissionRequest.refreshing} onClick={() => void refreshContributions()}><Icon name="refresh" size={16} /></button>
        </header>}
        {(draftRequest.refreshing || submissionRequest.refreshing) && !submissionRequest.loading &&
          <KnowledgeLoading label="Refreshing submissions…" className="knowledge-loading-notice" />}
        {submissionRequest.loading ? <KnowledgeLoading label="Loading submissions…" className="island knowledge-loading-surface" />
          : submissionRequest.error ? <div className="island island-empty">
            <p role="alert">Couldn’t load your submissions.</p>
            <button type="button" className="secondary-button" onClick={() => void submissionRequest.refresh()}>Retry</button>
          </div> : <SubmissionRegister items={submissions} selected={selectedSubmission} query={normalizedQuery}
            platform={platform} organizationId={organizationId}
            busy={busy} departmentName={departmentName} onSelect={selectSubmission} onOpenVersion={openHistoryVersion}
            onWithdraw={withdrawSubmission} onRetryPublication={retryPublication}
            documentActions={selectedDocument && <>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void openDraft(selectedDocument.id)}>Open draft</button>
              {selectedDocument.canDelete && (
                <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy}
                  onClick={() => setDraftToDelete(selectedDocument)}>Delete draft</button>
              )}
              {selectedRenewal?.pending?.canDecide && (isCurrentPublication || selectedSubmission?.id === selectedRenewal.pending.submissionId) &&
                <OnBehalfRenewalDecision key={selectedRenewal.pending.submissionId}
                  pending={selectedRenewal.pending} platform={platform} organizationId={organizationId}
                  onDecided={action => { setMessage(action === "APPROVE" ? "Renewal approved" : "Renewal rejected"); void refreshContributions(); }} />}
              {canRequestPublicationChange && selectedRenewal?.canRenew &&
                <button type="button" className="secondary-button" disabled={busy} onClick={() => setRenewing(selectedRenewal)}>Renew</button>}
              {canRequestPublicationChange && <>
                <button type="button" className="secondary-button" disabled={busy} onClick={() => setChangeRequest({ type: "READER_CHANGE", id: selectedDocument.id, title: selectedDocument.title })}>Change readers</button>
                <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy}
                  onClick={() => setChangeRequest({ type: "WITHDRAWAL", id: selectedDocument.id, title: selectedDocument.title })}>Withdraw document</button>
              </>}
            </>} />}
        {Boolean(draftRequest.error || renewalRequest.error) && <p className="island-note" role="status">
          Couldn’t load document actions. <button type="button" className="island-link-button" onClick={() => void refreshContributions()}>Retry</button>
        </p>}
        {embedded && submissionRequest.data && unsubmittedDrafts.length > 0 && <section className="contribution-drafts">
          <h2>Drafts</h2>
          <DraftRegister items={unsubmittedDrafts} busy={busy} query={normalizedQuery}
            onOpen={id => void openDraft(id)} onDelete={setDraftToDelete} />
        </section>}
      </section>
      : <>
        {awaitingAssignment && <p className="island-note knowledge-awaiting-assignment" role="status">
          Waiting for an admin to assign your department. You can read documents shared with the whole organization.</p>}
        {librarySection !== "shared" && <KnowledgeHeading eyebrow="KNOWLEDGE" title={browseTitle}
          action={!managingCatalog && <div className="knowledge-live-actions">
          {librarySection === "organization" && <button type="button" className="secondary-button" onClick={showMyReports}>My reports</button>}
          <button type="button" className="island-icon-button" aria-label="Refresh" data-tooltip="Refresh" disabled={busy} onClick={() => {
            setError("");
            if (librarySection === "reports") void loadReports();
            else void refreshHome();
          }}><Icon name="refresh" size={16} /></button>
            {catalog?.canManage && librarySection === "organization" && home.views.organization.status !== "ready"
              && <button type="button" className="secondary-button" onClick={() => setManagingCatalog(true)}>Manage handbooks</button>}
          </div>} />}
        {managingCatalog && catalog?.canManage ? <KnowledgeCatalogEditor platform={platform} organizationId={organizationId}
          catalog={catalog} publications={home.views.organization.items} publicationsUnavailable={home.views.organization.status === "error"}
          onSaved={refreshHome} onClose={() => setManagingCatalog(false)} />
          : librarySection === "shared" ? <div className="workspace-overview">
            <header className="workspace-overview-toolbar">
              <div className="pn-page-heading"><h1>Shared</h1></div>
              <button type="button" className="island-icon-button" aria-label="Refresh" data-tooltip="Refresh" disabled={busy}
                onClick={() => { setError(""); void refreshShared(); }}><Icon name="refresh" size={16} /></button>
            </header>
            <WorkspaceFileViews current="Shared" onSwitch={onOpenMyWorkspace} />
            <SharedWorkspaceList browse={sharedBrowse} onClearGroup={() => setSharedGroup(undefined)} query={queries.shared}
              onSearch={value => setQueries(previous => ({ ...previous, shared: value }))}
              filters={workspaceSharedFilters} onFilters={setWorkspaceSharedFilters}
              loading={shared.loading || (!sharedGroup && home.views.other.status === "loading")}
              partial={shared.partial || (!sharedGroup && home.views.other.status === "error")} onRetry={refreshShared}
              onOpen={location => {
                if (location.kind === "shared-publication") openSharedPublication(location.id);
                else { setSharedItemId(location.id); setScreen("shared"); }
              }} />
          </div> : librarySection === "organization" && <KnowledgeHomeBrowse source="organization" state={{ ...home.views.organization,
              items: home.views.organization.items.map(item => ({ ...item, responsibleDepartmentName: publicationDepartmentName(item) })) }}
            catalog={catalog} catalogError={catalogError} catalogLoading={catalogRequest.loading}
            query={query} filters={sharedFilters} onFilters={setSharedFilters}
            newlyPublished={<NewlyPublishedSection state={{ ...home.views.organization, items: home.views.organization.items.map(item =>
              ({ ...item, responsibleDepartmentName: publicationDepartmentName(item) })) }}
              onRetry={() => void home.refresh("organization")} onOpen={id => void openPublished(id, "home-organization")} />}
            onBrowseMasterList={filters => {
              setMasterFilters(filters);
              setQueries(previous => ({ ...previous, "master-list": "" }));
              setError(""); setScreen("master-list");
            }}
            onOpen={id => openPublished(id, "home-organization")}
            onViewInGraph={viewInGraph}
            onManage={() => setManagingCatalog(true)} onRetry={() => void home.refresh("organization")} />}
        {!managingCatalog && librarySection === "reports" && <section aria-label="My reports">{showingReportedCase
          ? <MaintenanceCaseScreen key={maintenanceCase?.caseId ?? "report-case"} item={maintenanceCase} history={maintenanceHistory} loading={maintenanceLoading} error={maintenanceError} actionError={maintenanceActionError} busy={busy}
            platform={platform} organizationId={organizationId} onDiscussionStale={reloadDiscussionCase}
            onOpenResolvedVersion={id => void openPublished(id)}
            onBack={leaveMaintenanceCase}
            onRetry={() => retryMaintenanceCase(loadReports)}
            reviewers={reviewerChoices}
            onAsk={(message) => sendMaintenanceMessage(message)}
            onMoreHistory={loadMoreHistory} onClaim={() => undefined} onResolve={() => undefined} onReassign={() => undefined} />
          : <MyReports items={reports} loading={reportsLoading} error={reportsError}
            loadMoreError={reportsLoadMoreError}
            hasMore={Boolean(reportsNextCursor)} loadingMore={reportsLoadingMore}
            onLoadMore={() => void loadMoreReports()}
            onOpen={(caseId) => void openMaintenanceCase(caseId, "reports")} onRetry={() => void loadReports()} />}</section>}

      </>}
    </div>
    <ActionToast message={message} onDismiss={() => setMessage("")} />
    {reportOpen && document && <ReportIssueDialog key={document.id} title={document.title} versionLabel={document.management?.version || document.versionLabel || "Published version"}
      busy={busy}
      onClose={() => setReportOpen(false)}
      onViewReports={showMyReports}
      onOpenMaintenance={(caseId) => {
        setReportOpen(false); setReviewSection("maintenance"); onOpenReviews?.(); void openMaintenanceCase(caseId, "reviews");
      }}
      onSubmit={async (description, requestKey, anchor) => {
        setBusy(true);
        try {
          const created = await createMaintenanceCase(platform, organizationId, {
            documentId: document.draftId, publishedVersionId: document.id, description, anchor,
          }, requestKey);
          return created.caseId;
        } finally { setBusy(false); }
      }}
      onSubmitReview={async (description, requestKey, anchor) => {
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
          ? <PdfReader base64={viewedVersion.pdfBase64} title={`Version ${viewedVersion.label}`} unavailableMessage="Couldn’t preview the submitted PDF." />
          : <Suspense fallback={<DocumentSurfaceLoading />}><ArdenDocumentView
            key={viewedVersion.id} body={viewedVersion.body} instanceKey={viewedVersion.id} /></Suspense>}
      </div>
    </KnowledgeDialog>}
    {active && (screen === "drafts" || screen === "submissions") && draftToDelete?.organizationId === organizationId &&
      <DeleteDraftDialog draft={draftToDelete} platform={platform} organizationId={organizationId}
        onClose={() => setDraftToDelete(null)}
        onRefresh={() => { setDraftToDelete(null); void refreshContributions(); }}
        onDeleted={() => { setDraftToDelete(null); setMessage("Draft deleted"); void refreshContributions(); }} />}
    {changeRequest && <PublicationChangeDialog type={changeRequest.type} documentTitle={changeRequest.title}
      documentId={changeRequest.id} platform={platform} organizationId={organizationId}
      departments={options?.departments ?? []} onClose={() => setChangeRequest(null)}
      onSent={submission => { setChangeRequest(null); setMessage(publicationChangeSentMessage(changeRequest.type)); selectSubmission(submission.id); void refreshContributions(); }} />}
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
  </Wrapper>;
}

const publicationLabels: Record<KnowledgeSubmission["publicationState"], string> = {
  NONE: "", PREPARING: "Preparing publication", ACTIVE: "Current", FAILED: "Not published",
  SUPERSEDED: "Replaced", WITHDRAWN: "Withdrawn",
};

/**
 * A document's versions are its approved submissions, named by the author's label, plus the one awaiting review.
 * Saves are not versions; rejected and withdrawn requests are not versions either.
 */
function DraftRegister({ items, busy, query, emptyLabel = "No drafts yet", showStatusChips = false, onOpen, onDelete }: {
  items: readonly KnowledgeDraftSummary[];
  busy: boolean;
  query: string;
  emptyLabel?: string;
  showStatusChips?: boolean;
  onOpen: (id: string) => void;
  onDelete: (item: KnowledgeDraftSummary) => void;
}) {
  const { visible, pager, transitionKey } = useListPage(items, query);
  if (!items.length) return <div className="island island-empty"><h2>{query ? "No matching drafts" : emptyLabel}</h2></div>;
  return <IslandTable label="Drafts" className="release-document-register knowledge-flow-enter" minWidth={370} transitionKey={transitionKey}
    columns="minmax(160px, 1fr) minmax(104px, .28fr) 40px" headers={["Document", "Updated", <span className="sr-only">Actions</span>]}
    footer={pager.total > pager.pageSize && <IslandPagination label="Drafts" noun="drafts" {...pager} />}>
    {visible.map(item => <IslandRow key={item.id} className="library-row">
      <IslandCell className="island-row-cell is-name">
        <button type="button" className="island-row-name library-row-name" disabled={busy} onClick={() => onOpen(item.id)}>
          <span className="library-row-icon"><Icon name={item.mimeType === "application/pdf" ? "pdf" : "document"} size={16} /></span>
          <strong className="library-row-title">{item.title}</strong>
          {showStatusChips && item.hasPendingSubmission && (
            <span className="island-chip has-dot tone-info">Awaiting review</span>
          )}
          {showStatusChips && !item.hasPendingSubmission && item.activeEditor && (
            <span className={`island-chip has-dot ${item.activeEditor.stale ? "tone-warning" : "tone-info"}`}>
              Editing: {item.activeEditor.isSelf ? "You" : (item.activeEditor.displayName ?? "Teammate")}
            </span>
          )}
        </button>
      </IslandCell>
      <IslandCell className="island-row-cell library-row-date"><time dateTime={item.updatedAt}>{libraryDateLabel(item.updatedAt)}</time></IslandCell>
      <IslandCell className="island-row-cell release-document-actions">
        {item.canDelete && <button type="button" className="island-icon-button" aria-label={`Delete draft ${item.title}`} data-tooltip="Delete draft"
          disabled={busy} onClick={() => onDelete(item)}><Icon name="trash" size={15} /></button>}
      </IslandCell>
    </IslandRow>)}
  </IslandTable>;
}

function DocumentVersions({ draftId, submissions, busy, onOpen }: {
  draftId: string; submissions: KnowledgeSubmission[]; busy: boolean;
  onOpen: (draftId: string, versionId: string, label: string) => void;
}) {
  const versions = submissions
    .filter(item => item.draftId === draftId && (item.requestType ?? "CONTENT") === "CONTENT"
      && (item.status === "PENDING_REVIEW" || item.status === "APPROVED"))
    .sort((left, right) => Date.parse(right.submittedAt) - Date.parse(left.submittedAt));
  if (!versions.length) return <p className="island-meta">No versions yet.</p>;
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
